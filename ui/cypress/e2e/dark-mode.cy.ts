/**
 * Dark mode
 *
 * The button in the corner switches between the light and the dark look. The choice outlives a reload and a sign-out,
 * and holds in every section. Without a choice the look follows the system, so the test starts from whichever that is.
 */
describe('Dark mode', () => {
    const toggle = () => cy.get('button[aria-label="Toggle theme"]').click();

    /** Checks what the user sees: light text on a dark page or the other way round */
    function expectDark(dark: boolean) {
        cy.get('body').should(($body) => {
            const brightness = (color: string) => color.match(/\d+/g)!.slice(0, 3).reduce((sum, c) => sum + Number(c), 0);
            const {backgroundColor, color} = getComputedStyle($body[0]);
            expect(brightness(backgroundColor) < brightness(color), 'dark page').to.equal(dark);
        });
    }

    it('is switched with the button, and stays through a reload', () => {
        cy.visit('/welcome');
        cy.get('html').then(($html) => {
            const startsDark = $html.attr('data-bs-theme') === 'dark';
            expectDark(startsDark);

            toggle();
            expectDark(!startsDark);
            cy.reload();
            expectDark(!startsDark);

            toggle();
            expectDark(startsDark);
            cy.reload();
            expectDark(startsDark);
        });
    });

    [true, false].forEach((dark) => {
        it(`keeps the ${dark ? 'dark' : 'light'} look in both sections and after signing out`, () => {
            // Clears the storage, so the choice is made after it
            cy.adminLogin(Cypress.env('superAdminEmail'), Cypress.env('superAdminPassword'));
            cy.get('html').then(($html) => {
                if (($html.attr('data-bs-theme') === 'dark') !== dark) {
                    toggle();
                }
            });
            expectDark(dark);

            cy.goToAdminPage('TN01');
            expectDark(dark);
            cy.goToSecurePage('home');
            expectDark(dark);

            cy.logout();
            expectDark(dark);
        });
    });
});
