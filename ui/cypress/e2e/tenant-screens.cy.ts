/**
 * Tenant admin screens (user section): roles, apps, clients, dialogs and tabs
 *
 * What happens when an action is refused, repeated or cancelled, and what each confirmation says.
 * Uses its own tenant (tenant-screens-test.local).
 */
describe('Tenant admin screens', () => {
    const DOMAIN = 'tenant-screens-test.local';
    const ADMIN = `admin@${DOMAIN}`;
    const suffix = Date.now().toString(36);

    beforeEach(() => {
        cy.login(ADMIN, 'admin9000', DOMAIN);
    });

    function openTab(name: string) {
        cy.userOpenTenantOverview();
        cy.get(`#${name.toUpperCase()}_SECTION_NAV`).click();
    }

    // Finds the row that has a cell with exactly this text
    const row = (name: string) => cy.get('app-table tbody tr')
        .filter((_i, tr) => Array.from(tr.children).some((cell) => cell.textContent?.trim() === name));
    const expectRow = (name: string) => row(name).should('have.length', 1);
    const expectNoRow = (name: string) => row(name).should('have.length', 0);

    // cypress/support/e2e.ts hides toasts, because they cover buttons
    const expectToast = (text: string) => cy.contains('.app-toast-message', text).should('exist');

    function createRole(name: string) {
        cy.get('#ADD_ROLE_DIALOG_BTN').click();
        cy.get('#add\\.role\\.name').type(name);
        cy.get('#ADD_TENANT_ROLE_BTN').click();
        cy.get('app-add-role').should('not.exist');
        expectRow(name);
    }

    describe('roles', () => {
        const PLAIN = `Ops-${suffix}`;

        it('deletes exactly the role that was chosen, whatever its name contains', () => {
            const names = [`${PLAIN}#2`, `${PLAIN}?2`, `${PLAIN}/2`];
            openTab('Roles');
            createRole(PLAIN);
            names.forEach(createRole);

            names.forEach((name) => {
                row(name).find('button[aria-label="Remove role"]').click();
                cy.get('app-confirmation-dialog').should('contain', `delete the role ${name}?`);
                cy.get('#CONFIRMATION_YES_BTN').click();
                expectNoRow(name);
                expectRow(PLAIN);
            });
        });

        it('renames a role that has no description, then deletes it from its own page', () => {
            const renamed = `${PLAIN}#renamed`;
            openTab('Roles');
            cy.contains('td a', PLAIN).click();
            cy.url().should('include', '/RL02/');

            cy.get('app-op-actions').contains('button', 'Update').click();
            cy.get('#roleName').should('have.value', PLAIN).clear().type(renamed);
            cy.get('app-update-role-modal').contains('button', 'Save').click();
            cy.get('app-update-role-modal').should('not.exist');
            cy.reload();
            cy.get('app-op-title').should('contain', renamed);

            cy.get('app-op-actions').contains('button', 'Delete').click();
            cy.get('app-confirmation-dialog').should('contain', renamed);
            cy.get('#CONFIRMATION_YES_BTN').click();
            expectToast(`Role ${renamed} deleted`);
            cy.url().should('include', '/TN02/').and('include', '#ROLES');
            expectNoRow(renamed);
        });

        it('keeps the dialog open with the reason when a role cannot be renamed', () => {
            const first = `First-${suffix}`;
            const second = `Second-${suffix}`;
            openTab('Roles');
            createRole(first);
            createRole(second);
            cy.contains('td a', second).click();
            cy.get('app-op-actions').contains('button', 'Update').click();
            cy.get('#roleName').clear().type(first);
            cy.get('app-update-role-modal').contains('button', 'Save').click();
            cy.get('app-update-role-modal .alert-danger').should('contain', `A role named "${first}" already exists`);
            cy.get('#roleName').should('have.value', first);
            cy.get('app-update-role-modal').contains('button', 'Cancel').click();
            cy.get('app-op-title').should('contain', second);
        });

        it('explains why a role in use is not deleted', () => {
            const used = `Used-${suffix}`;
            openTab('Roles');
            createRole(used);
            cy.contains('td a', used).click();

            // Opening the user picker and closing it again changes nothing
            cy.contains('app-table', 'Users').should('contain', '(0)');
            cy.contains('button', 'Assign Users').click();
            cy.get('app-value-help').contains('td', ADMIN).should('be.visible');
            cy.get('app-value-help button[aria-label="Close"]').click();
            cy.get('app-value-help').should('not.exist');
            cy.contains('app-table', 'Users').should('contain', '(0)').and('not.contain', ADMIN);

            cy.contains('button', 'Assign Users').click();
            cy.get('app-value-help').contains('td', ADMIN).click();
            cy.get('app-value-help').contains('button', 'Select').click();
            cy.contains('app-table', 'Users').should('contain', '(1)').and('contain', ADMIN);

            cy.get('app-op-actions').contains('button', 'Delete').click();
            cy.get('#CONFIRMATION_YES_BTN').click();
            expectToast('role is assigned to members');
            cy.url().should('include', '/RL02/');

            cy.contains('tr', ADMIN).find('button[aria-label="Remove user"]').click();
            cy.get('app-confirmation-dialog').should('contain', used).and('contain', ADMIN);
            cy.get('#CONFIRMATION_YES_BTN').click();
            cy.contains('app-table', 'Users').should('contain', '(0)');
        });

        it('creates, shows, changes and deletes a policy of a role', () => {
            const role = `Policies-${suffix}`;
            openTab('Roles');
            createRole(role);
            cy.contains('td a', role).click();
            cy.get('#POLICIES_SECTION_NAV').click();

            cy.contains('button', 'New Policy').click();
            cy.contains('label', 'Action').click();
            cy.get('#create\\.policy\\.action').should('have.focus').select('read');
            cy.get('#create\\.policy\\.subject').type('orders');
            cy.get('#create\\.policy\\.conditions').clear().type('nonsense');
            cy.get('#CREATE_POLICY_SUBMIT_BTN').click();
            cy.get('app-create-policy-modal .alert-danger').should('contain', 'Conditions must be valid JSON');
            cy.get('#create\\.policy\\.subject').should('have.value', 'orders');
            cy.get('#create\\.policy\\.conditions').clear().type('{}', {parseSpecialCharSequences: false});
            cy.get('#CREATE_POLICY_SUBMIT_BTN').click();
            cy.get('app-create-policy-modal').should('not.exist');
            cy.reload();
            cy.contains('tr', 'orders').should('contain', 'ALLOW').and('contain', 'read');

            cy.contains('tr', 'orders').find('button[aria-label="View policy"]').click();
            cy.get('#create\\.policy\\.subject').should('have.value', 'orders').and('be.disabled');
            cy.get('app-create-policy-modal').contains('button', 'Close').click();

            cy.contains('tr', 'orders').find('button[aria-label="Edit policy"]').click();
            cy.get('#create\\.policy\\.subject').should('have.value', 'orders').clear().type('invoices');
            cy.get('#create\\.policy\\.effect').select('DENY');
            cy.get('#CREATE_POLICY_SUBMIT_BTN').click();
            cy.get('app-create-policy-modal').should('not.exist');
            cy.reload();
            cy.contains('tr', 'invoices').should('contain', 'DENY').and('contain', 'read');
            cy.contains('td', 'orders').should('not.exist');

            cy.contains('tr', 'invoices').find('button[aria-label="Delete policy"]').click();
            cy.get('app-confirmation-dialog').should('contain', 'invoices');
            cy.get('#CONFIRMATION_YES_BTN').click();
            cy.contains('td', 'invoices').should('not.exist');
            cy.reload();
            cy.contains('app-table', 'Policies').should('contain', 'No data available');
        });

        it('creates one role when Create is double-clicked', () => {
            const name = `Once-${suffix}`;
            let requests = 0;
            cy.intercept('POST', '**/api/tenant/my/role/*', () => {
                requests++;
            });
            openTab('Roles');
            cy.get('#ADD_ROLE_DIALOG_BTN').click();
            cy.get('#add\\.role\\.name').type(name);
            cy.get('#ADD_TENANT_ROLE_BTN').dblclick();
            cy.get('app-add-role').should('not.exist');
            expectRow(name);
            cy.then(() => expect(requests).to.equal(1));
        });
    });

    describe('apps', () => {
        const APP = `Screens App ${suffix}`;
        const ALIAS = `screens-app-${suffix}`;

        it('keeps the input and says why when a new app is refused', () => {
            openTab('Apps');
            cy.get('#ADD_APP_DIALOG_BTN').click();
            cy.get('app-create-app').within(() => {
                cy.get('#name').type(APP);
                cy.get('#alias').type('Not An Alias');
                cy.get('#appUrl').type('http://localhost:3000');
                cy.contains('button', 'Create').click();

                cy.get('.alert-danger').should('contain', 'alias must be lowercase');
                cy.get('#name').should('have.value', APP);
                cy.get('#alias').should('have.value', 'Not An Alias');
                cy.get('#appUrl').should('have.value', 'http://localhost:3000');

                cy.get('#alias').clear().type(ALIAS);
                cy.contains('button', 'Create').click();
                cy.contains('App created successfully').should('be.visible');
                cy.get('.alert-danger').should('not.exist');
            });
            // Closed with X instead of Done: the app is there all the same
            cy.get('app-create-app button[aria-label="Close"]').click();
            expectRow(APP);
        });

        it('leaves the list alone when a change is refused or cancelled', () => {
            openTab('Apps');
            row(APP).find('button[aria-label="Edit app"]').click();
            cy.get('app-update-app').within(() => {
                cy.get('#name').should('have.value', APP).clear().type('Never saved');
                cy.get('#appUrl').clear().type('nonsense');
                cy.contains('button', 'Update').click();
                cy.get('.alert-danger').should('contain', 'App URL is not a valid redirect URI');
                cy.get('#name').should('have.value', 'Never saved');
                cy.contains('button', 'Cancel').click();
            });
            cy.get('app-update-app').should('not.exist');
            expectRow(APP);
            cy.get('app-table').should('not.contain', 'Never saved');
        });

        it('tests the webhooks of an app', () => {
            openTab('Apps');
            row(APP).find('button[aria-label="Test webhook"]').click();
            cy.get('app-test-webhook').within(() => {
                cy.contains(APP).should('be.visible');
                cy.contains('button', 'Run Test').click();
                cy.contains('.card', 'Onboard').should('contain', '/api/onboard/tenant');
                cy.contains('.card', 'Offboard').should('contain', '/api/offboard/tenant');
                cy.contains('button', 'Run Again').should('be.visible');
                cy.contains('button', 'Close').click();
            });
            cy.get('app-test-webhook').should('not.exist');
        });

        it('names the app when asking to delete it', () => {
            openTab('Apps');
            row(APP).find('button[aria-label="Delete app"]').click();
            cy.get('app-confirmation-dialog').should('contain', `delete the app ${APP}?`);
            cy.get('#CONFIRMATION_NO_BTN').click();
            expectRow(APP);
            row(APP).find('button[aria-label="Delete app"]').click();
            cy.get('#CONFIRMATION_YES_BTN').click();
            expectNoRow(APP);
        });
    });

    describe('clients', () => {
        it('keeps a new client secret on screen until it is closed', () => {
            const client = `Screens Client ${suffix}`;
            openTab('Clients');

            // Escape closes an ordinary dialog
            cy.get('#CREATE_CLIENT_BTN').click();
            cy.get('app-create-client #name').type('{esc}');
            cy.get('app-create-client').should('not.exist');

            cy.get('#CREATE_CLIENT_BTN').click();
            cy.get('app-create-client #name').type(client);
            cy.get('app-create-client #alias').type(`screens-client-${suffix}`);
            cy.get('app-create-client #allowedScopes').type('openid');
            cy.get('app-create-client').contains('button', 'Create').click();

            cy.get('app-secret-display pre').should('be.visible');
            cy.get('app-secret-display button').contains('Copy to Clipboard').type('{esc}');
            cy.get('app-secret-display pre').should('be.visible');

            // Without a clipboard (as on a plain http address) the secret is selected, to be copied by hand
            cy.window().then((win) => {
                Object.defineProperty(win.navigator, 'clipboard', {value: undefined, configurable: true});
            });
            cy.contains('app-secret-display button', 'Copy to Clipboard').click();
            cy.get('app-secret-display pre').invoke('text').then((secret) => {
                expect(secret).to.have.length.greaterThan(10);
                cy.window().should((win) => {
                    expect(win.getSelection()!.toString().trim()).to.equal(secret.trim());
                });
            });

            cy.get('app-secret-display').contains('button', 'Close').click();
            expectRow(client);
            row(client).find('button[aria-label="Delete client"]').click();
            cy.get('app-confirmation-dialog').should('contain', `delete the client ${client}?`);
            cy.get('#CONFIRMATION_YES_BTN').click();
            expectNoRow(client);
        });
    });

    describe('members', () => {
        it('says why an email is not accepted', () => {
            openTab('Members');
            cy.get('#OPEN_ADD_MEMBER_DIALOG_BTN').click();
            cy.get('#add\\.member\\.name').type('not-an-email');
            cy.get('#ADD_TENANT_MEMBER_BTN').click();
            cy.get('app-add-member .alert-danger').should('contain', 'not-an-email is not a valid email address');
            cy.get('#add\\.member\\.name').should('have.value', 'not-an-email');
            cy.get('app-add-member button[aria-label="Close"]').click();
            cy.get('app-table').should('not.contain', 'not-an-email');
        });
    });

    describe('tenant page', () => {
        it('asks the server again when a list is refreshed', () => {
            openTab('Groups');
            cy.contains('app-table', 'Group List').should('contain', 'No data available');
            cy.intercept('GET', '**/api/tenant/my/groups').as('groups');
            cy.get('app-table button[aria-label="Refresh"]').click();
            cy.wait('@groups').its('response.statusCode').should('be.oneOf', [200, 304]);
        });

        it('shows the tab the address names after Back and Forward', () => {
            openTab('Roles');
            cy.contains('app-table', 'Role List').should('be.visible');
            cy.get('#CLIENTS_SECTION_NAV').click();
            cy.contains('app-table', 'Client ID').should('be.visible');

            cy.go('back');
            cy.url().should('include', '#ROLES');
            cy.get('#ROLES_SECTION_NAV').should('have.attr', 'aria-selected', 'true');
            cy.contains('app-table', 'Role List').should('be.visible');

            cy.go('forward');
            cy.url().should('include', '#CLIENTS');
            cy.contains('app-table', 'Client ID').should('be.visible');
        });

        it('has the first list on the screen without scrolling', () => {
            cy.viewport(1366, 768);
            cy.userOpenTenantOverview();
            cy.contains('td', ADMIN).should(($cell) => {
                expect($cell[0].getBoundingClientRect().bottom).to.be.lessThan(768);
            });
            cy.contains('app-attribute', 'Public Key').within(() => {
                cy.get('details').should('not.have.attr', 'open');
                cy.contains('summary', 'Show').click();
                cy.get('details').should('have.attr', 'open');
                cy.contains('BEGIN PUBLIC KEY').should('be.visible');
            });
        });
    });

    describe('home and user menu', () => {
        it('shows who is signed in', () => {
            cy.title().should('eq', 'Home | My Identity');
            cy.get('#dropdownUser1').click();
            cy.contains('.dropdown-item', 'Settings').should('not.exist');
            cy.contains('.dropdown-item', 'Profile').click();
            cy.get('app-profile').within(() => {
                cy.contains(ADMIN).should('be.visible');
                cy.contains(DOMAIN).should('be.visible');
                cy.contains('Tenant Screens Test Tenant::TENANT_ADMIN').should('be.visible');
                cy.contains('button', 'Close').click();
            });
            cy.get('app-profile').should('not.exist');
        });

        it('fits a phone', () => {
            cy.viewport(375, 812);
            cy.contains('app-tile', 'Tenant Overview').should('be.visible');
            cy.document().should((document) => {
                expect(document.documentElement.scrollWidth).to.be.at.most(375);
            });
        });
    });
});
