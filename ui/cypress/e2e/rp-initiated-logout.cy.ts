/**
 * RP-Initiated Logout (OpenID Connect RP-Initiated Logout 1.0)
 *
 * An external app (localhost:3000) signs the user out of the auth server and gets the user back, at an address it
 * registered and with the `state` it sent. Any other address is not followed.
 *
 * Setup: creates an app in the sign-out-test.local tenant. Cleanup: deletes it.
 */
describe('RP-Initiated Logout', () => {
    const DOMAIN = 'sign-out-test.local';
    const EMAIL = `admin@${DOMAIN}`;
    const PASSWORD = 'admin9000';
    // Unique per run: a failed run leaves its app behind, and a retry must not trip over it
    const ts = Date.now().toString(36);
    const APP = {
        name: `Sign Out Test App ${ts}`,
        alias: `sign-out-test-app-${ts}`,
        url: 'http://localhost:3000/app-owned-roles.html',
        description: 'Test application for RP-initiated logout',
    };
    const CLIENT_ID = `${DOMAIN}.${APP.alias}`;
    const END_SESSION_ENDPOINT = 'http://localhost:9001/api/oauth/logout';

    let idToken: string;

    /** Opens the app like a user would and signs in on the auth server. */
    function loginFromApp() {
        cy.intercept('POST', '**/api/oauth/token').as('token');
        cy.visit(`${APP.url}?client_id=${CLIENT_ID}`);
        cy.get('#login-btn').click();

        cy.get('app-authorize[data-view="login"]').should('exist');
        cy.get('#username').type(EMAIL);
        cy.get('#password').type(PASSWORD);
        cy.get('#login-btn').click();

        cy.url({timeout: 15000}).should('not.include', 'view=login');
        cy.url().then((url) => {
            if (url.includes('view=consent')) { // the first time only
                cy.contains('button', 'Approve').click();
            }
        });
        cy.get('#login-btn', {timeout: 15000}).should('contain', 'Logout');
        cy.wait('@token').then(({response}) => {
            idToken = response!.body.id_token;
            expect(idToken, 'ID token of the app').to.be.a('string');
        });
    }

    /** The app sends the browser to the end_session_endpoint. */
    function logoutFromApp(params: Record<string, string>) {
        cy.window().then((win) => {
            win.location.href = `${END_SESSION_ENDPOINT}?${new URLSearchParams(params)}`;
        });
    }

    function expectBackAtApp(state: string) {
        cy.url({timeout: 15000}).should('eq', `${APP.url}?state=${state}`);
    }

    /** The app asks for a sign-in: the login form means that no session is left. */
    function expectSession(view: 'login' | 'session-confirm') {
        cy.visit(`${APP.url}?client_id=${CLIENT_ID}`);
        cy.get('#login-btn').click();
        cy.get(`app-authorize[data-view="${view}"]`, {timeout: 10000}).should('exist');
    }

    beforeEach(() => {
        cy.clearAllCookies();
        cy.clearAllSessionStorage();
        cy.visit('/');
    });

    it('should setup the app', () => {
        cy.login(EMAIL, PASSWORD, DOMAIN);
        cy.userOpenTenantOverview();
        cy.addAppFromOverview(APP.name, APP.alias, APP.url, APP.description, {onboardingEnabled: false});
        cy.logout();
    });

    it('should sign out and return to the app with its state', () => {
        loginFromApp();

        cy.then(() => logoutFromApp({
            id_token_hint: idToken,
            post_logout_redirect_uri: APP.url,
            state: 'from-the-app',
        }));

        expectBackAtApp('from-the-app');
        expectSession('login');
    });

    it('should ask the user if the app sends no ID token', () => {
        loginFromApp();

        logoutFromApp({client_id: CLIENT_ID, post_logout_redirect_uri: APP.url, state: 'asked-first'});

        cy.contains('Do you want to sign out?').should('be.visible');
        cy.get('#SIGN_OUT_BTN').click();
        expectBackAtApp('asked-first');
        expectSession('login');
    });

    it('should not follow an address that the app did not register', () => {
        loginFromApp();

        cy.then(() => logoutFromApp({
            id_token_hint: idToken,
            post_logout_redirect_uri: 'http://localhost:3000/consent-app.html',
        }));

        cy.contains('You have not been signed out').should('be.visible');
        cy.url().should('include', '/logout?error=');
        expectSession('session-confirm');

        // The user can still sign out, without going back to the app
        cy.visit('/logout?error=invalid_request');
        cy.get('#SIGN_OUT_ANYWAY_BTN').click();
        cy.get('#SIGN_OUT_BTN').click();
        cy.contains('You have been logged out').should('be.visible');
        cy.url().should('include', 'localhost:4200/logout');
        expectSession('login');
    });

    it('should return to the app from a link to the logout page with a registered address', () => {
        cy.login(EMAIL, PASSWORD, DOMAIN);

        cy.visit(`/logout?${new URLSearchParams({
            client_id: CLIENT_ID, post_logout_redirect_uri: APP.url, state: 'direct',
        })}`);
        cy.get('#SIGN_OUT_BTN').click();

        expectBackAtApp('direct');
    });

    [
        'http://localhost:3000/consent-app.html',
        'javascript:document.body.setAttribute("data-script-ran","yes")',
    ].forEach((address) => {
        it(`should stay on the logout page for a link with an unregistered ${address.split(':')[0]} address`, () => {
            cy.login(EMAIL, PASSWORD, DOMAIN);

            cy.visit(`/logout?${new URLSearchParams({post_logout_redirect_uri: address})}`);
            cy.contains('You have not been signed out').should('be.visible');

            cy.visit(`/logout?${new URLSearchParams({client_id: CLIENT_ID, post_logout_redirect_uri: address})}`);
            cy.contains('You have not been signed out').should('be.visible');

            // Made to look like a link from the auth server
            cy.visit(`/logout?${new URLSearchParams({
                csrf_token: 'f'.repeat(64), confirmed: 'true', client_id: CLIENT_ID, post_logout_redirect_uri: address,
            })}`);
            cy.contains('You are still signed in').should('be.visible');

            cy.url().should('include', 'localhost:4200/logout');
            cy.get('body').should('not.have.attr', 'data-script-ran');
        });
    });

    it('should cleanup the app', () => {
        cy.login(EMAIL, PASSWORD, DOMAIN);
        cy.userOpenTenantOverview();
        cy.deleteAppFromOverview(APP.name);
        cy.logout();
    });
});
