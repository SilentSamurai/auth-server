/**
 * Addresses of the sign-in pages that cannot lead to a login
 *
 * Old bookmarks, cut-off addresses and errors that the server sends back (RFC 6749 §4.1.2.1). Each ends on a page that
 * says what happened and has a way on, never on a blank page or a login form that cannot work.
 */
describe('Sign-in addresses that lead nowhere', () => {
    const expectError = (message: string) => {
        cy.get('[data-view="error"]').should('be.visible');
        cy.get('[data-error-message]').should('contain.text', message);
        cy.get('#password').should('not.exist');
    };

    const goToLoginPage = () => {
        cy.get('[data-to-login]').click();
        cy.location('pathname').should('eq', '/login');
        cy.get('#client_id').should('be.visible');
    };

    ['consent', 'session-confirm', 'tenant-selection'].forEach((page) => {
        it(`says that the old page /${page} no longer exists`, () => {
            cy.visit(`/${page}?client_id=shire.local`);
            expectError('This page no longer exists');
            goToLoginPage();
        });
    });

    it('says so when the address has no client', () => {
        cy.visit('/authorize?redirect_uri=http://localhost:4200/oauth/callback&response_type=code');
        expectError('Invalid authorization request');
        goToLoginPage();
    });

    it('says so when the address has no redirect URI', () => {
        cy.visit('/authorize?client_id=shire.local&response_type=code');
        expectError('Invalid authorization request');
        goToLoginPage();
    });

    // The request that the login page makes, with a view or prompt that does not fit
    const requestWith = (extra: Record<string, string>) => `/authorize?${new URLSearchParams({
        client_id: 'shire.local',
        redirect_uri: `${Cypress.config('baseUrl')}/oauth/callback`,
        response_type: 'code',
        scope: 'openid profile email',
        state: 'some-state',
        code_challenge: 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM',
        code_challenge_method: 'S256',
        ...extra,
    })}`;

    it('starts over from a page that is not known', () => {
        cy.visit(requestWith({view: 'nonsense'}));
        expectError('Invalid authorization request');
        cy.get('[data-start-over]').click();
        cy.get('#username').should('be.visible');
        cy.location('pathname').should('eq', '/authorize');
        cy.location('search').should('contain', 'view=login').and('contain', 'client_id=shire.local');
    });

    it('shows no login form to an app that asked for none (prompt=none)', () => {
        cy.visit(requestWith({view: 'login', prompt: 'none'}));
        expectError('cannot be satisfied without showing a UI');
        goToLoginPage();
    });

    describe('when the server sends the user back without a login', () => {
        const expectFailure = (message: string) => {
            cy.contains('.alert', 'Sign-in failed').should('be.visible').and('contain.text', message);
            cy.contains('a', 'Back to login').click();
            cy.location('pathname').should('eq', '/login');
        };

        it('shows the reason', () => {
            cy.visit('/oauth/callback?error=access_denied&error_description=The+user+said+no&state=some-state');
            expectFailure('Authorization failed (access_denied): The user said no');
        });

        it('shows the error code when there is no reason', () => {
            cy.visit('/oauth/callback?error=server_error&state=some-state');
            expectFailure('Authorization failed (server_error)');
        });

        it('says so when there is neither a code nor an error', () => {
            cy.visit('/oauth/callback');
            expectFailure('Missing authorization code');
        });
    });
});
