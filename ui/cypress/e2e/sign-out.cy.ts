/**
 * Signing out, from the menu and on the /logout page.
 *
 * "Signed out" is checked the way the user would notice it: the auth server asks for the password again. With a session
 * that is still alive it would ask to continue as the same user instead.
 */
describe('Sign Out', () => {
    const DOMAIN = 'sign-out-test.local';
    const EMAIL = `admin@${DOMAIN}`;
    const PASSWORD = 'admin9000';

    /** Starts a sign-in like an application would. The browser gets the cookie of a sign-in in progress. */
    function startSignIn() {
        cy.visit(`/api/oauth/authorize?${new URLSearchParams({
            client_id: DOMAIN,
            redirect_uri: 'http://localhost:4200/oauth/callback',
            response_type: 'code',
            scope: 'openid profile email',
            state: 'sign-out-test',
            code_challenge: 'dp6NlaokagLZTUjEL7cYPlMchcQdWzRW3bkAEXEti9c',
            code_challenge_method: 'S256',
        })}`);
    }

    function expectSignedOut() {
        startSignIn();
        cy.get('app-authorize[data-view="login"]').should('exist');
    }

    function expectStillSignedIn() {
        startSignIn();
        cy.get('app-authorize[data-view="session-confirm"]').should('contain', EMAIL);
    }

    function clickSignOutInMenu() {
        cy.get('#dropdownUser1').click();
        cy.contains('button.dropdown-item', 'Sign Out').click();
    }

    function storedToken(): Cypress.Chainable<string | null> {
        return cy.window().then<string | null>((win) => cy.wrap(win.sessionStorage.getItem('auth-token'), {log: false}));
    }

    /** cypress/support/e2e.ts hides every toast on each page load */
    function showToasts() {
        cy.get('#cypress-toast-hide').invoke('remove');
    }

    beforeEach(() => {
        cy.visit('/');
        cy.login(EMAIL, PASSWORD, DOMAIN);
    });

    it('should end the session although a sign-in was started and left', () => {
        startSignIn();
        cy.get('app-authorize[data-view="session-confirm"]').should('exist');
        cy.getCookie('flow_id').should('exist');
        cy.visit('/home');

        clickSignOutInMenu();

        cy.url().should('include', '/login');
        storedToken().should('be.null');
        expectSignedOut();
    });

    it('should end the session of a user without a refresh token', () => {
        cy.window().then((win) => win.sessionStorage.removeItem('auth-refresh-token'));

        clickSignOutInMenu();

        cy.url().should('include', '/login');
        expectSignedOut();
    });

    it('should tell the user when signing out failed, and work on the next try', () => {
        // The server refuses a request with headers this long, so it does not end the session
        storedToken().then((token) => {
            const [header, payload, signature] = token!.split('.');
            const claims = JSON.parse(atob(payload.replace(/-/g, '+').replace(/_/g, '/')));
            const longPayload = btoa(JSON.stringify({...claims, padding: 'x'.repeat(40_000)})).replace(/=+$/, '');
            cy.window().then((win) => win.sessionStorage.setItem('auth-token', `${header}.${longPayload}.${signature}`));

            showToasts();
            clickSignOutInMenu();

            cy.contains('.p-toast-message', 'You are still signed in').should('be.visible');
            cy.url().should('include', '/home');
            storedToken().should('not.be.null');

            cy.window().then((win) => win.sessionStorage.setItem('auth-token', token!));
        });
        clickSignOutInMenu();
        cy.url().should('include', '/login');
        expectSignedOut();
    });

    /** The access token is of no use to the server any more, but the tab cannot tell */
    function invalidateStoredToken() {
        storedToken().then((token) => {
            const invalid = token!.slice(0, -8) + 'AAAAAAAA';
            cy.window().then((win) => win.sessionStorage.setItem('auth-token', invalid));
        });
    }

    it('should sign out on the logout page if the server no longer accepts the access token', () => {
        invalidateStoredToken();

        clickSignOutInMenu();

        cy.url().should('include', '/logout');
        cy.get('#SIGN_OUT_BTN').click();
        cy.contains('You have been logged out').should('be.visible');
        storedToken().should('be.null');
        expectSignedOut();
    });

    it('should clear the tab if neither the access token nor the session is left', () => {
        cy.clearAllCookies();
        invalidateStoredToken();

        clickSignOutInMenu();

        cy.url().should('include', '/logout');
        cy.contains('You have been logged out').should('be.visible');
        storedToken().should('be.null');
        expectSignedOut();
    });

    describe('on the logout page', () => {
        it('should ask first and stay signed in until the user agrees', () => {
            cy.visit('/logout');
            cy.contains('Do you want to sign out?').should('be.visible');
            expectStillSignedIn();

            cy.visit('/logout');
            cy.get('#SIGN_OUT_BTN').click();
            cy.contains('You have been logged out').should('be.visible');
            storedToken().should('be.null');
            expectSignedOut();
        });

        it('should sign out in a tab that has no access token', () => {
            cy.window().then((win) => win.sessionStorage.clear());

            cy.visit('/logout');
            cy.get('#SIGN_OUT_BTN').click();

            cy.contains('You have been logged out').should('be.visible');
            expectSignedOut();
        });

        it('should not claim success with a question that is no longer valid, and work on the next try', () => {
            cy.visit('/logout');
            cy.get('#SIGN_OUT_BTN').should('be.visible');
            cy.url().then((openQuestion) => {
                // A sign-in that is finished meanwhile ends what the open question belongs to
                cy.login(EMAIL, PASSWORD, DOMAIN);
                cy.visit(openQuestion);
            });

            cy.get('#SIGN_OUT_BTN').click();

            cy.contains('You are still signed in').should('be.visible');
            cy.contains('You have been logged out').should('not.exist');
            storedToken().should('not.be.null');

            cy.get('#TRY_AGAIN_BTN').click();
            cy.get('#SIGN_OUT_BTN').click();
            cy.contains('You have been logged out').should('be.visible');
            storedToken().should('be.null');
            expectSignedOut();
        });

        it('should say so when the session is over already', () => {
            clickSignOutInMenu();
            cy.url().should('include', '/login');

            cy.visit('/logout');

            cy.contains('You have been logged out').should('be.visible');
        });
    });
});
