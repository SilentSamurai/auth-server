/**
 * Guessing the password of one account.
 *
 * An attacker who reaches the backend itself, past nginx and its limits, sends one password after
 * the other for an address they know. One GET of the login page is enough for any number of
 * guesses. With a weak password they end up with a session or tokens of that user.
 *
 * RFC 6749 §4.3.2: the authorization server MUST protect the endpoint of the password grant against
 * brute force attacks, for example with a rate limit. The answer is 429 (RFC 6585 §4).
 */
import {createHash, randomUUID} from 'crypto';
import {Response} from 'supertest';
import {SharedTestFixture} from '../shared-test.fixture';
import {TokenFixture} from '../token.fixture';
import {HelperFixture} from '../helper.fixture';

type Attempt = (email: string, password: string) => Promise<Response>;

describe('guessing the password of one account', () => {
    const DOMAIN = 'login-rate-limit-test.local';
    const PASSWORD = 'RightPass9000';
    /** The server has to stop a guesser after this many wrong passwords in a row, or earlier. */
    const MAX_GUESSES = 20;
    /** How many wrong passwords a test tries if nothing stops it. */
    const GUESSES = 40;
    const TIMEOUT_MS = 90_000;

    let app: SharedTestFixture;
    let tokenFixture: TokenFixture;
    let superAdmin: HelperFixture;
    let tenantId: string;

    beforeAll(async () => {
        app = new SharedTestFixture();
        tokenFixture = new TokenFixture(app);
        const {accessToken} = await tokenFixture.fetchAccessTokenFlow('admin@auth.server.com', 'admin9000', 'auth.server.com');
        superAdmin = new HelperFixture(app, accessToken);
        const tenantAdmin = await tokenFixture.fetchAccessTokenFlow(`admin@${DOMAIN}`, 'admin9000', DOMAIN);
        tenantId = tenantAdmin.jwt.tenant.id;
    });

    afterAll(async () => {
        await app.close();
    });

    /** A member of the tenant that only one test logs in with, so no test limits another one. */
    async function newMember(): Promise<string> {
        const email = `member-${randomUUID()}@${DOMAIN}`;
        await superAdmin.user.createUser('Member', email, PASSWORD);
        await superAdmin.verifyUser(email);
        await superAdmin.addUserWithRoles(tenantId, email, []);
        return email;
    }

    /** Opens the login page once and sends its form as often as wanted. */
    async function openLoginForm(): Promise<Attempt> {
        const {flowIdCookie, csrfToken} = await tokenFixture.initializeFlow({
            clientId: DOMAIN,
            redirectUri: 'http://localhost:4200/oauth/callback',
            scope: 'openid profile email',
            state: randomUUID(),
            codeChallenge: createHash('sha256').update(randomUUID() + randomUUID()).digest('base64url'),
            codeChallengeMethod: 'S256',
        });
        return async (email, password) => app.getHttpServer()
            .post('/api/oauth/login')
            .set('Cookie', flowIdCookie)
            .send({email, password, client_id: DOMAIN, csrf_token: csrfToken});
    }

    async function openPasswordGrant(): Promise<Attempt> {
        return async (username, password) => app.getHttpServer()
            .post('/api/oauth/token')
            .send({grant_type: 'password', username, password, client_id: DOMAIN});
    }

    /** What an attempt came to, in words that read well when an assertion fails. */
    function outcome(res: Response): string {
        const cookies = ([] as string[]).concat(res.headers['set-cookie'] ?? []);
        const loggedIn = !!res.body.access_token || cookies.some(cookie => cookie.startsWith('sid='));
        return loggedIn ? 'logged in' : `${res.status} ${res.body.error}`;
    }

    const isLimited = (res: Response) => res.status === 429;

    /** Seconds until the server takes attempts again. RFC 9110 §10.2.3: a number of seconds, or a date. */
    function retryAfter(res: Response): number {
        const value = res.headers['retry-after'];
        return /^\d+$/.test(value) ? Number(value) : (Date.parse(value) - Date.now()) / 1000;
    }

    /** Sends wrong passwords until the server refuses to look at one. Returns how many it answered. */
    async function guess(attempt: Attempt, email: string): Promise<number> {
        for (let answered = 0; answered < GUESSES; answered++) {
            const res = await attempt(email, `WrongPass${answered}`);
            if (isLimited(res)) {
                return answered;
            }
            expect(outcome(res)).toBe('400 invalid_grant');
        }
        return GUESSES;
    }

    describe.each([
        {endpoint: 'POST /api/oauth/login', open: openLoginForm},
        {endpoint: 'POST /api/oauth/token with the password grant', open: openPasswordGrant},
    ])('$endpoint', ({open}) => {
        it('stops after 20 wrong passwords at the latest, and then refuses the right one too', async () => {
            const email = await newMember();
            const attempt = await open();

            const answeredGuesses = await guess(attempt, email);
            const wrong = await attempt(email, 'WrongPassAgain');
            const right = await attempt(email, PASSWORD);

            expect({
                answeredGuesses,
                stoppedInTime: answeredGuesses <= MAX_GUESSES,
                nextWrongPassword: isLimited(wrong) ? 'limited' : outcome(wrong),
                rightPassword: isLimited(right) ? 'limited' : outcome(right),
            }).toEqual({
                answeredGuesses,
                stoppedInTime: true,
                nextWrongPassword: 'limited',
                rightPassword: 'limited',
            });
            expect(retryAfter(wrong)).toBeGreaterThan(0);
            expect(retryAfter(right)).toBeGreaterThan(0);
        }, TIMEOUT_MS);

        it('counts guesses that arrive at the same moment', async () => {
            const email = await newMember();
            const attempt = await open();

            const answers = await Promise.all(
                Array.from({length: GUESSES}, (_, i) => attempt(email, `WrongPass${i}`)),
            );

            const answeredGuesses = answers.filter(res => !isLimited(res)).length;
            expect({answeredGuesses, stoppedInTime: answeredGuesses <= MAX_GUESSES})
                .toEqual({answeredGuesses, stoppedInTime: true});
            expect(isLimited(await attempt(email, PASSWORD))).toBe(true);
        }, TIMEOUT_MS);

        it('still lets another account of the tenant in from the same address', async () => {
            const guessed = await newMember();
            const colleague = await newMember();
            const attempt = await open();

            const answeredGuesses = await guess(attempt, guessed);
            const guessedAccount = await attempt(guessed, PASSWORD);
            const colleaguesAccount = await attempt(colleague, PASSWORD);

            expect({
                answeredGuesses,
                guessedAccount: isLimited(guessedAccount) ? 'limited' : outcome(guessedAccount),
                colleaguesAccount: outcome(colleaguesAccount),
            }).toEqual({
                answeredGuesses,
                guessedAccount: 'limited',
                colleaguesAccount: 'logged in',
            });
        }, TIMEOUT_MS);

        it('treats an address without an account the same way', async () => {
            const known = await newMember();
            const unknown = `nobody-${randomUUID()}@${DOMAIN}`;
            const attempt = await open();

            // In turns, so that both have the same number of guesses behind them at any time
            let answeredGuesses = 0;
            let ofKnown: Response;
            let ofUnknown: Response;
            do {
                ofKnown = await attempt(known, `WrongPass${answeredGuesses}`);
                ofUnknown = await attempt(unknown, `WrongPass${answeredGuesses}`);
            } while (!isLimited(ofKnown) && !isLimited(ofUnknown) && ++answeredGuesses < GUESSES);

            expect({
                answeredGuesses,
                stoppedInTime: answeredGuesses <= MAX_GUESSES,
                known: isLimited(ofKnown) ? 'limited' : outcome(ofKnown),
                unknown: isLimited(ofUnknown) ? 'limited' : outcome(ofUnknown),
            }).toEqual({
                answeredGuesses,
                stoppedInTime: true,
                known: 'limited',
                unknown: 'limited',
            });
            expect(retryAfter(ofUnknown)).toBeGreaterThan(0);
            // The time left may be part of the text, and it may differ by a second
            const withoutNumbers = (res: Response) => res.text.replace(/\d+/g, 'N');
            expect(withoutNumbers(ofUnknown)).toBe(withoutNumbers(ofKnown));
        }, TIMEOUT_MS);

        it('lets a user in who got the password wrong a few times', async () => {
            const email = await newMember();
            const attempt = await open();

            for (const mistyped of ['RightPass900', 'rightpass9000', 'RightPass90000']) {
                expect(outcome(await attempt(email, mistyped))).toBe('400 invalid_grant');
            }
            expect(outcome(await attempt(email, PASSWORD))).toBe('logged in');
        }, TIMEOUT_MS);
    });
});
