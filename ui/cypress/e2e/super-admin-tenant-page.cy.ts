/**
 * Super admin: tenant list and tenant page — E2E
 *
 * The list shows a new tenant with its keys at once. A refused tenant or role keeps its
 * dialog. The tenant page shows and copies the JWKS URL of the tenant's discovery document,
 * and creates groups in the tenant it shows.
 *
 * Creates and deletes a tenant of its own. Everything goes through the UI against the real
 * backend; cy.intercept only reads the page's own requests.
 */
describe('Super admin: tenant page', () => {

    const suffix = Date.now().toString(36);
    const NAME = `page-${suffix}`;
    const DOMAIN = `page-${suffix}.com`;

    beforeEach(() => {
        cy.adminLogin(Cypress.env('superAdminEmail'), Cypress.env('superAdminPassword'));
    });

    after(() => {
        cy.adminLogin(Cypress.env('superAdminEmail'), Cypress.env('superAdminPassword'));
        cy.adminDeleteTenant(DOMAIN);
    });

    it('lists a new tenant with its key count at once', () => {
        cy.goToAdminPage('TN01');
        cy.get('#FILTER_FIELD_domain').type(`${DOMAIN}{enter}`);
        cy.contains('No data available').should('be.visible');

        cy.get('#CREATE_TENANT_DIALOG_BTN').click();
        cy.get('#create\\.tenant\\.name').type(NAME);
        cy.get('#create\\.tenant\\.domain').type(DOMAIN);
        cy.get('#CREATE_TENANT_SUBMIT_BTN').click();

        cy.get('app-table tbody tr.a-table-row').should('have.length', 1);
        cy.get('app-table tbody tr.a-table-row td').then(($cells) => {
            expect($cells[0].textContent!.trim()).to.equal(DOMAIN);
        });
        cy.get('app-table tbody tr.a-table-row td').eq(2).should('have.text', '1');
    });

    it('keeps the input of a refused tenant and says why', () => {
        cy.goToAdminPage('TN01');
        cy.get('#CREATE_TENANT_DIALOG_BTN').click();
        cy.get('#create\\.tenant\\.name').type('A name that is longer than twenty characters');
        cy.get('#create\\.tenant\\.domain').type(`other-${DOMAIN}`);
        cy.get('#CREATE_TENANT_SUBMIT_BTN').click();

        cy.get('.modal-footer [role="alert"]').should('be.visible').and('contain.text', 'at most 20');
        cy.get('#create\\.tenant\\.domain').should('have.value', `other-${DOMAIN}`);
        cy.get('#CREATE_TENANT_SUBMIT_BTN').should('be.enabled');
    });

    it('shows and copies the JWKS URL of the discovery document', () => {
        cy.intercept('GET', `**/${DOMAIN}/.well-known/openid-configuration`, (req) => {
            // Always a full answer, not a 304 without a body
            delete req.headers['if-none-match'];
        }).as('discovery');
        cy.adminGoToTenantObjectPage(DOMAIN);

        cy.wait('@discovery').its('response.body').then((body: any) => {
            const document = typeof body === 'string' ? JSON.parse(body) : body;
            expect(document.jwks_uri).to.equal(`${document.issuer}/.well-known/jwks.json`);

            cy.get('#KEYS_SECTION_NAV').click();
            cy.get('#JWKS_URL').should('have.text', document.jwks_uri);
            cy.window().then((win) => {
                cy.stub(win.navigator.clipboard, 'writeText').as('copied').resolves();
            });
            cy.get('#COPY_JWKS_URL_BTN').click();
            cy.get('@copied').should('have.been.calledOnceWith', document.jwks_uri);
        });
    });

    it('creates a group in the tenant of the page', () => {
        cy.adminGoToTenantObjectPage(DOMAIN);
        cy.get('#GROUPS_SECTION_NAV').click();
        cy.get('#CREATE_GROUP_BTN').click();
        cy.get('#create\\.group\\.name').type(`group-${suffix}`);
        cy.get('#tenantId').should('have.value', NAME);
        cy.get('.modal-footer').contains('button', 'Create').click();
        cy.contains('td', `group-${suffix}`).should('exist');
    });

    it('manages a role whose name has special characters', () => {
        const role = `a#b?c ${suffix}`;
        cy.adminGoToTenantObjectPage(DOMAIN);
        cy.get('#ROLES_SECTION_NAV').click();
        cy.get('#ADD_ROLE_DIALOG_BTN').click();
        cy.get('#add\\.role\\.name').type(role);
        cy.get('#ADD_TENANT_ROLE_BTN').click();
        cy.contains('td', role).should('exist');

        // The same name again: the dialog stays and says what may be wrong
        cy.get('#ADD_ROLE_DIALOG_BTN').click();
        cy.get('#add\\.role\\.name').type(role);
        cy.get('#ADD_TENANT_ROLE_BTN').click();
        cy.get('.modal-footer [role="alert"]').should('be.visible').and('contain.text', 'already');
        cy.get('ngb-modal-window').find('button[aria-label="Close"]').click();

        cy.contains('tr', role).find('button[aria-label="Remove role"]').click();
        cy.get('ngb-modal-window').should('contain.text', role).and('not.contain.text', '<b>');
        cy.get('#CONFIRMATION_YES_BTN').click();
        cy.contains('td', role).should('not.exist');
    });

    it('renames a role that has no description', () => {
        const role = `plain-${suffix}`;
        cy.adminGoToTenantObjectPage(DOMAIN);
        cy.get('#ROLES_SECTION_NAV').click();
        cy.get('#ADD_ROLE_DIALOG_BTN').click();
        cy.get('#add\\.role\\.name').type(role);
        cy.get('#ADD_TENANT_ROLE_BTN').click();
        cy.contains('td', role).should('exist');

        cy.goToAdminPage('RL01');
        cy.get('#FILTER_FIELD_name').type(`${role}{enter}`);
        cy.get(`a[aria-label="View role ${role}"]`).click();
        cy.get('#UPDATE_ROLE_BTN').click();
        cy.get('#roleName').clear().type(`${role}-renamed`);
        cy.get('.modal-footer').contains('button', 'Save').click();
        cy.contains('app-op-title', `${role}-renamed`).should('be.visible');

        cy.get('#DELETE_ROLE_BTN').click();
        cy.get('ngb-modal-window').should('contain.text', `${role}-renamed`).and('contain.text', DOMAIN);
        cy.get('#CONFIRMATION_YES_BTN').click();
        cy.url().should('include', '/admin/RL01');
    });
});
