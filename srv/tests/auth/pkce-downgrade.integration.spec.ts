import {SharedTestFixture} from '../shared-test.fixture';
import {AuthorizeParams, TokenFixture} from '../token.fixture';
import {ClientEntityClient} from '../api-client/client-entity-client';
import {generateAlias} from '../api-client/client';
import {CryptUtil} from '../../src/util/crypt.util';

/**
 * PKCE downgrade, RFC 9700 §4.8 (the server MUST refuse it: §2.1.1, §4.8.2). Only for confidential clients with
 * requirePkce=false: a public client gets no code without a code_challenge, see public-client-pkce.integration.spec.ts.
 *
 * An attacker starts a login of their own, takes the code_challenge out of the authorization request and gets a code
 * that is bound to no verifier. They slip that code into the callback of a victim's client. The client sends its own
 * code_verifier along as always; if the server ignores it, the victim's client works with the attacker's account
 * (login CSRF). A code_verifier for a code without a code_challenge is how the server can tell.
 */
describe('PKCE downgrade: code_challenge removed from the authorization request', () => {
    let app: SharedTestFixture;
    let tokenFixture: TokenFixture;
    let clientApi: ClientEntityClient;
    let clientId: string;
    let clientSecret: string;

    const tenantDomain = 'pkce-downgrade-test.local';
    const email = `admin@${tenantDomain}`;
    const password = 'admin9000';
    const redirectUri = 'https://pkce-downgrade-test.example.com/callback';
    const verifier = CryptUtil.generateCodeVerifier();

    beforeAll(async () => {
        app = new SharedTestFixture();
        tokenFixture = new TokenFixture(app);
        const {accessToken, jwt} = await tokenFixture.fetchAccessTokenFlow(email, password, tenantDomain);
        clientApi = new ClientEntityClient(app, accessToken);

        const created = await clientApi.createClient(jwt.tenant.id, 'PKCE Downgrade Client', {
            alias: generateAlias('PKCE Downgrade Client'),
            isPublic: false,
            requirePkce: false,
            allowedScopes: 'openid profile email',
            redirectUris: [redirectUri],
        });
        clientId = created.client.clientId;
        clientSecret = created.clientSecret;
    });

    afterAll(async () => {
        await clientApi?.deleteClient(clientId).catch(() => {
        });
        await app.close();
    });

    /** Logs in and returns the code. Without pkce the authorization request has no code_challenge at all. */
    function getCode(pkce: Pick<AuthorizeParams, 'codeChallenge' | 'codeChallengeMethod'>): Promise<string> {
        return tokenFixture.fetchAuthCodeWithConsentFlow(email, password, {
            clientId,
            redirectUri,
            scope: 'openid profile email',
            state: 'pkce-downgrade',
            ...pkce,
        });
    }

    const S256 = {codeChallenge: CryptUtil.generateCodeChallenge(verifier, 'S256'), codeChallengeMethod: 'S256'};
    const NO_PKCE = {codeChallenge: undefined, codeChallengeMethod: undefined};

    function redeem(code: string, codeVerifier?: string) {
        return app.getHttpServer()
            .post('/api/oauth/token')
            .send({
                grant_type: 'authorization_code',
                code,
                client_id: clientId,
                client_secret: clientSecret,
                redirect_uri: redirectUri,
                code_verifier: codeVerifier,
            })
            .set('Accept', 'application/json');
    }

    it('refuses a code_verifier for a code that was issued without a code_challenge', async () => {
        const response = await redeem(await getCode(NO_PKCE), verifier);

        expect({status: response.status, error: response.body.error}).toEqual({status: 400, error: 'invalid_grant'});
        expect(response.body.access_token).toBeUndefined();
        expect(response.body.id_token).toBeUndefined();
        expect(response.body.refresh_token).toBeUndefined();
    });

    it('still redeems a code with an S256 challenge and the right verifier', async () => {
        const response = await redeem(await getCode(S256), verifier);

        expect(response.status).toEqual(200);
        expect(response.body.access_token).toBeDefined();
    });

    it('still refuses a code with an S256 challenge and a wrong verifier', async () => {
        const response = await redeem(await getCode(S256), CryptUtil.generateCodeVerifier());

        expect({status: response.status, error: response.body.error}).toEqual({status: 400, error: 'invalid_grant'});
        expect(response.body.access_token).toBeUndefined();
    });

    it('still lets a confidential client with requirePkce=false log in without PKCE', async () => {
        const response = await redeem(await getCode(NO_PKCE));

        expect(response.status).toEqual(200);
        expect(response.body.access_token).toBeDefined();
    });
});
