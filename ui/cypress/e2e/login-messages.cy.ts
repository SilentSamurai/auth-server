/**
 * What the login page says when a login does not work, and how the user goes on from there.
 */
describe('Login messages', () => {
    const DOMAIN = 'login-messages-test.local';
    const EMAIL = `admin@${DOMAIN}`;
    const PASSWORD = 'admin9000';

    function openLogin() {
        cy.visit(`/login?client_id=${DOMAIN}`);
        cy.get('#username', {timeout: 15000}).should('be.visible');
    }

    function submit(email: string, password: string) {
        cy.get('#username').clear().type(email);
        cy.get('#password').clear().type(password);
        cy.get('#login-btn').click();
    }

    function expectNoTechnicalText() {
        cy.get('app-authorize').invoke('text').should((text) => {
            expect(text).not.to.match(/Http failure|https?:\/\/|Bad Request|Forbidden|\b[45]\d\d\b/);
        });
    }

    it('says that the email or password is wrong, and waits in the password field', () => {
        openLogin();
        submit(EMAIL, 'wrong-password');

        cy.get('[data-error]').should('be.visible').and('contain.text', 'Invalid email or password');
        expectNoTechnicalText();
        cy.focused().should('have.id', 'password');

        // The same page takes the right password
        cy.get('#password').clear().type(PASSWORD);
        cy.get('#login-btn').click();
        cy.location('pathname', {timeout: 15000}).should('eq', '/home');
    });

    it('says the same for an address without an account', () => {
        openLogin();
        submit(`nobody-${Date.now()}@${DOMAIN}`, 'wrong-password');

        cy.get('[data-error]').should('be.visible').and('contain.text', 'Invalid email or password');
        expectNoTechnicalText();
    });

    it('says when the sign-in has timed out, and starts over', () => {
        openLogin();
        // The browser drops the cookie of the sign-in by itself after 15 minutes
        cy.clearCookies();
        submit(EMAIL, PASSWORD);

        cy.get('app-authorize[data-view="error"]').should('exist');
        cy.contains('timed out').should('be.visible');
        expectNoTechnicalText();
        cy.contains('button', 'Start Over').click();

        cy.get('app-authorize[data-view="login"]', {timeout: 15000}).should('exist');
        submit(EMAIL, PASSWORD);
        cy.location('pathname', {timeout: 15000}).should('eq', '/home');
    });
});
