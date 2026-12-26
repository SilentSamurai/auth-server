/**
 * Rotating the secret of the tenant's default client.
 *
 * The UI signs in with the default client of the tenant, the one whose alias is the domain of the tenant. That client
 * is public: the browser has no secret to send. With a secret it would be confidential for good, and nobody could sign
 * in to the tenant any more. So the server refuses, and the page has to say why.
 *
 * Everything goes through the UI against the real backend. cy.intercept only reads the traffic.
 */
describe('Secret of the default client', () => {

    const DOMAIN = 'code-grant-auth-test.local';
    const EMAIL = `admin@${DOMAIN}`;
    const PASSWORD = 'admin9000';

    beforeEach(() => {
        cy.visit('/');
        cy.login(EMAIL, PASSWORD, DOMAIN);
    });

    function rotateSecretOfDefaultClient() {
        cy.userOpenClientList();
        cy.contains('td a', 'Default Client').click();
        cy.url().should('include', '/CL02/');
        cy.contains('app-attribute', 'Alias:').should(($alias) => {
            expect($alias.text().replace('Alias:', '').trim()).to.equal(DOMAIN);
        });

        // cypress/support/e2e.ts hides every toast on each page load
        cy.get('#cypress-toast-hide').invoke('remove');
        cy.intercept('POST', '**/api/clients/*/rotate-secret').as('rotateSecret');
        cy.get('#ROTATE_SECRET_BTN').click();
        cy.get('#CONFIRMATION_YES_BTN').click();
        return cy.wait('@rotateSecret');
    }

    it('is not rotated, and the page says why', () => {
        rotateSecretOfDefaultClient().its('response.statusCode').should('equal', 400);

        cy.contains('.p-toast-message-error', 'Failed to rotate client secret').should('be.visible')
            .find('.p-toast-detail').invoke('text').should('match', /default client/i);
        // No "Client Secret" dialog
        cy.get('ngb-modal-window').should('not.exist');
        cy.contains('.badge', 'Public').should('be.visible');
    });

    it('stays usable to sign in to the tenant', () => {
        rotateSecretOfDefaultClient();
        cy.visit('/home');
        cy.logout();

        cy.login(EMAIL, PASSWORD, DOMAIN);

        cy.userOpenClientList();
        cy.contains('td a', 'Default Client').should('be.visible');
    });
});
