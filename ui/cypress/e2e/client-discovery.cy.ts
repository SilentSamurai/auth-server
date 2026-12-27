/**
 * The discovery document on the page of a client
 *
 * Both the tenant section and the admin section show the address of the tenant's discovery document (OpenID Connect
 * Discovery §4), copy it, open it, and show the document itself. Reads the seeded clients of shire.local only.
 */
describe('Discovery document on the client page', () => {
    const DOMAIN = 'shire.local';
    const CLIENT = 'Shire Mobile';
    const PATH = `/${DOMAIN}/.well-known/openid-configuration`;

    function checkDiscovery() {
        cy.contains('app-op-title', CLIENT).should('be.visible');
        cy.contains('app-attribute', 'Discovery URL').should('contain.text', PATH);

        cy.window().then((win) => {
            Object.defineProperty(win.navigator, 'clipboard', {
                value: {writeText: cy.stub().as('copied').resolves()},
                configurable: true,
            });
            cy.stub(win, 'open').as('opened');
        });
        cy.get('button[aria-label="Copy discovery URL"]').click();
        cy.get('@copied').should('have.been.calledOnceWith', `${Cypress.config('baseUrl')}${PATH}`);
        cy.get('button[aria-label="Open discovery URL in new tab"]').click();
        cy.get('@opened').should('have.been.calledOnceWith', `${Cypress.config('baseUrl')}${PATH}`, '_blank');

        const toggle = () => cy.get('button[aria-label="Toggle discovery document view"]').click();
        const shown = () => cy.contains('app-attribute', 'Discovery URL').find('pre');
        shown().should('not.exist');
        toggle();
        shown().should('be.visible').invoke('text').then((text) => {
            const document = JSON.parse(text);
            expect(document.issuer).to.match(new RegExp(`/${DOMAIN}$`));
            expect(document.jwks_uri).to.equal(`${document.issuer}/.well-known/jwks.json`);
            expect(document.authorization_endpoint).to.contain('/api/oauth/authorize');
        });
        toggle();
        shown().should('not.exist');
        toggle();
        shown().should('contain.text', '"issuer"');
    }

    it('is shown, copied and opened in the tenant section', () => {
        cy.login(Cypress.env('shireTenantAdminEmail'), Cypress.env('shireTenantAdminPassword'), DOMAIN);
        cy.userOpenClientList();
        cy.contains('td a', CLIENT).click();
        cy.location('pathname').should('match', /^\/CL02\//);
        checkDiscovery();
    });

    it('is shown, copied and opened in the admin section', () => {
        cy.adminLogin(Cypress.env('superAdminEmail'), Cypress.env('superAdminPassword'));
        cy.goToAdminPage('CL01');
        cy.get('#FILTER_FIELD_name').type(`${CLIENT}{enter}`);
        cy.contains('td a', CLIENT).click();
        cy.location('pathname').should('match', /^\/admin\/CL02\//);
        checkDiscovery();
    });

    it('says so when a client of the tenant does not exist, and leads back to the clients', () => {
        cy.login(Cypress.env('shireTenantAdminEmail'), Cypress.env('shireTenantAdminPassword'), DOMAIN);
        cy.userOpenTenantOverview();
        cy.location('pathname').should('match', /^\/TN02\//).then((path) => {
            cy.visit(`${path.replace('/TN02/', '/CL02/')}/00000000-0000-4000-8000-000000000000`);
        });
        cy.contains('[role="alert"]', 'Client not found').should('be.visible');
        cy.get('app-op-actions').should('not.exist');

        cy.contains('a', 'Back to the clients').click();
        cy.location('hash').should('eq', '#CLIENTS');
        cy.contains('td', CLIENT).should('exist');
    });
});
