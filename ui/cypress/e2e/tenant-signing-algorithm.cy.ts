/**
 * Tenant signing algorithm — E2E (admin UI)
 *
 * PR 5 of specs/post-quantum-signing.md:
 *
 *   - A tenant stores its signing algorithm. The tenant page shows it, and the
 *     Rotate Key picker starts on it.
 *   - Picking another algorithm says that it changes the tenant's algorithm; after
 *     the rotation the page shows the new algorithm, also after a reload.
 *   - A rotation that keeps the picker's preselection keeps the algorithm.
 *   - The Keys tab counts active keys per algorithm, each against the per-algorithm
 *     cap (JWKS_MAX_ACTIVE_KEYS_PER_TENANT), with the warning style at the cap.
 *
 * Everything goes through the admin UI against the real backend. cy.intercept only
 * reads the traffic the UI generates; no response is stubbed and no API is called
 * directly.
 */
/**
 * Drop conditional-request headers so the intercepted response always carries a
 * body (a 304 revalidation has none). The request itself is still the page's own.
 */
function withoutConditionalHeaders(req: { headers: Record<string, string | string[]> }): void {
    delete req.headers['if-none-match'];
    delete req.headers['if-modified-since'];
}

describe('Tenant signing algorithm', () => {

    const SUPER_ADMIN_EMAIL = Cypress.env('superAdminEmail');
    const SUPER_ADMIN_PASSWORD = Cypress.env('superAdminPassword');

    const ts = Date.now().toString(36);
    const TENANT_NAME = `tsa-e2e-${ts}`.substring(0, 20);
    const TENANT_DOMAIN = `tsa-e2e-${ts}.com`;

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

    /** Open the tenant page and its Keys tab; yields the per-algorithm cap the UI loaded */
    function openKeysTab(): Cypress.Chainable<number> {
        cy.intercept('GET', '**/api/admin/tenant/*/keys', withoutConditionalHeaders).as('getKeys');
        cy.adminGoToTenantObjectPage(TENANT_DOMAIN);
        cy.get('#KEYS_SECTION_NAV').click();
        return cy.wait('@getKeys').then(({response}) => {
            expect(response?.statusCode).to.equal(200);
            return Number(response?.body.maxActiveKeys);
        });
    }

    /** The per-algorithm counts as shown: { RS256: 2, ES256: 1 } */
    function shownCounts(max: number): Cypress.Chainable<Record<string, number>> {
        return cy.get('#ACTIVE_KEY_COUNTS [data-algorithm]').then(($counts) => {
            const counts: Record<string, number> = {};
            [...$counts].forEach((el) => {
                const algorithm = el.getAttribute('data-algorithm')!;
                const text = el.textContent!.trim();
                expect(text).to.match(new RegExp(`^${algorithm}: \\d+ of ${max} active$`));
                const active = Number(text.match(/: (\d+) of/)![1]);
                counts[algorithm] = active;
                // The warning style marks an algorithm that reached its own cap
                expect(el.classList.contains('text-warning'), `${algorithm} warning`).to.equal(active >= max);
            });
            return counts;
        });
    }

    function rotateWithPicker(expectedPreselection: string, pick: string) {
        cy.intercept('PUT', '**/api/admin/tenant/*/keys').as('rotateKeys');
        cy.intercept('GET', '**/api/admin/tenant/*/keys').as('refreshKeys');

        cy.get('#ROTATE_KEY_BTN').click();
        cy.get('#rotate\\.key\\.algorithm').should('have.value', expectedPreselection);
        cy.get('#ROTATE_KEY_ALGORITHM_CHANGE').should('not.exist');
        if (pick !== expectedPreselection) {
            cy.get('#rotate\\.key\\.algorithm').select(pick);
            cy.get('#ROTATE_KEY_ALGORITHM_CHANGE')
                .should('be.visible')
                .and('contain.text', `from ${expectedPreselection} to ${pick}`);
        }
        cy.get('#ROTATE_KEY_CONFIRM_BTN').click();

        cy.wait('@rotateKeys').then(({request, response}) => {
            expect(request.body).to.deep.equal({algorithm: pick});
            expect(response?.statusCode).to.be.oneOf([200, 201]);
            expect(response?.body.signingAlgorithm).to.equal(pick);
        });
        cy.wait('@refreshKeys');
        cy.get('ngb-modal-window').should('not.exist');
    }

    it('shows RS256 and a single RS256 key count for a new tenant', () => {
        openKeysTab().then((max) => {
            cy.get('#TENANT_SIGNING_ALGORITHM').should('have.text', 'RS256');
            shownCounts(max).should('deep.equal', {RS256: 1});
        });
    });

    it('switches the tenant to ES256 with the picker and counts keys per algorithm', () => {
        openKeysTab().then((max) => {
            rotateWithPicker('RS256', 'ES256');

            cy.get('#TENANT_SIGNING_ALGORITHM').should('have.text', 'ES256');
            // RS256: the first key and the new one; ES256: the new access-token key
            cy.get('#ACTIVE_KEY_COUNT_ES256').should('exist');
            shownCounts(max).should('deep.equal', {RS256: 2, ES256: 1});
        });
    });

    it('keeps ES256 after a reload and on a rotation that keeps the preselection', () => {
        openKeysTab().then((max) => {
            // Stored on the tenant, not derived from the page's state
            cy.get('#TENANT_SIGNING_ALGORITHM').should('have.text', 'ES256');

            rotateWithPicker('ES256', 'ES256');

            cy.get('#TENANT_SIGNING_ALGORITHM').should('have.text', 'ES256');
            // Each rotation adds one key per algorithm; each count stops at its own cap
            shownCounts(max).should('deep.equal', {RS256: Math.min(3, max), ES256: Math.min(2, max)});
        });
    });

    it('returns to RS256 only when picked', () => {
        openKeysTab().then((max) => {
            rotateWithPicker('ES256', 'RS256');

            cy.get('#TENANT_SIGNING_ALGORITHM').should('have.text', 'RS256');
            // The ES256 keys stay published until the tokens they signed expire
            shownCounts(max).then((counts) => {
                expect(counts.RS256).to.equal(Math.min(4, max));
                expect(counts.ES256).to.equal(Math.min(2, max));
            });

            cy.get('#ROTATE_KEY_BTN').click();
            cy.get('#rotate\\.key\\.algorithm').should('have.value', 'RS256');
            cy.get('#ROTATE_KEY_CANCEL_BTN').click();
        });
    });
});
