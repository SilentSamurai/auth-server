/**
 * How long a sign-in with offline access goes on (OIDC Core 1.0 §11). It does not depend on the login session in the
 * browser, needs the user's consent, and ends with a new password.
 */
import {createHash, randomBytes} from 'node:crypto';
import {SharedTestFixture} from '../shared-test.fixture';
import {AuthorizeParams, TokenFixture} from '../token.fixture';
import {ClientEntityClient} from '../api-client/client-entity-client';
import {generateAlias, HttpClient} from '../api-client/client';

const TENANT = 'stay-signed-in-test.local';
const EMAIL = `admin@${TENANT}`;
const OFFLINE = 'openid offline_access';
const ONLINE = 'openid';

describe('offline access', () => {
    let app: SharedTestFixture;
    let tokens: TokenFixture;
    let clientId: string;
    let password = 'admin9000';

    beforeAll(async () => {
        app = new SharedTestFixture();
        tokens = new TokenFixture(app);
        const {accessToken, jwt} = await tokens.fetchAccessTokenFlow(EMAIL, password, TENANT);
        const {client} = await new ClientEntityClient(app, accessToken).createClient(jwt.tenant.id, 'Stay Signed In', {
            alias: generateAlias('Stay Signed In'),
            redirectUris: ['https://stay.example.com/callback'],
            allowedScopes: 'openid profile email offline_access',
            isPublic: true,
        });
        clientId = client.clientId;
    });

    afterAll(() => app.close());

    const verifier = randomBytes(32).toString('base64url');
    const request = (scope: string): AuthorizeParams => ({
        clientId, scope,
        redirectUri: 'https://stay.example.com/callback',
        state: 'offline-access-test',
        codeChallenge: createHash('sha256').update(verifier).digest('base64url'),
        codeChallengeMethod: 'S256',
    });
    const claims = (jwt: string) => app.jwtService().decode(jwt) as any;

    /** Signs in with a browser session of its own. */
    async function signIn(scope: string) {
        const code = await tokens.fetchAuthCodeWithConsentFlow(EMAIL, password, request(scope));
        const answer = await redeem(code);
        expect(answer.status).toEqual(200);
        return {...answer.body, sid: claims(answer.body.id_token).sid} as {
            access_token: string; refresh_token: string; id_token: string; scope: string; sid: string;
        };
    }

    const redeem = (code: string, extra: object = {}) => app.getHttpServer().post('/api/oauth/token').send({
        grant_type: 'authorization_code', code, client_id: clientId, code_verifier: verifier,
        redirect_uri: 'https://stay.example.com/callback', ...extra,
    });
    const renew = (refresh_token: string) => app.getHttpServer().post('/api/oauth/token')
        .send({grant_type: 'refresh_token', refresh_token, client_id: clientId});
    const daysPass = (refresh_token: string, days: number) => app.getHttpServer()
        .post('/api/test-utils/refresh-tokens/age').send({refresh_token, days});

    describe('and the login session in the browser', () => {
        it('goes on after the user signed out in the browser, unlike other sign-ins', async () => {
            const offline = await signIn(OFFLINE);
            const online = await signIn(ONLINE);
            for (const {access_token, sid} of [offline, online]) {
                const answer = await app.getHttpServer().post('/api/oauth/logout').send({sid}).set('Authorization', `Bearer ${access_token}`);
                expect(answer.status).toEqual(200);
            }
            expect((await renew(offline.refresh_token)).status).toEqual(200);
            expect((await renew(online.refresh_token)).body.error).toEqual('invalid_grant');
        });

        it('goes on after the session ran out, and still says when the user signed in', async () => {
            const {refresh_token, id_token, sid} = await signIn(OFFLINE);
            await app.getHttpServer().post(`/api/test-utils/sessions/${sid}/expire`);
            const {status, body} = await renew(refresh_token);
            expect(status).toEqual(200);
            expect(claims(body.id_token)).toMatchObject({sub: claims(id_token).sub, auth_time: claims(id_token).auth_time, sid});
        });

        it('ends when the app gives its own token back', async () => {
            const {refresh_token, access_token} = await signIn(OFFLINE);
            await app.getHttpServer().post('/api/oauth/revoke').send({token: refresh_token}).set('Authorization', `Bearer ${access_token}`);
            expect((await renew(refresh_token)).body.error).toEqual('invalid_grant');
        });
    });

    describe('without being used', () => {
        it('goes on for 90 days, and each use starts them again', async () => {
            let {refresh_token} = await signIn(OFFLINE);
            for (let quarter = 0; quarter < 3; quarter++) {
                await daysPass(refresh_token, 89);
                const {status, body} = await renew(refresh_token);
                expect(status).toEqual(200);
                refresh_token = body.refresh_token;
            }
            await daysPass(refresh_token, 91);
            expect((await renew(refresh_token)).body.error).toEqual('invalid_grant');
        });

        it('ends a year after the sign-in, however often it is used', async () => {
            let {refresh_token} = await signIn(OFFLINE);
            for (let part = 0; part < 4; part++) {
                await daysPass(refresh_token, 80);
                refresh_token = (await renew(refresh_token)).body.refresh_token;
            }
            await daysPass(refresh_token, 44);
            refresh_token = (await renew(refresh_token)).body.refresh_token;
            expect(refresh_token).toBeDefined();
            await daysPass(refresh_token, 2);
            expect((await renew(refresh_token)).body.error).toEqual('invalid_grant');
        });

        it('leaves other sign-ins at 7 days', async () => {
            const {refresh_token} = await signIn(ONLINE);
            await daysPass(refresh_token, 8);
            expect((await renew(refresh_token)).body.error).toEqual('invalid_grant');
        });
    });

    describe('and consent', () => {
        it('asks for it even if the user has agreed to everything else', async () => {
            // A user of their own, who has not agreed to anything yet
            const email = 'legolas@mail.com';
            const admin = new HttpClient(app, (await tokens.fetchAccessTokenFlow(EMAIL, password, TENANT)).accessToken);
            await admin.post('/api/tenant/my/members/add').send({emails: [email]});
            await tokens.preGrantConsentFlow(email, 'legolas9000', request('openid profile email'));

            const context = await tokens.initializeFlow(request(OFFLINE));
            const sid = await tokens.login(email, 'legolas9000', clientId, context);
            const {location} = await tokens.checkAuthorize(request(OFFLINE), sid, context.flowIdCookie);
            expect(new URL(location).searchParams.get('view')).toEqual('consent');
        });

        it('does not come from the token request, which the user never sees', async () => {
            const code = await tokens.fetchAuthCodeWithConsentFlow(EMAIL, password, request(ONLINE));
            const {status, body} = await redeem(code, {scope: OFFLINE});
            expect(status).toEqual(200);
            expect(body.scope).toEqual(ONLINE);
        });
    });

    describe('and a new password', () => {
        const NEW_PASSWORD = 'staySigned9';

        it('ends when the user changes it', async () => {
            const {refresh_token, access_token} = await signIn(OFFLINE);
            const answer = await new HttpClient(app, access_token).patch('/api/users/me/password')
                .send({currentPassword: password, newPassword: NEW_PASSWORD, confirmPassword: NEW_PASSWORD});
            expect(answer.status).toEqual(200);
            password = NEW_PASSWORD;
            expect((await renew(refresh_token)).body.error).toEqual('invalid_grant');
        });

        it('ends when the user sets it through an emailed link', async () => {
            const {refresh_token} = await signIn(OFFLINE);
            await app.getHttpServer().post('/api/oauth/forgot-password').send({email: EMAIL});
            const {links} = await app.smtp.waitForEmail({to: EMAIL, subject: 'Reset your password'});
            const token = new URL(links[0].replace(/[\])>]+$/, '')).pathname.split('/').pop();
            password = 'admin9000';
            expect((await app.getHttpServer().post(`/api/oauth/reset-password/${token}`).send({password})).status).toEqual(201);
            expect((await renew(refresh_token)).body.error).toEqual('invalid_grant');
        });
    });
});
