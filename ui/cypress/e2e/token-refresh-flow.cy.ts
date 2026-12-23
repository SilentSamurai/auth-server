/**
 * Token Refresh Flow Tests
 *
 * A user logs in to an external app through a tenant that subscribes to the app. When the app
 * refreshes its token, the new token must still be for that tenant, with the user's roles there,
 * and it must still name the client of the app.
 *
 * Setup: creates a test app on Isengard and subscribes Erebor to it. The user is the admin of
 * Erebor and not a member of Isengard.
 * Cleanup: unsubscribes and removes the test app afterward.
 */
describe('Token Refresh Flow', () => {
    const PASSWORD = 'admin9000';
    const OWNER_DOMAIN = 'isengard.local';
    const SUBSCRIBER_DOMAIN = 'erebor.local';
    // Unique per run: a failed run leaves its app behind, and a retry must not trip over it
    const ts = Date.now().toString(36);
    const TEST_APP = {
        name: `Token Refresh Test App ${ts}`,
        alias: `token-refresh-test-app-${ts}`,
        url: 'http://localhost:3000/app-owned-roles.html',
        description: 'Test application for the token refresh flow'
    };
    const APP_CLIENT_ID = `${OWNER_DOMAIN}.${TEST_APP.alias}`;

    /** Opens the app like a user would, signs in on the auth server and approves the app. */
    function loginFromApp(email: string) {
        // First a page of the UI: a test that starts at another origin makes Cypress load this
        // file again, and the names above would no longer be those of the apps set up before
        cy.visit('/login');
        cy.visit(`${TEST_APP.url}?client_id=${APP_CLIENT_ID}`);
        cy.get('#login-btn').click();

        cy.get('app-authorize[data-view="login"]').should('exist');
        cy.get('#username').type(email);
        cy.get('#password').type(PASSWORD);
        cy.get('#login-btn').click();

        cy.get('app-authorize[data-view="consent"]').should('exist');
        cy.contains('button', 'Approve').click();

        cy.get('#login-btn', {timeout: 10000}).should('contain', 'Logout');
    }

    /** The app shows an access token of the given grant, for the subscriber tenant and its roles. */
    function expectTokenOfSubscriber(grantType: string) {
        cy.get('#decodedToken', {timeout: 10000}).should(($token) => {
            expect($token.text(), 'text shown by the app').to.contain('"payload"');
            const {payload} = JSON.parse($token.text());
            expect(payload.grant_type, 'grant_type').to.equal(grantType);
            expect(payload.tenant.domain, 'tenant').to.equal(OWNER_DOMAIN);
            expect(payload.userTenant?.domain, 'userTenant').to.equal(SUBSCRIBER_DOMAIN);
            expect(payload.roles, 'roles').to.deep.equal(['TENANT_ADMIN']);
        });
    }

    // Setup: the owner creates and publishes the test app
    it('should setup the app', () => {
        cy.login(`admin@${OWNER_DOMAIN}`, PASSWORD, OWNER_DOMAIN);
        cy.userOpenTenantOverview();
        cy.addAppFromOverview(TEST_APP.name, TEST_APP.alias, TEST_APP.url, TEST_APP.description, {onboardingEnabled: false});
        cy.userPublishApp(TEST_APP.name);
        cy.logout();
    });

    // Setup: the other tenant subscribes to the test app
    it('should setup the subscription', () => {
        cy.login(`admin@${SUBSCRIBER_DOMAIN}`, PASSWORD, SUBSCRIBER_DOMAIN);
        cy.userOpenTenantOverview();
        cy.subscribeAppFromOverview(TEST_APP.name);
        cy.logout();
    });

    // Core test: log in from the app, then refresh its token twice (each refresh token works once)
    it('should keep the tenant of the login when the app refreshes its token', () => {
        loginFromApp(`admin@${SUBSCRIBER_DOMAIN}`);
        expectTokenOfSubscriber('authorization_code');

        cy.contains('button', 'Refresh token').click();
        expectTokenOfSubscriber('refresh_token');

        cy.get('#decodedToken').invoke('text').then((firstToken) => {
            cy.contains('button', 'Refresh token').click();
            cy.get('#decodedToken').should('not.have.text', firstToken);
            expectTokenOfSubscriber('refresh_token');
        });
    });

    // Core test: the app has its own client, which is not the default client of its tenant.
    // The refreshed token must still name the app's client.
    it('should keep the client of the login when the app refreshes its token', () => {
        loginFromApp(`admin@${OWNER_DOMAIN}`);

        cy.get('#decodedToken', {timeout: 10000}).should('contain', '"authorization_code"').then(($token) => {
            const loginClientId = JSON.parse($token.text()).payload.client_id;

            cy.contains('button', 'Refresh token').click();
            cy.get('#decodedToken').should('contain', '"refresh_token"').should(($refreshed) => {
                expect(JSON.parse($refreshed.text()).payload.client_id, 'client_id').to.equal(loginClientId);
            });
        });
    });

    // Cleanup: unsubscribe from the test app
    it('should cleanup the subscription', () => {
        cy.login(`admin@${SUBSCRIBER_DOMAIN}`, PASSWORD, SUBSCRIBER_DOMAIN);
        cy.userOpenTenantOverview();
        cy.unsubscribeFromApp(TEST_APP.name);
        cy.logout();
    });

    // Cleanup: delete the test app
    it('should cleanup the app', () => {
        cy.login(`admin@${OWNER_DOMAIN}`, PASSWORD, OWNER_DOMAIN);
        cy.userOpenTenantOverview();
        cy.deleteAppFromOverview(TEST_APP.name);
        cy.logout();
    });
});
