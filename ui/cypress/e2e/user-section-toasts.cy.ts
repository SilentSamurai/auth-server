/**
 * User section toast notifications — E2E
 *
 * The user section is loaded on demand. Its toasts are shown by the app shell, so it must use
 * the shell's MessageService and not get one of its own. These tests check that toasts reach
 * the screen, both from a dialog (Add Role) and from a page (TN02 after removing the role).
 *
 * Everything runs against the real backend through the UI only.
 *
 * cypress/support/e2e.ts hides every app-toast on each page load (toasts can cover buttons);
 * each test removes that style after its last page load so it can see them.
 */
describe('User section toasts', () => {
    // A role of this spec's own, removed by the last test
    const ROLE_NAME = `toast-role-${Date.now().toString(36)}`;

    beforeEach(() => {
        cy.login(Cypress.env('shireTenantAdminEmail'), Cypress.env('shireTenantAdminPassword'), Cypress.env('shireTenantAdminClientId'));
        cy.userOpenTenantOverview();
        cy.get('#ROLES_SECTION_NAV').click();
        cy.get('#cypress-toast-hide').invoke('remove');
    });

    /** Exactly one visible toast says `text`: shown, and not by two hosts at once */
    function expectOneToast(text: string) {
        cy.contains('.app-toast-message', text).should('be.visible');
        cy.get('.app-toast-message').filter(`:contains("${text}")`).should('have.length', 1);
    }

    it('shows the toast of a dialog', () => {
        cy.get('#ADD_ROLE_DIALOG_BTN').click();
        cy.get('#add\\.role\\.name').type(ROLE_NAME);
        cy.get('#ADD_TENANT_ROLE_BTN').click();

        expectOneToast('Role Added');
        cy.contains('td', ROLE_NAME).should('exist');
    });

    it('shows the toast of a page', () => {
        cy.get(`button[data-cy-id="${ROLE_NAME}"]`).click();
        cy.get('#CONFIRMATION_YES_BTN').click();

        expectOneToast('Role Deleted');
        cy.contains('td', ROLE_NAME).should('not.exist');
    });
});
