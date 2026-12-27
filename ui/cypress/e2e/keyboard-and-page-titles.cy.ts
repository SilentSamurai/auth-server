/**
 * Keyboard use, labels and page titles — E2E
 *
 * The tiles of both home pages can be reached with Tab and open with Enter. The table headers
 * sort with the keyboard and say how the table is sorted. The tabs of a page can be walked
 * through with the arrow keys. A screen reader calls a dialog by its title. Every admin page
 * has a title of its own.
 */
describe('Keyboard and page titles', () => {

    function adminLogin() {
        cy.adminLogin(Cypress.env('superAdminEmail'), Cypress.env('superAdminPassword'));
    }

    /**
     * Presses the browser's Tab key until the tile with this headline has the focus. Starts at
     * the bar with the groups of tiles, not at the menu of the navbar: cy.press sends Tab
     * without its key code, and that menu goes by the code.
     */
    function tabToTile(headline: string, pressesLeft = 30) {
        expect(pressesLeft, `Tab presses left before reaching ${headline}`).to.be.greaterThan(0);
        cy.press(Cypress.Keyboard.Keys.TAB);
        cy.focused().then(($focused) => {
            if ($focused.find('app-tile h3').text().trim() !== headline) {
                tabToTile(headline, pressesLeft - 1);
            }
        });
    }

    it('opens a tile of the admin home page', () => {
        adminLogin();
        cy.contains('app-tile', 'Manage Users').should('contain.text', 'UR01');
        cy.get('#Tenants_HOME_NAV').focus();
        tabToTile('Manage Users');
        // A link with an address: the browser follows it on Enter
        cy.focused().should('match', 'a[href="/admin/UR01"]').click();
        cy.url().should('include', '/admin/UR01');
    });

    it('opens a tile of the user home page', () => {
        cy.login('admin@admin-lists-test.local', 'admin9000', 'admin-lists-test.local');
        cy.contains('app-tile', 'Tenant Overview').should('be.visible');
        cy.get('#Home_HOME_NAV').focus();
        tabToTile('Tenant Overview');
        cy.focused().type('{enter}');
        cy.url().should('include', '/TN02/');
    });

    it('sorts a table with the keyboard', () => {
        adminLogin();
        cy.goToAdminPage('UR01');
        cy.contains('th', 'Email').should('have.attr', 'aria-sort', 'none');
        cy.contains('th button', 'Email').focus().type('{enter}');
        cy.contains('th', 'Email').should('have.attr', 'aria-sort', 'ascending');
        cy.contains('th button', 'Email').should('have.focus').type('{enter}');
        cy.contains('th', 'Email').should('have.attr', 'aria-sort', 'descending');
    });

    it('walks through the tabs of a page with the arrow keys', () => {
        cy.login('admin@admin-lists-test.local', 'admin9000', 'admin-lists-test.local');
        cy.userOpenTenantOverview();
        const tab = (name: string) => cy.get(`#${name}_SECTION_NAV`);
        const expectOpen = (name: string, list: string) => {
            cy.get('[role="tablist"] [role="tab"][aria-selected="true"]').should('have.length', 1)
                .and('have.id', `${name}_SECTION_NAV`).and('have.attr', 'aria-controls', `${name}_SECTION_NAV-panel`);
            cy.get(`#${name}_SECTION_NAV-panel`).should('have.attr', 'role', 'tabpanel')
                .and('have.attr', 'aria-labelledby', `${name}_SECTION_NAV`)
                .and('contain.text', list);
        };
        expectOpen('MEMBERS', 'Member List');

        // The arrows only move the focus, so walking past a tab does not load its list
        tab('MEMBERS').focus().type('{rightArrow}');
        tab('ROLES').should('have.focus');
        expectOpen('MEMBERS', 'Member List');
        cy.focused().type('{enter}');
        expectOpen('ROLES', 'Role List');
        cy.location('hash').should('eq', '#ROLES');

        cy.focused().type('{end}');
        tab('GROUPS').should('have.focus').type('{rightArrow}');
        tab('MEMBERS').should('have.focus').type('{leftArrow}');
        tab('GROUPS').should('have.focus').type('{enter}');
        expectOpen('GROUPS', 'Group List');
    });

    it('calls a dialog by its title, also one on top of another', () => {
        /** The dialog on top is named by the title in it, which is not the title of a dialog below */
        const expectNamedByTitle = (title = '') => {
            cy.get('ngb-modal-window').last().should(($dialog) => {
                const $name = $dialog.find(`#${$dialog.attr('aria-labelledby')}`);
                expect($name.closest('.modal-title'), 'title that names the dialog').to.have.length(1);
                expect($name.text(), 'name of the dialog').to.match(/\S/).and.to.contain(title);
            });
        };
        const close = () => cy.get('ngb-modal-window').last().find('button[aria-label="Close"]').click();
        adminLogin();
        cy.goToAdminPage('GP01');
        cy.contains('button', 'Create Group').click();
        expectNamedByTitle('Create Group');
        cy.get('ngb-modal-window button[aria-label="Choose tenant"]').click();
        cy.get('ngb-modal-window').should('have.length', 2);
        expectNamedByTitle();
        cy.get('ngb-modal-window button[aria-label="Define conditions for Domain"]').click();
        cy.get('ngb-modal-window').should('have.length', 3);
        expectNamedByTitle('Filter Domain');
        close();
        cy.get('ngb-modal-window').should('have.length', 2);
        close();
        cy.get('ngb-modal-window').should('have.length', 1);
        expectNamedByTitle('Create Group');
        close();
        cy.get('ngb-modal-window').should('not.exist');
    });

    it('names the controls of a picker', () => {
        adminLogin();
        cy.goToAdminPage('UR02');
        cy.get('button[aria-label="Choose user"]').click();
        cy.get('ngb-modal-window input[aria-label="Email"]').type('admin@admin-lists-test.local{enter}');
        cy.get('ngb-modal-window input[aria-label="Select Admin admin@admin-lists-test.local"]').click().should('be.checked');
        cy.get('ngb-modal-window').contains('button', 'Select').click();
        cy.contains('button', 'Continue').click();
        cy.contains('app-op-title', 'admin@admin-lists-test.local').should('be.visible');
    });

    it('gives each admin page a title of its own', () => {
        adminLogin();
        cy.title().should('equal', 'Administration | My Identity');
        ([['TN01', 'Manage Tenants'], ['UR01', 'Manage Users'], ['RL01', 'Manage Roles'], ['KY01', 'Signing Keys']])
            .forEach(([page, title]) => {
                cy.get(`admin-nav-bar a[href="/admin/${page}"]`).click();
                cy.title().should('equal', `${title} | My Identity`);
            });
    });
});
