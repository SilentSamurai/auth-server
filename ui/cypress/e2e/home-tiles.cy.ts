/**
 * The tiles of the home pages
 *
 * Every tile of the tenant home page leads to the tenant page with the list the tile is about, and the bar on top of
 * the admin home page leads to the group of tiles it names. Reads only.
 */
describe('Home page tiles', () => {

    describe('of a tenant admin', () => {
        beforeEach(() => {
            cy.login(Cypress.env('shireTenantAdminEmail'), Cypress.env('shireTenantAdminPassword'),
                Cypress.env('shireTenantAdminClientId'));
        });

        ([
            ['Manage Members', 'MEMBERS', 'Member List', 'admin@shire.local'],
            ['Manage Roles', 'ROLES', 'Role List', 'Editor'],
            ['Manage Apps', 'APPS', 'Created Apps', 'Shire Portal'],
            ['Manage Subscriptions', 'SUBSCRIPTIONS', 'Subscribed Apps', null],
            ['Manage OAuth Clients', 'CLIENTS', 'Clients', 'Shire Mobile'],
            ['Manage Groups', 'GROUPS', 'Group List', 'Hobbits'],
        ] as [string, string, string, string | null][]).forEach(([tile, tab, list, entry]) => {
            it(`${tile} opens the list "${list}"`, () => {
                cy.contains('app-tile', tile).click();
                cy.location('pathname').should('match', /^\/TN02\/[0-9a-f-]{36}$/);
                cy.location('hash').should('eq', `#${tab}`);
                cy.get(`#${tab}_SECTION_NAV`).should('have.attr', 'aria-selected', 'true');
                cy.contains('.a-table-caption', list).should('be.visible');
                if (entry) {
                    cy.contains('td', entry).should('exist');
                }
            });
        });
    });

    it('the bar of the admin home page leads to a group of tiles', () => {
        cy.viewport(1000, 500);
        cy.adminLogin(Cypress.env('superAdminEmail'), Cypress.env('superAdminPassword'));

        const expectOnScreen = (tile: string, onScreen: boolean) => {
            cy.contains('app-tile', tile).should(($tile) => {
                const {top, bottom} = $tile[0].getBoundingClientRect();
                expect(top >= 0 && bottom <= 500, `${tile} on screen`).to.equal(onScreen);
            });
        };
        expectOnScreen('Display Group', false);
        cy.contains('app-launchpad .nav button', 'Groups').click();
        expectOnScreen('Display Group', true);
        cy.contains('app-tile', 'Display Group').click();
        cy.location('pathname').should('eq', '/admin/GP02');
    });
});
