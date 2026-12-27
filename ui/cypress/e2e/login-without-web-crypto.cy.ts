/**
 * Login where the browser has no Web Crypto
 *
 * Browsers offer crypto.subtle only on https and localhost. On a plain http address, such as a server on the local
 * network, the UI computes the PKCE code_challenge (RFC 7636 §4.2, S256) itself. The server checks it against the
 * code_verifier when the code is redeemed, so a wrong hash would not log anyone in.
 */
describe('Login without Web Crypto', () => {
    it('logs in with a code challenge that the UI computes itself', () => {
        cy.on('window:before:load', (win) => {
            Object.defineProperty(win.crypto, 'subtle', {value: undefined, configurable: true});
        });
        cy.intercept('GET', '**/api/oauth/authorize*').as('authorize');
        cy.login(Cypress.env('shireTenantAdminEmail'), Cypress.env('shireTenantAdminPassword'),
            Cypress.env('shireTenantAdminClientId'));

        cy.window().then((win) => expect(win.crypto.subtle).to.equal(undefined));
        cy.get('@authorize').its('request.query').should((query) => {
            expect(query.code_challenge_method).to.equal('S256');
            expect(query.code_challenge).to.match(/^[A-Za-z0-9_-]{43}$/);
        });
        cy.userOpenTenantOverview();
        cy.contains('app-attribute', 'Tenant Domain').should('contain.text', 'shire.local');
    });
});
