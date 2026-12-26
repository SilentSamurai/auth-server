import {finishLoginAtApp} from '../support/helpers';

/**
 * PKCE downgrade, RFC 9700 §4.8 (the server MUST refuse it: §2.1.1, §4.8.2). The sample app is a public client.
 *
 * The sample app protects its login with PKCE. Somebody takes the code_challenge out of the authorization address on
 * its way to the server, so the code would be bound to no verifier. The app cannot see that. The server can: a public
 * client needs PKCE, so it sends the user back with an error instead of asking for the password.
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
    }

    function submitLoginAndReturnToApp() {
        cy.get('#username').should('be.visible').type(Cypress.env('shireTenantAdminEmail'));
        cy.get('#password').should('be.visible').type(Cypress.env('shireTenantAdminPassword'));
        cy.get('#login-btn').click();
        finishLoginAtApp(APP_URL);
    }

    it('sends the user back with an error when the code_challenge was removed from the authorization address', () => {
        openLoginFromApp((params) => {
            params.delete('code_challenge');
            params.delete('code_challenge_method');
        });

        cy.url().should('match', /^http:\/\/localhost:3000\/\?.*error=invalid_request/);
        cy.get('#login-btn').should('not.contain', 'Logout');
        cy.get('@tokenCall.all').should('have.length', 0);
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
