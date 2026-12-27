import {Component, HostListener, OnInit, ChangeDetectionStrategy} from '@angular/core';
import {ActivatedRoute} from '@angular/router';
import {FormBuilder, FormGroup, Validators} from '@angular/forms';
import {MessageService} from '../component/toast/message.service';
import {NonceService} from '../_services/nonce.service';
import {StateService} from '../_services/state.service';
import {PKCEService} from '../_services/pkce.service';
import {SessionService} from '../_services/session.service';
import {ClientInfo, ClientInfoService} from './client-info.service';
import {LoginNotice, loginNotice} from './login-notice';

const RETURN_PATH_KEY = 'oauth-return-path';
const CLIENT_ID_KEY = 'oauth-client-id';

/**
 * Sign-in bootstrap page.
 *
 * This page is a thin OAuth 2.0 client bootstrapper — it does NOT collect
 * credentials. Its job is:
 *   1. Obtain a `client_id` (from ?client_id=, the last login in this tab, or a single-field
 *      form). It goes on by itself only with ?client_id= and nothing to tell the user. A client
 *      that this UI can't log in with belongs to an app, so the user is sent there.
 *   2. Generate OAuth state + OIDC nonce + PKCE (S256) code_verifier/challenge.
 *   3. Persist them in sessionStorage so /oauth/callback can validate.
 *   4. Full-page-navigate to /api/oauth/authorize.
 *
 * Credential entry is handled by the authorization server's credential page
 * (AuthorizeLoginComponent at /authorize), which this server 302s to when no
 * session cookie is present. That keeps this codebase with a single credential
 * UI and matches the RFC 6749 model where interactive authentication is an
 * implementation detail inside the authorization endpoint.
 *
 * Compliance references:
 *   - RFC 6749 §4.1          Authorization Code
 *   - RFC 6749 §10.12 / RFC 9700 §4.7  state CSRF protection
 *   - RFC 7636               PKCE S256
 *   - OIDC Core §3.1.2.1     nonce
 *   - RFC 9700 §2.1.1        browser-based public clients
 */
@Component({
    selector: 'app-login',
    template: `
        <app-open-navbar></app-open-navbar>
        <app-centered-card
            [title]="client_id"
            imageUrl="/assets/logo.svg"
        >
            @if (loading) {
                <div class="align-middle text-center" style="padding-top:25%">
                    <div class="spinner-border m-5" role="status">
                        <span class="visually-hidden">Redirecting…</span>
                    </div>
                    <div class="mt-2">Redirecting to sign in…</div>
                </div>
            }

            @if (!loading) {
                <h1 class="h4 text-center mt-3">Log in</h1>
                @if (notice) {
                    <div class="alert alert-{{ notice.tone }} mt-3"
                        [attr.role]="notice.tone === 'success' ? 'status' : 'alert'" data-notice>
                        <strong>{{ notice.title }}</strong>
                        <div>{{ notice.text }}</div>
                    </div>
                }
                @if (unknownClientId) {
                    <div class="alert alert-warning mt-3" role="alert" data-notice>
                        <strong>Client ID not found</strong>
                        <div>There is no app with the client ID “{{ unknownClientId }}”. Check it for typing errors.</div>
                    </div>
                }
                @if (client && !enterClientId) {
                    <div class="mt-3">
                        <app-client-name [client]="client"></app-client-name>
                        @if (client.login_here) {
                            <div class="d-grid gap-2 py-3">
                                <button (click)="startAuthorize(client.client_id)"
                                    class="btn btn-primary btn-lg" id="login-again-btn" type="button">
                                    Log in
                                </button>
                                <button (click)="enterClientId = true" class="btn btn-link" type="button">
                                    Use another client ID
                                </button>
                            </div>
                        }
                        @if (!client.login_here) {
                            <div class="text-center py-3" data-login-in-app>
                                <p>Go back to {{ client.name }} and log in there.</p>
                                @if (client.app_url) {
                                    <a [href]="client.app_url" class="btn btn-primary btn-lg">
                                        Open {{ client.name }}
                                    </a>
                                }
                            </div>
                        }
                    </div>
                }
                @if (!client || enterClientId) {
                    <form
                        (ngSubmit)="loginForm.valid && onContinue()"
                        [formGroup]="loginForm"
                        class="mt-3"
                        novalidate
                    >
                        <div class="form-group">
                            <label for="client_id">Client Id</label>
                            <input
                                aria-describedby="client_id-error"
                                autocomplete="off"
                                class="form-control"
                                formControlName="client_id"
                                id="client_id"
                                autocapitalize="none"
                                autocorrect="off"
                                spellcheck="false"
                                placeholder="Enter Client ID"
                                type="text"
                            />
                        </div>
                        @if (loginForm.get('client_id')?.invalid && (loginForm.get('client_id')?.touched || loginForm.get('client_id')?.dirty)) {
                            <div
                                class="alert alert-danger mt-2"
                                id="client_id-error"
                                role="alert">
                                Client Id is required.
                            </div>
                        }
                        <div class="form-group d-grid gap-2 py-3">
                            <button
                                [disabled]="loginForm.get('client_id')?.invalid"
                                class="btn btn-primary btn-block btn-lg"
                                id="continue-btn"
                                type="submit"
                            >
                                Continue
                            </button>
                        </div>
                    </form>
                }
                <div class="d-flex justify-content-between">
                    <a class="mt-1" [routerLink]="['/forgot-password']" [queryParams]="linkParams">
                        Forgot Password
                    </a>
                    <a class="mt-1" [routerLink]="['/signup']" [queryParams]="linkParams">
                        Sign Up
                    </a>
                </div>
            }
        </app-centered-card>
    `,
    styles: [`
        label {
            display: block;
            margin-top: 10px;
        }

        .card-container.card {
            max-width: 400px !important;
            padding: 40px 40px;
        }

        .card {
            background-color: var(--bs-card-bg, #f7f7f7);
            padding: 20px 25px 30px;
            margin: 0 auto 25px;
            margin-top: 50px;
            border-radius: 2px;
            box-shadow: 0px 2px 2px rgba(0, 0, 0, 0.3);
            transition: background-color 0.3s ease, box-shadow 0.3s ease;
        }

        [data-bs-theme="dark"] .card {
            background-color: var(--bs-dark, #212529);
            border-color: var(--bs-border-color, #495057);
            box-shadow: 0px 2px 2px rgba(0, 0, 0, 0.5);
        }

        [data-bs-theme="dark"] .form-control {
            background-color: var(--bs-dark, #212529);
            border-color: var(--bs-border-color, #495057);
            color: var(--bs-body-color, #f8f9fa);
        }

        [data-bs-theme="dark"] .form-control:focus {
            background-color: var(--bs-dark, #212529);
            border-color: var(--bs-primary, #0d6efd);
            color: var(--bs-body-color, #f8f9fa);
            box-shadow: 0 0 0 0.25rem rgba(13, 110, 253, 0.25);
        }

        [data-bs-theme="dark"] label {
            color: var(--bs-body-color, #f8f9fa);
        }

        [data-bs-theme="dark"] .alert-danger {
            background-color: var(--bs-danger-bg-subtle, rgba(220, 53, 69, 0.15));
            border-color: var(--bs-danger-border-subtle, rgba(220, 53, 69, 0.3));
            color: var(--bs-danger-text-emphasis, #ea868f);
        }

        [data-bs-theme="dark"] a {
            color: var(--bs-link-color, #0d6efd);
        }

        [data-bs-theme="dark"] a:hover {
            color: var(--bs-link-hover-color, #0a58ca);
            text-decoration: underline;
        }

        [data-bs-theme="dark"] .btn-primary {
            background-color: var(--bs-primary, #0d6efd);
            border-color: var(--bs-primary, #0d6efd);
        }

        [data-bs-theme="dark"] .btn-primary:hover {
            background-color: var(--bs-primary-dark, #0b5ed7);
            border-color: var(--bs-primary-dark, #0b5ed7);
        }

        [data-bs-theme="dark"] .btn-primary:focus {
            box-shadow: 0 0 0 0.25rem rgba(13, 110, 253, 0.25);
        }
    `],
    changeDetection: ChangeDetectionStrategy.Eager,
    standalone: false
})
export class LoginComponent implements OnInit {
    loginForm: FormGroup;
    loading = true;
    client_id: string = '';
    notice: LoginNotice | null = null;
    /** The app to log in to, once the server has confirmed it */
    client: ClientInfo | null = null;
    enterClientId = false;
    unknownClientId: string | null = null;

    private readonly CODE_CHALLENGE_METHOD = 'S256';

    constructor(
        private route: ActivatedRoute,
        private fb: FormBuilder,
        private messageService: MessageService,
        private nonceService: NonceService,
        private stateService: StateService,
        private pkceService: PKCEService,
        private sessionService: SessionService,
        private clientInfoService: ClientInfoService,
    ) {
        this.loginForm = this.fb.group({
            client_id: ['', Validators.required],
        });
    }

    async ngOnInit(): Promise<void> {
        const params = this.route.snapshot.queryParamMap;

        this.notice = loginNotice(params);

        // Carry the originally requested path through the OAuth round trip. Only a path of
        // this app counts.
        const returnPath = params.get('redirect_uri');
        if (returnPath?.startsWith('/') && !returnPath.startsWith('//')) {
            window.sessionStorage.setItem(RETURN_PATH_KEY, returnPath);
        }

        // Without a client in the address, after sign-out for example, the one of the last login
        // is likely, but the user may want another: suggest it and let them decide
        const clientId = params.get('client_id');
        const likelyClient = clientId || this.sessionService.getLoginClient();
        this.client = likelyClient ? await this.clientInfoService.find(likelyClient) : null;

        this.loginForm.patchValue({client_id: clientId});
        if (clientId && !this.client) {
            this.unknownClientId = clientId;
        }
        if (clientId && this.client?.login_here && !this.notice) {
            // Nothing to ask and nothing to tell: go straight to the authorization endpoint
            await this.startAuthorize(clientId);
            return;
        }
        this.loading = false;
    }

    /** For the links to the other open pages. */
    get linkParams(): { client_id: string } | null {
        const clientId = (this.enterClientId ? null : this.client?.client_id) || this.loginForm.get('client_id')?.value;
        return clientId ? {client_id: clientId} : null;
    }

    /** Browser Back can bring this page back as it was left, on its way to the login. */
    @HostListener('window:pageshow', ['$event'])
    onPageShow(event: PageTransitionEvent): void {
        if (event.persisted) {
            this.loading = false;
        }
    }

    async onContinue(): Promise<void> {
        const clientId = (this.loginForm.get('client_id')?.value || '').trim();
        if (!clientId) {
            this.loginForm.get('client_id')?.markAsTouched();
            return;
        }
        await this.startAuthorize(clientId);
    }

    /**
     * Generate one-shot OAuth/OIDC parameters and navigate to /api/oauth/authorize.
     * All per-request secrets are stored in sessionStorage (tab-scoped) so that
     * /oauth/callback can validate state/nonce and complete the PKCE exchange.
     */
    async startAuthorize(clientId: string): Promise<void> {
        this.client_id = clientId;
        this.loading = true;
        try {
            // Fresh PKCE verifier for this flow (prevents verifier reuse across attempts).
            this.pkceService.clearCodeVerifier();
            const codeVerifier = this.pkceService.getCodeVerifier();
            const codeChallenge = await this.pkceService.getCodeChallenge(this.CODE_CHALLENGE_METHOD);
            void codeVerifier; // persisted inside PKCEService

            const state = this.stateService.generate();
            this.stateService.store(state);

            const nonce = this.nonceService.generate();
            this.nonceService.store(nonce);

            window.sessionStorage.setItem(CLIENT_ID_KEY, clientId);
            if (!window.sessionStorage.getItem(RETURN_PATH_KEY)) {
                window.sessionStorage.setItem(RETURN_PATH_KEY, '/home');
            }

            const authorizeParams = new URLSearchParams();
            authorizeParams.set('client_id', clientId);
            authorizeParams.set('response_type', 'code');
            authorizeParams.set('redirect_uri', window.location.origin + '/oauth/callback');
            authorizeParams.set('scope', 'openid profile email');
            authorizeParams.set('state', state);
            authorizeParams.set('nonce', nonce);
            authorizeParams.set('code_challenge', codeChallenge);
            authorizeParams.set('code_challenge_method', this.CODE_CHALLENGE_METHOD);

            // Full-page navigation — the server will either 302 back to /oauth/callback
            // (if a valid sid cookie already exists) or 302 to /authorize for credential entry.
            window.location.href = `/api/oauth/authorize?${authorizeParams.toString()}`;
        } catch (e: any) {
            console.error('Failed to start OAuth flow', e);
            this.messageService.add({
                severity: 'error',
                summary: 'Sign-in error',
                detail: 'Could not start the sign-in flow. Please try again.',
                life: 5000,
            });
            this.loading = false;
        }
    }
}
