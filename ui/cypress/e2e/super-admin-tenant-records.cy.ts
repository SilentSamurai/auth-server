/**
 * Super admin: sign-up, webhook, client and group on the page of a tenant (TN02), and the page of a group (GP02)
 *
 * Uses a tenant of its own, and its own webhook server (cypress/webhook-server-tasks.ts).
 */
describe('Super admin: records of a tenant', () => {
    const suffix = Date.now().toString(36);
    const DOMAIN = `records-${suffix}.com`;
    const NAME = `Records ${suffix}`;
    const APP = `Records App ${suffix}`;
    const CLIENT = `Records Client ${suffix}`;
    const GROUP = `records-group-${suffix}`;
    const MEMBER = 'boromir@mail.com';

    let webhooks: { honest: string; failing: string };

    before(() => {
        cy.task<typeof webhooks>('startWebhookServers', `unused-${suffix}`).then((addresses) => {
            webhooks = addresses;
        });
        cy.adminLogin(Cypress.env('superAdminEmail'), Cypress.env('superAdminPassword'));
        cy.adminCreateTenant(NAME, DOMAIN);
    });

    after(() => {
        cy.task('stopWebhookServers');
        cy.adminLogin(Cypress.env('superAdminEmail'), Cypress.env('superAdminPassword'));
        cy.adminDeleteTenant(DOMAIN);
    });

    beforeEach(() => {
        cy.adminLogin(Cypress.env('superAdminEmail'), Cypress.env('superAdminPassword'));
    });

    function openTab(name: string) {
        cy.adminGoToTenantObjectPage(DOMAIN);
        cy.get(`#${name}_SECTION_NAV`).click();
    }

    function createGroup(name: string) {
        openTab('GROUPS');
        cy.get('#CREATE_GROUP_BTN').click();
        cy.get('#create\\.group\\.name').type(name);
        cy.get('.modal-footer').contains('button', 'Create').click();
        cy.contains('td', name).should('exist');
    }

    /** Asks to delete, checks that the question names the record, and says yes */
    function confirmDeletionOf(name: string) {
        cy.get('app-confirmation-dialog').should('contain.text', name);
        cy.get('#CONFIRMATION_YES_BTN').click();
        cy.get('app-confirmation-dialog').should('not.exist');
    }

    // cypress/support/e2e.ts hides toasts, because they cover buttons
    const expectToast = (text: string) => cy.contains('.app-toast-message', text).should('exist');

    it('lets people sign up to the tenant, and says so when nothing was changed', () => {
        cy.adminGoToTenantObjectPage(DOMAIN);
        cy.contains('app-attribute', 'Allow Sign Up').should('contain.text', 'No');
        cy.get('#UPDATE_TENANT_BTN').click();
        cy.get('#update\\.tenant\\.allowSignUp').check();
        cy.get('#UPDATE_TENANT_SAVE_BTN').click();
        cy.contains('app-attribute', 'Allow Sign Up').should('contain.text', 'Yes');
        cy.reload();
        cy.contains('app-attribute', 'Allow Sign Up').should('contain.text', 'Yes');

        cy.get('#UPDATE_TENANT_BTN').click();
        cy.get('#update\\.tenant\\.allowSignUp').should('be.checked');
        cy.get('#UPDATE_TENANT_SAVE_BTN').click();
        cy.get('ngb-modal-window').should('not.exist');
        expectToast('No changes were made to the tenant');
    });

    it('tests the webhook of an app, whether it works or fails', () => {
        cy.adminGoToTenantObjectPage(DOMAIN);
        const createApp = (name: string, alias: string, onboardingCallbackUrl: string) => {
            cy.get('#APPS_SECTION_NAV').click();
            cy.get('#ADD_APP_DIALOG_BTN').click();
            cy.get('#name').type(name);
            cy.get('#alias').type(alias);
            cy.get('#appUrl').type('http://localhost:3000');
            cy.get('#onboardingCallbackUrl').type(onboardingCallbackUrl);
            cy.get('.modal-footer').contains('button', 'Create').click();
            cy.get('ngb-modal-window').should('not.exist');
        };
        const runTest = () => cy.get('app-test-webhook-admin').contains('button', 'Run Test').click();
        const result = (call: string) => cy.contains('app-test-webhook-admin .card', call);

        cy.then(() => createApp(APP, `records-app-${suffix}`, webhooks.honest));
        cy.contains('tr', APP).find('button[aria-label="Test webhook"]').click();
        cy.get('app-test-webhook-admin').should('contain.text', APP).and('contain.text', 'No data is created');
        runTest();
        ['Onboard', 'Offboard'].forEach((call) => {
            result(call).should('contain.text', '200').and('contain.text', 'hello from the app')
                .and('contain.text', `/api/${call.toLowerCase()}/tenant`);
        });
        cy.get('app-test-webhook-admin').contains('button', 'Run Again').click();
        cy.get('app-test-webhook-admin').contains('button', 'Run Test').should('be.visible');
        cy.get('app-test-webhook-admin').contains('button', 'Close').click();
        cy.get('app-test-webhook-admin').should('not.exist');
        cy.deleteAppFromOverview(APP);

        cy.then(() => createApp(`Failing ${suffix}`, `failing-app-${suffix}`, webhooks.failing));
        cy.contains('tr', `Failing ${suffix}`).find('button[aria-label="Test webhook"]').click();
        runTest();
        ['Onboard', 'Offboard'].forEach((call) => {
            result(call).should('have.class', 'border-danger').and('contain.text', '500')
                .and('not.contain.text', 'responded successfully');
        });
        cy.get('app-test-webhook-admin').contains('button', 'Close').click();
        cy.deleteAppFromOverview(`Failing ${suffix}`);
    });

    it('creates and deletes a client on the page of the tenant', () => {
        openTab('CLIENTS');
        cy.get('#CREATE_CLIENT_BTN').click();
        cy.get('#name').type(CLIENT);
        cy.get('#alias').type(`records-client-${suffix}`);
        cy.get('.modal-footer').contains('button', 'Create').click();
        cy.get('app-secret-display-admin').contains('button', 'Close').click();
        cy.contains('tr', CLIENT).should('contain.text', 'Confidential')
            .find('button[aria-label="Delete client"]').click();
        confirmDeletionOf(CLIENT);
        cy.contains('td', CLIENT).should('not.exist');
    });

    it('deletes a group on the page of the tenant', () => {
        createGroup(`${GROUP}-short`);
        cy.contains('tr', `${GROUP}-short`).find('button[aria-label="Delete group"]').click();
        confirmDeletionOf(`${GROUP}-short`);
        cy.contains('td', `${GROUP}-short`).should('not.exist');
    });

    it('fills a group on its own page: all roles at once, and a member who is removed again', () => {
        openTab('MEMBERS');
        cy.get('#OPEN_ADD_MEMBER_DIALOG_BTN').click();
        cy.get('#add\\.member\\.name').type(MEMBER);
        cy.get('#ADD_TENANT_MEMBER_BTN').click();
        cy.contains('td', MEMBER).should('exist');
        createGroup(GROUP);
        cy.contains('td a', GROUP).click();
        cy.location('pathname').should('match', /^\/admin\/GP02\//);

        cy.contains('button', 'Assign Roles').click();
        cy.get('app-value-help').within(() => {
            cy.contains('td', 'TENANT_VIEWER').should('be.visible');
            cy.get('input[aria-label="Select all rows"]').click().should('be.checked');
            cy.contains('.modal-footer button', 'Select').click();
        });
        ['TENANT_ADMIN', 'TENANT_VIEWER'].forEach((role) => cy.contains('td', role).should('exist'));

        cy.get('#USERS_SECTION_NAV').click();
        cy.contains('button', 'Assign Users').click();
        cy.get('app-value-help').contains('td', MEMBER).click();
        cy.get('app-value-help .modal-footer').contains('button', 'Select').click();
        cy.contains('tr', MEMBER).find('button[aria-label="Remove user"]').click();
        confirmDeletionOf(MEMBER);
        cy.contains('td', MEMBER).should('not.exist');
        cy.reload();
        cy.get('#USERS_SECTION_NAV').click();
        cy.contains('No data available').should('be.visible');
    });

    it('renames and deletes a group on its own page', () => {
        openTab('GROUPS');
        cy.contains('td a', GROUP).click();
        cy.get('app-op-actions').contains('button', 'Update').click();
        cy.get('#update\\.group\\.name').should('have.value', GROUP).clear().type(`${GROUP}-renamed`);
        cy.get('.modal-footer').contains('button', 'Update').click();
        cy.get('ngb-modal-window').should('not.exist');
        cy.contains('app-op-title', `${GROUP}-renamed`).should('be.visible');
        cy.reload();
        cy.contains('app-op-title', `${GROUP}-renamed`).should('be.visible');

        cy.get('app-op-actions').contains('button', 'Delete').click();
        confirmDeletionOf(`${GROUP}-renamed`);
        cy.location('pathname').should('eq', '/admin/GP01');
        cy.get('#FILTER_FIELD_name').type(`${GROUP}{enter}`);
        cy.contains('No data available').should('be.visible');
    });
});
