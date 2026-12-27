/**
 * Super admin: the buttons in the rows of the tenant, role and client lists
 *
 * Changes and deletes records from the list, without opening them. Each confirmation names the record, No changes
 * nothing, and the list shows every change at once. Uses a tenant of its own, which the last test deletes.
 */
describe('Super admin: actions in the lists', () => {
    const suffix = Date.now().toString(36);
    const DOMAIN = `list-actions-${suffix}.com`;
    const NAME = `List ${suffix}`;
    const RENAMED = `Renamed ${suffix}`;
    const ROLE = `list-role-${suffix}`;
    const CLIENT = `List Client ${suffix}`;

    before(() => {
        cy.adminLogin(Cypress.env('superAdminEmail'), Cypress.env('superAdminPassword'));
        cy.adminCreateTenant(NAME, DOMAIN);
    });

    beforeEach(() => {
        cy.adminLogin(Cypress.env('superAdminEmail'), Cypress.env('superAdminPassword'));
    });

    function openList(page: string, filterField: string, filter: string) {
        cy.goToAdminPage(page);
        cy.get(`[id="FILTER_FIELD_${filterField}"]`).type(`${filter}{enter}`);
        cy.get('app-table tbody tr.a-table-row').should('have.length', 1);
    }

    /** Clicks the button in the row, and checks that nothing happens on No and that the row is gone after Yes */
    function deleteRow(name: string, button: string) {
        cy.contains('tr', name).find(`button[aria-label="${button}"]`).click();
        cy.get('app-confirmation-dialog').should('contain.text', name);
        cy.get('#CONFIRMATION_NO_BTN').click();
        cy.get('app-confirmation-dialog').should('not.exist');
        cy.contains('td', name).should('exist');

        cy.contains('tr', name).find(`button[aria-label="${button}"]`).click();
        cy.get('#CONFIRMATION_YES_BTN').click();
        cy.contains('td', name).should('not.exist');
        cy.contains('No data available').should('be.visible');
    }

    it('changes a tenant from the list', () => {
        openList('TN01', 'domain', DOMAIN);
        cy.contains('tr', DOMAIN).find('button[aria-label="Edit tenant"]').click();
        cy.get('#update\\.tenant\\.domain').should('have.value', DOMAIN).and('have.attr', 'readonly');
        cy.get('#update\\.tenant\\.name').should('have.value', NAME).clear().type(RENAMED);
        cy.get('#update\\.tenant\\.allowSignUp').should('not.be.checked').check();
        cy.get('#UPDATE_TENANT_SAVE_BTN').click();
        cy.get('ngb-modal-window').should('not.exist');
        cy.contains('td', RENAMED).should('exist');

        cy.contains('td a', DOMAIN).click();
        cy.contains('app-attribute', 'Tenant Name').should('contain.text', RENAMED);
        cy.contains('app-attribute', 'Allow Sign Up').should('contain.text', 'Yes');
    });

    it('deletes a role from the list', () => {
        cy.adminGoToTenantObjectPage(DOMAIN);
        cy.get('#ROLES_SECTION_NAV').click();
        cy.get('#ADD_ROLE_DIALOG_BTN').click();
        cy.get('#add\\.role\\.name').type(ROLE);
        cy.get('#ADD_TENANT_ROLE_BTN').click();
        cy.contains('td', ROLE).should('exist');

        openList('RL01', 'name', ROLE);
        cy.contains('tr', ROLE).should('contain.text', DOMAIN);
        deleteRow(ROLE, 'Delete role');
    });

    it('offers no deletion of a role that every tenant needs', () => {
        cy.goToAdminPage('RL01');
        cy.get('[id="FILTER_FIELD_tenant/domain"]').type(`${DOMAIN}{enter}`);
        cy.contains('tr', 'TENANT_ADMIN').find('a[aria-label="View role TENANT_ADMIN"]').should('exist');
        cy.contains('tr', 'TENANT_ADMIN').find('button[aria-label="Delete role"]').should('not.exist');
    });

    it('rotates the secret of a client from the list, and copies it', () => {
        cy.adminGoToTenantObjectPage(DOMAIN);
        cy.get('#CLIENTS_SECTION_NAV').click();
        cy.get('#CREATE_CLIENT_BTN').click();
        cy.get('#tenantSelect option:selected').should('contain.text', DOMAIN);
        cy.get('#name').type(CLIENT);
        cy.get('#alias').type(`list-client-${suffix}`);
        cy.get('.modal-footer').contains('button', 'Create').click();

        cy.get('app-secret-display-admin pre').should('be.visible').invoke('text').then((firstSecret) => {
            cy.get('app-secret-display-admin').contains('button', 'Close').click();
            cy.get('ngb-modal-window').should('not.exist');
            cy.contains('td', CLIENT).should('exist');

            openList('CL01', 'name', CLIENT);
            cy.contains('tr', CLIENT).find('button[aria-label="Rotate secret"]').click();
            cy.get('app-confirmation-dialog').should('contain.text', CLIENT);
            cy.get('#CONFIRMATION_YES_BTN').click();

            cy.get('app-secret-display-admin pre').should('be.visible').invoke('text').then((secret) => {
                expect(secret.trim()).to.have.length.greaterThan(10);
                expect(secret, 'the new secret').not.to.equal(firstSecret);

                cy.window().then((win) => {
                    Object.defineProperty(win.navigator, 'clipboard', {
                        value: {writeText: cy.stub().as('copied').resolves()},
                        configurable: true,
                    });
                });
                cy.contains('app-secret-display-admin button', 'Copy to Clipboard').click();
                cy.get('@copied').should('have.been.calledOnceWith', secret);
                cy.contains('app-secret-display-admin button', 'Copied!').should('be.visible');

                // Without a clipboard (as on a plain http address) the secret is selected, to be copied by hand
                cy.window().then((win) => {
                    Object.defineProperty(win.navigator, 'clipboard', {value: undefined, configurable: true});
                });
                cy.contains('app-secret-display-admin button', 'Copy to Clipboard').click();
                cy.window().should((win) => {
                    expect(win.getSelection()!.toString().trim()).to.equal(secret.trim());
                });
            });
        });
        cy.get('app-secret-display-admin').contains('button', 'Close').click();
        cy.get('ngb-modal-window').should('not.exist');
        deleteRow(CLIENT, 'Delete client');
    });

    it('deletes a tenant from the list', () => {
        openList('TN01', 'domain', DOMAIN);
        deleteRow(DOMAIN, 'Delete tenant');
        cy.reload();
        cy.get('#FILTER_FIELD_domain').type(`${DOMAIN}{enter}`);
        cy.contains('No data available').should('be.visible');
    });
});
