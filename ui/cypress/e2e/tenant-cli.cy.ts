import type {AuthIdpRun} from '../auth-idp-tasks';

/**
 * auth-idp, the command line for tenant admins: the sign-in through the browser in a tenant where nobody set anything
 * up, commands whose results show up in the UI, and how an admin registers the client again after deleting it. The command is the real one, started by the tasks in auth-idp-tasks.ts.
 */
describe('Tenant CLI', () => {
    const DOMAIN = 'tenant-cli-test.local';
    const ADDRESS = `http://localhost:9001/${DOMAIN}`;
    const EMAIL = `admin@${DOMAIN}`;
    const PASSWORD = 'admin9000';
    // Unique per run, so that a retry against the same app finds nothing in its way
    const suffix = Date.now();
    const ALIAS = `cli-${suffix}`;
    const NAME = `auth-idp ${suffix}`;
    const ROLE = `cli-role-${suffix}`;

    const authIdp = (...args: string[]) => cy.task<AuthIdpRun>('authIdp', args);

    before(function () {
        cy.task<boolean>('authIdpIsBuilt').then((built) => {
            if (!built) this.skip();
        });
    });

    /** Opens the address that "auth-idp login" prints and signs in there, up to the question for consent. */
    function signInFromTerminal(clientName = 'auth-idp', ...options: string[]) {
        cy.clearAllCookies();
        cy.task<string>('authIdpLogin', [ADDRESS, ...options]).then((url) => cy.visit(url));
        cy.get('#username').should('be.visible').type(EMAIL);
        cy.get('#password').should('be.visible').type(PASSWORD);
        cy.get('#login-btn').click();
        cy.contains(`${clientName} is requesting access`).should('be.visible');
        cy.contains('Maintain access when you are not present').should('be.visible');
        return cy.url().then((url) => new URL(new URL(url).searchParams.get('redirect_uri')!).origin);
    }

    it('tells an admin what to register if the client is missing, and accepts what the admin registers', () => {
        cy.task<AuthIdpRun>('authIdp', ['login', ADDRESS, '--no-browser', '--client-id', `${DOMAIN}.${ALIAS}`]).then(({exitCode, output}) => {
            expect(exitCode).to.equal(1);
            // The values that the form gets below
            expect(output).to.match(/Redirect URIs +http:\/\/127\.0\.0\.1\/callback\n/);
            expect(output).to.match(/Allowed Scopes +openid profile email offline_access\n/);
            expect(output).to.match(/Public Client +on\n/);
            expect(output).to.match(/Require PKCE +on\n/);
        });

        cy.login(EMAIL, PASSWORD, DOMAIN);
        cy.userOpenClientList();
        cy.get('#CREATE_CLIENT_BTN').click();
        cy.get('#name').type(NAME);
        cy.get('#alias').type(ALIAS);
        cy.get('#redirectUris').type('http://127.0.0.1/callback');
        cy.get('#allowedScopes').type('openid profile email offline_access');
        cy.get('#isPublic').check();
        cy.get('#requirePkce').check();
        cy.get('.modal-footer').contains('button', 'Create').click();
        cy.contains('td', NAME).should('exist');

        signInFromTerminal(NAME, '--client-id', `${DOMAIN}.${ALIAS}`);
    });

    it('stays signed out when the person does not agree', () => {
        signInFromTerminal().then((origin) => {
            cy.contains('button', 'Deny').click();
            cy.origin(origin, () => {
                cy.contains('h1', 'The sign-in failed').should('be.visible');
                cy.contains('The sign-in was cancelled.').should('be.visible');
            });
        });
        cy.task<AuthIdpRun>('authIdpLoginResult').its('exitCode').should('equal', 1);
        authIdp('status').its('exitCode').should('equal', 3);
    });

    it('signs in through the browser, and its changes show up in the UI', () => {
        signInFromTerminal().then((origin) => {
            cy.contains('button', 'Approve').click();
            cy.origin(origin, () => {
                cy.contains('h1', "You're signed in").should('be.visible');
            });
        });
        cy.task<AuthIdpRun>('authIdpLoginResult').then(({exitCode, output}) => {
            expect(exitCode).to.equal(0);
            expect(output).to.contain(`Signed in to ${DOMAIN} as ${EMAIL}. You are an admin of this tenant.`);
        });

        // Signing out in the same browser leaves the command signed in
        cy.visit(`/login?client_id=${DOMAIN}`);
        cy.contains('Continue your login').should('be.visible');
        cy.contains('button', 'Logout').click();
        cy.get('#username').should('be.visible');
        cy.task('authIdpEndAccessToken');
        authIdp('status').its('exitCode').should('equal', 0);

        authIdp('role', 'create', ROLE, '--description', 'Made in a terminal').its('output').should('contain', `Created the role ${ROLE}.`);
        // cy.login clears only the cookies of the page it starts from, which is the one of the command
        cy.clearAllCookies();
        cy.login(EMAIL, PASSWORD, DOMAIN);
        cy.userOpenTenantOverview();
        cy.contains('button', 'Roles').click();
        cy.contains('td', ROLE).should('exist');

        // Without a person to ask, the command changes nothing
        authIdp('role', 'delete', ROLE).then(({exitCode, output}) => {
            expect(exitCode).to.equal(4);
            expect(output).to.contain('Nothing was changed.');
        });
        cy.reload();
        cy.contains('button', 'Roles').click();
        cy.contains('td', ROLE).should('exist');

        authIdp('role', 'delete', ROLE, '--yes').its('exitCode').should('equal', 0);
        cy.reload();
        cy.contains('button', 'Roles').click();
        cy.contains('td', 'TENANT_ADMIN').should('exist');
        cy.contains('td', ROLE).should('not.exist');
    });
});
