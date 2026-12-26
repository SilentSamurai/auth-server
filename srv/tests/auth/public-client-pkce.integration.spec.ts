/**
 * PKCE for every public client, also when its registration says requirePkce: false.
 *
 * A public client has no secret, so without PKCE its authorization code is all that is needed for the tokens of the
 * user. An attacker who gets hold of an unused code (another app with the same custom scheme, a Referer header, a
 * log) redeems it with the client_id and redirect_uri, which are public.
 *
 * RFC 9700 §2.1.1: public clients must use PKCE. A server that requires it answers a request without code_challenge
 * with invalid_request at the redirect URI (RFC 7636 §4.4.1). Confidential clients are only advised to use it.
 */
import {createHash, randomBytes} from 'crypto';
import {SharedTestFixture} from '../shared-test.fixture';
import {AuthorizeParams, TokenFixture} from '../token.fixture';
import {HelperFixture} from '../helper.fixture';
import {ClientEntityClient} from '../api-client/client-entity-client';
import {AdminTenantClient} from '../api-client/admin-tenant-client';
import {generateAlias} from '../api-client/client';

describe('PKCE for public clients (RFC 9700 §2.1.1)', () => {
    const EMAIL = 'legolas@mail.com';
    const PASSWORD = 'legolas9000';
    const DOMAIN = `public-client-pkce-${Date.now().toString(36)}.test`;
    const REDIRECT_URI = 'https://public-app.example.com/callback';
    const STATE = 'public-client-pkce-state';

    const verifier = randomBytes(32).toString('base64url');
    const challenge = createHash('sha256').update(verifier).digest('base64url');

    let app: SharedTestFixture;
    let tokenFixture: TokenFixture;
    let publicClientId: string;
    let confidentialClientId: string;

    beforeAll(async () => {
        app = new SharedTestFixture();
        tokenFixture = new TokenFixture(app);
        const {accessToken} = await tokenFixture.fetchAccessTokenFlow('admin@auth.server.com', 'admin9000', 'auth.server.com');
        const {tenant} = await new HelperFixture(app, accessToken).createTenantWithAdmin('pub-client-pkce', DOMAIN, EMAIL);
        const clientApi = new ClientEntityClient(app, accessToken);

        const register = async (name: string, isPublic: boolean): Promise<string> => {
            const {client} = await clientApi.createClient(tenant.id, name, {
                alias: generateAlias(name),
                redirectUris: [REDIRECT_URI],
                allowedScopes: 'openid profile email',
                isPublic,
                requirePkce: false,
            });
            expect(client).toMatchObject({isPublic, requirePkce: false});
            return client.clientId;
        };
        publicClientId = await register('Public App', true);
        confidentialClientId = await register('Confidential App', false);

        // The default client that every tenant gets is public, with requirePkce: false
        const clients = await new AdminTenantClient(app, accessToken).getTenantClients(tenant.id);
        const defaultClient = clients.find((c: any) => c.alias === DOMAIN);
        expect(defaultClient).toMatchObject({isPublic: true, requirePkce: false});
        await clientApi.updateClient(defaultClient.clientId, {redirectUris: [REDIRECT_URI]});
    });

    afterAll(async () => {
        await app.close();
    });

    const PUBLIC_CLIENTS: [string, () => string][] = [
        ['a client registered as public', () => publicClientId],
        ['the default client of a tenant', () => DOMAIN],
    ];

    function signInParams(clientId: string): AuthorizeParams {
        return {
            clientId,
            redirectUri: REDIRECT_URI,
            scope: 'openid profile email',
            state: STATE,
            codeChallenge: challenge,
            codeChallengeMethod: 'S256',
        };
    }

    /** Where /authorize sends the browser. Without a cookie the user is not signed in yet. */
    async function authorize(clientId: string, opts: { codeChallenge?: string; cookie?: string } = {}) {
        const request = app.getHttpServer()
            .get('/api/oauth/authorize')
            .query({
                response_type: 'code',
                client_id: clientId,
                redirect_uri: REDIRECT_URI,
                scope: 'openid profile email',
                state: STATE,
                ...(opts.codeChallenge ? {code_challenge: opts.codeChallenge, code_challenge_method: 'S256'} : {}),
                ...(opts.cookie ? {session_confirmed: 'true'} : {}),
            })
            .redirects(0);
        if (opts.cookie) {
            request.set('Cookie', opts.cookie);
        }
        const response = await request;
        expect(response.status).toEqual(302);
        const location = new URL(response.headers.location, 'http://localhost');
        return {
            to: location.pathname === '/authorize' ? 'login page' : location.origin + location.pathname,
            error: location.searchParams.get('error'),
            state: location.searchParams.get('state'),
            hasCode: location.searchParams.has('code'),
        };
    }

    /** A user who is signed in and agreed to the client before */
    async function signedInUser(clientId: string): Promise<string> {
        await tokenFixture.preGrantConsentFlow(EMAIL, PASSWORD, signInParams(clientId));
        return tokenFixture.fetchSidCookieFlow(EMAIL, PASSWORD, signInParams(clientId));
    }

    const REFUSED = {to: REDIRECT_URI, error: 'invalid_request', state: STATE, hasCode: false};

    describe('without a code_challenge', () => {
        it.each(PUBLIC_CLIENTS)('%s is refused before the user signs in', async (_name, clientId) => {
            expect(await authorize(clientId())).toEqual(REFUSED);
        });

        it.each(PUBLIC_CLIENTS)('%s gets no code for a user who is signed in', async (_name, clientId) => {
            const cookie = await signedInUser(clientId());

            expect(await authorize(clientId(), {cookie})).toEqual(REFUSED);
        });
    });

    // The legitimate use: works before and after the fix
    describe('not affected', () => {
        it.each(PUBLIC_CLIENTS)('%s signs the user in with an S256 code_challenge', async (_name, clientId) => {
            expect(await authorize(clientId(), {codeChallenge: challenge})).toEqual({
                to: 'login page', error: null, state: STATE, hasCode: false,
            });

            const tokens = await tokenFixture.fetchTokenWithAuthCodeFlowAndConsent(
                EMAIL, PASSWORD, signInParams(clientId()), verifier,
            );
            expect(tokens.access_token).toBeTruthy();
        });

        it('a confidential client may leave PKCE out', async () => {
            expect(await authorize(confidentialClientId)).toEqual({
                to: 'login page', error: null, state: STATE, hasCode: false,
            });
        });
    });
});
