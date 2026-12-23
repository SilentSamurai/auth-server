import {normalizeDevLink} from '../support/helpers';

/**
 * From registering an organization to the first login and a new password, through the links in
 * the emails. Every link ends on a page that says what happened and leads on to the login of the
 * right client, also when it was used before or is not valid.
 *
 * The first test registers the organization that the others go on with. Reading an email from the
 * fake SMTP server stands in for the user's mailbox.
 */
describe('Links in emails', () => {
    const SMTP_SERVER = 'http://127.0.0.1:8899/__test__/emails';
    const ts = Date.now().toString(36);
    const DOMAIN = `mail-links-${ts}.com`;
    const ORGANIZATION = `Mail Links ${ts}`;
    const EMAIL = `admin@${DOMAIN}`;
    const PASSWORD = 'mailLinks123';
    const NEW_PASSWORD = 'mailLinks456';

    // The links the user has received so far, to open them more than once
    const links: Record<string, string> = {};

    function openLinkFromMail(subject: string, path: string) {
        cy.request({url: `${SMTP_SERVER}/latest`, qs: {to: EMAIL, subject, timeoutMs: 15000}}).then(({body}) => {
            const link = body.links.find((l: string) => l.includes(path)).replace(/[\])>]+$/, '');
            links[path] = normalizeDevLink(link);
            cy.visit(links[path]);
        });
    }

    function expectNotice(text: string) {
        cy.location('pathname').should('eq', '/login');
        cy.get('[data-notice]').should('be.visible').and('contain.text', text);
        // The client is known, so nobody asks for its ID
        cy.get('[data-client-name]').should('contain.text', ORGANIZATION).and('contain.text', DOMAIN);
        cy.get('#client_id').should('not.exist');
    }

    function logIn(password: string) {
        cy.get('#login-again-btn').click();
        cy.get('#username', {timeout: 15000}).type(EMAIL);
        cy.get('#password').type(password);
        cy.get('#login-btn').click();
    }

    it('registers the organization and says what to do next', () => {
        cy.visit('/register');
        cy.get('#orgName').type(ORGANIZATION);
        cy.get('#domain').type(`${DOMAIN}{enter}`);
        cy.get('#username').type('Mail Links Admin');
        cy.get('#email').type(EMAIL);
        cy.get('#password').type(PASSWORD);
        cy.contains('button', 'Create Tenant').click();

        expectNotice('Open the link in it to confirm your address');
    });

    it('does not log in before the address is confirmed, and says why', () => {
        cy.visit(`/login?client_id=${DOMAIN}`);
        cy.get('#username', {timeout: 15000}).type(EMAIL);
        cy.get('#password').type(PASSWORD);
        cy.get('#login-btn').click();

        cy.get('[data-error]').should('be.visible')
            .and('contain.text', 'not confirmed yet')
            .and('contain.text', 'Open the link in the email');
        cy.location('pathname').should('eq', '/authorize');

        // Somebody who doesn't know the password learns nothing about the account
        cy.get('#password').clear().type('wrong-password');
        cy.get('#login-btn').click();
        cy.get('[data-error]').should('contain.text', 'Invalid email or password')
            .and('not.contain.text', 'confirmed');
    });

    it('confirms the address, and counts a second click as a success too', () => {
        openLinkFromMail('Thank you for signing up', '/verify-email/');
        expectNotice('Email Verified');

        cy.then(() => cy.visit(links['/verify-email/']));
        expectNotice('Email Verified');

        logIn(PASSWORD);
        cy.location('pathname', {timeout: 15000}).should('eq', '/home');
    });

    it('explains where the other links lead', () => {
        // The server redirects to these addresses (srv/tests/auth/email-links.integration.spec.ts)
        cy.visit(`/login?verified=false&reason=expired&client_id=${DOMAIN}`);
        expectNotice('This link has expired');
        cy.visit(`/login?emailChanged=true&client_id=${DOMAIN}`);
        expectNotice('Your email address has been changed');
        cy.visit(`/login?emailChanged=false&client_id=${DOMAIN}`);
        expectNotice('can’t be used any more');
    });

    it('explains a verification link that is not valid', () => {
        cy.visit(`http://localhost:9001/api/oauth/verify-email/not-a-token?client_id=${DOMAIN}`);

        expectNotice('This link is not valid');
        cy.contains('a', 'Forgot Password').click();
        cy.location('pathname').should('eq', '/forgot-password');
        cy.location('search').should('contain', DOMAIN);
    });

    it('sets a new password once', () => {
        cy.visit(`/forgot-password?client_id=${DOMAIN}`);
        cy.get('#email').type(EMAIL);
        cy.contains('button', 'Send Reset Instructions').click();
        cy.contains('Check Your Email').should('be.visible');

        openLinkFromMail('Reset your password', '/reset-password/');
        cy.contains('8 to 20 characters, starting with a letter').should('be.visible');
        cy.get('#password').type('1234567890').blur();
        cy.get('#password-error').should('be.visible');
        cy.contains('button', 'Reset Password').should('be.disabled');

        cy.get('#password').clear().type(NEW_PASSWORD);
        cy.get('#confirmPassword').type(NEW_PASSWORD);
        cy.contains('button', 'Reset Password').click();
        cy.contains('Password Reset Successful').should('be.visible');
        cy.location('pathname', {timeout: 10000}).should('eq', '/login');
        expectNotice('Your password has been changed');
        logIn(NEW_PASSWORD);
        cy.location('pathname', {timeout: 15000}).should('eq', '/home');
    });

    it('offers a new link for a reset link that was used', () => {
        cy.visit(links['/reset-password/']);
        cy.get('#password').type('mailLinks789');
        cy.get('#confirmPassword').type('mailLinks789');
        cy.contains('button', 'Reset Password').click();

        cy.get('.alert-warning').should('be.visible').and('contain.text', 'can’t be used any more');
        cy.contains('a', 'Send a new link').click();
        cy.location('pathname').should('eq', '/forgot-password');
        cy.location('search').should('contain', DOMAIN);
        cy.get('#email').should('be.visible');
    });
});
