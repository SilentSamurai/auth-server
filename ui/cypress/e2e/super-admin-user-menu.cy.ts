/**
 * The user menu of the admin section: profile, the way to the user section, and signing out
 */
describe('Super admin: user menu', () => {
    const EMAIL = Cypress.env('superAdminEmail');

    beforeEach(() => {
        cy.adminLogin(EMAIL, Cypress.env('superAdminPassword'));
        cy.get('#adminDropdownUser').should('contain.text', EMAIL).click();
    });

    it('shows who is signed in', () => {
        cy.contains('.dropdown-item', 'Profile').click();
        cy.get('app-profile').within(() => {
            cy.contains(EMAIL).should('be.visible');
            cy.contains('auth.server.com').should('be.visible');
            cy.contains('::SUPER_ADMIN').should('be.visible');
            cy.contains('button', 'Close').click();
        });
        cy.get('app-profile').should('not.exist');
        cy.location('pathname').should('eq', '/admin');
    });

    it('leads to the user section', () => {
        cy.contains('.dropdown-item', 'User Section').click();
        cy.location('pathname').should('eq', '/home');
        cy.contains('app-tile', 'Tenant Overview').should('be.visible');
    });

    it('signs out, and the admin section asks for a login again', () => {
        cy.contains('.dropdown-item', 'Sign Out').click();
        cy.location('pathname').should('eq', '/login');

        cy.visit('/admin/TN01');
        cy.location('pathname').should('be.oneOf', ['/login', '/authorize']);
        cy.contains('Tenant List').should('not.exist');
    });
});
