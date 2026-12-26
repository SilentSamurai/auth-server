import {SharedTestFixture} from '../shared-test.fixture';
import {AuthorizeParams, TokenFixture} from '../token.fixture';
import {ClientEntityClient} from '../api-client/client-entity-client';
import {TenantClient} from '../api-client/tenant-client';
import {generateAlias} from '../api-client/client';
import {CryptUtil} from '../../src/util/crypt.util';

/**
 * PKCE with code_challenge_method=plain is refused for every client, also with requirePkce=false.
 *
 * With plain the code_challenge in the address of the authorization request IS the code_verifier. Whoever can read that
 * address (browser history, a proxy log, another app on the device) and also gets hold of the code can redeem it. With
 * S256 the address does not help them. A code_challenge without a method counts as plain (RFC 7636 §4.3).
 * RFC 7636 §7.2: plain SHOULD NOT be used; RFC 9700 §2.1.1 tells clients to use S256. Neither makes a server refuse
 * plain; §4.4.1 lets it, with invalid_request at the redirect_uri, as for a method the server does not know.
 */
describe('PKCE plain: the code_challenge gives the code_verifier away', () => {
    let app: SharedTestFixture;
    let tokenFixture: TokenFixture;
    let clientApi: ClientEntityClient;
    let publicClientId: string;
    let confidentialClientId: string;
    let sidCookie: string;

    const adminEmail = 'admin@auth.server.com';
    const adminPassword = 'admin9000';
    const tenantDomain = `pkce-plain-${Date.now()}.com`;
    const redirectUri = 'https://pkce-plain-test.example.com/callback';
    const verifier = CryptUtil.generateCodeVerifier();
    const s256Challenge = CryptUtil.generateCodeChallenge(verifier, 'S256');

    const authorizeParams = (clientId: string, codeChallenge?: string, codeChallengeMethod?: string): AuthorizeParams => ({
        clientId,
        redirectUri,
        scope: 'openid profile email',
        state: 'pkce-plain',
        codeChallenge,
        codeChallengeMethod,
    });

    beforeAll(async () => {
        app = new SharedTestFixture();
        tokenFixture = new TokenFixture(app);
        const {accessToken} = await tokenFixture.fetchAccessTokenFlow(adminEmail, adminPassword, 'auth.server.com');
        clientApi = new ClientEntityClient(app, accessToken);

        const tenant = await new TenantClient(app, accessToken).createTenant('pkce-plain-test', tenantDomain);
        const register = async (name: string, isPublic: boolean): Promise<string> => {
            const {client} = await clientApi.createClient(tenant.id, name, {
                alias: generateAlias(name),
                isPublic,
                requirePkce: false,
                allowedScopes: 'openid profile email',
                redirectUris: [redirectUri],
            });
            // Logged in and consented with S256, so that the tests below only depend on how /authorize treats their request
            await tokenFixture.preGrantConsentFlow(adminEmail, adminPassword, authorizeParams(client.clientId, s256Challenge, 'S256'));
            return client.clientId;
        };
        publicClientId = await register('PKCE Plain Public', true);
        confidentialClientId = await register('PKCE Plain Confidential', false);
        sidCookie = await tokenFixture.fetchSidCookieFlow(
            adminEmail, adminPassword, authorizeParams(publicClientId, s256Challenge, 'S256'),
        );
    });

    afterAll(async () => {
        await app.close();
    });

    /** Sends the logged-in browser to /authorize and returns the address it is redirected to. */
    async function authorize(params: AuthorizeParams): Promise<URL> {
        const {location} = await tokenFixture.checkAuthorize(params, sidCookie, '');
        return new URL(location, 'http://localhost');
    }

    function redeem(code: string, codeVerifier: string) {
        return app.getHttpServer()
            .post('/api/oauth/token')
            .send({
                grant_type: 'authorization_code',
                code,
                client_id: publicClientId,
                redirect_uri: redirectUri,
                code_verifier: codeVerifier,
            })
            .set('Accept', 'application/json');
    }

    describe.each([
        ['a public client', () => publicClientId],
        ['a confidential client', () => confidentialClientId],
    ])('%s', (_name, clientId) => {
        it.each([
            ['code_challenge_method=plain', 'plain'],
            ['a code_challenge without a method, which means plain', undefined],
            ['a method that does not exist', 'S512'],
        ])('gets no code with %s', async (_what, method) => {
            const location = await authorize(authorizeParams(clientId(), verifier, method));

            expect({
                to: location.origin + location.pathname,
                error: location.searchParams.get('error'),
                state: location.searchParams.get('state'),
                hasCode: location.searchParams.has('code'),
            }).toEqual({to: redirectUri, error: 'invalid_request', state: 'pkce-plain', hasCode: false});
        });

        it('gets a code with S256', async () => {
            const location = await authorize(authorizeParams(clientId(), s256Challenge, 'S256'));

            expect(location.searchParams.get('code')).toBeTruthy();
        });
    });

    it('offers only S256 in the discovery document (RFC 8414 §2)', async () => {
        const response = await app.getHttpServer().get(`/${tenantDomain}/.well-known/openid-configuration`);

        expect(response.status).toEqual(200);
        expect(response.body.code_challenge_methods_supported).toEqual(['S256']);
    });

    // What works before and after the fix
    it('a method without a code_challenge means nothing for a confidential client', async () => {
        const location = await authorize(authorizeParams(confidentialClientId, undefined, 'plain'));

        expect(location.searchParams.get('code')).toBeTruthy();
    });

    it('does not redirect to an address that is not registered', async () => {
        const {location} = await tokenFixture.checkAuthorize(
            {...authorizeParams(publicClientId, verifier, 'plain'), redirectUri: 'https://attacker.example.com/'}, sidCookie, '',
        );

        expect(location).toEqual('');
    });

    it('S256: the authorization address is not enough to redeem the code, the verifier is', async () => {
        const codeFor = async () => (await authorize(authorizeParams(publicClientId, s256Challenge, 'S256'))).searchParams.get('code');

        const refused = await redeem(await codeFor(), s256Challenge);
        expect({status: refused.status, error: refused.body.error}).toEqual({status: 400, error: 'invalid_grant'});

        const redeemed = await redeem(await codeFor(), verifier);
        expect(redeemed.status).toEqual(200);
        expect(redeemed.body.access_token).toBeDefined();
    });
});
