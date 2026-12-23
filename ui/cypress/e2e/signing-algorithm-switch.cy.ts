/**
 * Switching a tenant's token signing algorithm — E2E
 *
 * For each algorithm a tenant can opt into (ES256, Ed25519, ML-DSA-44/65/87):
 *
 *   1. A tenant admin logs in through the login page. The tenant is new, so its
 *      access and ID tokens are RS256.
 *   2. The super admin rotates the tenant's key from the Keys tab, picking the new
 *      algorithm in the Rotate Key dialog. The tenant now has two current keys:
 *      the new algorithm (access tokens) and RS256 (ID tokens).
 *   3. The tenant admin logs in again. The access token is signed with the new
 *      algorithm by the new key, the ID token is still RS256 (OIDC Core 1.0 §15.1),
 *      `at_hash` binds the two (OIDC Core 1.0 §3.1.3.6), and the app keeps working
 *      with the new token.
 *
 * Everything runs against the real backend and its in-memory database, through the
 * UI only: tenants are created and rotated in the admin UI, and logins go through the
 * login page. cy.intercept only reads the traffic the UI generates; no response is
 * stubbed and the spec never calls the API itself.
 */

/** Decode one base64url JWT segment */
function decodeSegment(segment: string): any {
    const base64 = segment.replace(/-/g, '+').replace(/_/g, '/');
    const padded = base64 + '='.repeat((4 - (base64.length % 4)) % 4);
    return JSON.parse(atob(padded));
}

function jwtHeader(token: string): any {
    return decodeSegment(token.split('.')[0]);
}

function jwtPayload(token: string): any {
    return decodeSegment(token.split('.')[1]);
}

function toBase64Url(bytes: Uint8Array): string {
    let binary = '';
    bytes.forEach((byte) => binary += String.fromCharCode(byte));
    return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

const ALGORITHMS = ['ES256', 'Ed25519', 'ML-DSA-44', 'ML-DSA-65', 'ML-DSA-87'];

describe('Switching a tenant\'s token signing algorithm', () => {

    const SUPER_ADMIN_EMAIL = Cypress.env('superAdminEmail');
    const SUPER_ADMIN_PASSWORD = Cypress.env('superAdminPassword');

    /**
     * Log in to the tenant through the login page and check that the app works with the
     * issued token. Yields the token response the login page received.
     */
    function loginToTenant(domain: string): Cypress.Chainable<{ access_token: string; id_token: string }> {
        // The app loads the signed-in user with the new access token
        cy.intercept('GET', '**/api/users/me*').as('usersMe');
        // cy.login waits for the code exchange under the alias 'authCode'
        cy.login(SUPER_ADMIN_EMAIL, SUPER_ADMIN_PASSWORD, domain);

        return cy.get<any>('@authCode').its('response.body').then((tokens: any) => {
            expect(tokens.access_token, 'access_token').to.be.a('string');
            expect(tokens.id_token, 'id_token').to.be.a('string');

            return cy.wait('@usersMe').then(({request, response}) => {
                expect(request.headers['authorization']).to.equal(`Bearer ${tokens.access_token}`);
                expect(response?.statusCode).to.be.oneOf([200, 304]);
                return tokens;
            });
        });
    }

    /** at_hash = base64url(left half of SHA-256(access_token)) */
    function expectAtHash(idToken: string, accessToken: string) {
        cy.window().then(async (win) => {
            const digest = new Uint8Array(
                await win.crypto.subtle.digest('SHA-256', new TextEncoder().encode(accessToken)),
            );
            expect(jwtPayload(idToken).at_hash).to.equal(toBase64Url(digest.slice(0, digest.length / 2)));
        });
    }

    for (const algorithm of ALGORITHMS) {

        describe(`RS256 → ${algorithm}`, () => {

            // Dedicated tenant, created and deleted through the admin UI
            const slug = algorithm.toLowerCase().replace(/[^a-z0-9]+/g, '-');
            const ts = Date.now().toString(36);
            const TENANT_NAME = `alg-${slug}-${ts}`.substring(0, 20);
            const TENANT_DOMAIN = `alg-${slug}-${ts}.com`;

            let rs256Kid: string;
            let newKid: string;

            before(() => {
                cy.adminLogin(SUPER_ADMIN_EMAIL, SUPER_ADMIN_PASSWORD);
                cy.adminCreateTenant(TENANT_NAME, TENANT_DOMAIN);
            });

            after(() => {
                cy.adminLogin(SUPER_ADMIN_EMAIL, SUPER_ADMIN_PASSWORD);
                cy.adminDeleteTenant(TENANT_DOMAIN);
            });

            it('logs in with RS256 tokens', () => {
                loginToTenant(TENANT_DOMAIN).then(({access_token, id_token}) => {
                    const accessHeader = jwtHeader(access_token);
                    expect(accessHeader.alg).to.equal('RS256');
                    // A new tenant has one key: it signs both tokens
                    expect(jwtHeader(id_token)).to.include({alg: 'RS256', kid: accessHeader.kid});
                    expectAtHash(id_token, access_token);
                });
            });

            it(`switches to ${algorithm} with the Rotate Key picker`, () => {
                cy.adminLogin(SUPER_ADMIN_EMAIL, SUPER_ADMIN_PASSWORD);
                cy.intercept('GET', '**/api/admin/tenant/*/keys').as('getKeys');
                cy.adminGoToTenantObjectPage(TENANT_DOMAIN);
                cy.get('#KEYS_SECTION_NAV').click();
                cy.wait('@getKeys');

                cy.intercept('PUT', '**/api/admin/tenant/*/keys').as('rotateKey');
                cy.intercept('GET', '**/api/admin/tenant/*/keys').as('refreshKeys');

                cy.get('#ROTATE_KEY_BTN').click();
                cy.get('#rotate\\.key\\.algorithm').should('have.value', 'RS256').select(algorithm);
                cy.get('#ROTATE_KEY_CONFIRM_BTN').click();

                cy.wait('@rotateKey').then(({request, response}) => {
                    expect(request.body).to.deep.equal({algorithm});
                    expect(response?.statusCode).to.be.oneOf([200, 201]);
                });
                cy.wait('@refreshKeys').then(({response}) => {
                    const current = (response?.body.keys as any[]).filter((key) => key.isCurrent);
                    expect(current.map((key) => key.algorithm).sort()).to.deep.equal(['RS256', algorithm].sort());
                    rs256Kid = current.find((key) => key.algorithm === 'RS256').kid;
                    newKid = current.find((key) => key.algorithm === algorithm).kid;
                });

                // What the admin sees: two current keys, RS256 and the new algorithm
                cy.get('ngb-modal-window').should('not.exist');
                cy.get('app-table tbody tr').filter(':has(.badge.bg-success)').should('have.length', 2).then(($rows) => {
                    const algorithms = [...$rows].map((row) => row.querySelectorAll('td')[2].textContent!.trim()).sort();
                    expect(algorithms).to.deep.equal(['RS256', algorithm].sort());
                });
            });

            it(`logs in with a ${algorithm} access token and an RS256 ID token`, () => {
                loginToTenant(TENANT_DOMAIN).then(({access_token, id_token}) => {
                    expect(jwtHeader(access_token)).to.include({alg: algorithm, kid: newKid});
                    expect(jwtHeader(id_token)).to.include({alg: 'RS256', kid: rs256Kid});
                    expectAtHash(id_token, access_token);
                });
            });
        });
    }
});
