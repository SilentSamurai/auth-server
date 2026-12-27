/**
 * Member roles and groups (user section)
 *
 * A tenant admin gives another member a role, takes it back, puts them in a group and removes them from the tenant.
 * A tenant viewer sees the same pages with every change disabled.
 * Uses its own tenant (member-roles-test.local).
 */
describe('Member roles and groups', () => {
    const DOMAIN = 'member-roles-test.local';
    const ADMIN = `admin@${DOMAIN}`;
    const PASSWORD = 'admin9000';
    // Seeded user, used by no other spec
    const VIEWER = 'user61@example.com';
    const VIEWER_PASSWORD = 'password61';

    const suffix = Date.now().toString(36);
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

    // cypress/support/e2e.ts hides toasts, because they cover buttons
    function expectToast(text: string) {
        cy.contains('.app-toast-message', text).should('exist');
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
            expectToast('Roles assigned successfully');
            cy.contains('td a', ROLE).should('be.visible');

            // It was saved, not just shown
            cy.reload();
            cy.contains('tr', ROLE).find('button[aria-label="Remove role assignment"]').click();
            expectToast(`${ROLE} removed`);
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
            expectToast('Remove the member from that group instead');
            cy.contains('td', GROUP_ROLE).should('exist');
        });

        it('removes another member from the group', () => {
            openGroup();
            cy.contains('tr', MEMBER).find('button[aria-label="Remove user"]').click();
            cy.get('app-confirmation-dialog').should('contain', MEMBER).and('not.contain', '<b>');
            cy.get('#CONFIRMATION_YES_BTN').click();
            cy.contains('td', MEMBER).should('not.exist');

            openRolesOf(MEMBER);
            cy.contains('Role List').should('contain', '(0)');
        });

        it('removes another member from the tenant', () => {
            openTab('Members');
            cy.contains('tr', MEMBER).find('button[aria-label="Remove member"]').click();
            cy.get('app-confirmation-dialog').should('contain', MEMBER).and('not.contain', '<b>');
            cy.get('#CONFIRMATION_YES_BTN').click();
            expectToast('Member Removed');
            cy.contains('td', MEMBER).should('not.exist');
            cy.contains('td', ADMIN).should('exist');
        });

        it('makes a member a tenant viewer', () => {
            cy.userAddMemberToTenant(VIEWER);
            openRolesOf(VIEWER);
            cy.contains('button', 'Assign Roles').click();
            pick('TENANT_VIEWER');
            cy.contains('td a', 'TENANT_VIEWER').should('be.visible');
        });

        it('says so when a member, role or group does not exist', () => {
            const unknown = '00000000-0000-4000-8000-000000000000';
            for (const [page, tab, message] of [
                ['TNRL01', 'Members', 'Member not found'],
                ['RL02', 'Roles', 'Role not found'],
                ['GP02', 'Groups', 'Group not found'],
            ]) {
                openTab(tab);
                cy.url().then((url) => {
                    const tenantId = /TN02\/([^#?/]+)/.exec(url)![1];
                    cy.visit(`/${page}/${tenantId}/${unknown}`);
                });
                cy.contains(message).should('be.visible');
                cy.get('.spinner-border').should('not.exist');
            }
        });
    });

    describe('as a tenant viewer', () => {
        beforeEach(() => {
            cy.login(VIEWER, VIEWER_PASSWORD, DOMAIN);
        });

        it('shows the tenant page with every change disabled', () => {
            openTab('Members');
            cy.contains('td', ADMIN).should('exist');
            cy.get('#UPDATE_TENANT_BTN').should('be.disabled');
            cy.get('#OPEN_ADD_MEMBER_DIALOG_BTN').should('be.disabled');
            cy.get('button[aria-label="Remove member"]').should('be.disabled');
            cy.get('#ROLES_SECTION_NAV').click();
            cy.get('#ADD_ROLE_DIALOG_BTN').should('be.disabled');
        });

        it('shows a role with every change disabled', () => {
            openTab('Roles');
            cy.contains('td a', ROLE).click();
            cy.get('app-op-title').should('contain', ROLE);
            cy.get('app-op-actions').contains('button', 'Update').should('be.disabled');
            cy.get('app-op-actions').contains('button', 'Delete').should('be.disabled');
            cy.contains('button', 'Assign App').should('be.disabled');
            cy.contains('button', 'Assign Users').should('be.disabled');
            cy.get('#POLICIES_SECTION_NAV').click();
            cy.contains('button', 'New Policy').should('be.disabled');
        });

        it('shows a group with every change disabled', () => {
            openGroup();
            cy.get('app-op-title').should('contain', GROUP);
            cy.get('app-op-actions').contains('button', 'Update').should('be.disabled');
            cy.contains('button', 'Assign Users').should('be.disabled');
            cy.get('#ROLES_SECTION_NAV').click();
            cy.contains('td', GROUP_ROLE).should('be.visible');
            cy.contains('button', 'Assign Roles').should('be.disabled');
            cy.get('button[aria-label="Remove role"]').should('be.disabled');
        });

        it('shows the roles of a member with every change disabled', () => {
            openRolesOf(VIEWER);
            cy.contains('td', 'TENANT_VIEWER').should('be.visible');
            cy.contains('button', 'Assign Roles').should('be.disabled');
        });
    });
});
