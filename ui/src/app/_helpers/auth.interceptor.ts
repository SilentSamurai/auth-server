import {
    HTTP_INTERCEPTORS,
    HttpErrorResponse,
    HttpEvent,
    HttpHandler,
    HttpInterceptor,
    HttpRequest
} from '@angular/common/http';
import {Injectable} from '@angular/core';
import {catchError, Observable, of, switchMap, throwError} from 'rxjs';
import {SessionService} from '../_services/session.service';
import {SessionOverError, SessionRenewalService} from './session-renewal.service';

const TOKEN_HEADER_KEY = 'Authorization';

/**
 * Endpoints of the pages for users who aren't signed in here. They work with cookies or with
 * nothing, so an error from them says nothing about the session in this tab.
 */
const WITHOUT_TOKEN = [
    '/api/oauth/token',
    '/api/oauth/authorize',
    '/api/oauth/login',
    '/api/oauth/consent',
    '/api/oauth/session-info',
    '/api/oauth/session-tenants',
    '/api/oauth/client-info',
    '/api/oauth/forgot-password',
    '/api/oauth/reset-password',
    '/api/register-domain',
    '/api/signup',
];

const LOGOUT = '/api/oauth/logout';

@Injectable()
export class AuthInterceptor implements HttpInterceptor {
    constructor(
        private session: SessionService,
        private renewal: SessionRenewalService,
    ) {
    }

    intercept(req: HttpRequest<any>, next: HttpHandler): Observable<HttpEvent<any>> {
        const path = req.url.split('?')[0];
        const token = this.session.getToken();
        if (!token || WITHOUT_TOKEN.some(url => path === url || path.startsWith(url + '/'))) {
            return next.handle(req);
        }

        const send = (accessToken: string) => next.handle(this.addTokenHeader(req, accessToken));
        const validToken = this.session.isTokenExpired() ? this.renewal.renew() : of(token);

        if (path === LOGOUT) {
            // Signing out goes ahead with or without a token
            return validToken.pipe(
                catchError(() => of(null)),
                switchMap((accessToken) => accessToken ? send(accessToken) : next.handle(req)),
            );
        }

        return validToken.pipe(
            switchMap((accessToken) => send(accessToken).pipe(
                // The server no longer takes this token: try once more with a new one. Whatever
                // comes back then is the answer to the request, not a reason to end the session.
                catchError((error: HttpErrorResponse) => error.status === 401
                    ? this.replacementFor(accessToken).pipe(switchMap(send))
                    : throwError(() => error)),
            )),
            catchError((error) => {
                if (error instanceof SessionOverError) {
                    this.renewal.endSession();
                }
                return throwError(() => error);
            }),
        );
    }

    /** Another request may have renewed the session while this one was on its way. */
    private replacementFor(refusedToken: string): Observable<string> {
        const current = this.session.getToken();
        return current && current !== refusedToken && !this.session.isTokenExpired()
            ? of(current)
            : this.renewal.renew();
    }

    private addTokenHeader(req: HttpRequest<any>, token: string): HttpRequest<any> {
        return req.clone({
            headers: req.headers.set(TOKEN_HEADER_KEY, 'Bearer ' + token),
        });
    }
}

export const authInterceptorProviders = [
    {provide: HTTP_INTERCEPTORS, useClass: AuthInterceptor, multi: true},
];
