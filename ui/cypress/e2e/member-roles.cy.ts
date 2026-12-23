/**
 * Member roles and groups (user section)
 *
 * A tenant admin gives another member a role, takes it back, puts them in a group and removes them from the tenant.
 * Uses its own tenant (member-roles-test.local).
 */
describe('Member roles and groups', () => {
    const DOMAIN = 'member-roles-test.local';
    const ADMIN = `admin@${DOMAIN}`;
    const PASSWORD = 'admin9000';

    const suffix = Date.now();
    const MEMBER = `second-${suffix}@${DOMAIN}`;
    const ROLE = `Editor-${suffix}`;
    const GROUP_ROLE = `Inherited-${suffix}`;
    const GROUP = `Editors-${suffix}`;

    function openTab(name: string) {
        cy.userOpenTenantOverview();
        cy.get(`#${name.toUpperCase()}_SECTION_NAV`).click();
    }

    function createRole(name: string) {
        openTab('Roles');
        cy.get('#ADD_ROLE_DIALOG_BTN').click();
        cy.get('#add\\.role\\.name').type(name);
        cy.get('#ADD_TENANT_ROLE_BTN').click();
        cy.contains('td', name).should('exist');
    }

    function openRolesOf(email: string) {
        openTab('Members');
        cy.contains('tr', email).contains('a', 'View Role Assignments').click();
        cy.url().should('include', '/TNRL01/');
        cy.get('app-op-title').should('contain', email);
    }

    function openGroup() {
        openTab('Groups');
        cy.contains('td a', GROUP).click();
        cy.url().should('include', '/GP02/');
    }

    // Selects a row in the open value help dialog and confirms
    function pick(text: string) {
        cy.get('app-value-help').contains('td', text).click();
        cy.get('app-value-help').contains('button', 'Select').click();
        cy.get('app-value-help').should('not.exist');
    }

    describe('as a tenant admin', () => {
        beforeEach(() => {
            cy.login(ADMIN, PASSWORD, DOMAIN);
        });

        it('gives another member a role and removes it again', () => {
            createRole(ROLE);
            cy.userAddMemberToTenant(MEMBER);

            openRolesOf(MEMBER);
            cy.contains('Role List').should('contain', '(0)');

            cy.contains('button', 'Assign Roles').click();
            pick(ROLE);
            cy.contains('Roles assigned successfully').should('be.visible');
            cy.contains('td a', ROLE).should('be.visible');

            // It was saved, not just shown
            cy.reload();
            cy.contains('tr', ROLE).find('button[aria-label="Remove role assignment"]').click();
            cy.contains(`${ROLE} removed`).should('be.visible');
            cy.contains('td', ROLE).should('not.exist');

            cy.reload();
            cy.get('app-op-title').should('contain', MEMBER);
            cy.contains('Role List').should('contain', '(0)');
        });

        it('puts another member in a group, who then has the role of the group', () => {
            createRole(GROUP_ROLE);
            openTab('Groups');
            cy.get('#CREATE_GROUP_BTN').click();
            cy.get('#create\\.group\\.name').type(GROUP);
            cy.get('.modal-footer').contains('button', 'Create').click();

            openGroup();
            cy.contains('button', 'Assign Users').click();
            pick(MEMBER);
            cy.get('app-table').contains('td', MEMBER).should('be.visible');

            cy.get('#ROLES_SECTION_NAV').click();
            cy.contains('button', 'Assign Roles').click();
            pick(GROUP_ROLE);
            cy.get('app-table').contains('td', GROUP_ROLE).should('be.visible');

            openRolesOf(MEMBER);
            cy.contains('tr', GROUP_ROLE).find('button[aria-label="Remove role assignment"]').click();
            cy.contains('Remove the member from that group instead').should('be.visible');
            cy.contains('td', GROUP_ROLE).should('exist');
        });

        it('removes another member from the group', () => {
            openGroup();
            cy.contains('tr', MEMBER).find('button[aria-label="Remove user"]').click();
            cy.get('app-confirmation-dialog').should('contain', MEMBER);
            cy.get('#CONFIRMATION_YES_BTN').click();
            cy.contains('td', MEMBER).should('not.exist');

            openRolesOf(MEMBER);
            cy.contains('Role List').should('contain', '(0)');
        });

        it('removes another member from the tenant', () => {
            openTab('Members');
            cy.contains('tr', MEMBER).find('button[aria-label="Remove member"]').click();
            cy.get('app-confirmation-dialog').should('contain', MEMBER);
            cy.get('#CONFIRMATION_YES_BTN').click();
            cy.contains('Member Removed').should('be.visible');
            cy.contains('td', MEMBER).should('not.exist');
            cy.contains('td', ADMIN).should('exist');
        });
    });
});
