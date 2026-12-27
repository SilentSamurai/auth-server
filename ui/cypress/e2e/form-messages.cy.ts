/**
 * What the forms say about missing or wrong input, before anything is sent
 *
 * The public pages complain once a field is left, the dialogs once the button is clicked. Nothing is saved here, so
 * the tests share the seeded tenants.
 */
describe('Messages of the forms', () => {

    describe('on the public pages', () => {
        /** Types into a field, leaves it, and expects the message below it */
        function expectMessage(field: string, input: string, message: string) {
            cy.get(`#${field}`).clear().type(input).blur();
            cy.get(`#${field}-error`).should('be.visible').and('contain.text', message);
        }

        function expectMissing(field: string, message: string) {
            cy.get(`#${field}`).clear().type('x').clear().blur();
            cy.get(`#${field}-error`).should('be.visible').and('contain.text', message);
        }

        it('sign-up', () => {
            cy.visit('/signup?client_id=shire.local');
            expectMissing('name', 'Name is required');
            expectMessage('name', 'Al', 'at least 3 characters');
            expectMessage('name', 'A name of more than twenty', 'at most 20 characters');
            expectMissing('email', 'Email is required');
            expectMessage('email', 'nobody', 'Must be a valid email address');
            expectMissing('password', 'Password is required');
            expectMessage('password', '12345678', '8 to 20 characters, starting with a letter');
            cy.contains('button', 'Sign Up').should('be.disabled');

            cy.get('#name').clear().type('Alice');
            cy.get('#email').clear().type('alice@example.com');
            cy.get('#password').clear().type('alice9000').blur();
            cy.get('[id$="-error"]').should('not.exist');
            cy.contains('button', 'Sign Up').should('be.enabled');
        });

        it('forgot password', () => {
            cy.visit('/forgot-password?client_id=shire.local');
            expectMissing('email', 'Email is required');
            expectMessage('email', 'nobody', 'Please enter a valid email address');
            cy.contains('button', 'Send Reset Instructions').should('be.disabled');
            cy.get('#email').clear().type('nobody@example.com').blur();
            cy.get('#email-error').should('not.exist');
            cy.contains('button', 'Send Reset Instructions').should('be.enabled');
        });

        it('login', () => {
            cy.visit('/login');
            expectMissing('client_id', 'Client Id is required');
            cy.get('#continue-btn').should('be.disabled');

            cy.get('#client_id').type('shire.local{enter}');
            cy.get('#username').should('be.visible');
            expectMissing('username', 'Email is required');
            expectMessage('username', 'nobody', 'Enter a complete email address');
            expectMissing('password', 'Password is required');
            cy.get('#login-btn').should('be.disabled');

            cy.get('#password').type('secret-word').should('have.attr', 'type', 'password');
            cy.get('button[aria-label="Toggle password visibility"]').click();
            cy.get('#password').should('have.attr', 'type', 'text').and('have.value', 'secret-word');
            cy.get('button[aria-label="Toggle password visibility"]').click();
            cy.get('#password').should('have.attr', 'type', 'password');
        });
    });

    const dialog = () => cy.get('ngb-modal-window');

    function closeDialog() {
        dialog().find('button[aria-label="Close"]').click();
        dialog().should('not.exist');
    }

    /** Empties these fields of an app dialog, sends it, and expects a message below each until the field is filled */
    function expectAppMessages(submit: string, fields: Record<string, string>) {
        for (const field of Object.keys(fields)) {
            cy.get(`#${field}`).clear();
        }
        cy.get('.modal-footer').contains('button', submit).click();
        for (const [field, label] of Object.entries(fields)) {
            cy.get(`#${field}-error`).should('have.text', `${label} is required!`);
        }
        cy.get(`#${Object.keys(fields)[0]}`).should('have.focus');
        dialog().find('[role="alert"]').should('have.length', Object.keys(fields).length);

        for (const field of Object.keys(fields)) {
            cy.get(`#${field}`).type('x');
            cy.get(`#${field}-error`).should('not.exist');
        }
    }
    const NEW_APP = {name: 'Name', alias: 'Alias', appUrl: 'App URL'};
    const EXISTING_APP = {name: 'Name', appUrl: 'App URL'};

    it('in the dialogs of a tenant admin', () => {
        cy.login(Cypress.env('shireTenantAdminEmail'), Cypress.env('shireTenantAdminPassword'),
            Cypress.env('shireTenantAdminClientId'));
        cy.userOpenTenantOverview();

        ([
            ['MEMBERS', '#OPEN_ADD_MEMBER_DIALOG_BTN', '#ADD_TENANT_MEMBER_BTN', 'Email is required!'],
            ['ROLES', '#ADD_ROLE_DIALOG_BTN', '#ADD_TENANT_ROLE_BTN', 'Role Name is required!'],
            ['GROUPS', '#CREATE_GROUP_BTN', '.modal-footer .btn-primary', 'Name is required!'],
            ['CLIENTS', '#CREATE_CLIENT_BTN', '.modal-footer .btn-primary', 'Client name is required.'],
        ]).forEach(([tab, open, submit, message]) => {
            cy.get(`#${tab}_SECTION_NAV`).click();
            cy.get(open).click();
            cy.get(submit).click();
            dialog().contains(message).should('be.visible');
            closeDialog();
        });

        cy.get('#APPS_SECTION_NAV').click();
        cy.get('#ADD_APP_DIALOG_BTN').click();
        expectAppMessages('Create', NEW_APP);
        closeDialog();
        cy.contains('tr', 'Shire Portal').find('button[aria-label="Edit app"]').click();
        cy.get('#name').should('have.value', 'Shire Portal');
        expectAppMessages('Update', EXISTING_APP);
        closeDialog();
        cy.contains('td', 'Shire Portal').should('exist');

        cy.get('#CLIENTS_SECTION_NAV').click();
        cy.contains('td a', 'Shire Mobile').click();
        cy.get('#EDIT_CLIENT_BTN').click();
        cy.get('app-edit-client #name').should('have.value', 'Shire Mobile').clear();
        cy.get('.modal-footer .btn-primary').click();
        dialog().contains('Client name is required.').should('be.visible');
        closeDialog();
        cy.contains('app-op-title', 'Shire Mobile').should('be.visible');

        cy.userOpenTenantOverview();
        cy.get('#ROLES_SECTION_NAV').click();
        cy.contains('td a', 'Editor').click();
        cy.get('app-op-actions').contains('button', 'Update').click();
        cy.get('#roleName').should('have.value', 'Editor').clear();
        cy.get('.modal-footer').contains('button', 'Save').click();
        dialog().contains('Name is required.').should('be.visible');
        closeDialog();
        cy.contains('app-op-title', 'Editor').should('be.visible');
    });

    it('in the dialogs of a super admin', () => {
        cy.adminLogin(Cypress.env('superAdminEmail'), Cypress.env('superAdminPassword'));

        cy.goToAdminPage('TN01');
        cy.get('#CREATE_TENANT_DIALOG_BTN').click();
        cy.get('#CREATE_TENANT_SUBMIT_BTN').click();
        dialog().should('contain.text', 'Name is required!').and('contain.text', 'Domain is required!');
        closeDialog();

        cy.goToAdminPage('GP01');
        cy.contains('button', 'Create Group').click();
        cy.get('.modal-footer').contains('button', 'Create').click();
        dialog().contains('Name is required!').should('be.visible');
        closeDialog();
        cy.get('#FILTER_FIELD_name').type('Hobbits{enter}');
        cy.contains('tr', 'Hobbits').find('button[aria-label="Edit group"]').click();
        cy.get('#update\\.group\\.name').should('have.value', 'Hobbits').clear();
        cy.get('.modal-footer').contains('button', 'Update').click();
        dialog().contains('Name is required!').should('be.visible');
        closeDialog();
        cy.contains('td', 'Hobbits').should('exist');

        cy.goToAdminPage('UR01');
        cy.get('#FILTER_FIELD_email').type('legolas@mail.com{enter}');
        cy.contains('td a', 'legolas@mail.com').click();
        cy.get('app-op-actions').contains('button', 'Update').click();
        cy.get('#edit\\.user\\.name').should('not.have.value', '').clear();
        cy.get('#edit\\.user\\.email').clear();
        cy.get('.modal-footer').contains('button', 'Update').click();
        dialog().should('contain.text', 'Name is required!').and('contain.text', 'Email is required!');
        closeDialog();
        cy.get('app-op-title').should('contain.text', 'legolas');

        cy.goToAdminPage('AP01');
        cy.contains('button', 'Create App').click();
        cy.get('.modal-footer').contains('button', 'Create').click();
        cy.get('#tenantSelect-error').should('have.text', 'Owner Tenant is required!');
        cy.contains('#tenantSelect option', 'shire.local').then(($option) => {
            cy.get('#tenantSelect').select($option.text().trim());
        });
        cy.get('#tenantSelect-error').should('not.exist');
        expectAppMessages('Create', NEW_APP);
        closeDialog();
        cy.get('#FILTER_FIELD_name').type('Shire Portal{enter}');
        cy.contains('tr', 'Shire Portal').find('button[aria-label="Edit app"]').click();
        cy.get('#name').should('have.value', 'Shire Portal');
        expectAppMessages('Update', EXISTING_APP);
        closeDialog();
        cy.contains('td', 'Shire Portal').should('exist');

        cy.adminGoToTenantObjectPage('shire.local');
        cy.get('#UPDATE_TENANT_BTN').click();
        cy.get('#update\\.tenant\\.name').clear();
        cy.get('#UPDATE_TENANT_SAVE_BTN').click();
        dialog().contains('Name is required!').should('be.visible');
        closeDialog();
        ([
            ['MEMBERS', '#OPEN_ADD_MEMBER_DIALOG_BTN', '#ADD_TENANT_MEMBER_BTN', 'Email is required!'],
            ['ROLES', '#ADD_ROLE_DIALOG_BTN', '#ADD_TENANT_ROLE_BTN', 'Role Name is required!'],
            ['CLIENTS', '#CREATE_CLIENT_BTN', '.modal-footer .btn-primary', 'Client name is required.'],
        ]).forEach(([tab, open, submit, message]) => {
            cy.get(`#${tab}_SECTION_NAV`).click();
            cy.get(open).click();
            cy.get(submit).click();
            dialog().contains(message).should('be.visible');
            closeDialog();
        });
        cy.get('#APPS_SECTION_NAV').click();
        cy.get('#ADD_APP_DIALOG_BTN').click();
        expectAppMessages('Create', NEW_APP);
        closeDialog();
    });
});
