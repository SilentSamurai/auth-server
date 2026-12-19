import {createPublicKey} from "crypto";
import * as jwt from "jsonwebtoken";
import {SharedTestFixture} from "./shared-test.fixture";
import {TokenFixture} from "./token.fixture";
import {TenantClient} from "./api-client/tenant-client";
import {ClientEntityClient} from "./api-client/client-entity-client";
import {expect2xx, generateAlias} from "./api-client/client";

/**
 * Integration tests for the tenant signing-key algorithm model (PR 1).
 *
 * Every tenant_keys row records the JOSE algorithm of the key it stores.
 * PR 1 keeps RS256 as the only supported algorithm, so these tests pin:
 * - initial keys are stored with algorithm RS256
 * - the admin key listing exposes the algorithm
 * - the JWKS advertises the algorithm of each key
 * - rotation preserves the algorithm model
 * - issued tokens use the algorithm recorded on the key (header alg + kid)
 */
describe('Signing key algorithm model', () => {
    let app: SharedTestFixture;
    let adminAccessToken: string;
    let tenantClient: TenantClient;
    let clientEntityClient: ClientEntityClient;

    beforeAll(async () => {
        app = new SharedTestFixture();
        const tokenFixture = new TokenFixture(app);

        const response = await tokenFixture.fetchAccessTokenFlow(
            "admin@auth.server.com",
            "admin9000",
            "auth.server.com",
        );
        adminAccessToken = response.accessToken;
        tenantClient = new TenantClient(app, adminAccessToken);
        clientEntityClient = new ClientEntityClient(app, adminAccessToken);
    });

    afterAll(async () => {
        await app.close();
    });

    /** Helper: create a tenant with a confidential client for client_credentials */
    async function createTenantWithClient(suffix: string): Promise<{
        id: string;
        domain: string;
        clientId: string;
        clientSecret: string;
    }> {
        const ts = Date.now().toString(36);
        const domain = `sam-${suffix}-${ts}.com`;
        const name = `sam-${suffix}`.substring(0, 20);

        const tenant = await tenantClient.createTenant(name, domain);
        const result = await clientEntityClient.createClient(tenant.id, 'sam-cc', {
            alias: generateAlias('sam-cc'),
            grantTypes: 'client_credentials',
            allowedScopes: 'openid profile email',
            isPublic: false,
        });
        return {
            id: tenant.id,
            domain,
            clientId: result.client.clientId,
            clientSecret: result.clientSecret,
        };
    }

    /** Helper: fetch JWKS for a tenant domain */
    async function fetchJwks(domain: string): Promise<{ keys: any[] }> {
        const res = await app.getHttpServer()
            .get(`/${domain}/.well-known/jwks.json`);
        expect(res.status).toEqual(200);
        return res.body;
    }

    /** Helper: list a tenant's keys via the admin API */
    async function listKeys(tenantId: string): Promise<any[]> {
        const res = await app.getHttpServer()
            .get(`/api/admin/tenant/${tenantId}/keys`)
            .set('Authorization', `Bearer ${adminAccessToken}`)
            .set('Accept', 'application/json');
        expect2xx(res);
        return res.body.keys;
    }

    /** Helper: rotate keys for a tenant via the admin API */
    async function rotateKeys(tenantId: string): Promise<void> {
        const res = await app.getHttpServer()
            .put(`/api/admin/tenant/${tenantId}/keys`)
            .set('Authorization', `Bearer ${adminAccessToken}`)
            .set('Accept', 'application/json');
        expect2xx(res);
    }

    /** Helper: decode a JWT header */
    function decodeJwtHeader(token: string): { kid?: string; alg?: string; [key: string]: any } {
        const headerSegment = token.split('.')[0];
        return JSON.parse(Buffer.from(headerSegment, 'base64url').toString('utf-8'));
    }

    /** Helper: issue a client_credentials token for the given client */
    async function issueClientCredentialsToken(clientId: string, clientSecret: string): Promise<string> {
        const res = await app.getHttpServer()
            .post('/api/oauth/token')
            .send({
                grant_type: 'client_credentials',
                client_id: clientId,
                client_secret: clientSecret,
            })
            .set('Accept', 'application/json');
        expect2xx(res);
        return res.body.access_token;
    }

    it('should store RS256 as the algorithm of the initial key', async () => {
        const tenant = await createTenantWithClient('initial');

        const keys = await listKeys(tenant.id);
        expect(keys.length).toEqual(1);

        expect(keys[0].algorithm).toEqual('RS256');
        expect(keys[0].isCurrent).toBe(true);
    });

    it('should advertise the key algorithm in the JWKS', async () => {
        const tenant = await createTenantWithClient('jwks');

        const jwks = await fetchJwks(tenant.domain);
        expect(jwks.keys.length).toEqual(1);

        const jwk = jwks.keys[0];
        expect(jwk.alg).toEqual('RS256');
        expect(jwk.kty).toEqual('RSA');
        expect(jwk.use).toEqual('sig');
        expect(jwk.kid).toBeDefined();
    });

    it('should preserve the algorithm model across key rotation', async () => {
        const tenant = await createTenantWithClient('rotate');

        await rotateKeys(tenant.id);

        const keys = await listKeys(tenant.id);
        expect(keys.length).toEqual(2);

        for (const key of keys) {
            expect(key.algorithm).toEqual('RS256');
        }

        // Both keys (current + superseded-but-active) are published in the JWKS
        const jwks = await fetchJwks(tenant.domain);
        expect(jwks.keys.length).toEqual(2);
        for (const jwk of jwks.keys) {
            expect(jwk.alg).toEqual('RS256');
        }
    });

    it('should sign tokens with the algorithm recorded on the key', async () => {
        const tenant = await createTenantWithClient('sign');

        const token = await issueClientCredentialsToken(tenant.clientId, tenant.clientSecret);
        const header = decodeJwtHeader(token);
        expect(header.alg).toEqual('RS256');

        // kid must resolve to exactly one JWKS key whose alg matches the token header
        const jwks = await fetchJwks(tenant.domain);
        const matchingKeys = jwks.keys.filter((k: any) => k.kid === header.kid);
        expect(matchingKeys.length).toEqual(1);
        expect(matchingKeys[0].alg).toEqual('RS256');

        // End-to-end verification with the published JWK
        const keyObject = createPublicKey({
            key: {kty: 'RSA', n: matchingKeys[0].n, e: matchingKeys[0].e},
            format: 'jwk',
        });
        const pem = keyObject.export({type: 'spki', format: 'pem'}) as string;
        const verified = jwt.verify(token, pem, {algorithms: ['RS256']});
        expect(verified).toBeDefined();
    });
});
