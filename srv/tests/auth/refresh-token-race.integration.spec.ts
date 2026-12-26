/**
 * A refresh token that is used twice at the same moment, and a sign-out at the moment of a renewal.
 *
 * A refresh token works once. When it is used twice, one of the two may be a thief, so the server ends the whole sign-in
 * (RFC 6749 §10.4, RFC 9700 §4.14.2). A thief whose request arrives together with the app's must not get around that.
 * And a sign-out is final (RFC 7009 §2). A renewal at the same moment must not leave anyone with a token that goes on
 * working for weeks after the user has signed out.
 *
 * Two requests only meet halfway if the database takes time to answer. PostgreSQL does. SQLite answers at once, so
 * each renewal is finished before the next request starts, and only a run on PostgreSQL can find a race here.
 */
import {setTimeout as sleep} from 'node:timers/promises';
import {SharedTestFixture} from '../shared-test.fixture';
import {TokenFixture} from '../token.fixture';

const TENANT = 'renewal-race-test.local';
const EMAIL = `admin@${TENANT}`;
const PASSWORD = 'admin9000';

const RENEWED = '200';
const REFUSED = '400 invalid_grant';

type SignIn = { accessToken: string; refreshToken: string };

describe('a refresh token in two requests at the same moment', () => {
    let app: SharedTestFixture;
    let tokens: TokenFixture;

    beforeAll(() => {
        app = new SharedTestFixture();
        tokens = new TokenFixture(app);
    });

    afterAll(() => app.close());

    const together = <T>(count: number, run: (index: number) => Promise<T>) =>
        Promise.all(Array.from({length: count}, (_, index) => run(index)));

    /** Each sign-in has refresh tokens of its own. */
    const signIn = (): Promise<SignIn> => tokens.fetchAccessTokenFlow(EMAIL, PASSWORD, TENANT);

    // Async functions, because supertest sends a request only when its answer is awaited
    const renew = async (refreshToken: string) => {
        const {status, body} = await app.getHttpServer().post('/api/oauth/token')
            .send({grant_type: 'refresh_token', refresh_token: refreshToken, client_id: TENANT});
        return {
            answer: status === 200 ? RENEWED : `${status} ${body.error ?? body.message}`,
            refreshToken: body.refresh_token as string,
        };
    };
    const end = async (path: string, accessToken: string, body: object) => {
        const {status} = await app.getHttpServer().post(path).set('Authorization', `Bearer ${accessToken}`).send(body);
        expect(status).toEqual(200);
    };

    describe.each([2, 10])('%i renewals with the same token', (count) => {
        // One round may miss the moment. A correct server passes every round.
        const ROUNDS = 15;
        const rounds: { answers: string[]; afterwards: string[] }[] = [];

        beforeAll(async () => {
            for (let round = 0; round < ROUNDS; round++) {
                const {refreshToken} = await signIn();
                const renewals = await together(count, () => renew(refreshToken));
                const afterwards: string[] = [];
                for (const renewed of renewals.filter(({answer}) => answer === RENEWED)) {
                    afterwards.push((await renew(renewed.refreshToken)).answer);
                }
                rounds.push({answers: renewals.map(({answer}) => answer).sort(), afterwards});
            }
        }, 60_000);

        it('at most one works', () => {
            expect(Math.max(...rounds.map(({answers}) => answers.filter((answer) => answer === RENEWED).length))).toBeLessThanOrEqual(1);
        });

        it('the others are refused with invalid_grant', () => {
            expect(rounds.flatMap(({answers}) => answers).filter((answer) => answer !== RENEWED && answer !== REFUSED)).toEqual([]);
        });

        it('the token that one of them got does not work any more', () => {
            expect(rounds.flatMap(({afterwards}) => afterwards).filter((answer) => answer !== REFUSED)).toEqual([]);
        });
    });

    describe('a renewal while the sign-in is ended', () => {
        const ROUNDS = 5;
        const SIGN_INS = 10;

        it.each<[string, (signIn: SignIn) => Promise<void>]>([
            ['POST /api/oauth/revoke', ({accessToken, refreshToken}) => end('/api/oauth/revoke', accessToken, {token: refreshToken})],
            ['POST /api/oauth/logout', ({accessToken, refreshToken}) => end('/api/oauth/logout', accessToken, {refresh_token: refreshToken})],
        ])('%s leaves no token that works', async (_path, endSignIn) => {
            const survivors: string[] = [];
            for (let round = 1; round <= ROUNDS; round++) {
                const signIns = await together(SIGN_INS, signIn);
                await together(SIGN_INS, async (index) => {
                    // From "the renewal starts 10 ms later" to "the sign-out starts 8 ms later"
                    const headStart = index * 2 - 10;
                    const [renewed] = await Promise.all([
                        sleep(Math.max(0, -headStart)).then(() => renew(signIns[index].refreshToken)),
                        sleep(Math.max(0, headStart)).then(() => endSignIn(signIns[index])),
                    ]);
                    const afterwards = renewed.answer === RENEWED ? (await renew(renewed.refreshToken)).answer : REFUSED;
                    if (afterwards !== REFUSED) {
                        survivors.push(`round ${round}, sign-out ${headStart} ms after the renewal: the new token gives ${afterwards}`);
                    }
                });
            }
            expect(survivors).toEqual([]);
        }, 60_000);
    });

    // What works already, and has to go on working

    it('renewals one after the other work, each with the token of the one before', async () => {
        let {refreshToken} = await signIn();
        for (let renewal = 0; renewal < 5; renewal++) {
            const renewed = await renew(refreshToken);
            expect(renewed.answer).toEqual(RENEWED);
            expect(renewed.refreshToken).not.toEqual(refreshToken);
            refreshToken = renewed.refreshToken;
        }
    });

    it('renewals of different sign-ins at the same moment all work', async () => {
        let refreshTokens = (await together(10, signIn)).map(({refreshToken}) => refreshToken);
        for (let renewal = 0; renewal < 3; renewal++) {
            const renewed = await together(10, (index) => renew(refreshTokens[index]));
            expect(renewed.map(({answer}) => answer)).toEqual(Array(10).fill(RENEWED));
            refreshTokens = renewed.map(({refreshToken}) => refreshToken);
        }
    });
});
