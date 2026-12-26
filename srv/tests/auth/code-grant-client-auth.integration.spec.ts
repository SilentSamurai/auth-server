/**
 * Client authentication for the authorization code grant.
 *
 * The attacker got hold of a code that was meant for a confidential client, for example from a proxy log, a Referer
 * header or a shared computer, before the client used it. The client_id and the redirect_uri are no secrets: both are
 * in the address of every sign-in. If that is enough at the token endpoint, the attacker gets the access and ID token
 * of the user, although only the client holds the client_secret.
 *
 * RFC 6749 §4.1.3: the server must require client authentication for confidential clients. A client that fails it is
 * told invalid_client (§5.2). PKCE (RFC 7636) protects the code as well, but is optional for these clients.
 */
import {createHash, randomBytes} from 'crypto';
import {SharedTestFixture} from '../shared-test.fixture';
import {AuthorizeParams, TokenFixture} from '../token.fixture';
import {ClientEntityClient} from '../api-client/client-entity-client';
import {generateAlias} from '../api-client/client';

describe('Client authentication for the authorization code grant (RFC 6749 §4.1.3)', () => {
    const DOMAIN = 'code-grant-auth-test.local';
    const EMAIL = `admin@${DOMAIN}`;
    const PASSWORD = 'admin9000';
    const REDIRECT_URI = 'https://web-app.example.com/callback';

    let app: SharedTestFixture;
    let tokenFixture: TokenFixture;
    let webApp: { clientId: string; alias: string; secret: string };
    let otherWebApp: { clientId: string; alias: string; secret: string };
    let browserApp: { clientId: string };

    beforeAll(async () => {
        app = new SharedTestFixture();
        tokenFixture = new TokenFixture(app);
        const {accessToken, jwt} = await tokenFixture.fetchAccessTokenFlow(EMAIL, PASSWORD, DOMAIN);
        const clientApi = new ClientEntityClient(app, accessToken);

        const register = async (name: string, isPublic: boolean) => {
            const {client, clientSecret} = await clientApi.createClient(jwt.tenant.id, name, {
                alias: generateAlias(name),
                redirectUris: [REDIRECT_URI],
                allowedScopes: 'openid profile email',
                isPublic,
                requirePkce: isPublic,
            });
            expect(client.isPublic).toBe(isPublic);
            return {clientId: client.clientId, alias: client.alias, secret: clientSecret};
        };
        webApp = await register('Web App', false);
        otherWebApp = await register('Other Web App', false);
        browserApp = await register('Browser App', true);
        expect(webApp.secret).toBeTruthy();
    });

    afterAll(async () => {
        await app.close();
    });

    function pkce() {
        const verifier = randomBytes(32).toString('base64url');
        return {verifier, challenge: createHash('sha256').update(verifier).digest('base64url')};
    }

    /** The user signs in to the client and agrees. Returns the code that the browser takes to the redirect URI. */
    function signIn(clientId: string, codeChallenge?: string): Promise<string> {
        return tokenFixture.fetchAuthCodeWithConsentFlow(EMAIL, PASSWORD, {
            clientId,
            redirectUri: REDIRECT_URI,
            scope: 'openid profile email',
            state: 'code-grant-auth-state',
            ...(codeChallenge ? {codeChallenge, codeChallengeMethod: 'S256'} : {}),
        } as AuthorizeParams);
    }

    function redeem(body: Record<string, string>, basic?: { id: string; secret: string }) {
        const request = app.getHttpServer()
            .post('/api/oauth/token')
            .set('Accept', 'application/json');
        if (basic) {
            request.set('Authorization', `Basic ${Buffer.from(`${basic.id}:${basic.secret}`).toString('base64')}`);
        }
        return request.send({grant_type: 'authorization_code', redirect_uri: REDIRECT_URI, ...body});
    }

    /** The answer without the values of the tokens. */
    function answer(response: { status: number; body: any }) {
        return {
            status: response.status,
            error: response.body.error,
            tokens: ['access_token', 'refresh_token', 'id_token'].filter(name => response.body[name] !== undefined),
        };
    }

    const REFUSED = {status: 401, error: 'invalid_client', tokens: []};

    function expectTokens(response: { status: number; body: any }) {
        expect(answer(response)).toMatchObject({status: 200, error: undefined});
        const claims: any = app.jwtService().decode(response.body.access_token, {json: true});
        expect(claims.tenant.domain).toEqual(DOMAIN);
        expect(claims.grant_type).toEqual('authorization_code');
    }

    describe('a confidential client that does not authenticate', () => {
        it('gets no token for a code and the client_id alone', async () => {
            const code = await signIn(webApp.clientId);

            const response = await redeem({code, client_id: webApp.clientId});

            expect(answer(response)).toEqual(REFUSED);
        });

        it('gets no token when it is named by its alias', async () => {
            const code = await signIn(webApp.alias);

            const response = await redeem({code, client_id: webApp.alias});

            expect(answer(response)).toEqual(REFUSED);
        });

        it('gets no token with the PKCE verifier in place of the secret', async () => {
            const {verifier, challenge} = pkce();
            const code = await signIn(webApp.clientId, challenge);

            const response = await redeem({code, client_id: webApp.clientId, code_verifier: verifier});

            expect(answer(response)).toEqual(REFUSED);
        });

        it.each([
            ['an empty client_secret', () => ''],
            ['a wrong client_secret', () => 'not-the-secret'],
            ['the client_secret of another client', () => otherWebApp.secret],
        ])('gets no token with %s', async (_name, secret) => {
            const code = await signIn(webApp.clientId);

            const response = await redeem({code, client_id: webApp.clientId, client_secret: secret()});

            expect(answer(response)).toEqual(REFUSED);
        });

        it('gets no token with a wrong secret in an HTTP Basic header', async () => {
            const code = await signIn(webApp.clientId);

            const response = await redeem({code}, {id: webApp.clientId, secret: 'not-the-secret'});

            expect(answer(response)).toEqual(REFUSED);
        });
    });

    // The legitimate use: works before and after the fix
    describe('a client that does what it should', () => {
        it('a confidential client gets tokens with its client_secret in the body', async () => {
            const code = await signIn(webApp.clientId);

            expectTokens(await redeem({code, client_id: webApp.clientId, client_secret: webApp.secret}));
        });

        it('a confidential client gets tokens with its client_secret in an HTTP Basic header (RFC 6749 §2.3.1)', async () => {
            const code = await signIn(webApp.clientId);

            expectTokens(await redeem({code}, {id: webApp.clientId, secret: webApp.secret}));
        });

        it('a confidential client named by its alias gets tokens with its client_secret', async () => {
            const code = await signIn(webApp.alias);

            expectTokens(await redeem({code, client_id: webApp.alias, client_secret: webApp.secret}));
        });

        it('a confidential client that uses PKCE as well gets tokens with its client_secret', async () => {
            const {verifier, challenge} = pkce();
            const code = await signIn(webApp.clientId, challenge);

            expectTokens(await redeem({
                code, client_id: webApp.clientId, client_secret: webApp.secret, code_verifier: verifier,
            }));
        });

        it('a public client gets tokens without a secret', async () => {
            const {verifier, challenge} = pkce();
            const code = await signIn(browserApp.clientId, challenge);

            expectTokens(await redeem({code, client_id: browserApp.clientId, code_verifier: verifier}));
        });

        it('a confidential client that authenticates still gets no token for the code of another client', async () => {
            const code = await signIn(webApp.clientId);

            const response = await redeem({code, client_id: otherWebApp.clientId, client_secret: otherWebApp.secret});

            expect(answer(response)).toEqual({status: 400, error: 'invalid_grant', tokens: []});
        });
    });
});
