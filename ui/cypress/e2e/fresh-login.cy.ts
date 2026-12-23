/**
 * An app asks for a new login (prompt=login), for example before a payment.
 *
 * The user logs in once and gets back to the app, also when they were logged in already. A
 * session from before the request is not enough.
 *
 * The app is the sample app's consent page, registered for this spec's own tenant.
 */
describe('Login requested by an app with prompt=login', () => {
    const DOMAIN = 'fresh-login-test.local';
    const EMAIL = `admin@${DOMAIN}`;
    const PASSWORD = 'admin9000';
    const APP_URL = 'http://localhost:3000/consent-app.html';
    const APP = {name: `Fresh Login App ${Date.now()}`, alias: `fresh-login-app-${Date.now()}`};
    const CLIENT_ID = `${DOMAIN}.${APP.alias}`;

    /** Opens the app like a user would and presses its login button. */
    function loginFromApp(prompt?: string) {
        cy.visit('/');
        cy.visit(APP_URL);
        cy.get('#login-btn').invoke('attr', 'data-client-id', CLIENT_ID);
        if (prompt) {
            cy.get('#login-btn').invoke('attr', 'data-prompt', prompt);
        }
        cy.get('#login-btn').click();
    }

    function fillInLogin() {
        cy.get('app-authorize[data-view="login"]').should('exist');
        cy.get('#username').type(EMAIL);
        cy.get('#password').type(PASSWORD);
        cy.get('#login-btn').click();
    }

    function expectBackInApp() {
        cy.location('host', {timeout: 15000}).should('eq', 'localhost:3000');
        cy.get('#decodedToken', {timeout: 10000}).should('contain', EMAIL.split('@')[1]);
    }

    before(() => {
        cy.login(EMAIL, PASSWORD, DOMAIN);
        cy.userOpenTenantOverview();
        cy.addAppFromOverview(APP.name, APP.alias, APP_URL, 'App of fresh-login.cy.ts', {onboardingEnabled: false});
    });

    it('takes one login, also through the consent screen', () => {
        loginFromApp('login');
        fillInLogin();
        cy.get('app-authorize[data-view="consent"]').should('exist');
        cy.contains('button', 'Approve').click();
        expectBackInApp();
    });

    it('asks a logged-in user once more, and only once', () => {
        loginFromApp();
        fillInLogin();
        expectBackInApp();

        loginFromApp('login');
        fillInLogin();
        expectBackInApp();
    });

    it('does not go on with the earlier session when prompt=login is taken out of the address', () => {
        loginFromApp();
        fillInLogin();
        expectBackInApp();

        loginFromApp('login');
        cy.get('app-authorize[data-view="login"]').should('exist');
        cy.location('search').then((search) => {
            const params = new URLSearchParams(search);
            ['view', 'csrf_token', 'prompt'].forEach(name => params.delete(name));
            params.set('session_confirmed', 'true');
            cy.visit(`/api/oauth/authorize?${params}`);
        });

        fillInLogin();
        expectBackInApp();
    });
});
