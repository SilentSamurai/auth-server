/**
 * Super-admin toast notifications — E2E
 *
 * The super-admin section is a lazy-loaded module with its own MessageService, so it
 * needs its own <app-toast> host: the app shell's host listens to the root instance and
 * never sees admin messages. These tests check that admin toasts reach the screen, both
 * from a dialog (Rotate Key) and from a page (TN02A after deleting a tenant).
 *
 * Everything runs against the real backend through the UI only: the tenant is created,
 * rotated and deleted in the admin UI. No request is stubbed and the spec never calls
 * the API itself.
 *
 * cypress/support/e2e.ts hides every app-toast on each page load (toasts can cover
 * buttons); each test removes that style after its last page load so it can see them.
 */
describe('Super-admin toasts', () => {

    const SUPER_ADMIN_EMAIL = Cypress.env('superAdminEmail');
    const SUPER_ADMIN_PASSWORD = Cypress.env('superAdminPassword');

    // A tenant of this spec's own, created through the UI and deleted by the last test
    const ts = Date.now().toString(36);
    const TENANT_NAME = `toast-e2e-${ts}`.substring(0, 20);
    const TENANT_DOMAIN = `toast-e2e-${ts}.com`;

    before(() => {
        cy.adminLogin(SUPER_ADMIN_EMAIL, SUPER_ADMIN_PASSWORD);
        cy.adminCreateTenant(TENANT_NAME, TENANT_DOMAIN);
    });

    beforeEach(() => {
        cy.adminLogin(SUPER_ADMIN_EMAIL, SUPER_ADMIN_PASSWORD);
    });

    function showToasts() {
        cy.get('#cypress-toast-hide').invoke('remove');
    }

    /** Exactly one visible toast says `text`: shown, and not by two hosts at once */
    function expectOneToast(text: string) {
        cy.contains('.app-toast-message', text).should('be.visible');
        cy.get('.app-toast-message').filter(`:contains("${text}")`).should('have.length', 1);
    }

    it('shows the success toast after rotating a tenant\'s key', () => {
        cy.adminGoToTenantObjectPage(TENANT_DOMAIN);
        showToasts();

        cy.get('#KEYS_SECTION_NAV').click();
        cy.get('#ROTATE_KEY_BTN').should('be.visible').click();
        cy.get('#rotate\\.key\\.algorithm').should('have.value', 'RS256');
        cy.get('#ROTATE_KEY_CONFIRM_BTN').click();

        cy.get('ngb-modal-window').should('not.exist');
        expectOneToast('Key rotated (RS256)');
    });

    it('shows the page toast after deleting the tenant', () => {
        cy.adminGoToTenantObjectPage(TENANT_DOMAIN);
        showToasts();

        cy.get('#DELETE_TENANT_BTN').click();
        cy.get('#CONFIRMATION_YES_BTN').click();

        expectOneToast('Tenant Deleted');
    });
});
