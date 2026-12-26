import {finishLoginAtApp} from '../support/helpers';

/**
 * PKCE downgrade, RFC 9700 §4.8 (the server MUST refuse it: §2.1.1, §4.8.2). Only for clients with requirePkce=false.
 *
 * The sample app protects its login with PKCE. Somebody takes the code_challenge out of the authorization address on
 * its way to the server, so the code is bound to no verifier. The app cannot see that and sends its code_verifier along
 * as always. The server can see it, and must refuse the code instead of ignoring the verifier.
 */
describe('PKCE downgrade', () => {
    // index.html: logs in with PKCE (S256) and shows the token or the error of the token exchange
    const APP_URL = 'http://localhost:3000/';

    beforeEach(() => {
        cy.clearCookies();
        cy.clearLocalStorage();
        cy.window().then((win) => win.sessionStorage.clear());
        cy.visit('/');
    });

    /** Presses Login in the app, and opens the authorization address the app built once more, changed. */
    function openLoginFromApp(change: (params: URLSearchParams) => void) {
        // Only watched, never answered here
        cy.intercept('POST', '**/api/oauth/token*').as('tokenCall');

        cy.visit(APP_URL);
        cy.get('#login-btn').click();
        cy.get('app-authorize[data-view="login"]').should('exist');

        cy.url().then((url) => {
            const params = new URL(url).searchParams;
            expect(params.get('code_challenge_method')).to.eq('S256');
            // Not the app's: the server adds these two for its own login page
            params.delete('view');
            params.delete('csrf_token');
            change(params);
            cy.visit(`/api/oauth/authorize?${params.toString()}`);
        });
        cy.get('app-authorize[data-view="login"]').should('exist');
    }

    function submitLoginAndReturnToApp() {
        cy.get('#username').should('be.visible').type(Cypress.env('shireTenantAdminEmail'));
        cy.get('#password').should('be.visible').type(Cypress.env('shireTenantAdminPassword'));
        cy.get('#login-btn').click();
        finishLoginAtApp(APP_URL);
    }

    it('gives the app no token when the code_challenge was removed from the authorization address', () => {
        openLoginFromApp((params) => {
            params.delete('code_challenge');
            params.delete('code_challenge_method');
        });
        cy.url().should('not.include', 'code_challenge');
        submitLoginAndReturnToApp();

        cy.wait('@tokenCall').then(({request, response}) => {
            expect(String(request.body), 'the app sent its verifier').to.include('code_verifier=');
            expect(response?.statusCode, 'status of the token response').to.eq(400);
            expect(response?.body.error).to.eq('invalid_grant');
            expect(response?.body).to.not.have.property('access_token');
        });
        cy.get('#decodedToken').should('contain', 'Token exchange failed');
        cy.get('#login-btn').should('not.contain', 'Logout');
    });

    it('still logs in when the authorization address arrives unchanged', () => {
        openLoginFromApp(() => {
        });
        submitLoginAndReturnToApp();

        cy.wait('@tokenCall').its('response.statusCode').should('eq', 200);
        cy.get('#decodedToken').should('contain', Cypress.env('shireTenantAdminClientId'));
        cy.get('#login-btn').should('contain', 'Logout');
    });
});
