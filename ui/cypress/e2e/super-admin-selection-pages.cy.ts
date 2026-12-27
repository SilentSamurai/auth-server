/**
 * Super admin: the "Select …" pages (TNRL01, RL02, GP02, CL02)
 *
 * Each page asks which record to show. The picker finds it, Continue opens it, and Continue without a choice stays.
 * Reads the seeded data of shire.local only.
 */
describe('Super admin: selection pages', () => {
    const DOMAIN = 'shire.local';
    const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';

    beforeEach(() => {
        cy.adminLogin(Cypress.env('superAdminEmail'), Cypress.env('superAdminPassword'));
    });

    /** Finds a record with the filter of the picker, and chooses the row with this text */
    function pick(picker: string, filterField: string, filter: string, row: string) {
        cy.get(`#${picker}-vh-btn`).click();
        cy.get('app-value-help').within(() => {
            cy.get(`[id="FILTER_FIELD_${filterField}"]`).type(`${filter}{enter}`);
            cy.contains('td', new RegExp(`^\\s*${row}\\s*$`)).click();
            cy.contains('.modal-footer button', 'Select').click();
        });
        cy.get('app-value-help').should('not.exist');
    }

    const proceed = () => cy.contains('button', 'Continue').click();

    // cypress/support/e2e.ts hides toasts, because they cover buttons
    const expectToast = (text: string) => cy.contains('.app-toast-message', text).should('exist');

    ['TNRL01', 'RL02', 'GP02', 'CL02'].forEach((page) => {
        it(`${page} stays when nothing is chosen`, () => {
            cy.goToAdminPage(page);
            proceed();
            cy.location('pathname').should('eq', `/admin/${page}`);
            cy.contains('button', 'Continue').should('be.visible');
        });
    });

    it('opens the roles of a member', () => {
        cy.goToAdminPage('TNRL01');
        pick('Tenant', 'domain', DOMAIN, DOMAIN);
        cy.get('#Tenant').should('have.value', 'Shire Tenant');
        pick('Email', 'email', `admin@${DOMAIN}`, `admin@${DOMAIN}`);
        cy.get('#Email').should('have.value', `admin@${DOMAIN}`);
        proceed();

        cy.location('pathname').should('match', new RegExp(`^/admin/TNRL01/${UUID}/${UUID}$`));
        cy.contains('app-op-title', `admin@${DOMAIN}`).should('be.visible');
        cy.contains('td', 'TENANT_ADMIN').should('exist');
    });

    it('says so when the user is not a member of the tenant', () => {
        cy.goToAdminPage('TNRL01');
        pick('Tenant', 'domain', DOMAIN, DOMAIN);
        pick('Email', 'email', 'admin@bree.local', 'admin@bree.local');
        proceed();

        expectToast('Not a Member');
        cy.location('pathname').should('eq', '/admin/TNRL01');
    });

    it('opens a role', () => {
        cy.goToAdminPage('RL02');
        pick('Role', 'tenant/domain', DOMAIN, 'Editor');
        cy.get('#Role').should('have.value', 'Editor');
        proceed();

        cy.location('pathname').should('match', new RegExp(`^/admin/RL02/${UUID}/${UUID}$`));
        cy.contains('app-op-title', 'Editor').should('be.visible');
    });

    it('opens a group', () => {
        cy.goToAdminPage('GP02');
        pick('Group', 'name', 'Hobbits', 'Hobbits');
        proceed();

        cy.location('pathname').should('match', new RegExp(`^/admin/GP02/${UUID}$`));
        cy.contains('app-op-title', 'Hobbits').should('be.visible');
    });

    it('opens a client', () => {
        cy.goToAdminPage('CL02');
        pick('ClientId', 'name', 'Shire Mobile', 'Shire Mobile');
        proceed();

        cy.location('pathname').should('match', /^\/admin\/CL02\/.+/);
        cy.contains('app-op-title', 'Shire Mobile').should('be.visible');
    });

    it('takes a choice back with Clear, and keeps it when the picker is closed', () => {
        cy.goToAdminPage('GP02');
        pick('Group', 'name', 'Hobbits', 'Hobbits');
        cy.get('#Group').should('have.value', 'Hobbits');

        cy.get('#Group-vh-btn').click();
        cy.get('app-value-help button[aria-label="Close"]').click();
        cy.get('#Group').should('have.value', 'Hobbits');

        cy.get('#Group-vh-btn').click();
        cy.get('app-value-help .modal-footer').contains('button', 'Clear').click();
        cy.get('#Group').should('have.value', '');
        proceed();
        cy.location('pathname').should('eq', '/admin/GP02');
    });
});
