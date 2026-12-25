/**
 * Ambiguous Tenant Flow Tests
 *
 * When a user belongs to multiple tenants and logs in via an external app's
 * /authorize endpoint, the server returns requires_tenant_selection=true.
 * The UI shows the tenant selection, where the user picks a tenant. The flow then
 * completes: the app exchanges its authorization code for a token of that tenant.
 * A user who comes back with a live session picks a tenant without logging in again.
 *
 * A flow counts as complete only when the app's page shows "Logged In" and a token for the
 * right tenant. The redirect back to the app alone proves nothing: the app may still fail to
 * exchange its code.
 *
 * Setup: creates a test app on Mordor, subscribes Gondor and Rohan to it,
 * and adds the ambiguous user to both Gondor and Rohan. Later Rohan moves to a second app of Mordor.
 * Cleanup: unsubscribes and removes the apps afterward.
 */
describe('Ambiguous Tenant Flow', () => {
    const AMBIGUOUS_USER = {
        email: "gandalf@mail.com",
        password: "gandalf9000"
    };
    // Member of Gondor only
    const SINGLE_TENANT_USER = {
        email: "admin@gondor.local",
        password: "admin9000"
    };
    const TENANTS = {
        mordor: {
            name: "Mordor Tenant",
            domain: "mordor.local"
        },
        gondor: {
            name: "Gondor Tenant",
            domain: "gondor.local"
        },
        rohan: {
            name: "Rohan Tenant",
            domain: "rohan.local"
        }
    };
    // Unique per run: a failed run leaves its apps behind, and a retry must not trip over them
    const ts = Date.now().toString(36);
    const TEST_APP = {
        name: `Ambiguous Tenant Test App ${ts}`,
        alias: `ambiguous-tenant-test-app-${ts}`,
        url: "http://localhost:3000/ambiguous-tenant-app.html",
        description: "Test application for ambiguous tenant flow"
    };
    const SIBLING_APP = {
        name: `Second App of Mordor ${ts}`,
        alias: `second-app-of-mordor-${ts}`,
        url: "http://localhost:3000/",
        description: "Another app of the same owner"
    };

    /** The app's page, told which client it is: the client ID of an app is its owner's domain and its alias */
    const APP_PAGE = `${TEST_APP.url}?client_id=${TENANTS.mordor.domain}.${TEST_APP.alias}`;

    /** Opens the app like a user would and signs in on the auth server's login page. */
    function loginFromApp(user: { email: string; password: string }) {
        // First a page of the UI: a test that starts at another origin makes Cypress load this
        // file again, and the names above would no longer be those of the apps set up before
        cy.visit("/login");
        cy.visit(APP_PAGE);

        // The app starts the OAuth flow with PKCE via OIDC discovery
        cy.get('#login-btn').contains('Login').click();

        cy.get('app-authorize[data-view="login"]').should('exist');
        cy.get('#username').type(user.email);
        cy.get('#password').type(user.password);
        cy.get('#login-btn').click();
    }

    function pickTenant(domain: string) {
        cy.get('app-authorize[data-view="tenant-selection"]').should('exist');
        cy.get('button').contains(domain).click();
    }

    /** The top bar names the account of the live session and does not offer to log in */
    function expectAccountInTopBar(email: string) {
        cy.contains('app-open-navbar nav', `Signed in as ${email}`).should('be.visible')
            .contains('a', 'Login').should('not.exist');
    }

    function approveConsent() {
        cy.get('app-authorize[data-view="consent"]').should('exist');
        cy.get('button').contains('Approve').click();
    }

    /**
     * The app exchanged its code and shows a token for the given tenant. End every flow with
     * this, not with a check of the URL: when a test ends while the app's page is still loading,
     * Cypress 14.3.2 sometimes runs the next test as an empty one that passes in ~20 ms.
     */
    function expectLoggedInToApp(tenantDomain: string) {
        cy.get('#login-btn', {timeout: 10000}).should('have.text', 'Logged In');
        cy.url().should('include', 'ambiguous-tenant-app.html');
        cy.get('#decodedToken').should(($token) => {
            const {payload} = JSON.parse($token.text());
            expect(payload.tenant.domain, 'tenant').to.equal(TENANTS.mordor.domain);
            expect(payload.userTenant.domain, 'userTenant').to.equal(tenantDomain);
        });
    }

    // Setup: log in to Mordor, create a test app, and publish it
    it('should setup Mordor tenant', () => {
        cy.login(`admin@${TENANTS.mordor.domain}`, "admin9000", TENANTS.mordor.domain);
        cy.userOpenTenantOverview();
        cy.addAppFromOverview(TEST_APP.name, TEST_APP.alias, TEST_APP.url, TEST_APP.description, {onboardingEnabled: false});
        cy.userPublishApp(TEST_APP.name);
        cy.logout();
    });

    // Setup: log in to Gondor, subscribe to the test app, add the ambiguous user as a member
    it('should setup Gondor tenant', () => {
        cy.login(`admin@${TENANTS.gondor.domain}`, "admin9000", TENANTS.gondor.domain);
        cy.userOpenTenantOverview();
        cy.subscribeAppFromOverview(TEST_APP.name);
        cy.userAddMemberToTenant(AMBIGUOUS_USER.email);
        cy.logout();
    });

    // Setup: log in to Rohan, subscribe to the test app, add the ambiguous user as a member
    it('should setup Rohan tenant', () => {
        cy.login(`admin@${TENANTS.rohan.domain}`, "admin9000", TENANTS.rohan.domain);
        cy.userOpenTenantOverview();
        cy.subscribeAppFromOverview(TEST_APP.name);
        cy.userAddMemberToTenant(AMBIGUOUS_USER.email);
        cy.logout();
    });

    // First login to the app: tenant selection, then consent
    it('should log in to the tenant the user picks', () => {
        cy.intercept('POST', '**/api/oauth/login*').as('login');
        loginFromApp(AMBIGUOUS_USER);

        // The server does not sign the user in yet, it asks for the tenant
        cy.wait('@login').should(({response}) => {
            expect(response, 'response').to.exist;
            expect(response!.statusCode).to.be.oneOf([201, 200]);
            expect(response!.body.requires_tenant_selection).to.be.true;
            expect(response!.body.tenants.map((tenant: { domain: string }) => tenant.domain))
                .to.have.members([TENANTS.gondor.domain, TENANTS.rohan.domain]);
        });

        cy.intercept('POST', '**/api/oauth/login*').as('loginWithHint');
        pickTenant(TENANTS.gondor.domain);

        cy.wait('@loginWithHint').should(({request, response}) => {
            expect(response, 'response').to.exist;
            expect(response!.statusCode).to.be.oneOf([201, 200]);
            expect(response!.body).to.have.property('success', true);
            expect(request.body).to.have.property('subscriber_tenant_hint', TENANTS.gondor.domain);
        });

        approveConsent();
        expectLoggedInToApp(TENANTS.gondor.domain);
    });

    // Later login with the other tenant. The user approved the app in the test above, so the
    // flow goes from the tenant selection straight back to the app, without the consent screen.
    it('should log in to the other tenant on a later login without consent', () => {
        loginFromApp(AMBIGUOUS_USER);
        pickTenant(TENANTS.rohan.domain);
        expectLoggedInToApp(TENANTS.rohan.domain);
    });

    // The consent screen follows the login directly: nothing to select
    it('should not ask a user of a single subscriber tenant', () => {
        cy.intercept('POST', '**/api/oauth/login*').as('login');
        loginFromApp(SINGLE_TENANT_USER);

        cy.wait('@login').its('response.body').should('deep.equal', {success: true});

        approveConsent();
        expectLoggedInToApp(TENANTS.gondor.domain);
    });

    // The user has a session, so the login page, which asks for the tenant, never comes up
    it('should ask for the tenant again when the user returns with a live session', () => {
        loginFromApp(AMBIGUOUS_USER);
        pickTenant(TENANTS.gondor.domain);
        expectLoggedInToApp(TENANTS.gondor.domain);

        cy.visit(APP_PAGE);
        cy.get('#login-btn').contains('Login').click();
        cy.get('app-authorize[data-view="session-confirm"]').should('exist');
        expectAccountInTopBar(AMBIGUOUS_USER.email);
        cy.get('button').contains('Continue').click();

        cy.get('app-authorize[data-view="tenant-selection"]').should('exist');
        expectAccountInTopBar(AMBIGUOUS_USER.email);
        pickTenant(TENANTS.rohan.domain);
        expectLoggedInToApp(TENANTS.rohan.domain);
    });

    // Setup: move Rohan to another app of Mordor
    it('should setup a second app of the same owner', () => {
        cy.login(`admin@${TENANTS.mordor.domain}`, "admin9000", TENANTS.mordor.domain);
        cy.userOpenTenantOverview();
        cy.addAppFromOverview(SIBLING_APP.name, SIBLING_APP.alias, SIBLING_APP.url, SIBLING_APP.description, {onboardingEnabled: false});
        cy.userPublishApp(SIBLING_APP.name);
        cy.logout();

        cy.login(`admin@${TENANTS.rohan.domain}`, "admin9000", TENANTS.rohan.domain);
        cy.userOpenTenantOverview();
        cy.unsubscribeFromApp(TEST_APP.name);
        cy.subscribeAppFromOverview(SIBLING_APP.name);
        cy.logout();
    });

    // Only Gondor is subscribed to the app the user logs in to: nothing to select
    it('should ignore a tenant that is subscribed to another app of the same owner', () => {
        loginFromApp(AMBIGUOUS_USER);
        expectLoggedInToApp(TENANTS.gondor.domain);
    });

    // Cleanup: unsubscribe Gondor from the test app
    it('should cleanup Gondor tenant', () => {
        cy.login(`admin@${TENANTS.gondor.domain}`, "admin9000", TENANTS.gondor.domain);
        cy.userOpenTenantOverview();
        cy.unsubscribeFromApp(TEST_APP.name);
        cy.logout();
    });

    // Cleanup: unsubscribe Rohan from the second app
    it('should cleanup Rohan tenant', () => {
        cy.login(`admin@${TENANTS.rohan.domain}`, "admin9000", TENANTS.rohan.domain);
        cy.userOpenTenantOverview();
        cy.unsubscribeFromApp(SIBLING_APP.name);
        cy.logout();
    });

    // Cleanup: delete the apps from Mordor
    it('should cleanup test apps', () => {
        cy.login(`admin@${TENANTS.mordor.domain}`, "admin9000", TENANTS.mordor.domain);
        cy.userOpenTenantOverview();
        cy.deleteAppFromOverview(TEST_APP.name);
        cy.deleteAppFromOverview(SIBLING_APP.name);
        cy.logout();
    });
});
