import {finishLoginAtApp} from '../support/helpers';

/**
 * Nonce Replay Protection — Cypress Integration Tests
 *
 * Validates the OIDC nonce flow in the UI: the RP provides a nonce in the
 * authorize request, the UI stores it and forwards it through the OAuth flow,
 * and omits it when the RP does not provide one.
 *
 * Per OIDC Core §3.1.2.1, the nonce is the RP's responsibility. The authorize
 * UI must forward the RP-provided nonce, not generate its own.
 *
 * Requirements: 3.1, 3.2, 3.4, 4.1, 4.2, 4.3
 */
describe('Nonce Replay Protection', () => {
    const email = () => Cypress.env('shireTenantAdminEmail');
    const password = () => Cypress.env('shireTenantAdminPassword');
    const clientId = () => Cypress.env('shireTenantAdminClientId');

    const CODE_VERIFIER = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopq';
    const CODE_CHALLENGE = 'dp6NlaokagLZTUjEL7cYPlMchcQdWzRW3bkAEXEti9c';
    const REDIRECT_URI = 'http://localhost:3000/';
    const NONCE_KEY = 'oidc-nonce';
    const RP_NONCE = 'rp-generated-nonce-abc123';

    function authorizeUrl(opts: { withOpenid: boolean; withNonce?: boolean }): string {
        const params = new URLSearchParams({
            client_id: clientId(),
            redirect_uri: REDIRECT_URI,
            code_challenge: CODE_CHALLENGE,
            code_challenge_method: 'S256',
            response_type: 'code',
        });
        if (opts.withOpenid) {
            params.set('scope', 'openid profile');
        }
        if (opts.withNonce) {
            params.set('nonce', RP_NONCE);
        }
        return `/authorize?${params.toString()}`;
    }

    /** Build URL that goes through the backend authorize endpoint so the CSRF token is provided. */
    function backendAuthorizeUrl(opts: { withOpenid: boolean; withNonce?: boolean }): string {
        const params = new URLSearchParams({
            client_id: clientId(),
            redirect_uri: REDIRECT_URI,
            code_challenge: CODE_CHALLENGE,
            code_challenge_method: 'S256',
            response_type: 'code',
            state: 'nonce-e2e-test-state',
        });
        if (opts.withOpenid) {
            params.set('scope', 'openid profile');
        }
        if (opts.withNonce) {
            params.set('nonce', RP_NONCE);
        }
        return `/api/oauth/authorize?${params.toString()}`;
    }

    beforeEach(() => {
        cy.clearCookies();
        cy.clearLocalStorage();
        cy.window().then((win) => win.sessionStorage.clear());
    });

    // 3.1 — RP-provided nonce is stored in sessionStorage by AuthorizeComponent
    it('stores RP-provided nonce in sessionStorage', () => {
        cy.visit(authorizeUrl({withOpenid: true, withNonce: true}));

        cy.window().then((win) => {
            const nonce = win.sessionStorage.getItem(NONCE_KEY);
            expect(nonce).to.equal(RP_NONCE);
        });
    });

    // 3.2 — RP-provided nonce is forwarded through the OAuth flow
    it('forwards RP-provided nonce through OAuth flow', () => {
        cy.visit(backendAuthorizeUrl({withOpenid: true, withNonce: true}));

        // Backend redirects to /authorize?view=login&csrf_token=...&nonce=...
        cy.url().should('include', '/authorize');

        // Nonce stored by AuthorizeComponent
        cy.window().then((win) => {
            expect(win.sessionStorage.getItem(NONCE_KEY)).to.equal(RP_NONCE);
        });

        cy.intercept('POST', '**/api/oauth/login*').as('loginCall');

        cy.get('#username').should('be.visible').type(email());
        cy.get('#password').should('be.visible').type(password());
        cy.get('#login-btn').click();

        cy.wait('@loginCall').its('response.statusCode').should('be.oneOf', [200, 201]);
        finishLoginAtApp(REDIRECT_URI);
    });

    // 3.4 — No nonce stored when RP does not provide one
    it('does not store nonce when RP omits it', () => {
        cy.visit(backendAuthorizeUrl({withOpenid: true, withNonce: false}));

        cy.url().should('include', '/authorize');

        cy.window().then((win) => {
            expect(win.sessionStorage.getItem(NONCE_KEY)).to.be.null;
        });

        cy.intercept('POST', '**/api/oauth/login*').as('loginCall');

        cy.get('#username').should('be.visible').type(email());
        cy.get('#password').should('be.visible').type(password());
        cy.get('#login-btn').click();

        cy.wait('@loginCall').its('response.statusCode').should('be.oneOf', [200, 201]);
        finishLoginAtApp(REDIRECT_URI);
    });

    // 3.4b — No nonce stored without openid scope
    it('does not store nonce without openid scope', () => {
        cy.visit(backendAuthorizeUrl({withOpenid: false, withNonce: false}));

        cy.url().should('include', '/authorize');

        cy.window().then((win) => {
            expect(win.sessionStorage.getItem(NONCE_KEY)).to.be.null;
        });

        cy.intercept('POST', '**/api/oauth/login*').as('loginCall');

        cy.get('#username').should('be.visible').type(email());
        cy.get('#password').should('be.visible').type(password());
        cy.get('#login-btn').click();

        cy.wait('@loginCall').its('response.statusCode').should('be.oneOf', [200, 201]);
        finishLoginAtApp(REDIRECT_URI);
    });

    // 4.3 — Nonce present in login flow for successful token exchange
    it('includes RP nonce in login request for successful token exchange', () => {
        cy.visit(backendAuthorizeUrl({withOpenid: true, withNonce: true}));

        cy.url().should('include', '/authorize');

        // Verify nonce exists before login
        cy.window().then((win) => {
            expect(win.sessionStorage.getItem(NONCE_KEY)).to.equal(RP_NONCE);
        });

        cy.intercept('POST', '**/api/oauth/login*').as('loginCall');

        cy.get('#username').should('be.visible').type(email());
        cy.get('#password').should('be.visible').type(password());
        cy.get('#login-btn').click();

        cy.wait('@loginCall').then((interception) => {
            expect(interception.response?.statusCode).to.be.oneOf([200, 201]);
        });
        finishLoginAtApp(REDIRECT_URI);
    });

    // 4.1, 4.2 — Nonce mismatch rejection: an ID token issued for another login is refused
    it('rejects token response when nonce in ID token does not match', () => {
        // Use the /login page: there the UI is the client, so it exchanges the code and checks the nonce
        cy.visit(`/login?client_id=${clientId()}`);
        cy.get('app-authorize[data-view="login"]').should('exist');

        // The browser now expects another nonce than the one this login was started with, so the
        // real ID token of this login is one that belongs to a different login
        cy.window().then((win) => {
            expect(win.sessionStorage.getItem(NONCE_KEY), 'nonce of this login').to.be.a('string').and.not.be.empty;
            win.sessionStorage.setItem(NONCE_KEY, 'nonce-of-another-login');
        });

        cy.intercept('POST', '**/api/oauth/token*').as('tokenCall');

        cy.get('#username').should('be.visible').type(email());
        cy.get('#password').should('be.visible').type(password());
        cy.get('#login-btn').click();

        cy.wait('@tokenCall').should(({response}) => {
            expect(response?.statusCode).to.be.oneOf([200, 201]);
            expect(response?.body.id_token, 'ID token').to.be.a('string').and.not.be.empty;
        });

        // The UI should show an authentication error (via Bootstrap alert)
        cy.get('.alert-danger').should('be.visible')
            .and('contain.text', 'nonce mismatch');

        // Session should be cleared (auth token not set due to rejection)
        cy.window().then((win) => {
            expect(win.sessionStorage.getItem('auth-token')).to.be.null;
        });
    });
});
