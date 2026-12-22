/**
 * Token Signing Algorithm — E2E
 *
 * Pins the user-visible part of the algorithm-agile signing design
 * (specs/post-quantum-signing.md, "Decisions"):
 *
 *   - A default tenant (TOKEN_SIGNING_ALGORITHM=RS256) has one current RS256 key.
 *   - Rotating the key from the admin UI is a plain rotation: the tenant stays on a
 *     single current RS256 key, and the superseded key stays published (Active).
 *   - ID tokens are RS256 (OIDC Core 1.0 §15.1 / §3.1.3.7, OIDC Discovery 1.0 §3), so an
 *     off-the-shelf relying party (external-user-app: openid-client 6.8.4 /
 *     oauth4webapi 3.5.0 / jose 5.9.6) completes the login. Discovery advertises
 *     exactly ["RS256"], and `at_hash` binds the ID token to the access token
 *     (OIDC Core 1.0 §3.1.3.6).
 *
 * The test drives the admin UI and the RP page only. It never calls the API itself;
 * cy.intercept just reads the traffic that the UI and the RP generate. Opting a tenant
 * into ES256 / Ed25519 / ML-DSA through the picker, and the stored per-tenant algorithm,
 * are covered by admin-keys.cy.ts and tenant-signing-algorithm.cy.ts, and by
 * srv/tests/signing-design-acceptance.integration.spec.ts.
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

/**
 * Drop conditional-request headers so the intercepted response always carries a
 * body (a 304 revalidation has none). The request itself is still the page's own.
 */
function withoutConditionalHeaders(req: { headers: Record<string, string | string[]> }): void {
    delete req.headers['if-none-match'];
    delete req.headers['if-modified-since'];
}

function toBase64Url(bytes: Uint8Array): string {
    let binary = '';
    bytes.forEach((byte) => binary += String.fromCharCode(byte));
    return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

describe('Token Signing Algorithm', () => {

    const SUPER_ADMIN_EMAIL = Cypress.env('superAdminEmail');
    const SUPER_ADMIN_PASSWORD = Cypress.env('superAdminPassword');

    // ─── Admin UI: key rotation on a default tenant ─────────────────────────

    describe('admin key rotation on a default tenant', () => {

        // Dedicated tenant for this block, created once and deleted at the end
        const ts = Date.now().toString(36);
        const TENANT_NAME = `sig-e2e-${ts}`.substring(0, 20);
        const TENANT_DOMAIN = `sig-e2e-${ts}.com`;

        before(() => {
            cy.adminLogin(SUPER_ADMIN_EMAIL, SUPER_ADMIN_PASSWORD);
            cy.adminCreateTenant(TENANT_NAME, TENANT_DOMAIN);
        });

        after(() => {
            cy.adminLogin(SUPER_ADMIN_EMAIL, SUPER_ADMIN_PASSWORD);
            cy.adminDeleteTenant(TENANT_DOMAIN);
        });

        beforeEach(() => {
            cy.adminLogin(SUPER_ADMIN_EMAIL, SUPER_ADMIN_PASSWORD);
        });

        /** Open the tenant's Keys tab and yield the key list the UI loaded */
        function openKeysTab(): Cypress.Chainable<any[]> {
            cy.adminGoToTenantObjectPage(TENANT_DOMAIN);
            cy.intercept('GET', '**/api/admin/tenant/*/keys', withoutConditionalHeaders).as('getKeys');
            cy.get('#KEYS_SECTION_NAV').click();
            cy.wait('@getKeys').its('response.statusCode').should('equal', 200);
            return cy.get('@getKeys').its('response.body.keys') as unknown as Cypress.Chainable<any[]>;
        }

        it('starts with one current RS256 key', () => {
            openKeysTab().then((keys) => {
                const current = keys.filter((key) => key.isCurrent);
                expect(current.map((key) => key.algorithm)).to.deep.equal(['RS256']);
            });

            cy.get('app-table tbody tr .badge.bg-success').should('have.length', 1).and('contain.text', 'Current');
            cy.get('#ACTIVE_KEY_COUNTS [data-algorithm]').should('have.length', 1);
            cy.get('#ACTIVE_KEY_COUNT_RS256').invoke('text').should('match', /^\s*RS256: 1 of \d+ active\s*$/);
        });

        it('stays on a single current RS256 key after a rotation from the admin UI', () => {
            let previousKid: string;
            openKeysTab().then((keys) => {
                const current = keys.filter((key) => key.isCurrent);
                expect(current).to.have.length(1);
                previousKid = current[0].kid;
            });

            cy.intercept('PUT', '**/api/admin/tenant/*/keys').as('rotateKey');
            cy.intercept('GET', '**/api/admin/tenant/*/keys', withoutConditionalHeaders).as('refreshKeys');

            cy.get('#ROTATE_KEY_BTN').should('be.visible').click();
            // The Rotate Key picker starts on the tenant's current algorithm: RS256 here
            cy.get('#rotate\\.key\\.algorithm').should('have.value', 'RS256');
            cy.get('#ROTATE_KEY_CONFIRM_BTN').click();

            cy.wait('@rotateKey').its('response.statusCode').should('be.oneOf', [200, 201]);
            cy.wait('@refreshKeys').then(({response}) => {
                expect(response?.statusCode).to.equal(200);
                const keys: any[] = response?.body.keys;
                const current = keys.filter((key) => key.isCurrent);

                // Exactly one current key, RS256, and it is a new key
                expect(current.map((key) => key.algorithm)).to.deep.equal(['RS256']);
                expect(current[0].kid).not.to.equal(previousKid);

                // The superseded key is still RS256 and still published
                const superseded = keys.find((key) => key.kid === previousKid);
                expect(superseded, 'superseded key').to.exist;
                expect(superseded.algorithm).to.equal('RS256');
                expect(superseded.isCurrent).to.equal(false);
                expect(superseded.deactivatedAt).to.equal(null);
            });

            // What the admin sees: one Current key, one Active (superseded) key
            cy.get('app-table tbody tr .badge.bg-success').should('have.length', 1).and('contain.text', 'Current');
            cy.get('app-table tbody tr .badge.bg-warning').should('have.length', 1).and('contain.text', 'Active');
            cy.get('#ACTIVE_KEY_COUNTS [data-algorithm]').should('have.length', 1);
            cy.get('#ACTIVE_KEY_COUNT_RS256').invoke('text').should('match', /^\s*RS256: 2 of \d+ active\s*$/);
        });
    });

    // ─── External relying party login ───────────────────────────────────────

    describe('external relying party login', () => {

        const RP_URL = 'http://localhost:3000/';
        const RP_CLIENT_ID = Cypress.env('shireTenantAdminClientId');

        beforeEach(() => {
            cy.clearAllCookies();
            cy.clearAllLocalStorage();
            cy.window().then((win) => win.sessionStorage.clear());
            cy.visit('/');
        });

        it('completes an openid-client login with an RS256 ID token bound to the access token', () => {
            cy.intercept('GET', `**/${RP_CLIENT_ID}/.well-known/openid-configuration`, withoutConditionalHeaders)
                .as('rpDiscovery');
            // Only the RP's code exchange (redirect_uri on localhost:3000), not the UI's own token calls
            cy.intercept('POST', '**/api/oauth/token*', (req) => {
                const body = typeof req.body === 'string' ? req.body : JSON.stringify(req.body ?? {});
                if (decodeURIComponent(body).includes('localhost:3000')) {
                    req.alias = 'rpCodeExchange';
                }
            });

            cy.visit(RP_URL);

            // The RP reads the discovery document before it starts the login
            cy.wait('@rpDiscovery').then(({response}) => {
                expect(response?.statusCode).to.equal(200);
                expect(response?.body.id_token_signing_alg_values_supported).to.deep.equal(['RS256']);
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
            cy.url().should('include', '?code');

            cy.wait('@rpCodeExchange').then(({response}) => {
                expect(response?.statusCode).to.equal(200);
                const accessToken: string = response?.body.access_token;
                const idToken: string = response?.body.id_token;
                expect(idToken, 'id_token').to.be.a('string');

                // A default tenant has one key: it signs both tokens with RS256
                const idHeader = jwtHeader(idToken);
                expect(idHeader.alg).to.equal('RS256');
                expect(idHeader.kid).to.be.a('string').and.not.be.empty;
                expect(jwtHeader(accessToken)).to.include({alg: 'RS256', kid: idHeader.kid});

                // at_hash = base64url(left half of SHA-256(access_token))
                cy.window().then(async (win) => {
                    const digest = new Uint8Array(
                        await win.crypto.subtle.digest('SHA-256', new TextEncoder().encode(accessToken)),
                    );
                    expect(jwtPayload(idToken).at_hash).to.equal(toBase64Url(digest.slice(0, digest.length / 2)));
                });
            });

            // The RP accepted the token response (its ID token checks included)
            // and shows the RS256 access token it received
            cy.get('#login-btn', {timeout: 10000}).should('contain', 'Logout');
            cy.get('#decodedToken').should('contain', '"alg": "RS256"');
            cy.get('#decodedToken').should('contain', RP_CLIENT_ID);
        });
    });
});
