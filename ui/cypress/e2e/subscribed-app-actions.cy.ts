/**
 * What an admin can do with an app that another tenant subscribes to: open it (subscriber and super admin), and delete it
 * only once nobody subscribes to it any more.
 *
 * Setup: client-access-a-test.local publishes an app and client-access-b-test.local subscribes to it.
 */
describe('Subscribed App', () => {
    const OWNER = 'client-access-a-test.local';
    const SUBSCRIBER = 'client-access-b-test.local';
    const PASSWORD = 'admin9000';
    // Unique per run: a failed run leaves its app behind, and a retry must not trip over it
    const ts = Date.now().toString(36);
    const APP_NAME = `Subscribed App Test ${ts}`;
    const APP_URL = 'http://localhost:3000/';

    /** Follows a click on View App: the test browser cannot switch to the new tab. */
    function expectViewAppOpens() {
        cy.window().then((win) => cy.stub(win, 'open').as('open'));
        cy.userOpenSubscribedApp(APP_NAME);
        // noopener: the app gets no access to the page of the auth server
        cy.get('@open').should('have.been.calledOnceWithExactly', APP_URL, '_blank', 'noopener');
    }

    function tryToDelete() {
        cy.contains('button', 'Apps').click();
        cy.contains('td', APP_NAME).parent().find('button[data-test-id="delete"]').click();
        cy.get('#CONFIRMATION_YES_BTN').click();
    }

    beforeEach(() => {
        cy.visit('/');
    });

    it('should setup the app and the subscription', () => {
        cy.login(`admin@${OWNER}`, PASSWORD, OWNER);
        cy.userOpenTenantOverview();
        cy.addAppFromOverview(APP_NAME, `subscribed-app-test-${ts}`, APP_URL, 'Test app', {onboardingEnabled: false});
        cy.userPublishApp(APP_NAME);
        cy.logout();

        cy.login(`admin@${SUBSCRIBER}`, PASSWORD, SUBSCRIBER);
        cy.userOpenTenantOverview();
        cy.subscribeAppFromOverview(APP_NAME);
        cy.logout();
    });

    it('should open for the subscriber', () => {
        cy.login(`admin@${SUBSCRIBER}`, PASSWORD, SUBSCRIBER);
        cy.userOpenTenantOverview();
        expectViewAppOpens();
    });

    it('should open for the super admin', () => {
        cy.adminLogin(Cypress.env('superAdminEmail'), Cypress.env('superAdminPassword'));
        cy.adminGoToTenantObjectPage(SUBSCRIBER);
        expectViewAppOpens();
    });

    it('should not be deleted while it has a subscriber, and the message says why', () => {
        cy.login(`admin@${OWNER}`, PASSWORD, OWNER);
        cy.userOpenTenantOverview();
        // cypress/support/e2e.ts hides every toast on each page load
        cy.get('#cypress-toast-hide').invoke('remove');
        tryToDelete();
        cy.contains('.app-toast-message', 'Cannot delete app with subscriptions').should('be.visible');
        cy.contains('td', APP_NAME).should('exist');
        cy.logout();

        cy.login(`admin@${SUBSCRIBER}`, PASSWORD, SUBSCRIBER);
        cy.userOpenTenantOverview();
        cy.unsubscribeFromApp(APP_NAME);
        cy.logout();

        cy.login(`admin@${OWNER}`, PASSWORD, OWNER);
        cy.userOpenTenantOverview();
        cy.deleteAppFromOverview(APP_NAME);
    });
});
