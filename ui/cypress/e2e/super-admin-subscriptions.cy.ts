/**
 * Super admin: ending the subscriptions of tenants to an app
 *
 * onboard-app-owner.local publishes two apps, and onboard-subscriber.local subscribes to both. The server of the first
 * app then stops (cypress/webhook-server-tasks.ts), which keeps the tenant admin from unsubscribing, but not the super
 * admin. The second app can't be deleted by its owner while it has a subscriber; the super admin is told who loses
 * access, and can delete it.
 */
describe('Super admin: subscriptions', () => {
    const OWNER = 'onboard-app-owner.local';
    const SUBSCRIBER = 'onboard-subscriber.local';
    const PASSWORD = 'admin9000';
    // Unique per run: a failed run leaves its apps behind, and a retry must not trip over them
    const suffix = Date.now().toString(36);
    const SILENT_APP = `Silent App ${suffix}`;
    const USED_APP = `Used App ${suffix}`;

    // cypress/support/e2e.ts hides toasts, because they cover buttons
    const expectToast = (text: string) => cy.contains('.app-toast-message', text).should('exist');

    const loginAsSuperAdmin = () =>
        cy.adminLogin(Cypress.env('superAdminEmail'), Cypress.env('superAdminPassword'));

    function openTenant(domain: string) {
        cy.login(`admin@${domain}`, PASSWORD, domain);
        cy.userOpenTenantOverview();
    }

    function openSubscriptionsAsSuperAdmin() {
        loginAsSuperAdmin();
        cy.adminGoToTenantObjectPage(SUBSCRIBER);
        cy.contains('button', 'Subscriptions').click();
    }

    before(() => {
        cy.task<{ honest: string }>('startWebhookServers', `unused-${suffix}`).then(({honest}) => {
            openTenant(OWNER);
            cy.addAppFromOverview(SILENT_APP, `silent-app-${suffix}`, 'http://localhost:3000', 'Test app', {onboardingCallbackUrl: honest});
            cy.userPublishApp(SILENT_APP);
            cy.addAppFromOverview(USED_APP, `used-app-${suffix}`, 'http://localhost:3000', 'Test app', {onboardingEnabled: false});
            cy.userPublishApp(USED_APP);
            cy.logout();
        });
        openTenant(SUBSCRIBER);
        cy.subscribeAppFromOverview(SILENT_APP);
        cy.subscribeAppFromOverview(USED_APP);
        cy.logout();
        cy.task('stopWebhookServers');
    });

    it('unsubscribes a tenant from an app that does not answer, which its own admin can not', () => {
        openTenant(SUBSCRIBER);
        cy.contains('button', 'Subscriptions').click();
        cy.contains('tr', SILENT_APP).find('button[aria-label="Unsubscribe"]').click();
        cy.get('#CONFIRMATION_YES_BTN').click();
        expectToast('Failed to unsubscribe from app');
        cy.contains('td', SILENT_APP).should('exist');
        cy.logout();

        openSubscriptionsAsSuperAdmin();
        cy.contains('tr', SILENT_APP).find('button[aria-label="Unsubscribe"]').click();
        cy.get('app-confirmation-dialog').should('contain.text', SUBSCRIBER).and('contain.text', SILENT_APP);
        cy.get('#CONFIRMATION_NO_BTN').click();
        cy.get('app-confirmation-dialog').should('not.exist');
        cy.contains('td', SILENT_APP).should('exist');

        cy.contains('tr', SILENT_APP).find('button[aria-label="Unsubscribe"]').click();
        cy.get('#CONFIRMATION_YES_BTN').click();
        expectToast('Tenant unsubscribed');
        cy.contains('td', SILENT_APP).should('not.exist');
        cy.contains('td', USED_APP).should('exist');
    });

    it('tells the owner of an app who still subscribes to it', () => {
        openTenant(OWNER);
        cy.contains('button', 'Apps').click();
        cy.contains('tr', USED_APP).find('button[data-test-id="delete"]').click();
        cy.get('#CONFIRMATION_YES_BTN').click();
        expectToast(`Cannot delete app with subscriptions. Still subscribed: ${SUBSCRIBER}`);
        cy.contains('td', USED_APP).should('exist');
    });

    it('deletes an app with its subscription, after saying who loses access', () => {
        const warning = `lose access: ${SUBSCRIBER}`;

        // On the page of the tenant. Nobody subscribes to the other app any more
        loginAsSuperAdmin();
        cy.adminGoToTenantObjectPage(OWNER);
        cy.contains('button', 'Apps').click();
        cy.contains('tr', USED_APP).find('button[aria-label="Delete app"]').click();
        cy.get('app-confirmation-dialog').should('contain.text', USED_APP).and('contain.text', warning);
        cy.get('#CONFIRMATION_NO_BTN').click();
        cy.contains('tr', SILENT_APP).find('button[aria-label="Delete app"]').click();
        cy.get('app-confirmation-dialog').should('contain.text', SILENT_APP).and('not.contain.text', 'lose access');
        cy.get('#CONFIRMATION_YES_BTN').click();
        cy.contains('td', SILENT_APP).should('not.exist');
        cy.contains('td', USED_APP).should('exist');

        // In the list of apps
        cy.goToAdminPage('AP01');
        cy.get('#FILTER_FIELD_name').type(`${USED_APP}{enter}`);
        cy.contains('tr', USED_APP).find('button[aria-label="Delete app"]').click();
        cy.get('app-confirmation-dialog').should('contain.text', USED_APP).and('contain.text', warning);
        cy.get('#CONFIRMATION_YES_BTN').click();
        expectToast('App Deleted');
        cy.contains('td', USED_APP).should('not.exist');

        cy.adminGoToTenantObjectPage(SUBSCRIBER);
        cy.contains('button', 'Subscriptions').click();
        cy.contains('td', USED_APP).should('not.exist');
    });
});
