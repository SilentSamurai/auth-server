import {HttpBackend, HttpClient, HttpErrorResponse} from '@angular/common/http';
import {Component, OnInit, ChangeDetectionStrategy} from '@angular/core';
import {ActivatedRoute} from '@angular/router';
import {lastValueFrom, timeout} from 'rxjs';
import {SessionService} from '../_services/session.service';
import {hideCsrfToken} from './hide-csrf-token';

const LOGOUT_ENDPOINT = '/api/oauth/logout';
const REQUEST_TIMEOUT_MS = 15_000;

/** Parameters of an RP-initiated logout that the backend validates before this page may use them. */
const REQUEST_PARAMS = ['id_token_hint', 'client_id', 'post_logout_redirect_uri', 'state'];

/**
 * The logout page (OIDC RP-Initiated Logout 1.0).
 *
 * `GET /api/oauth/logout` checks the request and sends the browser here with a `csrf_token`. Opened without one, the
 * page goes there first. It then ends the session with `POST /api/oauth/logout`, right away if the backend says
 * `confirmed`, otherwise after the user agrees.
 *
 * Views:
 *   - `loading`
 *   - `confirm` — asks the user
 *   - `done`    — only after the server confirmed that the session is over
 *   - `failed`  — the session may still be alive: nothing is cleared here and the user can try again
 *   - `invalid` — the backend refused the application's request
 *
 * The page only goes back to the address in the server's answer, never to one from its own URL.
 */
@Component({
    selector: 'app-logout',
    template: `
        <app-open-navbar></app-open-navbar>
        <app-centered-card
            imageUrl="/assets/logo.svg"
        >
            <div [attr.data-view]="view" aria-live="polite">
                @if (view === 'loading') {
                    <div class="align-middle text-center" style="padding-top:25%">
                        <div class="spinner-border m-5" role="status">
                            <span class="visually-hidden">Loading...</span>
                        </div>
                    </div>
                }

                @if (view === 'confirm') {
                    <div class="text-center py-4">
                        <h4>Do you want to sign out?</h4>
                        <p class="text-muted">To stay signed in, just leave this page.</p>
                        <div class="d-grid">
                            <button (click)="signOut()" class="btn btn-primary btn-lg" id="SIGN_OUT_BTN" type="button">
                                Sign Out
                            </button>
                        </div>
                    </div>
                }

                @if (view === 'done') {
                    <div class="text-center py-4">
                        <i class="fa fa-check-circle text-success" style="font-size: 48px;"></i>
                        <h4 class="mt-3">You have been logged out</h4>
                        <p class="text-muted">Your session has been ended successfully.</p>
                    </div>
                }

                @if (view === 'failed') {
                    <div class="text-center py-4" role="alert">
                        <i class="fa fa-exclamation-triangle text-danger" style="font-size: 48px;"></i>
                        <h4 class="mt-3">You are still signed in</h4>
                        <p class="text-muted">Signing out did not work. Please try again.</p>
                        <div class="d-grid">
                            <button (click)="tryAgain()" class="btn btn-primary btn-lg" id="TRY_AGAIN_BTN" type="button">
                                Try Again
                            </button>
                        </div>
                    </div>
                }

                @if (view === 'invalid') {
                    <div class="text-center py-4" role="alert">
                        <i class="fa fa-exclamation-triangle text-danger" style="font-size: 48px;"></i>
                        <h4 class="mt-3">You have not been signed out</h4>
                        <p class="text-muted">The application sent a sign-out request that is not valid.</p>
                        <div class="d-grid">
                            <button (click)="signOutWithoutApplication()" class="btn btn-primary btn-lg"
                                id="SIGN_OUT_ANYWAY_BTN" type="button">
                                Sign Out Anyway
                            </button>
                        </div>
                    </div>
                }
            </div>
        </app-centered-card>
    `,
    styles: [`
        .text-success {
            color: #198754;
        }

        .text-muted {
            color: #6c757d;
        }

        [data-bs-theme="dark"] .text-muted {
            color: var(--bs-secondary-text-emphasis, #adb5bd);
        }

        [data-bs-theme="dark"] h4 {
            color: var(--bs-body-color, #f8f9fa);
        }
    `],
    changeDetection: ChangeDetectionStrategy.Eager,
    standalone: false
})
export class LogoutComponent implements OnInit {
    view: 'loading' | 'confirm' | 'done' | 'failed' | 'invalid' = 'loading';

    private csrfTokenRejected = false;
    /** Without the interceptors: they renew an expired access token or leave for the login page if that fails. */
    private readonly http: HttpClient;

    constructor(
        private route: ActivatedRoute,
        private sessionService: SessionService,
        httpBackend: HttpBackend,
    ) {
        this.http = new HttpClient(httpBackend);
    }

    async ngOnInit(): Promise<void> {
        const params = this.route.snapshot.queryParamMap;
        hideCsrfToken();
        if (params.has('error')) {
            this.view = 'invalid';
        } else if (!params.get('csrf_token')) {
            this.requestLogout(REQUEST_PARAMS);
        } else if (params.get('confirmed') === 'true') {
            await this.signOut();
        } else {
            this.view = 'confirm';
        }
    }

    async signOut(): Promise<void> {
        this.view = 'loading';

        let address: string | undefined;
        try {
            address = (await this.postLogout()).post_logout_redirect_uri;
        } catch (e) {
            console.error('Logout failed:', e);
            this.csrfTokenRejected = e instanceof HttpErrorResponse && e.status === 403;
            this.view = 'failed';
            return;
        }

        this.sessionService.clearSession();
        this.view = 'done';

        if (address && !isScriptAddress(address)) {
            window.location.href = address;
        }
    }

    async tryAgain(): Promise<void> {
        if (this.csrfTokenRejected) {
            // It expires with the flow_id cookie, for example while the question was open. Get a new one.
            this.requestLogout(REQUEST_PARAMS);
        } else {
            await this.signOut();
        }
    }

    signOutWithoutApplication(): void {
        this.requestLogout([]);
    }

    /** Lets the backend check the request. It sends the browser back here. */
    private requestLogout(names: string[]): void {
        this.view = 'loading';
        const request = new URLSearchParams();
        for (const name of names) {
            const value = this.route.snapshot.queryParamMap.get(name);
            if (value) {
                request.set(name, value);
            }
        }
        window.location.replace(`${LOGOUT_ENDPOINT}?${request.toString()}`);
    }

    private postLogout(): Promise<{ post_logout_redirect_uri?: string }> {
        const params = this.route.snapshot.queryParamMap;
        const accessToken = this.sessionService.getToken();
        const body = {
            csrf_token: params.get('csrf_token'),
            client_id: params.get('client_id') ?? undefined,
            post_logout_redirect_uri: params.get('post_logout_redirect_uri') ?? undefined,
            state: params.get('state') ?? undefined,
            // If this tab is signed in with another session than the one in the cookie, its tokens end as well.
            refresh_token: this.sessionService.getRefreshToken() ?? undefined,
        };
        return lastValueFrom(
            this.http.post<{ post_logout_redirect_uri?: string }>(LOGOUT_ENDPOINT, body, {
                headers: accessToken ? {Authorization: `Bearer ${accessToken}`} : {},
                withCredentials: true,
            }).pipe(timeout(REQUEST_TIMEOUT_MS)),
        );
    }
}

/** The server returns registered addresses only. This is the last check before the browser follows one. */
function isScriptAddress(address: string): boolean {
    return ['javascript:', 'data:', 'vbscript:', 'blob:', 'file:'].includes(new URL(address).protocol);
}
