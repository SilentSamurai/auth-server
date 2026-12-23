/**
 * Keyboard use, labels and page titles — E2E
 *
 * The tiles of both home pages can be reached with Tab and open with Enter. The table headers
 * sort with the keyboard and say how the table is sorted. Every admin page has a title of its
 * own.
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
