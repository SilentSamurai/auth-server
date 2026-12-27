/**
 * Super admin: deleting a tenant that still has apps
 *
 * The tenant is kept with everything in it, and the message names the apps that have to go first. It says the same
 * on the page of the tenant and in the list. Without its apps, the tenant can be deleted, its group included.
 * Uses a tenant of its own, which the last test deletes.
 */
describe('Super admin: deleting a tenant with apps', () => {
    const suffix = Date.now().toString(36);
    const DOMAIN = `delete-tenant-${suffix}.com`;
    const APPS = [`Alpha ${suffix}`, `Beta ${suffix}`];
    const GROUP = `delete-tenant-group-${suffix}`;
    const REFUSAL = `Cannot delete tenant with apps: ${APPS.join(', ')}. Delete them first`;

    // cypress/support/e2e.ts hides toasts, because they cover buttons
    const expectToast = (text: string) => cy.contains('.app-toast-message', text).should('exist');

    function openTab(name: string) {
        cy.adminGoToTenantObjectPage(DOMAIN);
        cy.get(`#${name}_SECTION_NAV`).click();
    }

    function findInList() {
        cy.goToAdminPage('TN01');
        cy.get('#FILTER_FIELD_domain').type(`${DOMAIN}{enter}`);
    }

    beforeEach(() => {
        cy.adminLogin(Cypress.env('superAdminEmail'), Cypress.env('superAdminPassword'));
    });

    before(() => {
        cy.adminLogin(Cypress.env('superAdminEmail'), Cypress.env('superAdminPassword'));
        cy.adminCreateTenant(`Delete ${suffix}`, DOMAIN);

        openTab('APPS');
        APPS.forEach((name, index) => {
            cy.get('#ADD_APP_DIALOG_BTN').click();
            cy.get('#name').type(name);
            cy.get('#alias').type(`app-${index}-${suffix}`);
            cy.get('#appUrl').type('http://localhost:3000');
            cy.get('.modal-footer').contains('button', 'Create').click();
            cy.get('ngb-modal-window').should('not.exist');
            cy.contains('td', name).should('exist');
        });

        openTab('GROUPS');
        cy.get('#CREATE_GROUP_BTN').click();
        cy.get('#create\\.group\\.name').type(GROUP);
        cy.get('.modal-footer').contains('button', 'Create').click();
        cy.contains('td a', GROUP).click();
        cy.contains('button', 'Assign Roles').click();
        cy.get('app-value-help').contains('td', 'TENANT_VIEWER').click();
        cy.get('app-value-help').contains('.modal-footer button', 'Select').click();
        cy.contains('td', 'TENANT_VIEWER').should('exist');
    });

    it('refuses on the page of the tenant, names the apps, and keeps everything', () => {
        cy.adminGoToTenantObjectPage(DOMAIN);
        cy.location('pathname').then((page) => {
            cy.get('#DELETE_TENANT_BTN').click();
            cy.get('app-confirmation-dialog').should('contain.text', DOMAIN);
            cy.get('#CONFIRMATION_YES_BTN').click();
            expectToast(REFUSAL);
            cy.location('pathname').should('eq', page);
        });

        openTab('ROLES');
        ['TENANT_ADMIN', 'TENANT_VIEWER'].forEach((role) => cy.contains('td', role).should('exist'));
        cy.get('#APPS_SECTION_NAV').click();
        APPS.forEach((name) => cy.contains('td', name).should('exist'));
    });

    it('refuses in the list of tenants', () => {
        findInList();
        cy.contains('tr', DOMAIN).find('button[aria-label="Delete tenant"]').click();
        cy.get('#CONFIRMATION_YES_BTN').click();
        expectToast(REFUSAL);
        findInList();
        cy.contains('td', DOMAIN).should('exist');
    });

    it('deletes the tenant and its group once the apps are gone', () => {
        cy.adminGoToTenantObjectPage(DOMAIN);
        APPS.forEach((name) => cy.deleteAppFromOverview(name));
        cy.adminDeleteTenant(DOMAIN);

        findInList();
        cy.contains('No data available').should('be.visible');
        cy.goToAdminPage('GP01');
        cy.get('#FILTER_FIELD_name').type(`${GROUP}{enter}`);
        cy.contains('No data available').should('be.visible');
    });
});
