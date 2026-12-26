/**
 * An authorization code that is presented a second time (RFC 6749 §4.1.2, §10.5).
 *
 * The attack: someone steals a code on its way to the app and redeems it before the app does. The app's own attempt is
 * then the second use. The server refuses it, so the user sees a failed sign-in and tries again, while the thief keeps
 * a refresh token that gives new tokens for the user's account for up to 30 days, or a year with offline access.
 *
 * Only one of the two can be the real client, and the server can't tell which. That is why §4.1.2 says that it SHOULD
 * revoke all tokens that were issued from the code. Access tokens end by themselves and are not part of this.
 */
import {createHash, randomBytes} from 'node:crypto';
import {SharedTestFixture} from '../shared-test.fixture';
import {AuthorizeParams, TokenFixture} from '../token.fixture';
import {ClientEntityClient} from '../api-client/client-entity-client';
import {generateAlias} from '../api-client/client';

const TENANT = 'code-replay-test.local';
const EMAIL = `admin@${TENANT}`;
const PASSWORD = 'admin9000';
const REDIRECT_URI = 'https://replay.example.com/callback';
const ONLINE = 'openid profile email';
const OFFLINE = 'openid profile email offline_access';

describe('an authorization code that is presented a second time', () => {
    let app: SharedTestFixture;
    let tokens: TokenFixture;
    let clientId: string;
    let withSecret: { client_id: string; client_secret: string };

    beforeAll(async () => {
        app = new SharedTestFixture();
        tokens = new TokenFixture(app);
        const {accessToken, jwt} = await tokens.fetchAccessTokenFlow(EMAIL, PASSWORD, TENANT);
        const createClient = (name: string, isPublic: boolean) =>
            new ClientEntityClient(app, accessToken).createClient(jwt.tenant.id, name, {
                alias: generateAlias(name),
                redirectUris: [REDIRECT_URI],
                allowedScopes: OFFLINE,
                isPublic,
            });
        clientId = (await createClient('Code Replay', true)).client.clientId;
        const confidential = await createClient('Code Replay With Secret', false);
        withSecret = {client_id: confidential.client.clientId, client_secret: confidential.clientSecret};
    });

    afterAll(() => app.close());

    const verifier = randomBytes(32).toString('base64url');
    const request = (scope: string): AuthorizeParams => ({
        clientId, scope,
        redirectUri: REDIRECT_URI,
        state: 'code-replay-test',
        codeChallenge: createHash('sha256').update(verifier).digest('base64url'),
        codeChallengeMethod: 'S256',
    });

    /** The user signs in with a browser session of their own, and the code comes back. */
    const signIn = (scope = ONLINE) => tokens.fetchAuthCodeWithConsentFlow(EMAIL, PASSWORD, request(scope));

    const redeem = (code: string) => app.getHttpServer().post('/api/oauth/token').send({
        grant_type: 'authorization_code', code, client_id: clientId, code_verifier: verifier, redirect_uri: REDIRECT_URI,
    });
    const renew = (refresh_token: string) => app.getHttpServer().post('/api/oauth/token')
        .send({grant_type: 'refresh_token', refresh_token, client_id: clientId});

    /** The first use of a code. It works, and gives a refresh token. */
    async function firstUse(code: string): Promise<string> {
        const {status, body} = await redeem(code);
        expect(status).toEqual(200);
        expect(body.refresh_token).toEqual(expect.any(String));
        return body.refresh_token;
    }

    async function expectRefused(answer: ReturnType<typeof redeem>) {
        const {status, body} = await answer;
        expect({status, error: body.error}).toEqual({status: 400, error: 'invalid_grant'});
        expect(body).not.toHaveProperty('access_token');
        expect(body).not.toHaveProperty('refresh_token');
    }

    /** The refresh token works. Gives the one that follows it. */
    async function expectRenewed(refreshToken: string): Promise<string> {
        const {status, body} = await renew(refreshToken);
        expect({status, error: body.error}).toEqual({status: 200, error: undefined});
        expect(body.access_token).toEqual(expect.any(String));
        expect(body.refresh_token).not.toEqual(refreshToken);
        return body.refresh_token;
    }

    describe('ends what the first use gave', () => {
        it('the refresh token', async () => {
            const code = await signIn();
            const refreshToken = await firstUse(code);

            await expectRefused(redeem(code));

            await expectRefused(renew(refreshToken));
        });

        it('the refresh token that has taken its place since', async () => {
            const code = await signIn();
            const newest = await expectRenewed(await expectRenewed(await firstUse(code)));

            await expectRefused(redeem(code));

            await expectRefused(renew(newest));
        });

        it('the refresh token of a sign-in with offline access', async () => {
            const code = await signIn(OFFLINE);
            const refreshToken = await firstUse(code);

            await expectRefused(redeem(code));

            await expectRefused(renew(refreshToken));
        });

        it('also when the code would have expired by then', async () => {
            const code = await signIn();
            const refreshToken = await firstUse(code);
            expect((await app.getHttpServer().post(`/api/test-utils/auth-codes/${code}/expire`)).status).toEqual(204);

            await expectRefused(redeem(code));

            await expectRefused(renew(refreshToken));
        });
    });

    describe('leaves everything else alone', () => {
        it('another sign-in of the same user to the same client', async () => {
            const before = await firstUse(await signIn());
            const code = await signIn();
            await firstUse(code);
            const after = await firstUse(await signIn());

            await expectRefused(redeem(code));

            await expectRenewed(await expectRenewed(before));
            await expectRenewed(await expectRenewed(after));
        });

        it('another code from the same session in the browser', async () => {
            const context = await tokens.initializeFlow(request(ONLINE));
            const sid = await tokens.login(EMAIL, PASSWORD, clientId, context);
            // Consent is stored, so the server answers with a code at once
            await tokens.preGrantConsentFlow(EMAIL, PASSWORD, request(ONLINE));
            const code = await tokens.getAuthorizationCode(request(ONLINE), sid, context.flowIdCookie);
            const otherCode = await tokens.getAuthorizationCode(request(ONLINE), sid, context.flowIdCookie);
            const sidOf = async (of: string) =>
                (await app.getHttpServer().get(`/api/test-utils/auth-codes/${of}/sid`)).body.sid;
            expect(await sidOf(code)).toEqual(expect.any(String));
            expect(await sidOf(otherCode)).toEqual(await sidOf(code));
            await firstUse(code);
            const other = await firstUse(otherCode);

            await expectRefused(redeem(code));

            await expectRenewed(other);
        });
    });

    // Used codes turn up in logs and in the history of browsers. Finding one must not be enough to end a sign-in.
    describe('ends nothing when the second request could not have redeemed the code itself', () => {
        it.each<[string, () => object]>([
            ['a wrong client secret', () => ({client_secret: 'wrong'})],
            ['no client secret', () => ({client_secret: undefined})],
            ['a wrong code_verifier', () => ({code_verifier: randomBytes(32).toString('base64url')})],
            ['no code_verifier', () => ({code_verifier: undefined})],
            ['another redirect_uri', () => ({redirect_uri: 'https://elsewhere.example.com/callback'})],
            ['no redirect_uri', () => ({redirect_uri: undefined})],
            ['another client', () => ({client_id: clientId})],
        ])('%s', async (_name, change) => {
            const redeemWith = (code: string, changes: object = {}) => app.getHttpServer().post('/api/oauth/token').send({
                grant_type: 'authorization_code', code, code_verifier: verifier, redirect_uri: REDIRECT_URI, ...withSecret, ...changes,
            });
            const renewWith = (refresh_token: string) => app.getHttpServer().post('/api/oauth/token')
                .send({grant_type: 'refresh_token', refresh_token, ...withSecret});
            const code = await tokens.fetchAuthCodeWithConsentFlow(EMAIL, PASSWORD, {...request(ONLINE), clientId: withSecret.client_id});
            const first = await redeemWith(code);
            expect(first.status).toEqual(200);

            const refused = await redeemWith(code, change());

            const renewed = await renewWith(first.body.refresh_token);
            expect(renewed.status).toEqual(200);
            // The answer doesn't tell whether the rest of the request was right
            const complete = await redeemWith(code);
            expect([refused.status, refused.body]).toEqual([complete.status, complete.body]);
            await expectRefused(renewWith(renewed.body.refresh_token));
        });
    });

    describe('is not the same as a code that was never used', () => {
        it('an unknown code ends nothing', async () => {
            const refreshToken = await firstUse(await signIn());

            await expectRefused(redeem(randomBytes(32).toString('base64url')));

            await expectRenewed(refreshToken);
        });

        it('an expired code ends nothing', async () => {
            const refreshToken = await firstUse(await signIn());
            const code = await signIn();
            expect((await app.getHttpServer().post(`/api/test-utils/auth-codes/${code}/expire`)).status).toEqual(204);

            await expectRefused(redeem(code));
            await expectRefused(redeem(code));

            await expectRenewed(refreshToken);
        });
    });

    it('is not needed: a code that is used once gives a refresh token that goes on and on', async () => {
        let refreshToken = await firstUse(await signIn());
        for (let renewal = 0; renewal < 3; renewal++) {
            refreshToken = await expectRenewed(refreshToken);
        }
    });
});
