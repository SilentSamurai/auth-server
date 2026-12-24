/**
 * Client allowed scopes and resources — E2E
 *
 * Both can be changed after a client was created, in the tenant section and in the admin section, and an app's
 * next sign-in follows the change:
 *
 *   - A client created without any lets nobody in: its app is told invalid_scope (RFC 6749 §4.1.2.1).
 *   - Once they are added in the Edit dialog, the same app gets a token with that scope and audience (RFC 8707).
 *   - A value that isn't an absolute URI is refused, and the dialog stays open and says why.
 *   - Once the resource is removed, the app is told invalid_target.
 *
 * The sample app on http://localhost:3000/consent-app.html signs in for real. Everything goes through the UI against
 * the real backend. cy.intercept only reads the traffic the UI generates; no response is stubbed and no API is called
 * directly.
 */
describe('Client allowed scopes and resources', () => {

    const ADMIN_EMAIL = Cypress.env('superAdminEmail');
    const ADMIN_PASSWORD = Cypress.env('superAdminPassword');

    const ts = Date.now().toString(36);
    const TENANT_NAME = `csr-e2e-${ts}`.substring(0, 20);
    const TENANT_DOMAIN = `csr-e2e-${ts}.com`;
    const CLIENT_NAME = `csr-client-${ts}`;
    const CREATED_WITH_BOTH = `csr-both-${ts}`;
    const APP_URL = 'http://localhost:3000/consent-app.html';
    const RESOURCE = 'https://api.example.com/v1';
    const OTHER_RESOURCE = 'https://reports.example.com';

    let clientId: string;

    before(() => {
        cy.adminLogin(ADMIN_EMAIL, ADMIN_PASSWORD);
        cy.adminCreateTenant(TENANT_NAME, TENANT_DOMAIN);
    });

    after(() => {
        cy.visit('/');
        cy.adminLogin(ADMIN_EMAIL, ADMIN_PASSWORD);
        cy.adminDeleteTenant(TENANT_DOMAIN);
    });

    /** The tenant's creator is its admin, so the same account signs in to the tenant itself */
    function openClientInTenantSection(name: string) {
        cy.login(ADMIN_EMAIL, ADMIN_PASSWORD, TENANT_DOMAIN);
        cy.userOpenClientList();
        cy.contains('td a', name).click();
        cy.url().should('include', '/CL02/');
    }

    function openClientInAdminSection(name: string) {
        cy.adminLogin(ADMIN_EMAIL, ADMIN_PASSWORD);
        cy.goToAdminPage('CL01');
        cy.get('#FILTER_FIELD_name').clear().type(name);
        cy.get('#default_FILTER_BAR_GO_BTN').click();
        cy.contains('td a', name).click();
        cy.url().should('include', '/admin/CL02/');
    }

    /** Submits the open Edit dialog and checks that only what changed is sent */
    function submitEdit(expectedBody: object) {
        cy.intercept('PATCH', '**/api/clients/*').as('updateClient');
        cy.get('.modal-footer').contains('button', 'Update').click();
        cy.wait('@updateClient').then(({request, response}) => {
            expect(request.body).to.deep.equal(expectedBody);
            expect(response?.statusCode).to.equal(200);
        });
        cy.get('ngb-modal-window').should('not.exist');
    }

    function expectShown(scopes: string, resources: string) {
        cy.get('#CLIENT_ALLOWED_SCOPES').should('have.text', scopes);
        cy.get('#CLIENT_ALLOWED_RESOURCES').should('have.text', resources);
    }

    /** Opens the sample app without any session and clicks its Login button */
    function startSignInFromApp(scope: string, resource: string) {
        // Visiting "/" first keeps Cypress within the UI's origin, see consent-screen-flow.cy.ts
        cy.visit('/');
        cy.clearAllCookies();
        cy.visit(APP_URL);
        cy.get('#login-btn')
            .invoke('attr', 'data-client-id', clientId)
            .invoke('attr', 'data-scope', scope)
            .invoke('attr', 'data-resource', resource)
            .click();
    }

    function expectAppError(code: string) {
        cy.get('#error-code').should('have.text', code);
        cy.get('#error-description').should('not.be.empty');
        cy.url().should('include', APP_URL).and('include', 'state=');
    }

    it('creates a client without scopes or resources, as an app was registered before anyone knew what it needs', () => {
        cy.login(ADMIN_EMAIL, ADMIN_PASSWORD, TENANT_DOMAIN);
        cy.userOpenClientList();
        cy.get('#CREATE_CLIENT_BTN').click();
        cy.get('#name').type(CLIENT_NAME);
        cy.get('#alias').type(CLIENT_NAME);
        cy.get('#redirectUris').type(APP_URL);
        cy.get('#isPublic').check();
        cy.get('#requirePkce').check();

        cy.intercept('POST', '**/api/clients/create').as('createClient');
        cy.get('.modal-footer').contains('button', 'Create').click();
        cy.wait('@createClient').its('response.statusCode').should('be.oneOf', [200, 201]);
        cy.get('ngb-modal-window').should('not.exist');

        cy.contains('td a', CLIENT_NAME).click();
        cy.url().should('include', '/CL02/').then((url) => {
            clientId = url.split('?')[0].split('/').pop()!;
        });
        expectShown('', '');
    });

    it('tells the app invalid_scope while the client has no scopes', () => {
        startSignInFromApp('openid email', '');
        expectAppError('invalid_scope');
    });

    it('adds scopes and resources in the tenant section', () => {
        openClientInTenantSection(CLIENT_NAME);
        cy.get('#EDIT_CLIENT_BTN').click();
        cy.get('#allowedScopes').should('have.value', '').type('openid email');
        cy.get('#allowedResources').should('have.value', '').type(`${RESOURCE}, ${OTHER_RESOURCE}`);
        submitEdit({allowedScopes: 'openid email', allowedResources: [RESOURCE, OTHER_RESOURCE]});
        expectShown('openid email', `${RESOURCE}, ${OTHER_RESOURCE}`);

        // Stored, not just shown
        cy.reload();
        expectShown('openid email', `${RESOURCE}, ${OTHER_RESOURCE}`);
        cy.get('#EDIT_CLIENT_BTN').click();
        cy.get('#allowedScopes').should('have.value', 'openid email');
        cy.get('#allowedResources').should('have.value', `${RESOURCE}, ${OTHER_RESOURCE}`);
    });

    it('signs a user in to the app with the added scopes and resource', () => {
        startSignInFromApp('openid email', RESOURCE);

        cy.get('#username').should('be.visible').type(ADMIN_EMAIL);
        cy.get('#password').should('be.visible').type(ADMIN_PASSWORD);
        cy.get('#login-btn').click();
        cy.get('app-authorize[data-view="consent"]').should('exist');
        cy.contains('button', 'Approve').click();

        cy.origin('http://localhost:3000', {args: {RESOURCE}}, ({RESOURCE}) => {
            cy.get('#decodedToken').should('contain.text', '"payload"').invoke('text').then((text) => {
                const {payload} = JSON.parse(text);
                expect(payload.aud).to.include(RESOURCE);
                expect(payload.scope.split(' ')).to.have.members(['openid', 'email']);
            });
        });
    });

    it('refuses a resource that is not an absolute URI in the tenant section and keeps the dialog open', () => {
        openClientInTenantSection(CLIENT_NAME);
        cy.get('#EDIT_CLIENT_BTN').click();
        cy.get('#allowedResources').clear().type('api.example.com/v1');
        cy.get('.modal-footer').contains('button', 'Update').click();
        cy.get('ngb-modal-window .alert-danger').should('be.visible').and('contain.text', 'must be an absolute URI');

        cy.get('.modal-footer').contains('button', 'Cancel').click();
        cy.get('ngb-modal-window').should('not.exist');
        expectShown('openid email', `${RESOURCE}, ${OTHER_RESOURCE}`);
    });

    it('changes the scopes and removes a resource in the admin section', () => {
        openClientInAdminSection(CLIENT_NAME);
        expectShown('openid email', `${RESOURCE}, ${OTHER_RESOURCE}`);

        cy.get('#EDIT_CLIENT_BTN').click();
        cy.get('#allowedResources').clear().type('api.example.com/v1');
        cy.get('.modal-footer').contains('button', 'Update').click();
        cy.get('ngb-modal-window .alert-danger').should('be.visible').and('contain.text', 'must be an absolute URI');

        cy.get('#allowedResources').clear().type(OTHER_RESOURCE);
        cy.get('#allowedScopes').clear().type('openid');
        submitEdit({allowedScopes: 'openid', allowedResources: [OTHER_RESOURCE]});
        expectShown('openid', OTHER_RESOURCE);

        cy.reload();
        expectShown('openid', OTHER_RESOURCE);
    });

    it('tells the app invalid_target once its resource was removed', () => {
        startSignInFromApp('openid', RESOURCE);
        expectAppError('invalid_target');
    });

    it('creates a client with scopes and resources in the admin section, and clears both again', () => {
        cy.adminLogin(ADMIN_EMAIL, ADMIN_PASSWORD);
        cy.goToAdminPage('CL01');
        cy.contains('button', 'Create Client').click();
        cy.contains('#tenantSelect option', TENANT_DOMAIN).then(($option) => {
            cy.get('#tenantSelect').select($option.text().trim());
        });
        cy.get('#name').type(CREATED_WITH_BOTH);
        cy.get('#alias').type(CREATED_WITH_BOTH);
        cy.get('#redirectUris').type(APP_URL);
        cy.get('#allowedScopes').type('openid profile');
        cy.get('#allowedResources').type(RESOURCE);
        cy.get('#isPublic').check();
        cy.intercept('POST', '**/api/clients/create').as('createClient');
        cy.get('.modal-footer').contains('button', 'Create').click();
        cy.wait('@createClient').then(({request, response}) => {
            expect(request.body).to.include({allowedScopes: 'openid profile'});
            expect(request.body.allowedResources).to.deep.equal([RESOURCE]);
            expect(response?.statusCode).to.be.oneOf([200, 201]);
        });

        openClientInAdminSection(CREATED_WITH_BOTH);
        expectShown('openid profile', RESOURCE);
        cy.get('#EDIT_CLIENT_BTN').click();
        cy.get('#allowedScopes').clear();
        cy.get('#allowedResources').clear();
        submitEdit({allowedScopes: '', allowedResources: []});
        expectShown('', '');
    });
});
