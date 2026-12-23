/**
 * Tenant Issuer: E2E
 *
 * A relying party that knows only the tenant's issuer can log a user in.
 *
 * external-user-app/index.html configures openid-client 6.8.4 with the issuer of shire.local.
 * The library derives the discovery address from it and rejects the document unless its
 * `issuer` is identical (OIDC Discovery 1.0 §4.3), then rejects the ID token unless its
 * `iss` is identical too (OIDC Core 1.0 §3.1.3.7).
 *
 * The test drives the RP page and the login UI only; cy.intercept just reads the traffic.
 */

function jwtPayload(token: string): any {
    const base64 = token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
    return JSON.parse(atob(base64 + '='.repeat((4 - (base64.length % 4)) % 4)));
}

describe('Tenant issuer', () => {

    const RP_URL = 'http://localhost:3000/';
    const RP_CLIENT_ID = Cypress.env('shireTenantAdminClientId');
    const WELL_KNOWN = '/.well-known/openid-configuration';

    beforeEach(() => {
        cy.clearAllCookies();
        cy.clearAllLocalStorage();
        cy.visit('/');
        cy.window().then((win) => win.sessionStorage.clear());
    });

    it('logs in through a client that was given only the issuer', () => {
        cy.intercept('GET', `**/${RP_CLIENT_ID}${WELL_KNOWN}`, (req) => {
            // Always a full response: a 304 revalidation has no body
            delete req.headers['if-none-match'];
        }).as('rpDiscovery');
        // Only the RP's code exchange (redirect_uri on localhost:3000), not the UI's own token calls
        cy.intercept('POST', '**/api/oauth/token*', (req) => {
            const body = typeof req.body === 'string' ? req.body : JSON.stringify(req.body ?? {});
            if (decodeURIComponent(body).includes('localhost:3000')) {
                req.alias = 'rpCodeExchange';
            }
        });

        cy.visit(RP_URL);

        // The document names the address it was fetched from
        cy.wait('@rpDiscovery').then(({request, response}) => {
            expect(response?.statusCode).to.equal(200);
            expect(response?.body.issuer).to.equal(request.url.replace(WELL_KNOWN, ''));
            expect(response?.body.issuer).to.match(new RegExp(`/${RP_CLIENT_ID}$`));
            cy.wrap(response?.body.issuer).as('issuer');
        });

        cy.get('#login-btn').click();
        cy.url().should('include', '/authorize');

        cy.get('#username').should('be.visible').type(Cypress.env('shireTenantAdminEmail'));
        cy.get('#password').should('be.visible').type(Cypress.env('shireTenantAdminPassword'));
        cy.get('#login-btn').click();

        // Consent is DB-backed: approve it if this user/client has not granted it yet
        cy.url({timeout: 15000}).should('not.include', 'view=login');
        cy.url().then((url) => {
            if (url.includes('/authorize')) {
                cy.get('app-authorize').invoke('attr', 'data-view').then((view) => {
                    if (view === 'consent') {
                        cy.contains('button', 'Approve').should('be.visible').click();
                    }
                });
            }
        });

        cy.url({timeout: 10000}).should('include', 'localhost:3000');

        // Both tokens carry that issuer
        cy.wait('@rpCodeExchange').then(({response}) => {
            expect(response?.statusCode).to.equal(200);
            cy.get('@issuer').then((issuer) => {
                expect(jwtPayload(response?.body.id_token).iss).to.equal(issuer);
                expect(jwtPayload(response?.body.access_token).iss).to.equal(issuer);
            });
        });

        // The RP accepted them and shows the login
        cy.get('#login-btn', {timeout: 10000}).should('contain', 'Logout');
        cy.get('@issuer').then((issuer) => {
            cy.get('#decodedToken').should('contain', `"iss": "${issuer}"`);
        });
    });
});
