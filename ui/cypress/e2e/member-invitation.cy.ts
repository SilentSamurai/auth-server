import {normalizeDevLink} from '../support/helpers';

/**
 * Adding a person to a tenant, from the Add Member window to their first login. Reading an email from the fake SMTP
 * server stands in for the person's mailbox.
 */
describe('Member invitation', () => {
    const SMTP_SERVER = 'http://127.0.0.1:8899/__test__/emails';
    const DOMAIN = 'invitation-test.local';
    const TENANT = 'Invitation Test Tenant';
    const ADMIN = `admin@${DOMAIN}`;
    const PASSWORD = 'admin9000';
    const NEW_PASSWORD = 'ninaHere1';
    // Unique per run, so that a retry against the same app starts with new people
    const suffix = Date.now().toString(36);
    const NINA = `nina-${suffix}@people.example.com`;
    const OMAR = `omar-${suffix}@people.example.com`;
    const SVEN = `sven-${suffix}@people.example.com`;
    const RITA = `rita-${suffix}@refused.example.com`;
    // Has an account already
    const MEMBER_ELSEWHERE = 'admin@group-names-other-test.local';

    const openMembers = () => {
        cy.contains('button', 'Members').click();
        // cypress/support/e2e.ts hides the messages in the corner on each page load
        cy.get('#cypress-toast-hide').invoke('remove');
    };

    const logInAsAdmin = () => {
        cy.clearAllCookies();
        cy.login(ADMIN, PASSWORD, DOMAIN);
        cy.userOpenTenantOverview();
        openMembers();
    };

    function addMember(email: string, roles: string[] = []) {
        cy.get('#OPEN_ADD_MEMBER_DIALOG_BTN').click();
        cy.get('#add\\.member\\.name').type(email);
        for (const role of roles) {
            cy.contains('.modal-body .form-check', role).find('input').check();
        }
        cy.get('#ADD_TENANT_MEMBER_BTN').click();
        cy.get('.modal-body').should('not.exist');
    }

    function openLinkFromMail(to: string) {
        cy.clearAllCookies();
        cy.request({
            url: `${SMTP_SERVER}/latest`, qs: {to, subject: "You've been added to", timeoutMs: 15000},
        }).then(({body}) => {
            expect(body.html).to.contain(TENANT);
            cy.visit(normalizeDevLink(body.links[0].replace(/[\])>]+$/, '')));
        });
    }

    it('adds a person with a role and tells the admin that they get an email', () => {
        logInAsAdmin();
        addMember(NINA, ['TENANT_VIEWER']);
        cy.contains('We have sent them an email').should('be.visible');
        cy.contains('td', NINA).should('exist');

        cy.contains('tr', NINA).contains('View Role Assignments').click();
        cy.contains('td', 'TENANT_VIEWER').should('exist');
    });

    it('lets the person set up their account and log in', () => {
        openLinkFromMail(NINA);
        cy.location('pathname').should('match', /^\/invitation\//);
        cy.contains('h1', 'Set Up Your Account').should('be.visible');
        cy.get('[data-client-name]').should('contain.text', TENANT).and('contain.text', DOMAIN);

        cy.get('#name').type('Ni').blur();
        cy.get('#name-error').should('contain.text', 'at least 3 characters');
        cy.get('#password').type('1234567890').blur();
        cy.get('#password-error').should('be.visible');
        cy.contains('button', 'Set Up Account').should('be.disabled');

        cy.get('#name').clear().type('Nina Novak');
        cy.get('#password').clear().type(NEW_PASSWORD);
        cy.get('#confirmPassword').type(NEW_PASSWORD);
        cy.contains('button', 'Set Up Account').click();
        cy.contains('Your Account Is Ready!').should('be.visible');

        cy.location('pathname', {timeout: 10000}).should('eq', '/login');
        cy.get('[data-notice]').should('contain.text', 'Your account is ready');
        cy.get('[data-client-name]').should('contain.text', TENANT);
        cy.get('#login-again-btn').click();
        cy.get('#username', {timeout: 15000}).type(NINA);
        cy.get('#password').type(NEW_PASSWORD);
        cy.get('#login-btn').click();
        cy.location('pathname', {timeout: 15000}).should('eq', '/home');

        // The role from the Add Member window lets them see the tenant
        cy.userOpenTenantOverview();
        cy.contains('button', 'Members').click();
        cy.contains('tr', NINA).should('contain.text', 'Nina Novak');
        cy.get('#OPEN_ADD_MEMBER_DIALOG_BTN').should('be.disabled');
        cy.get(`button[data-cy-invite="${NINA}"]`).should('be.disabled');
    });

    it('explains a link that was used before', () => {
        openLinkFromMail(NINA);
        cy.get('#name').type('Nina Novak');
        cy.get('#password').type(NEW_PASSWORD);
        cy.get('#confirmPassword').type(NEW_PASSWORD);
        cy.contains('button', 'Set Up Account').click();
        cy.contains('This link can’t be used any more').should('be.visible');
        cy.contains('a', 'Send a new link').click();
        cy.location('pathname').should('eq', '/forgot-password');
        cy.location('search').should('contain', DOMAIN);
    });

    it('sends the email again', () => {
        logInAsAdmin();
        addMember(OMAR);
        cy.contains('td', OMAR).should('exist');
        cy.get(`button[data-cy-invite="${OMAR}"]`).click();
        cy.contains(`Email sent to ${OMAR}`).should('be.visible');
        cy.request({url: `${SMTP_SERVER}/list`, qs: {to: OMAR}}).its('body.emails').should('have.length', 2);

        openLinkFromMail(OMAR);
        cy.contains('h1', 'Set Up Your Account').should('be.visible');
    });

    it('leads a person who has an account to the login', () => {
        logInAsAdmin();
        addMember(MEMBER_ELSEWHERE);

        openLinkFromMail(MEMBER_ELSEWHERE);
        cy.get('#username', {timeout: 15000}).type(MEMBER_ELSEWHERE);
        cy.contains(TENANT).should('be.visible');
        cy.get('#password').type(PASSWORD);
        cy.get('#login-btn').click();
        cy.location('pathname', {timeout: 15000}).should('eq', '/home');
        cy.contains(MEMBER_ELSEWHERE).should('be.visible');
    });

    it('says so when the email could not be sent', () => {
        logInAsAdmin();
        addMember(RITA);
        cy.contains(`The email to ${RITA} could not be sent`).should('be.visible');
        cy.contains('td', RITA).should('exist');
        cy.get(`button[data-cy-invite="${RITA}"]`).click();
        cy.contains('Email not sent').should('be.visible');
    });

    it('works the same for a super admin', () => {
        cy.clearAllCookies();
        cy.adminLogin(Cypress.env('superAdminEmail'), Cypress.env('superAdminPassword'));
        cy.adminGoToTenantObjectPage(DOMAIN);
        openMembers();
        addMember(SVEN, ['TENANT_VIEWER']);
        cy.contains('We have sent them an email').should('be.visible');
        cy.contains('tr', SVEN).should('exist');
        cy.get(`button[data-cy-invite="${SVEN}"]`).click();
        cy.contains(`Email sent to ${SVEN}`).should('be.visible');

        openLinkFromMail(SVEN);
        cy.contains('h1', 'Set Up Your Account').should('be.visible');
    });
});
