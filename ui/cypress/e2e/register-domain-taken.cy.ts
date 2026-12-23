/**
 * Registering an organization whose domain somebody else has: the user goes back to that field
 * and does not lose what they have typed.
 */
describe('Register a domain that is taken', () => {
    const TAKEN = 'shire.local';
    const ts = Date.now().toString(36);
    const FREE = `second-try-${ts}.com`;

    it('goes back to the domain, and registers another one', () => {
        cy.visit('/register');
        cy.get('#orgName').type('Second Try');
        // Enter is enough to go on
        cy.get('#domain').type(`${TAKEN}{enter}`);
        cy.focused().should('have.id', 'username').type('Second Try Admin');
        cy.get('#email').type(`admin@${FREE}`);
        cy.get('#password').type('short1').blur();
        cy.get('#password-error').should('contain.text', '8 to 20 characters, starting with a letter');
        cy.get('#password').clear().type('secondTry123');
        cy.contains('button', 'Create Tenant').click();

        cy.get('#domain-error').should('be.visible').and('contain.text', 'registered already');
        cy.focused().should('have.id', 'domain').and('have.value', TAKEN);
        cy.contains('button', 'Next').click();
        cy.get('#email').should('not.exist');

        cy.get('#domain').clear().type(FREE);
        cy.contains('button', 'Next').click();
        cy.get('#username').should('have.value', 'Second Try Admin');
        cy.get('#email').should('have.value', `admin@${FREE}`);
        cy.contains('button', 'Create Tenant').click();

        cy.location('pathname').should('eq', '/login');
        cy.contains('Your organization is registered').should('be.visible');
    });

    it('lets the user go back on their own', () => {
        cy.visit('/register');
        cy.get('#orgName').type('Changed My Mind');
        cy.get('#domain').type(TAKEN);
        cy.contains('button', 'Next').click();
        cy.get('#domain').should('have.attr', 'readonly');

        cy.contains('button', 'Back').click();
        cy.get('#domain').should('not.have.attr', 'readonly');
        cy.get('#domain').should('have.value', TAKEN);
    });
});
