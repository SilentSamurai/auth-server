import {finishLoginAtApp} from '../support/helpers';

/**
 * A stolen authorization code of a confidential client.
 *
 * The user signs in to a web app that keeps a client_secret on its server. The attacker got hold of the code that the
 * browser took to the app, starts a sign-in of their own and puts the stolen code in its place. The attacker knows the
 * client_id, which is in the address of every sign-in, but not the secret.
 *
 * RFC 6749 §4.1.3: the server must require client authentication for a confidential client, so the attacker is told
 * invalid_client and sees no token of the user.
 *
 * Everything goes through the UI and the sample app against the real backend. cy.intercept only reads the traffic.
 */
describe('Stolen authorization code of a confidential client', () => {

    const DOMAIN = 'code-grant-auth-test.local';
    const EMAIL = `admin@${DOMAIN}`;
    const PASSWORD = 'admin9000';

    // Redeems a code with nothing but the client_id: what an attacker has
    const NO_SECRET_PAGE = 'http://localhost:3000/no-pkce.html';
    const BROWSER_APP = 'http://localhost:3000/consent-app.html';

    const suffix = Date.now().toString(36);
    let webAppId: string;
    let browserAppId: string;

    before(() => {
        cy.login(EMAIL, PASSWORD, DOMAIN);
        registerClient(`web-app-${suffix}`, NO_SECRET_PAGE, 'Confidential').then((id) => {
            webAppId = id;
        });
        registerClient(`browser-app-${suffix}`, BROWSER_APP, 'Public').then((id) => {
            browserAppId = id;
        });
    });

    function registerClient(name: string, redirectUri: string, type: 'Confidential' | 'Public'): Cypress.Chainable<string> {
        cy.userOpenClientList();
        cy.get('#CREATE_CLIENT_BTN').click();
        cy.get('#name').type(name);
        cy.get('#alias').type(name);
        cy.get('#redirectUris').type(redirectUri);
        cy.get('#allowedScopes').type('openid profile email');
        if (type === 'Public') {
            cy.get('#isPublic').check();
            cy.get('#requirePkce').check();
        }
        cy.intercept('POST', '**/api/clients/create').as('createClient');
        cy.get('.modal-footer').contains('button', 'Create').click();
        cy.wait('@createClient').its('response.statusCode').should('be.oneOf', [200, 201]);
        if (type === 'Confidential') {
            cy.contains('Client Secret').should('be.visible');
            cy.get('.modal-footer').contains('button', 'Close').click();
        }
        cy.get('ngb-modal-window').should('not.exist');

        cy.contains('td a', name).click();
        cy.contains('.badge', type).should('be.visible');
        return cy.url().should('include', '/CL02/').then((url) => url.split('?')[0].split('/').pop()!);
    }

    function enterCredentials() {
        cy.get('#username').should('be.visible').type(EMAIL);
        cy.get('#password').should('be.visible').type(PASSWORD);
        cy.get('#login-btn').click();
    }

    beforeEach(() => {
        // Visiting "/" first keeps Cypress within the UI's origin, see consent-screen-flow.cy.ts
        cy.visit('/');
        cy.clearAllCookies();
    });

    it('does not give the attacker a token of the user', () => {
        // The user signs in to the web app. The browser takes the code to its redirect URI, where the server of the
        // app would redeem it. The sample page leaves the code alone, because it did not start this sign-in.
        cy.visit(`/api/oauth/authorize?${new URLSearchParams({
            response_type: 'code',
            client_id: webAppId,
            redirect_uri: NO_SECRET_PAGE,
            scope: 'openid profile email',
            state: 'state-of-the-user',
        })}`);
        enterCredentials();
        finishLoginAtApp(NO_SECRET_PAGE);
        cy.get('#decodedToken').should('contain.text', 'state mismatch');

        cy.url().then((callback) => {
            const code = new URL(callback).searchParams.get('code')!;

            // The attacker has no session of the user, and starts a sign-in of their own
            cy.clearAllCookies();
            cy.visit(`${NO_SECRET_PAGE}?client_id=${webAppId}`);
            cy.get('#login-btn').click();
            cy.get('#username').should('be.visible');
            cy.url().then((loginPage) => {
                const state = new URL(loginPage).searchParams.get('state')!;

                cy.intercept('POST', '**/api/oauth/token*').as('redeem');
                cy.visit(`${NO_SECRET_PAGE}?${new URLSearchParams({client_id: webAppId, code, state})}`);
            });

            cy.wait('@redeem').then(({request, response}) => {
                expect(request.body).to.include({client_id: webAppId, code});
                expect(request.body).not.to.have.property('client_secret');
                expect({
                    status: response?.statusCode,
                    error: response?.body.error,
                    gotToken: 'access_token' in response?.body,
                }).to.deep.equal({status: 401, error: 'invalid_client', gotToken: false});
            });
            cy.get('#error-code').should('have.text', 'invalid_client');
            cy.get('#decodedToken').should('be.empty');
        });
    });

    // The legitimate use: an app in the browser cannot keep a secret, and proves with PKCE that the code is its own
    it('still lets a public client redeem its own code without a secret', () => {
        cy.visit(BROWSER_APP);
        cy.get('#login-btn').invoke('attr', 'data-client-id', browserAppId).click();
        cy.intercept('POST', '**/api/oauth/token*').as('redeem');
        enterCredentials();
        finishLoginAtApp(BROWSER_APP);

        cy.wait('@redeem').then(({request, response}) => {
            expect(request.body).to.include({client_id: browserAppId});
            expect(request.body).not.to.have.property('client_secret');
            expect(response?.statusCode).to.equal(200);
        });
        cy.get('#decodedToken').should('contain.text', DOMAIN);
    });
});
