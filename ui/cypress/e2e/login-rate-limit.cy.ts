/**
 * Guessing a password on the login page.
 *
 * Someone who knows the email address of a user types one password after the other. The server has
 * to stop them (RFC 6749 §4.3.2 demands it for the token endpoint, and the login page checks the
 * same passwords), and the page has to say why, because the user may be the one who is typing.
 *
 * That a few wrong passwords do no harm is covered by login-messages.cy.ts.
 */
describe('Too many wrong passwords', () => {
    // No other spec may log in with this user, who cannot for a while after this one
    const DOMAIN = 'login-rate-limit-test.local';
    const EMAIL = `admin@${DOMAIN}`;

    /** The server has to stop checking passwords after this many wrong ones, or earlier. */
    const MAX_GUESSES = 20;
    /** How many wrong passwords the test types if nothing stops it. */
    const GUESSES = 25;
    const TOO_MANY = /too (many|often)/i;

    /** Types wrong passwords until the page says that there were too many. Yields the last answer. */
    function guess(typed = 1): Cypress.Chainable<{ typed: number; message: string }> {
        cy.get('#password').clear().type(`wrong-password-${typed}`);
        cy.get('#login-btn').click();
        cy.wait('@login');
        return cy.get('[data-error]').should('be.visible').invoke('text').then((text) => {
            const message = text.trim();
            if (TOO_MANY.test(message) || typed === GUESSES) {
                return cy.wrap({typed, message});
            }
            // The page selects what is in the field, for the next attempt
            cy.focused().should('have.id', 'password');
            return guess(typed + 1);
        });
    }

    it('are answered with a message that says so, after 20 at the latest, also on the sign-up page', () => {
        cy.intercept('POST', '**/api/oauth/login').as('login');
        cy.visit(`/login?client_id=${DOMAIN}`);
        cy.get('#username', {timeout: 15000}).should('be.visible').type(EMAIL);

        guess().then(({typed, message}) => {
            expect(message, `message after ${typed} wrong passwords`).to.match(TOO_MANY);
            // The one after the last guess is the first that gets this answer
            expect(typed, 'wrong passwords typed').to.be.at.most(MAX_GUESSES + 1);
        });

        // The sign-up checks the password of an address that has an account, so it must not be a way around the limit
        cy.visit(`/signup?client_id=${DOMAIN}`);
        cy.get('#name', {timeout: 15000}).should('be.visible').type('Admin');
        cy.get('#email').type(EMAIL);
        cy.get('#password').type('WrongPass9000');
        cy.contains('button', 'Sign Up').click();
        cy.contains('.alert', 'Signup failed!').invoke('text').should('match', TOO_MANY);
    });
});
