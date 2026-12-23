/**
 * Admin Key Management — Cypress Integration Tests
 *
 * Tests the Keys tab on TN02A (tenant detail page) and the
 * KY01A cross-tenant key overview page (/admin/KY01).
 *
 * Validates:
 *   - Keys tab presence and table rendering (Req 2)
 *   - Status badge colors (Req 2.5)
 *   - Active key counts per algorithm and warning style (Req 4; the cap applies per algorithm)
 *   - JWKS URL display and copy button (Req 5)
 *   - Rotate Key dialog flow and algorithm picker (Req 6)
 *   - Overlap countdown for superseded keys (Req 3)
 *   - KY01A page routing and navbar link (Req 10)
 *   - KY01A filter bar and summary line (Req 10.5, 10.7)
 *   - Algorithm column on TN02A and KY01A shows each key's own signing algorithm
 *     (the tenant is opted into ES256 through the Rotate Key picker; no stubbed data)
 */
describe('Admin Key Management', () => {

    const SUPER_ADMIN_EMAIL = Cypress.env('superAdminEmail');
    const SUPER_ADMIN_PASSWORD = Cypress.env('superAdminPassword');

    // Unique tenant for key tests — created once, deleted at the end
    const ts = Date.now().toString(36);
    const TENANT_NAME = `key-e2e-${ts}`.substring(0, 20);
    const TENANT_DOMAIN = `key-e2e-${ts}.com`;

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

    // ─── Helper: navigate to the test tenant's Keys tab ─────────────────────

    function goToKeysTab() {
        cy.adminGoToTenantObjectPage(TENANT_DOMAIN);
        cy.intercept('GET', '**/api/admin/tenant/*/keys').as('getKeys');
        cy.get('#KEYS_SECTION_NAV').click();
        cy.wait('@getKeys').should(({response}) => {
            expect(response?.statusCode).to.be.oneOf([200, 304]);
        });
    }

    // ─── TN02A Keys Tab ─────────────────────────────────────────────────────

    describe('TN02A — Keys Tab', () => {

        it('shows Keys tab alongside Members, Roles, Apps', () => {
            cy.adminGoToTenantObjectPage(TENANT_DOMAIN);

            // All four tabs should be present
            cy.contains('button', 'Members').should('exist');
            cy.contains('button', 'Roles').should('exist');
            cy.contains('button', 'Apps').should('exist');
            cy.contains('button', 'Keys').should('exist');
        });

        it('displays key table with correct columns', () => {
            goToKeysTab();

            // The Keys tab content is projected into the content-area via ngTemplateOutlet.
            // Verify column headers are visible on the page after switching to the Keys tab.
            // The table scrolls horizontally at Cypress' default 1000px viewport, so bring
            // each header into view first.
            for (const header of ['Version', 'Key ID', 'Algorithm', 'Status', 'Created', 'Superseded', 'Deactivated']) {
                cy.contains('th', header).scrollIntoView().should('be.visible');
            }

            // At least one key row should exist (the initial key created with the tenant)
            cy.get('app-table tbody tr').should('have.length.greaterThan', 0);
        });

        it('shows green badge for Current key', () => {
            goToKeysTab();

            // The current key should have a green "Current" badge
            cy.get('.badge.bg-success').should('contain.text', 'Current');
        });

        it('shows the RS256 signing algorithm of a default tenant\'s keys', () => {
            goToKeysTab();

            cy.contains('th', 'Algorithm').scrollIntoView().should('be.visible');
            // TOKEN_SIGNING_ALGORITHM is RS256 in the test env, so every key of a new tenant is RS256
            cy.get('app-table tbody tr').should('have.length.greaterThan', 0).each(($row) => {
                cy.wrap($row).contains('td', /^\s*RS256\s*$/).should('exist');
            });
        });

        it('displays an active key count per algorithm', () => {
            goToKeysTab();

            // One "<alg>: X of Y active" entry per algorithm; a default tenant has RS256 keys only
            cy.get('#ACTIVE_KEY_COUNTS [data-algorithm]').should('have.length', 1);
            cy.get('#ACTIVE_KEY_COUNT_RS256').invoke('text').should('match', /^\s*RS256: \d+ of \d+ active\s*$/);
        });

        it('displays JWKS URL correctly for tenant', () => {
            goToKeysTab();

            cy.get('#JWKS_URL').should('contain.text', `/${TENANT_DOMAIN}/.well-known/jwks.json`);
        });

        it('copy button invokes clipboard API with correct URL', () => {
            goToKeysTab();

            // Stub clipboard API and verify it's called with the correct JWKS URL
            cy.window().then((win) => {
                const stub = cy.stub().resolves();
                Object.defineProperty(win.navigator, 'clipboard', {
                    value: {writeText: stub},
                    writable: true,
                    configurable: true,
                });

                cy.get('#COPY_JWKS_URL_BTN').click();

                cy.wrap(stub).should('have.been.calledOnce');
                cy.wrap(stub).should('have.been.calledWithMatch', new RegExp(`/${TENANT_DOMAIN}/\\.well-known/jwks\\.json`));
            });
        });

        it('Rotate Key button opens confirmation dialog', () => {
            goToKeysTab();

            cy.get('#ROTATE_KEY_BTN').should('be.visible').click();

            // Rotate Key dialog should appear with the tenant name and the algorithm picker,
            // preselected to the tenant's current access-token algorithm (RS256 for a new tenant)
            cy.contains('rotate the signing key', {matchCase: false}).should('be.visible');
            cy.get('ngb-modal-window').contains(TENANT_NAME).should('be.visible');
            cy.get('#rotate\\.key\\.algorithm').should('be.visible').and('have.value', 'RS256');

            // Dismiss without confirming
            cy.get('#ROTATE_KEY_CANCEL_BTN').click();
            cy.get('ngb-modal-window').should('not.exist');
        });

        it('confirming rotation calls API and refreshes key list', () => {
            goToKeysTab();

            // Count keys before rotation
            cy.get('app-table tbody tr').its('length').then((countBefore) => {
                cy.intercept('PUT', '**/api/admin/tenant/*/keys').as('rotateKey');
                cy.intercept('GET', '**/api/admin/tenant/*/keys').as('refreshKeys');

                cy.get('#ROTATE_KEY_BTN').click();
                cy.get('#ROTATE_KEY_CONFIRM_BTN').click();

                cy.wait('@rotateKey').should(({response}) => {
                    expect(response?.statusCode).to.be.oneOf([200, 201]);
                });

                // Key list should refresh — new key appears
                cy.wait('@refreshKeys').should(({response}) => {
                    expect(response?.statusCode).to.be.oneOf([200, 304]);
                });

                // After rotation there should be more keys than before
                cy.get('app-table tbody tr').should('have.length.greaterThan', countBefore);
            });
        });

        it('shows amber badge and overlap countdown for superseded Active keys', () => {
            // After the rotation in the previous test, there should be an Active (superseded) key
            goToKeysTab();

            // Amber badge for Active key
            cy.get('.badge.bg-warning').should('exist').and('contain.text', 'Active');

            // Overlap countdown text should be present (either "expires in" or "expiring soon")
            cy.get('.badge.bg-warning').within(() => {
                cy.get('small').invoke('text').should('match', /expires? in|expiring soon/);
            });
        });

        it('shows gray badge for Deactivated keys after enough rotations', () => {
            // Rotate enough times to force-deactivate the oldest key (max active = 3)
            goToKeysTab();

            // Rotate twice more to ensure we exceed max active keys
            cy.intercept('PUT', '**/api/admin/tenant/*/keys').as('rotate1');
            cy.get('#ROTATE_KEY_BTN').click();
            cy.get('#ROTATE_KEY_CONFIRM_BTN').click();
            cy.wait('@rotate1');

            // Wait for refresh then rotate again
            cy.wait(1000);
            cy.intercept('PUT', '**/api/admin/tenant/*/keys').as('rotate2');
            cy.intercept('GET', '**/api/admin/tenant/*/keys').as('refreshKeys2');
            cy.get('#ROTATE_KEY_BTN').click();
            cy.get('#ROTATE_KEY_CONFIRM_BTN').click();
            cy.wait('@rotate2');
            cy.wait('@refreshKeys2');

            // Now there should be at least one deactivated key with a gray badge
            cy.get('.badge.bg-secondary').should('exist').and('contain.text', 'Deactivated');
        });

        it('warning style appears when an algorithm\'s active key count equals max', () => {
            goToKeysTab();

            // After multiple rotations, an algorithm's count may be at max.
            // Each algorithm's indicator has the warning class exactly when it is at its limit.
            cy.get('#ACTIVE_KEY_COUNTS [data-algorithm]').each(($el) => {
                const text = $el.text().trim();
                const match = text.match(/: (\d+) of (\d+) active/);
                expect(match, text).to.not.equal(null);
                if (match![1] === match![2]) {
                    cy.wrap($el).should('have.class', 'text-warning');
                    cy.wrap($el).should('have.class', 'fw-bold');
                } else {
                    cy.wrap($el).should('not.have.class', 'text-warning');
                }
            });
        });

        it('rotates to the algorithm chosen in the picker, keeping a current RS256 key', () => {
            goToKeysTab();

            cy.intercept('PUT', '**/api/admin/tenant/*/keys').as('rotateToEs256');
            cy.intercept('GET', '**/api/admin/tenant/*/keys').as('refreshAfterEs256');

            cy.get('#ROTATE_KEY_BTN').click();
            // ML-DSA-87 shows the token-size warning; other algorithms don't
            cy.get('#rotate\\.key\\.algorithm').select('ML-DSA-87');
            cy.get('#ROTATE_KEY_SIZE_WARNING').should('be.visible');
            cy.get('#rotate\\.key\\.algorithm').select('ES256');
            cy.get('#ROTATE_KEY_SIZE_WARNING').should('not.exist');
            cy.get('#ROTATE_KEY_CONFIRM_BTN').click();

            cy.wait('@rotateToEs256').then(({request, response}) => {
                expect(request.body).to.deep.equal({algorithm: 'ES256'});
                expect(response?.statusCode).to.be.oneOf([200, 201]);
            });
            cy.wait('@refreshAfterEs256');

            // Two current keys: ES256 signs access tokens, RS256 signs ID tokens
            cy.get('app-table tbody tr').filter(':has(.badge.bg-success)').should('have.length', 2).then(($rows) => {
                const algorithms = [...$rows].map((row) => row.querySelectorAll('td')[3].textContent!.trim()).sort();
                expect(algorithms).to.deep.equal(['ES256', 'RS256']);
            });

            // Rotating again starts from the tenant's stored signing algorithm
            cy.get('#ROTATE_KEY_BTN').click();
            cy.get('#rotate\\.key\\.algorithm').should('have.value', 'ES256');
            cy.get('#ROTATE_KEY_CANCEL_BTN').click();
        });

        it('failed rotation shows the error from the API and keeps the dialog open', () => {
            // A client that signs its ID tokens with ES256 needs the tenant's ES256 key,
            // so the server refuses to replace that key with one of another algorithm
            cy.adminGoToTenantObjectPage(TENANT_DOMAIN);
            cy.get('#CLIENTS_SECTION_NAV').click();
            cy.get('#CREATE_CLIENT_BTN').click();
            cy.contains('#tenantSelect option', TENANT_DOMAIN).then(($option) => {
                cy.get('#tenantSelect').select($option.text().trim());
            });
            cy.get('ngb-modal-window #name').type(`key-client-${ts}`);
            cy.get('ngb-modal-window #alias').type(`key-client-${ts}`);
            cy.get('#redirectUris').type('https://example.com/callback');
            cy.get('#idTokenSignedResponseAlg').select('ES256');
            cy.get('#isPublic').check();
            cy.intercept('POST', '**/api/clients/create').as('createClient');
            cy.get('.modal-footer').contains('button', 'Create').click();
            cy.wait('@createClient').its('response.statusCode').should('be.oneOf', [200, 201]);
            cy.get('ngb-modal-window').should('not.exist');

            goToKeysTab();
            cy.get('app-table tbody tr').its('length').then((countBefore) => {
                cy.intercept('PUT', '**/api/admin/tenant/*/keys').as('rotateKeyFail');
                cy.get('#ROTATE_KEY_BTN').click();
                cy.get('#rotate\\.key\\.algorithm').select('Ed25519');
                cy.get('#ROTATE_KEY_CONFIRM_BTN').click();

                cy.wait('@rotateKeyFail').its('response.statusCode').should('eq', 409);
                cy.get('#ROTATE_KEY_ERROR').should('be.visible').and('contain.text', `key-client-${ts}`);

                cy.get('#ROTATE_KEY_CANCEL_BTN').click();
                cy.get('#TENANT_SIGNING_ALGORITHM').should('have.text', 'ES256');
                cy.get('app-table tbody tr').should('have.length', countBefore);
            });
        });
    });

    // ─── KY01A Cross-Tenant Key Overview ────────────────────────────────────

    describe('KY01A — Cross-Tenant Key Overview', () => {

        it('page loads at /admin/KY01', () => {
            cy.intercept('GET', '**/api/admin/keys*').as('getAllKeys');
            cy.goToAdminPage('KY01');
            cy.wait('@getAllKeys').should(({response}) => {
                expect(response?.statusCode).to.be.oneOf([200, 304]);
            });
            cy.url().should('include', '/admin/KY01');
        });

        it('navbar has Keys link after Clients', () => {
            cy.goToAdminPage('KY01');

            // Get all nav links and verify Keys comes after Clients
            cy.get('.navbar-nav .nav-item .nav-link').then(($links) => {
                const linkTexts = [...$links].map((el) => el.textContent?.trim());
                const clientsIndex = linkTexts.indexOf('Clients');
                const keysIndex = linkTexts.indexOf('Keys');
                expect(clientsIndex).to.be.greaterThan(-1);
                expect(keysIndex).to.be.greaterThan(-1);
                expect(keysIndex).to.equal(clientsIndex + 1);
            });
        });

        it('displays cross-tenant key table with tenant links', () => {
            cy.intercept('GET', '**/api/admin/keys*').as('getAllKeys');
            cy.goToAdminPage('KY01');
            cy.wait('@getAllKeys');

            // Verify column headers
            cy.contains('th', 'Tenant').should('exist');
            cy.contains('th', 'Version').should('exist');
            cy.contains('th', 'Key ID').should('exist');
            cy.contains('th', 'Algorithm').should('exist');
            cy.contains('th', 'Status').should('exist');
            cy.contains('th', 'Created').should('exist');

            // At least one row should exist
            cy.get('app-table tbody tr').should('have.length.greaterThan', 0);

            // Tenant column should contain links to /admin/TN02/
            cy.get('app-table tbody tr').first().find('a[href*="/admin/TN02/"]').should('exist');
        });

        it('displays each key\'s own algorithm', () => {
            cy.intercept('GET', '**/api/admin/keys*').as('getAllKeys');
            cy.goToAdminPage('KY01');
            cy.wait('@getAllKeys');

            // The test tenant was opted into ES256 through the Rotate Key picker above
            cy.get('#FILTER_FIELD_tenant').clear().type(TENANT_DOMAIN);
            cy.get('[id$="_FILTER_BAR_GO_BTN"]').click();

            // Columns: checkbox, tenant, version, key id, algorithm
            cy.get('app-table tbody tr').then(($rows) => {
                const algorithms = new Set([...$rows].map((row) => row.querySelectorAll('td')[4].textContent!.trim()));
                expect([...algorithms].sort()).to.deep.equal(['ES256', 'RS256']);
            });
            cy.get('app-table tbody tr').filter(':has(.badge.bg-success)').then(($rows) => {
                const current = [...$rows].map((row) => row.querySelectorAll('td')[4].textContent!.trim()).sort();
                expect(current).to.deep.equal(['ES256', 'RS256']);
            });
        });

        it('filter bar filters by tenant', () => {
            cy.intercept('GET', '**/api/admin/keys*').as('getAllKeys');
            cy.goToAdminPage('KY01');
            cy.wait('@getAllKeys');

            // Type the test tenant domain into the tenant filter
            cy.get('#FILTER_FIELD_tenant').clear().type(TENANT_DOMAIN);

            // Click Go to apply the filter
            cy.get('[id$="_FILTER_BAR_GO_BTN"]').click();

            // All visible rows should belong to the test tenant
            // Note: first td in each row is the checkbox column, tenant domain is in the second td (eq(1))
            cy.get('app-table tbody tr').each(($row) => {
                cy.wrap($row).find('td').eq(1).should('contain.text', TENANT_DOMAIN);
            });
        });

        it('filter bar filters by status', () => {
            cy.intercept('GET', '**/api/admin/keys*').as('getAllKeys');
            cy.goToAdminPage('KY01');
            cy.wait('@getAllKeys');

            // Filter by "Current" status
            cy.get('#FILTER_FIELD_status').select('current');

            // Click Go to apply the filter
            cy.get('[id$="_FILTER_BAR_GO_BTN"]').click();

            // All visible badges should be "Current"
            cy.get('app-table tbody tr').each(($row) => {
                cy.wrap($row).find('.badge').should('contain.text', 'Current');
            });
        });

        it('summary line shows correct counts', () => {
            cy.intercept('GET', '**/api/admin/keys*').as('getAllKeys');
            cy.goToAdminPage('KY01');
            cy.wait('@getAllKeys');

            // Summary line should contain Total, Active, and Deactivated counts
            cy.get('#KEY_SUMMARY').should('exist');
            cy.get('#KEY_SUMMARY').invoke('text').should('match', /Total:\s*\d+\s*keys/);
            cy.get('#KEY_SUMMARY').invoke('text').should('match', /Active:\s*\d+/);
            cy.get('#KEY_SUMMARY').invoke('text').should('match', /Deactivated:\s*\d+/);
        });
    });
});
