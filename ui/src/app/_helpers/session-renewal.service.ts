import { HttpErrorResponse } from '@angular/common/http';
import {Injectable} from '@angular/core';
import {Router} from '@angular/router';
import {NgbModal} from '@ng-bootstrap/ng-bootstrap';
import {catchError, defer, finalize, firstValueFrom, map, Observable, shareReplay, throwError} from 'rxjs';
import {AuthService} from '../_services/auth.service';
import {SessionService} from '../_services/session.service';

/** The session can't be renewed: the server refused, or there is nothing to renew it with. */
export class SessionOverError extends Error {
    constructor() {
        super('Your session has expired. Please log in again.');
    }
}

/**
 * Renews the session in this tab with its refresh token when the access token has expired. The
 * route guards use it before a page opens, the HTTP interceptor when a page makes a request.
 */
@Injectable({
    providedIn: 'root',
})
export class SessionRenewalService {
    private renewal: Observable<string> | null = null;

    constructor(
        private session: SessionService,
        private authService: AuthService,
        private router: Router,
        private modals: NgbModal,
    ) {
    }

    /**
     * Get a new access token. A refresh token works only once, so everyone who needs a new token
     * at the same moment shares one renewal, and its failure if it fails.
     *
     * Fails with SessionOverError if the user has to log in again. Any other error says nothing
     * about the session, for example when the server can't be reached.
     */
    renew(): Observable<string> {
        if (!this.renewal) {
            this.renewal = this.requestToken().pipe(
                finalize(() => this.renewal = null),
                // Goes on when its callers are gone: the new refresh token has to be stored
                shareReplay(1),
            );
        }
        return this.renewal;
    }

    /**
     * For guards: whether the page at `url` can open. Renews an expired session first. Without a
     * session it sends the user to login, and from there back to `url`.
     */
    async ready(url: string, clientId: string | null = null): Promise<boolean> {
        if (!this.session.isLoggedIn()) {
            this.goToLogin(url, clientId);
            return false;
        }
        if (this.session.isTokenExpired()) {
            try {
                await firstValueFrom(this.renew());
            } catch (error) {
                if (error instanceof SessionOverError) {
                    this.endSession(url);
                    return false;
                }
                // The session may still be good. The page opens and shows its own errors.
            }
        }
        return true;
    }

    /**
     * End the session in this tab and let the user log in again, then come back to `returnTo`.
     * The login on the server stays: it did not end because a token expired.
     */
    endSession(returnTo: string = this.router.url): void {
        this.session.clearSession();
        this.modals.dismissAll();
        if (!this.router.url.startsWith('/login')) {
            this.goToLogin(returnTo, null, 'session-expired');
        }
    }

    private goToLogin(returnTo: string, clientId: string | null, notice?: string): void {
        this.router.navigate(['/login'], {
            queryParams: {
                redirect_uri: returnTo,
                client_id: clientId || this.session.getLoginClient(),
                notice,
            },
        });
    }

    private requestToken(): Observable<string> {
        return defer(() => {
            const refreshToken = this.session.getRefreshToken();
            const clientId = this.session.getTokenClientId();
            if (!refreshToken || !clientId) {
                throw new SessionOverError();
            }
            return this.authService.refreshAccessToken(refreshToken, clientId).pipe(
                map((tokens) => {
                    if (this.session.getRefreshToken() !== refreshToken) {
                        throw new SessionOverError();    // signed out in the meantime
                    }
                    this.session.saveToken(tokens.access_token);
                    if (tokens.refresh_token) {
                        this.session.saveRefreshToken(tokens.refresh_token);
                    }
                    return tokens.access_token as string;
                }),
            );
        }).pipe(
            catchError((error) => throwError(() => isTemporary(error) ? error : new SessionOverError())),
        );
    }
}

/** Whether the renewal failed for a reason other than the session. */
function isTemporary(error: unknown): boolean {
    return error instanceof HttpErrorResponse
        && (error.status === 0 || error.status === 429 || error.status >= 500 || error.error?.error === 'server_error');
}
