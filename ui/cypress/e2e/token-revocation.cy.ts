/**
 * Token Revocation — UI Logout Flow Tests
 *
 * Validates that the Sign Out flow correctly calls /api/oauth/logout with the
 * refresh token, handles missing tokens gracefully, and that the refresh token is persisted in sessionStorage after login.
 *
 * What happens when signing out fails is covered by sign-out.cy.ts.
 *
 * Requirements: 7.1, 7.2, 7.4
 */
describe('Token Revocation — Sign Out', () => {
    const email = () => Cypress.env('shireTenantAdminEmail');
    const password = () => Cypress.env('shireTenantAdminPassword');
    const domain = () => Cypress.env('shireTenantAdminClientId');

    // 7.1 — Sign out calls logout endpoint with refresh token
    it('Sign out calls logout endpoint', () => {
        cy.login(email(), password(), domain());

        cy.intercept('POST', '**/api/oauth/logout').as('logoutCall');

        cy.get('#dropdownUser1').click();
        cy.contains('button.dropdown-item', 'Sign Out').click();

        cy.wait('@logoutCall').then((interception) => {
            expect(interception.request.body).to.have.property('refresh_token');
            expect(interception.request.body.refresh_token).to.be.a('string').and.not.be.empty;
        });

        cy.url().should('include', '/login');
    });

    // 7.2 — A client may not issue refresh tokens. The session on the server ends all the same
    it('Sign out without refresh token calls logout endpoint', () => {
        cy.login(email(), password(), domain());

        cy.window().then((win) => win.sessionStorage.removeItem('auth-refresh-token'));

        cy.intercept('POST', '**/api/oauth/logout').as('logoutCall');

        cy.get('#dropdownUser1').click();
        cy.contains('button.dropdown-item', 'Sign Out').click();

        cy.wait('@logoutCall').its('response.statusCode').should('eq', 200);
        cy.url().should('include', '/login');
        cy.getCookie('sid').should('not.exist');
    });

    // 7.4 — Refresh token is stored in sessionStorage after login
    it('Refresh token is stored in sessionStorage after login', () => {
        cy.login(email(), password(), domain());

        cy.window().then((win) => {
            const refreshToken = win.sessionStorage.getItem('auth-refresh-token');
            expect(refreshToken).to.be.a('string').and.not.be.empty;
        });
    });
});
