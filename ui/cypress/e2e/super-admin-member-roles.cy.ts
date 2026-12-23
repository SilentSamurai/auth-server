/**
 * Super admin: roles of a tenant member — E2E
 *
 * The role page of a member (/admin/TNRL01/:tenantId/:userId) lists the roles the member
 * has. The picker starts with those roles ticked, so adding one keeps the others, and
 * Remove takes away only the role it is next to.
 *
 * Uses admin-roles-test.local, a seeded tenant of this spec's own. Everything goes through
 * the UI against the real backend; cy.intercept only reads the page's own requests.
 */
describe('Super admin: roles of a member', () => {

    const TENANT = 'admin-roles-test.local';
    const MEMBER = `admin@${TENANT}`;
    const suffix = Date.now().toString(36);
    const FIRST_ROLE = `first-${suffix}`;
    const SECOND_ROLE = `second-${suffix}`;

    beforeEach(() => {
        cy.adminLogin(Cypress.env('superAdminEmail'), Cypress.env('superAdminPassword'));
    });

    function createRole(name: string) {
        cy.get('#ROLES_SECTION_NAV').click();
        cy.get('#ADD_ROLE_DIALOG_BTN').click();
        cy.get('#add\\.role\\.name').type(name);
        cy.get('#ADD_TENANT_ROLE_BTN').click();
        cy.get('ngb-modal-window').should('not.exist');
        cy.contains('td', name).should('exist');
    }

    function openMemberRoles() {
        cy.adminGoToTenantObjectPage(TENANT);
        cy.get('#MEMBERS_SECTION_NAV').click();
        cy.contains('tr', MEMBER).contains('a', 'View Role Assignments').click();
        cy.url().should('include', '/admin/TNRL01/');
        cy.contains('app-op-title', MEMBER).should('be.visible');
    }

    /** The page lists exactly these roles, and says how many there are */
    function expectRoles(roles: string[]) {
        cy.contains('.a-table-caption', `(${roles.length})`).should('be.visible');
        cy.get('app-table tbody tr.a-table-row').should(($rows) => {
            const names = [...$rows].map((row) => row.querySelector('a')!.textContent!.trim());
            expect(names.sort()).to.deep.equal([...roles].sort());
        });
    }

    /** Opens the picker, checks what is ticked, ticks one more role and saves */
    function assignRole(alreadyAssigned: string[], role: string) {
        cy.contains('button', 'Assign Roles').click();
        cy.get('ngb-modal-window').within(() => {
            for (const name of alreadyAssigned) {
                cy.contains('tr', name).find('input').should('be.checked');
            }
            cy.contains('tr', role).find('input').should('not.be.checked');
            cy.contains('td', role).click();
            cy.contains('tr', role).find('input').should('be.checked');
        });

        cy.intercept('PUT', '**/api/admin/tenant/*/member/*/roles').as('setRoles');
        cy.contains('ngb-modal-window button', 'Select').click();
        cy.wait('@setRoles').then(({request, response}) => {
            expect([...request.body.roles].sort()).to.deep.equal([...alreadyAssigned, role].sort());
            expect(response?.statusCode).to.equal(200);
        });
    }

    it('lists the roles the member has', () => {
        cy.adminGoToTenantObjectPage(TENANT);
        createRole(FIRST_ROLE);
        createRole(SECOND_ROLE);

        openMemberRoles();
        expectRoles(['TENANT_ADMIN']);
    });

    it('adds a role and keeps the ones the member had', () => {
        openMemberRoles();
        assignRole(['TENANT_ADMIN'], FIRST_ROLE);
        expectRoles(['TENANT_ADMIN', FIRST_ROLE]);

        assignRole(['TENANT_ADMIN', FIRST_ROLE], SECOND_ROLE);
        expectRoles(['TENANT_ADMIN', FIRST_ROLE, SECOND_ROLE]);

        // Stored, not just shown
        cy.reload();
        expectRoles(['TENANT_ADMIN', FIRST_ROLE, SECOND_ROLE]);
    });

    it('changes nothing when the picker is cancelled', () => {
        openMemberRoles();
        cy.contains('button', 'Assign Roles').click();
        cy.get('ngb-modal-window').contains('td', FIRST_ROLE).click();
        cy.get('ngb-modal-window').find('button[aria-label="Close"]').click();
        cy.get('ngb-modal-window').should('not.exist');
        expectRoles(['TENANT_ADMIN', FIRST_ROLE, SECOND_ROLE]);
    });

    it('removes one role after a confirmation that names it', () => {
        openMemberRoles();

        cy.contains('tr', FIRST_ROLE).find('button[aria-label^="Remove"]').click();
        cy.get('ngb-modal-window').should('contain.text', FIRST_ROLE).and('contain.text', MEMBER);
        cy.get('#CONFIRMATION_NO_BTN').click();
        expectRoles(['TENANT_ADMIN', FIRST_ROLE, SECOND_ROLE]);

        cy.contains('tr', FIRST_ROLE).find('button[aria-label^="Remove"]').click();
        cy.get('#CONFIRMATION_YES_BTN').click();
        expectRoles(['TENANT_ADMIN', SECOND_ROLE]);

        cy.contains('tr', SECOND_ROLE).find('button[aria-label^="Remove"]').click();
        cy.get('#CONFIRMATION_YES_BTN').click();
        expectRoles(['TENANT_ADMIN']);

        cy.reload();
        expectRoles(['TENANT_ADMIN']);
    });
});
