/**
 * Super admin: groups — E2E
 *
 * Creates a group from the list, renames it, gives it a user and a role, follows the links to
 * the user, and deletes it. The list shows every change at once. Also: a detail page whose
 * record doesn't exist says so and offers no actions.
 *
 * Uses admin-lists-test.local. Everything goes through the UI against the real backend.
 */
describe('Super admin: groups', () => {

    const TENANT = 'admin-lists-test.local';
    const TENANT_NAME = 'Admin Lists Test Tenant';
    const MEMBER = `admin@${TENANT}`;
    const suffix = Date.now().toString(36);
    const GROUP = `group-${suffix}`;
    const RENAMED = `group-${suffix}-renamed`;

    beforeEach(() => {
        cy.adminLogin(Cypress.env('superAdminEmail'), Cypress.env('superAdminPassword'));
    });

    function filterGroups() {
        cy.goToAdminPage('GP01');
        cy.get('#FILTER_FIELD_name').type(`${suffix}{enter}`);
    }

    function openGroup() {
        filterGroups();
        cy.contains('td a', RENAMED).click();
        cy.url().should('include', '/admin/GP02/');
        cy.contains('app-op-title', RENAMED).should('be.visible');
    }

    /** Ticks a row in the open picker and confirms */
    function pick(text: string) {
        cy.get('ngb-modal-window').last().contains('td', text).click();
        cy.get('ngb-modal-window').last().contains('.modal-footer button', 'Select').click();
    }

    it('creates a group, which the list shows at once with the name of its tenant', () => {
        filterGroups();
        cy.contains('No data available').should('be.visible');

        cy.contains('button', 'Create Group').click();
        cy.get('#create\\.group\\.name').type(GROUP);
        cy.get('.modal-footer').contains('button', 'Create').click();
        cy.get('.modal-footer [role="alert"]').should('contain.text', 'Choose a tenant');

        cy.get('#tenantId-vh-btn').click();
        cy.get('ngb-modal-window').last().find('#FILTER_FIELD_domain').type(`${TENANT}{enter}`);
        pick(TENANT);
        cy.get('.modal-footer').contains('button', 'Create').click();

        cy.contains('tr', GROUP).should('contain.text', TENANT_NAME).and('not.contain.text', 'Created At');
    });

    it('renames the group in the list', () => {
        filterGroups();
        cy.contains('tr', GROUP).find('button[aria-label="Edit group"]').click();
        cy.get('#update\\.group\\.name').should('have.value', GROUP).clear().type(RENAMED);
        cy.get('.modal-footer').contains('button', 'Update').click();
        cy.contains('td', RENAMED).should('exist');
    });

    it('assigns a user, whose links lead to the user and to their roles', () => {
        openGroup();
        cy.get('#USERS_SECTION_NAV').click();
        cy.contains('button', 'Assign Users').click();
        pick(MEMBER);
        cy.contains('td a', MEMBER).click();
        cy.url().should('match', /\/admin\/UR02\/[0-9a-f-]{36}/);
        cy.contains('app-op-title', MEMBER).should('be.visible');

        openGroup();
        cy.get('#USERS_SECTION_NAV').click();
        cy.contains('td a', 'View Assignments').click();
        cy.contains('app-op-title', MEMBER).should('be.visible');
        cy.contains('td', 'TENANT_ADMIN').should('exist');
    });

    it('assigns a role and takes it away again', () => {
        openGroup();
        cy.contains('button', 'Assign Roles').click();
        pick('TENANT_VIEWER');
        cy.contains('td', 'TENANT_VIEWER').should('exist');

        cy.contains('tr', 'TENANT_VIEWER').find('button[aria-label="Remove role"]').click();
        cy.get('ngb-modal-window').should('contain.text', 'TENANT_VIEWER').and('not.contain.text', '<b>');
        cy.get('#CONFIRMATION_YES_BTN').click();
        cy.contains('td', 'TENANT_VIEWER').should('not.exist');
    });

    it('deletes the group after a confirmation that names it', () => {
        filterGroups();
        cy.contains('tr', RENAMED).find('button[aria-label="Delete group"]').click();
        cy.get('ngb-modal-window').should('contain.text', RENAMED).and('contain.text', TENANT_NAME);
        cy.get('#CONFIRMATION_NO_BTN').click();
        cy.contains('td', RENAMED).should('exist');

        cy.contains('tr', RENAMED).find('button[aria-label="Delete group"]').click();
        cy.get('#CONFIRMATION_YES_BTN').click();
        cy.contains('td', RENAMED).should('not.exist');
        cy.contains('No data available').should('be.visible');
    });

    describe('a record that does not exist', () => {
        const UNKNOWN = '00000000-0000-4000-8000-000000000000';

        ([
            ['tenant', `TN02/${UNKNOWN}`, 'Tenant not found'],
            ['tenant with a malformed id', 'TN02/nothing', 'Tenant not found'],
            ['user', `UR02/${UNKNOWN}`, 'User not found'],
            ['group', `GP02/${UNKNOWN}`, 'Group not found'],
            ['role', `RL02/${UNKNOWN}/${UNKNOWN}`, 'Role not found'],
            ['client', `CL02/${UNKNOWN}`, 'Client not found'],
            ['member', `TNRL01/${UNKNOWN}/${UNKNOWN}`, 'Member not found'],
        ]).forEach(([record, page, message]) => {
            it(`says so for a ${record}, and offers no actions`, () => {
                cy.goToAdminPage(page);
                cy.get('#LOAD_ERROR').should('be.visible').and('contain.text', message);
                cy.get('app-op-actions').should('not.exist');
                cy.contains('button', 'Delete').should('not.exist');
            });
        });
    });
});
