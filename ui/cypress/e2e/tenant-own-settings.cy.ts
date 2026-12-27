import {normalizeDevLink} from '../support/helpers';

/**
 * A tenant admin changes their own tenant (Update and Delete Tenant on the tenant page)
 *
 * Registers an organization of its own, which the super admin deletes at the end. "Allow Sign Up" is checked by what
 * it does: the sign-up page refuses people before, and lets them in after. Deleting a tenant is up to the super admin:
 * the server refuses it to the tenant admin. Reading an email from the fake SMTP server stands in for the admin's
 * mailbox.
 */
describe('Tenant admin: settings of the own tenant', () => {
    const SMTP_SERVER = 'http://127.0.0.1:8899/__test__/emails';
    const suffix = Date.now().toString(36);
    const DOMAIN = `own-tenant-${suffix}.com`;
    const NAME = `Own ${suffix}`;
    const RENAMED = `Renamed ${suffix}`;
    const ADMIN = `admin@${DOMAIN}`;
    const PASSWORD = 'ownTenant123';
    const PERSON = `person-${suffix}@people.example.com`;

    let tenantPage = '';

    before(() => {
        cy.visit('/register');
        cy.get('#orgName').type(NAME);
        cy.get('#domain').type(`${DOMAIN}{enter}`);
        cy.get('#username').type('Own Admin');
        cy.get('#email').type(ADMIN);
        cy.get('#password').type(PASSWORD);
        cy.contains('button', 'Create Tenant').click();
        cy.get('[data-notice]').should('be.visible');

        cy.request({
            url: `${SMTP_SERVER}/latest`,
            qs: {to: ADMIN, subject: 'Thank you for signing up', timeoutMs: 15000},
        }).then(({body}) => {
            const link = body.links.find((l: string) => l.includes('/verify-email/')).replace(/[\])>]+$/, '');
            cy.visit(normalizeDevLink(link));
        });
        cy.get('[data-notice]').should('contain.text', 'Email Verified');
    });

    function openTenantPage() {
        cy.login(ADMIN, PASSWORD, DOMAIN);
        cy.userOpenTenantOverview();
        cy.location('pathname').should('match', /^\/TN02\/[0-9a-f-]{36}$/).then((path) => tenantPage = path);
        cy.contains('app-attribute', 'Tenant Domain').should('contain.text', DOMAIN);
    }

    function signUp() {
        cy.visit(`/signup?client_id=${DOMAIN}`);
        cy.get('#name').type('New Person');
        cy.get('#email').type(PERSON);
        cy.get('#password').type('newPerson123');
        cy.contains('button', 'Sign Up').click();
    }

    // cypress/support/e2e.ts hides toasts, because they cover buttons
    const expectToast = (text: string) => cy.contains('.app-toast-message', text).should('exist');

    it('does not let people sign up at first', () => {
        signUp();
        cy.contains('.alert', 'Sign up not allowed by admin').should('be.visible');
    });

    it('asks for a name, and says so when nothing was changed', () => {
        openTenantPage();
        cy.get('#UPDATE_TENANT_BTN').click();
        cy.get('#update\\.tenant\\.domain').should('have.value', DOMAIN).and('have.attr', 'readonly');
        cy.get('#update\\.tenant\\.allowSignUp').should('not.be.checked');

        cy.get('#update\\.tenant\\.name').should('have.value', NAME).clear();
        cy.get('#UPDATE_TENANT_SAVE_BTN').click();
        cy.get('app-update-tenant').contains('Name is required!').should('be.visible');

        cy.get('#update\\.tenant\\.name').type(NAME);
        cy.get('#UPDATE_TENANT_SAVE_BTN').click();
        cy.get('app-update-tenant').should('not.exist');
        expectToast('No changes were made to the tenant');
    });

    it('keeps the dialog open with the reason when a name is refused', () => {
        openTenantPage();
        const tooLong = 'x'.repeat(129);
        cy.get('#UPDATE_TENANT_BTN').click();
        cy.get('#update\\.tenant\\.name').clear().type(tooLong, {delay: 0});
        cy.get('#UPDATE_TENANT_SAVE_BTN').click();
        cy.get('app-update-tenant .alert-danger').should('contain.text', 'at most 128 characters');
        cy.get('#update\\.tenant\\.name').should('have.value', tooLong);
        cy.get('app-update-tenant button[aria-label="Close"]').click();
        cy.get('app-op-title').should('contain.text', NAME);
    });

    it('renames the tenant and lets people sign up', () => {
        openTenantPage();
        cy.contains('app-attribute', 'Allow Sign Up').should('contain.text', 'No');

        cy.get('#UPDATE_TENANT_BTN').click();
        cy.get('#update\\.tenant\\.name').clear().type(RENAMED);
        cy.get('#update\\.tenant\\.allowSignUp').check();
        cy.get('#UPDATE_TENANT_SAVE_BTN').click();
        cy.get('app-update-tenant').should('not.exist');
        expectToast('Tenant Updated');
        cy.get('app-op-title').should('contain.text', RENAMED);

        // Stored, not just shown
        cy.reload();
        cy.get('app-op-title').should('contain.text', RENAMED);
        cy.contains('app-attribute', 'Tenant Name').should('contain.text', RENAMED);
        cy.contains('app-attribute', 'Allow Sign Up').should('contain.text', 'Yes');

        signUp();
        cy.contains('.alert', 'Sign up successful!').should('be.visible');
        openTenantPage();
        cy.contains('td', PERSON).should('exist');
    });

    it('is closed to the admin of another tenant', () => {
        cy.login(Cypress.env('shireTenantAdminEmail'), Cypress.env('shireTenantAdminPassword'),
            Cypress.env('shireTenantAdminClientId'));
        cy.then(() => cy.visit(tenantPage));
        cy.location('pathname').should('eq', '/error/403');
        cy.contains(RENAMED).should('not.exist');
    });

    it('is not deleted by its own admin: the page says so, and nothing is lost', () => {
        openTenantPage();
        cy.get('#DELETE_TENANT_BTN').click();
        cy.get('app-confirmation-dialog').should('contain.text', `delete the tenant ${DOMAIN}?`);
        cy.get('#CONFIRMATION_NO_BTN').click();
        cy.get('app-confirmation-dialog').should('not.exist');

        cy.get('#DELETE_TENANT_BTN').click();
        cy.get('#CONFIRMATION_YES_BTN').click();
        expectToast('Tenant Deletion Failed');
        cy.location('pathname').should('eq', tenantPage);
        cy.reload();
        cy.get('app-op-title').should('contain.text', RENAMED);
        cy.contains('td', ADMIN).should('exist');
        cy.get('#ROLES_SECTION_NAV').click();
        cy.contains('td', 'TENANT_ADMIN').should('exist');
    });

    it('lets nobody log in once the super admin has deleted it', () => {
        cy.adminLogin(Cypress.env('superAdminEmail'), Cypress.env('superAdminPassword'));
        cy.adminDeleteTenant(DOMAIN);

        cy.clearAllCookies();
        cy.clearAllSessionStorage();
        cy.visit(`/login?client_id=${DOMAIN}`);
        cy.contains('.alert', DOMAIN).should('be.visible');
        cy.get('#password').should('not.exist');
    });
});
