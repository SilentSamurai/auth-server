/**
 * Super admin: changing a user — E2E
 *
 * A user is added to a tenant by email, which makes an unverified account. The super admin
 * verifies it, renames it and gives it a password, and the user can then log in. Every change
 * shows on the page at once. Deleting asks first, and "No" changes nothing.
 *
 * Uses admin-lists-test.local. Everything goes through the UI against the real backend.
 */
describe('Super admin: changing a user', () => {

    const TENANT = 'admin-lists-test.local';
    const suffix = Date.now().toString(36);
    const EMAIL = `edit-${suffix}@example.com`;
    const NEW_NAME = `Renamed ${suffix}`;
    const NEW_PASSWORD = 'Changed9000';

    beforeEach(() => {
        cy.adminLogin(Cypress.env('superAdminEmail'), Cypress.env('superAdminPassword'));
    });

    function filterUsers() {
        cy.goToAdminPage('UR01');
        cy.get('#FILTER_FIELD_email').type(`${EMAIL}{enter}`);
    }

    function openUser() {
        filterUsers();
        cy.contains('td a', EMAIL).click();
        cy.url().should('include', '/admin/UR02/');
        cy.contains('app-op-title', EMAIL).should('be.visible');
    }

    function attribute(label: string) {
        return cy.get('app-attribute').filter(`:contains("${label}:")`);
    }

    it('shows a new user in the list at once', () => {
        const email = `list-${EMAIL}`;
        cy.goToAdminPage('UR01');
        cy.get('#FILTER_FIELD_email').type(`${email}{enter}`);
        cy.contains('No data available').should('be.visible');

        cy.get('#CREATE_USER_DIALOG_BTN').click();
        cy.get('#CREATE_USER_name_INPUT').type('List User');
        cy.get('#CREATE_USER_email_INPUT').type(email);
        cy.get('#CREATE_USER_password_INPUT').type('Listed9000');
        cy.get('#CREATE_USER_confirmPassword_INPUT').type('Listed9000');
        cy.get('#CREATE_USER_SUBMIT_BTN').click();
        cy.contains('td', email).should('exist');

        cy.contains('tr', email).find('button[aria-label="Delete user"]').click();
        cy.get('ngb-modal-window').should('contain.text', email);
        cy.get('#CONFIRMATION_YES_BTN').click();
        cy.contains('td', email).should('not.exist');
        cy.contains('No data available').should('be.visible');
    });

    it('keeps the dialog and says why when a user is refused', () => {
        cy.goToAdminPage('UR01');
        cy.get('#CREATE_USER_DIALOG_BTN').click();
        cy.get('#CREATE_USER_name_INPUT').type('Refused User');
        cy.get('#CREATE_USER_email_INPUT').type('not-an-email');
        cy.get('#CREATE_USER_password_INPUT').type('Refused9000');
        cy.get('#CREATE_USER_confirmPassword_INPUT').type('Refused9000');
        cy.get('#CREATE_USER_SUBMIT_BTN').click();

        cy.get('.modal-footer [role="alert"]').should('be.visible').and('contain.text', 'valid email');
        cy.get('#CREATE_USER_name_INPUT').should('have.value', 'Refused User');
        cy.get('#CREATE_USER_email_INPUT').should('have.value', 'not-an-email');
    });

    it('verifies a user', () => {
        cy.adminGoToTenantObjectPage(TENANT);
        cy.get('#MEMBERS_SECTION_NAV').click();
        cy.get('#OPEN_ADD_MEMBER_DIALOG_BTN').click();
        cy.get('#add\\.member\\.name').type(EMAIL);
        cy.get('#ADD_TENANT_MEMBER_BTN').click();
        cy.contains('td', EMAIL).should('exist');

        openUser();
        attribute('is Verified').should('contain.text', 'No');
        cy.contains('button', 'Verify User').click();
        cy.get('#CONFIRMATION_YES_BTN').click();
        attribute('is Verified').should('contain.text', 'Yes');
        cy.contains('button', 'Verify User').should('not.exist');
    });

    it('shows a new name at once', () => {
        openUser();
        cy.contains('button', 'Update').click();
        cy.get('#edit\\.user\\.name').clear().type(NEW_NAME);
        cy.get('.modal-footer').contains('button', 'Update').click();
        cy.get('ngb-modal-window').should('not.exist');

        cy.contains('app-op-subtitle', NEW_NAME).should('be.visible');
        attribute('Name').should('contain.text', NEW_NAME);
    });

    it('changes the password, and the user logs in with it', () => {
        openUser();
        cy.contains('button', 'Change Password').click();
        cy.get('#CHANGE_PASSWORD_password_INPUT').type(NEW_PASSWORD);
        cy.get('#CHANGE_PASSWORD_confirmPassword_INPUT').type(NEW_PASSWORD);
        cy.contains('button', 'Update Password').click();
        cy.get('ngb-modal-window').should('not.exist');

        cy.login(EMAIL, NEW_PASSWORD, TENANT);
    });

    it('stays on the page when the deletion is not confirmed', () => {
        openUser();
        cy.get('app-op-actions').contains('button', 'Delete').click();
        cy.get('ngb-modal-window').should('contain.text', EMAIL);
        cy.get('#CONFIRMATION_NO_BTN').click();

        cy.get('ngb-modal-window').should('not.exist');
        cy.url().should('include', '/admin/UR02/');
        cy.contains('app-op-title', EMAIL).should('be.visible');
    });

    it('leaves the page when the user is deleted', () => {
        openUser();
        cy.intercept('DELETE', '**/api/users/*').as('deleteUser');
        cy.get('app-op-actions').contains('button', 'Delete').click();
        cy.get('#CONFIRMATION_YES_BTN').click();
        cy.wait('@deleteUser').its('response.statusCode').should('equal', 200);
        cy.url().should('include', '/admin/UR01');

        filterUsers();
        cy.contains('No data available').should('be.visible');
    });
});
