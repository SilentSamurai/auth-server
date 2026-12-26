import {normalizeDevLink} from '../support/helpers';

/**
 * What the pages for signed-out users say, and how the user goes on from there: when a login does
 * not work, when they came from an app and take a detour, and when an address leads nowhere.
 */
describe('Login messages', () => {
    const DOMAIN = 'login-messages-test.local';
    const TENANT_NAME = 'Login Messages Test Tenant';
    const EMAIL = `admin@${DOMAIN}`;
    const PASSWORD = 'admin9000';

    function openLogin() {
        cy.visit(`/login?client_id=${DOMAIN}`);
        cy.get('#username', {timeout: 15000}).should('be.visible');
    }

    function submit(email: string, password: string) {
        cy.get('#username').clear().type(email);
        cy.get('#password').clear().type(password);
        cy.get('#login-btn').click();
    }

    function expectNoTechnicalText() {
        cy.get('app-authorize').invoke('text').should((text) => {
            expect(text).not.to.match(/Http failure|https?:\/\/|Bad Request|Forbidden|\b[45]\d\d\b/);
        });
    }

    it('says that the email or password is wrong, and waits in the password field', () => {
        openLogin();
        submit(EMAIL, 'wrong-password');

        cy.get('[data-error]').should('be.visible').and('contain.text', 'Invalid email or password');
        expectNoTechnicalText();
        cy.focused().should('have.id', 'password');

        // The same page takes the right password
        cy.get('#password').clear().type(PASSWORD);
        cy.get('#login-btn').click();
        cy.location('pathname', {timeout: 15000}).should('eq', '/home');
    });

    it('says the same for an address without an account', () => {
        openLogin();
        submit(`nobody-${Date.now()}@${DOMAIN}`, 'wrong-password');

        cy.get('[data-error]').should('be.visible').and('contain.text', 'Invalid email or password');
        expectNoTechnicalText();
    });

    it('says when the sign-in has timed out, and starts over', () => {
        openLogin();
        // The browser drops the cookie of the sign-in by itself after 15 minutes
        cy.clearCookies();
        submit(EMAIL, PASSWORD);

        cy.get('app-authorize[data-view="error"]').should('exist');
        cy.contains('timed out').should('be.visible');
        expectNoTechnicalText();
        cy.contains('button', 'Start Over').click();

        cy.get('app-authorize[data-view="login"]', {timeout: 15000}).should('exist');
        submit(EMAIL, PASSWORD);
        cy.location('pathname', {timeout: 15000}).should('eq', '/home');
    });

    it('suggests the client of the last login after signing out', () => {
        cy.login(EMAIL, PASSWORD, DOMAIN);
        cy.logout();

        cy.get('[data-client-name]').should('contain.text', TENANT_NAME).and('contain.text', DOMAIN);
        cy.get('#client_id').should('not.exist');
        cy.contains('button', 'Use another client ID').should('be.visible');
        cy.get('#login-again-btn').click();
        cy.get('app-authorize[data-view="login"]', {timeout: 15000}).should('exist');
        cy.get('[data-client-name]').should('contain.text', TENANT_NAME);
    });

    describe('for a user who comes from an app', () => {
        const APP_URL = 'http://localhost:3000/consent-app.html';
        const ts = Date.now();
        const APP = {name: `Detour App ${ts}`, alias: `detour-app-${ts}`};
        const CLIENT_ID = `${DOMAIN}.${APP.alias}`;

        before(() => {
            cy.login(EMAIL, PASSWORD, DOMAIN);
            cy.userOpenTenantOverview();
            cy.addAppFromOverview(APP.name, APP.alias, APP_URL, 'App of login-messages.cy.ts', {onboardingEnabled: false});
        });

        /** Opens the app like a user would, without a login so far, and presses its login button. */
        function loginFromApp(prompt?: string) {
            cy.clearCookies();
            cy.visit('/');
            cy.visit(APP_URL);
            cy.get('#login-btn').invoke('attr', 'data-client-id', CLIENT_ID);
            if (prompt) {
                cy.get('#login-btn').invoke('attr', 'data-prompt', prompt);
            }
            cy.get('#login-btn').click();
            expectLoginOfApp();
        }

        function expectLoginOfApp() {
            cy.get('app-authorize[data-view="login"]', {timeout: 15000}).should('exist');
            // The ID goes with the name, because another app may have the same name
            cy.get('[data-client-name]').should('contain.text', APP.name).and('contain.text', CLIENT_ID);
        }

        /** The first login of a user to the app */
        function approve() {
            cy.get('app-authorize[data-view="consent"]').should('exist');
            cy.contains(`${APP.name} is requesting access`).should('be.visible');
            cy.get('[data-client-id]').should('contain.text', CLIENT_ID);
            cy.contains('button', 'Approve').click();
        }

        function expectBackInApp() {
            cy.location('host', {timeout: 15000}).should('eq', 'localhost:3000');
            cy.get('#decodedToken', {timeout: 10000}).should('contain', DOMAIN);
        }

        it('leads from forgot password back to the login of the app', () => {
            loginFromApp();
            cy.get('#forgot-password-link').click();

            cy.location('pathname').should('eq', '/forgot-password');
            cy.get('#email').type(EMAIL);
            cy.contains('button', 'Send Reset Instructions').click();
            cy.contains('Check Your Email').should('be.visible');
            cy.contains('a', 'Back to Login').click();

            expectLoginOfApp();
            submit(EMAIL, PASSWORD);
            approve();
            expectBackInApp();
        });

        it('leads from sign-up back to the login of the app', () => {
            const email = `detour-${ts}@mail.com`;
            loginFromApp();
            cy.get('#signup-link').click();

            cy.location('pathname').should('eq', '/signup');
            cy.get('[data-client-name]').should('contain.text', APP.name);
            cy.get('#name').type('Detour User');
            cy.get('#email').type(email);
            cy.get('#password').type('detourPass1');
            cy.get('form').contains('button', 'Sign Up').click();
            cy.contains('.alert-success', 'Sign up successful!').should('be.visible');

            cy.get('app-signup app-centered-card').contains('a', 'Login').click();
            expectLoginOfApp();

            // The user opens the link from the email, then comes back to the login that was left open.
            // Cypress has one tab, so this is a visit and the browser's Back.
            cy.request({
                url: 'http://127.0.0.1:8899/__test__/emails/latest',
                qs: {to: email, subject: 'Thank you for signing up', timeoutMs: 15000},
            }).then(({body}) => {
                const link = body.links.find((l: string) => l.includes('/verify-email/')).replace(/[\])>]+$/, '');
                cy.visit(normalizeDevLink(link));
            });
            cy.location('pathname').should('eq', '/login');
            cy.get('[data-notice]').should('be.visible')
                .and('contain.text', 'Email Verified')
                .and('contain.text', 'Your email address is confirmed. You can log in now.');
            cy.get('[data-client-name]').should('contain.text', APP.name).and('contain.text', CLIENT_ID);
            cy.get('[data-login-in-app]').should('contain.text', `Go back to ${APP.name} and log in there.`);

            cy.go('back');
            expectLoginOfApp();
            submit(email, 'detourPass1');
            approve();
            expectBackInApp();
        });

        it('leads back to the app with the Login button of the navigation bar too', () => {
            loginFromApp();
            cy.get('#signup-link').click();
            cy.location('pathname').should('eq', '/signup');
            cy.contains('nav a', 'Login').click();

            expectLoginOfApp();
        });

        it('sends the user to the app when only the app can start the login', () => {
            cy.visit(`/login?verified=true&client_id=${CLIENT_ID}`);

            cy.contains('Email Verified').should('be.visible');
            cy.contains(`Go back to ${APP.name} and log in there`).should('be.visible');
            cy.contains('a', `Open ${APP.name}`).should('have.attr', 'href', APP_URL);
            cy.get('#client_id').should('not.exist');
        });

        it('starts over when the login has ended before the user approves', () => {
            loginFromApp('consent');
            submit(EMAIL, PASSWORD);
            cy.get('app-authorize[data-view="consent"]', {timeout: 15000}).should('exist');
            cy.contains('button', 'Approve').should('be.enabled');

            cy.clearCookies();
            cy.contains('button', 'Approve').click();

            cy.get('app-authorize[data-view="error"]').should('exist');
            cy.contains('Session Expired').should('not.exist');
            cy.contains('button', 'Start Over').click();
            expectLoginOfApp();
        });
    });

    describe('on the sign-up page', () => {
        it('gives one neutral message for an address that has an account', () => {
            cy.visit(`/signup?client_id=${DOMAIN}`);
            cy.get('[data-client-name]').should('contain.text', TENANT_NAME);
            cy.contains('8 to 20 characters, starting with a letter').should('be.visible');
            cy.get('#name').type('Someone Else');
            cy.get('#email').type(EMAIL);
            cy.get('#password').type('notThePassword');
            cy.get('form').contains('button', 'Sign Up').click();

            cy.get('.alert-warning').should('be.visible')
                .and('contain.text', 'These details can’t be used to sign up')
                .and('not.contain.text', 'credentials');
            cy.contains('Session Expired').should('not.exist');
            cy.location('pathname').should('eq', '/signup');
            cy.get('#email').should('have.value', EMAIL);
        });

        it('says how to get there with an app, when it was opened without one', () => {
            cy.visit('/signup');

            cy.contains('Open the app you want to use').should('be.visible');
            cy.get('form').should('not.exist');
            cy.get('app-centered-card').contains('a', 'Register Domain').click();
            cy.location('pathname').should('eq', '/register');
        });
    });

    describe('for an address that leads nowhere', () => {
        it('lets the user correct a mistyped client ID', () => {
            cy.visit('/login');
            cy.get('#client_id').type('login-messages-tset.local');
            cy.get('#continue-btn').click();

            cy.get('app-authorize[data-view="error"]', {timeout: 15000}).should('exist');
            cy.contains('Unknown client_id').should('be.visible');

            // The browser's Back button and the button on the page both lead to a form that works
            cy.go('back');
            cy.get('#client_id').should('be.visible').clear().type('still-wrong.local');
            cy.get('#continue-btn').click();
            cy.contains('a', 'Go to the login page', {timeout: 15000}).click();
            cy.location('pathname').should('eq', '/login');
            cy.get('#client_id').should('be.visible').clear().type(DOMAIN);
            cy.get('#continue-btn').click();
            cy.get('app-authorize[data-view="login"]', {timeout: 15000}).should('exist');
        });

        it('says that a client ID in the address is unknown', () => {
            cy.visit('/login?client_id=login-messages-tset.local');

            cy.get('[data-notice]').should('contain.text', 'Client ID not found');
            cy.get('#client_id').should('have.value', 'login-messages-tset.local');
        });

        it('leads on from a page that does not exist', () => {
            cy.visit('/no-such-page');

            cy.contains('h1', 'Page not found').should('be.visible');
            cy.title().should('contain', 'Error');
            cy.get('main').contains('a', 'Log in').click();
            cy.location('pathname').should('eq', '/login');
        });

        it('leads on from a page the user may not open', () => {
            cy.login(EMAIL, PASSWORD, DOMAIN);
            cy.visit('/admin/TN01');

            cy.contains('h1', 'You don’t have access to this page').should('be.visible');
            cy.contains('a', 'Go to the home page').click();
            cy.location('pathname').should('eq', '/home');
        });
    });
});
