/**
 * A session outlives its access token: the UI renews the token with the refresh token.
 *
 * Nobody has to log in again because a token expired, neither when a page opens nor in the
 * middle of a save. Only when the server refuses the renewal does the user log in again, and
 * then they come back to the page they were on.
 *
 * To expire a token without waiting, the tests change `exp` of the token in the browser. The
 * renewal itself is a real call to the real API.
 */
describe('Session renewal', () => {
    const DOMAIN = 'session-renewal-test.local';
    const EMAIL = `admin@${DOMAIN}`;
    const PASSWORD = 'admin9000';

    const encode = (claims: object) => btoa(JSON.stringify(claims))
        .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    const decode = (token: string) => JSON.parse(atob(token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')));

    /** The access token in this tab expired a minute ago. */
    function expireAccessToken() {
        cy.window().then((win) => {
            const token = win.sessionStorage.getItem('auth-token')!;
            const [header, , signature] = token.split('.');
            const claims = {...decode(token), exp: Math.floor(Date.now() / 1000) - 60};
            win.sessionStorage.setItem('auth-token', `${header}.${encode(claims)}.${signature}`);
        });
        cy.intercept('POST', '**/api/oauth/token').as('renewal');
    }

    /** The server will not accept the refresh token in this tab any more. */
    function spoilRefreshToken() {
        cy.window().then((win) => win.sessionStorage.setItem('auth-refresh-token', 'no-longer-valid'));
    }

    function expectRenewed() {
        cy.wait('@renewal').then(({request, response}) => {
            expect(request.body.grant_type).to.equal('refresh_token');
            expect(response?.statusCode).to.equal(200);
        });
        // The page stores the token a moment after the response: `should` tries again until it has
        cy.window().should((win) => {
            expect(decode(win.sessionStorage.getItem('auth-token')!).exp).to.be.greaterThan(Date.now() / 1000);
        });
    }

    function openRoles() {
        cy.userOpenTenantOverview();
        cy.location('pathname').should('match', /^\/TN02\//);
        cy.contains('button', 'Roles').click();
    }

    describe('of a tenant admin', () => {
        beforeEach(() => {
            cy.login(EMAIL, PASSWORD, DOMAIN);
        });

        it('opens the home page, and it works', () => {
            expireAccessToken();
            cy.visit('/home');

            expectRenewed();
            cy.location('pathname').should('eq', '/home');
            cy.contains('app-tile', 'Tenant Overview').click();
            cy.location('pathname').should('match', /^\/TN02\//);
            cy.contains(DOMAIN).should('be.visible');
        });

        it('goes on from a home page that was left open', () => {
            expireAccessToken();
            cy.contains('app-tile', 'Tenant Overview').click();

            expectRenewed();
            cy.location('pathname').should('match', /^\/TN02\//);
            cy.contains(DOMAIN).should('be.visible');
        });

        it('keeps the user signed in when the first save after the renewal is refused', () => {
            openRoles();
            cy.contains('td', 'TENANT_ADMIN').should('be.visible');

            expireAccessToken();
            cy.get('#ADD_ROLE_DIALOG_BTN').click();
            cy.get('#add\\.role\\.name').type('TENANT_ADMIN');
            cy.intercept('POST', '**/api/tenant/my/role/*').as('createRole');
            cy.get('#ADD_TENANT_ROLE_BTN').click();

            expectRenewed();
            cy.wait('@createRole').its('response.statusCode').should('be.gte', 400);

            // Still in the dialog, still signed in: a free name works
            cy.location('pathname').should('match', /^\/TN02\//);
            const role = `Renewal-${Date.now()}`;
            cy.get('#add\\.role\\.name').clear().type(role);
            cy.get('#ADD_TENANT_ROLE_BTN').click();
            cy.wait('@createRole').its('response.statusCode').should('eq', 201);
            cy.contains('td', role).should('be.visible');
        });

        it('sends the user to login when the renewal is refused, and back afterwards', () => {
            openRoles();
            cy.location('pathname').then((page) => {
                cy.get('#ADD_ROLE_DIALOG_BTN').click();
                cy.get('#add\\.role\\.name').type('Never-Created');
                expireAccessToken();
                spoilRefreshToken();
                cy.intercept('POST', '**/api/oauth/logout').as('logout');
                cy.get('#ADD_TENANT_ROLE_BTN').click();

                cy.wait('@renewal').its('response.statusCode').should('eq', 400);
                cy.location('pathname').should('eq', '/login');
                cy.contains('Your session has expired').should('be.visible');
                cy.get('.modal-dialog').should('not.exist');
                cy.get('#client_id').should('not.exist');

                // The login on the server is still good, so there is no password to enter
                cy.get('#login-again-btn').click();
                cy.get('app-authorize[data-view="session-confirm"]').should('exist');
                cy.contains(EMAIL).should('be.visible');
                cy.contains('button', 'Continue').click();

                cy.location('pathname').should('eq', page);
                cy.contains(DOMAIN).should('be.visible');
                cy.get('@logout.all').should('have.length', 0);
            });
        });

        it('does the same when a page opens', () => {
            openRoles();
            cy.location('pathname').then((page) => {
                expireAccessToken();
                spoilRefreshToken();
                cy.visit(page);

                cy.location('pathname').should('eq', '/login');
                cy.contains('Your session has expired').should('be.visible');
                cy.get('#login-again-btn').click();
                cy.contains('button', 'Continue').click();
                cy.location('pathname').should('eq', page);
            });
        });
    });

    it('opens an admin page for a super admin', () => {
        cy.adminLogin(Cypress.env('superAdminEmail'), Cypress.env('superAdminPassword'));

        expireAccessToken();
        cy.visit('/admin/TN01');

        expectRenewed();
        cy.location('pathname').should('eq', '/admin/TN01');
        cy.contains('Manage Tenants').should('be.visible');
        cy.contains('td', DOMAIN.replace('session-renewal-test', 'shire')).should('exist');
    });
});
