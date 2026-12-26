import {normalizeDevLink} from '../support/helpers';

/**
 * A link in an email is good for one thing only (RFC 8725 §3.11 and §3.12: tokens of different kinds must not be
 * taken for each other).
 *
 * The attack: somebody gets to see the link that confirms an address (a forwarded email, the log of a proxy), opens the
 * page that sets a new password with the token of that link and enters a password of their own. If the server takes it,
 * they have the account and its owner is locked out.
 *
 * The first test registers the organization that the others go on with. Reading an email from the
 * fake SMTP server stands in for the user's mailbox.
 */
describe('What a link in an email is good for', () => {
    const SMTP_SERVER = 'http://127.0.0.1:8899/__test__/emails';
    const ts = Date.now().toString(36);
    const DOMAIN = `link-purpose-${ts}.com`;
    const EMAIL = `admin@${DOMAIN}`;
    const PASSWORD = 'ownerPass123';
    const NEW_PASSWORD = 'ownerPass456';
    const ATTACKER_PASSWORD = 'attackerPass1';

    function linkFromMail(subject: string, path: string): Cypress.Chainable<string> {
        return cy.request({url: `${SMTP_SERVER}/latest`, qs: {to: EMAIL, subject, timeoutMs: 15000}}).then(({body}) =>
            normalizeDevLink(body.links.find((l: string) => l.includes(path)).replace(/[\])>]+$/, '')));
    }

    function enterNewPassword(password: string) {
        cy.get('#password').type(password);
        cy.get('#confirmPassword').type(password);
        cy.contains('button', 'Reset Password').click();
    }

    function logIn(password: string) {
        cy.visit(`/login?client_id=${DOMAIN}`);
        cy.get('#username', {timeout: 15000}).type(EMAIL);
        cy.get('#password').type(password);
        cy.get('#login-btn').click();
        cy.location('pathname', {timeout: 15000}).should('eq', '/home');
    }

    it('registers the organization', () => {
        cy.visit('/register');
        cy.get('#orgName').type(`Link Purpose ${ts}`);
        cy.get('#domain').type(`${DOMAIN}{enter}`);
        cy.get('#username').type('Link Purpose Admin');
        cy.get('#email').type(EMAIL);
        cy.get('#password').type(PASSWORD);
        cy.contains('button', 'Create Tenant').click();

        cy.location('pathname').should('eq', '/login');
        cy.get('[data-notice]').should('contain.text', 'Open the link in it to confirm your address');
    });

    it('does not set a new password with the link that confirms the address', () => {
        linkFromMail('Thank you for signing up', '/verify-email/').then((link) => {
            const token = new URL(link).pathname.split('/').pop();
            cy.visit(`/reset-password/${token}?client_id=${DOMAIN}`);
            enterNewPassword(ATTACKER_PASSWORD);
            // The answer of the page, whatever it is
            cy.get('.alert').should('be.visible').and('contain.text', 'This link can’t be used any more');

            // The owner has noticed nothing: their link and their password work
            cy.visit(link);
            cy.get('[data-notice]').should('contain.text', 'Email Verified');
        });
        logIn(PASSWORD);
    });

    it('sets a new password with the link that is for it', () => {
        cy.visit(`/forgot-password?client_id=${DOMAIN}`);
        cy.get('#email').type(EMAIL);
        cy.contains('button', 'Send Reset Instructions').click();
        cy.contains('Check Your Email').should('be.visible');

        linkFromMail('Reset your password', '/reset-password/').then((link) => cy.visit(link));
        enterNewPassword(NEW_PASSWORD);
        cy.contains('Password Reset Successful').should('be.visible');
        cy.location('pathname', {timeout: 10000}).should('eq', '/login');
        logIn(NEW_PASSWORD);
    });
});
