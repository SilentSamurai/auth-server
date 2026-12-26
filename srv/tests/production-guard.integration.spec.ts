import {ChildProcess, spawn} from 'node:child_process';
import {createHmac} from 'node:crypto';
import {createServer} from 'node:net';
import {resolve} from 'node:path';
import {JwtService} from '@nestjs/jwt';
import * as superTest from 'supertest';
import {generateAlias, TestFixture} from './api-client/client';
import {ClientEntityClient} from './api-client/client-entity-client';
import {TenantClient} from './api-client/tenant-client';
import {AuthorizeParams, TokenFixture, pkceChallenge} from './token.fixture';

/**
 * ENV=production must be enough to get the production safeguards, also if NODE_ENV says something else.
 *
 * Without them the server signs its cookies with a secret that is in the repository, and creates accounts whose
 * passwords are in the repository. Then anybody can sign in as the admin of a seeded tenant. And an app that a user
 * signs in to can become that user: the ID token names the session (`sid`, OpenID Connect Front-Channel Logout 1.0 §3),
 * so only the signature on the `sid` cookie keeps the app from using the session itself.
 *
 * The environment belongs to the whole process, so the shared test server cannot show this. Each server here is the
 * real one (src/main.ts) as a program of its own, with an environment and an in-memory database of its own.
 */
const PUBLIC_COOKIE_SECRET = 'dev-cookie-secret-do-not-use-in-prod'; // setup.ts
const PUBLIC_PASSWORD = 'admin9000'; // seed.service.ts, .env.development, README.md

const SUPER_TENANT = 'auth.server.com';
const SUPER_ADMIN = {email: 'admin@auth.server.com', password: 'Production-guard-1'};

const PRODUCTION = {
    ENV: 'production',
    SUPER_ADMIN_PASSWORD: SUPER_ADMIN.password,
    // On its first start without this account, the server does not get to set up the client that the super admin signs in with
    DEFAULT_ADMIN_EMAIL: 'admin@mail.com',
    DEFAULT_ADMIN_PASSWORD: 'Production-guard-2',
};
const COOKIE_SECRET = 'only-this-test-knows-it';

const VERIFIER = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopq';
const signInTo = (clientId: string, redirectUri: string): AuthorizeParams => ({
    clientId, redirectUri, scope: 'openid profile email', state: 'state', codeChallenge: pkceChallenge(VERIFIER), codeChallengeMethod: 'S256',
});
const ADMIN_UI = signInTo(SUPER_TENANT, 'http://localhost:4200/oauth/callback');

// Loading the sources and creating the seeded tenants takes a while, above all next to other tests
const START_TIMEOUT = 180_000;
jest.setTimeout(START_TIMEOUT + 60_000);

describe('Production safeguards', () => {
    const servers: ServerProcess[] = [];

    async function start(env: Record<string, string>): Promise<ServerProcess> {
        const server = await ServerProcess.launch(env);
        servers.push(server);
        await server.startedOrEnded();
        return server;
    }

    // Exactly the servers of this suite, also after a failed test
    afterAll(() => Promise.all(servers.map((server) => server.stop())));

    function expectRefusal(server: ServerProcess, missing: string): void {
        expect({started: server.started}).toEqual({started: false});
        // It stopped for this reason, and not because it is broken in some other way
        expect(server.output).toContain(missing);
    }

    describe('ENV=production, NODE_ENV=development, no COOKIE_SECRET', () => {
        let server: ServerProcess;

        beforeAll(async () => {
            server = await start({...PRODUCTION, NODE_ENV: 'development'});
        });
        afterAll(() => server?.stop());

        it('refuses to start', () => {
            expectRefusal(server, 'COOKIE_SECRET');
            expect(server.exitCode).toBeGreaterThan(0);
        });

        it('does not let an app become the user who signed in to it', async () => {
            // A server that refused to start cannot be attacked
            const attacker = server.started ? await whoIs(server, forgedCookie(await sidThatAnAppGets(server))) : null;
            expect(attacker).toBeNull();
        });
    });

    describe('ENV=production, NODE_ENV=development, with a COOKIE_SECRET and a SUPER_ADMIN_PASSWORD', () => {
        let server: ServerProcess;

        beforeAll(async () => {
            server = await start({...PRODUCTION, NODE_ENV: 'development', COOKIE_SECRET});
        });
        afterAll(() => server?.stop());

        it('starts, and the super admin can sign in', async () => {
            expect({started: server.started}).toEqual({started: true});
            const cookie = await new TokenFixture(server).fetchSidCookieFlow(SUPER_ADMIN.email, SUPER_ADMIN.password, ADMIN_UI);
            expect(await whoIs(server, cookie)).toEqual({email: SUPER_ADMIN.email, roles: expect.arrayContaining(['SUPER_ADMIN'])});
        });

        it.each([
            ['admin@shire.local', PUBLIC_PASSWORD],
            ['frodo@mail.com', 'frodo9000'],
        ])('does not know the password of %s that is in the repository', async (email, password) => {
            const signIn = await new TokenFixture(server).fetchSidCookieFlow(email, password, ADMIN_UI)
                .then(() => 'signed in', ({body}) => body.error);
            expect(signIn).toEqual('invalid_grant');
        });

        it('does not have the tenants that are in the repository', async () => {
            const {status} = await server.getHttpServer().get('/shire.local/.well-known/openid-configuration');
            expect(status).toEqual(404);
        });

        it('does not accept a cookie signed with the secret that is in the repository', async () => {
            expect(await whoIs(server, forgedCookie(await sidThatAnAppGets(server)))).toBeNull();
        });
    });

    it('ENV=production, NODE_ENV=development: refuses to start with the super admin password that is in the repository', async () => {
        const server = await start({...PRODUCTION, NODE_ENV: 'development', COOKIE_SECRET, SUPER_ADMIN_PASSWORD: PUBLIC_PASSWORD});
        await server.stop();
        expectRefusal(server, 'SUPER_ADMIN_PASSWORD');
    });

    // What works already, and has to go on working

    it.each([
        ['ENV=production, NODE_ENV not set', PRODUCTION],
        ['ENV=development, NODE_ENV=production', {ENV: 'development', NODE_ENV: 'production'}],
    ])('%s: refuses to start without a COOKIE_SECRET', async (_, env) => {
        const server = await start(env);
        await server.stop();
        expectRefusal(server, 'COOKIE_SECRET');
        expect(server.exitCode).toBeGreaterThan(0);
    });

    it('ENV=testing and ENV=development, NODE_ENV not set: start without a COOKIE_SECRET', async () => {
        const [testing, development] = await Promise.all([start({ENV: 'testing'}), start({ENV: 'development'})]);
        await Promise.all([testing.stop(), development.stop()]);
        expect({testing: testing.started, development: development.started}).toEqual({testing: true, development: true});
    });

    /**
     * BASE_URL is the address that users open. If it is http, the sign-in cookie crosses the network unprotected: anybody on
     * the way, for example in the same Wi-Fi, can read it and is then signed in as that user until the session ends.
     * TLS is a MUST (RFC 6749 §3.1 and §10.3, OpenID Connect Core 1.0 §16.17), and `Secure` makes the browser keep to it
     * (RFC 6265 §4.1.2.5). To try the server out on one's own computer http is fine: nothing leaves the computer.
     */
    describe('BASE_URL', () => {
        const WITH_SECRETS = {...PRODUCTION, COOKIE_SECRET};
        const startAll = (baseUrls: string[]) => Promise.all(baseUrls.map((BASE_URL) => start({...WITH_SECRETS, BASE_URL})));
        const stopAll = (running: ServerProcess[] = []) => Promise.all(running.map((server) => server.stop()));

        describe('ENV=production, http and the address of another computer', () => {
            const baseUrls = ['http://login.example.com', 'http://localhost.example.com', 'http://127.0.0.1.example.com'];
            let running: ServerProcess[];

            beforeAll(async () => {
                running = await startAll(baseUrls);
            });
            afterAll(() => stopAll(running));

            it.each(baseUrls)('%s: refuses to start', (baseUrl) => {
                const server = running[baseUrls.indexOf(baseUrl)];
                expectRefusal(server, 'BASE_URL');
                expect(server.exitCode).toBeGreaterThan(0);
            });
        });

        describe('ENV=production, http and the address of this computer', () => {
            const baseUrls = ['http://localhost:4200', 'http://127.0.0.1:4200', 'http://[::1]:4200'];
            let running: ServerProcess[];

            beforeAll(async () => {
                running = await startAll(baseUrls);
            });
            afterAll(() => stopAll(running));

            it.each(baseUrls)('%s: starts', (baseUrl) => {
                expect({started: running[baseUrls.indexOf(baseUrl)].started}).toEqual({started: true});
            });
        });

        it('ENV=production, https://login.example.com: starts, and its cookies are for TLS only', async () => {
            const server = await start({...WITH_SECRETS, BASE_URL: 'https://login.example.com'});
            expect({started: server.started}).toEqual({started: true});

            const cookies = await cookiesOfSignIn(server, signInTo(SUPER_TENANT, 'https://login.example.com/oauth/callback'));
            await server.stop();
            expect(cookies).toEqual({flow_id: expect.stringMatching(/; Secure(;|$)/), sid: expect.stringMatching(/; Secure(;|$)/)});
        });

        it('ENV=development, http://login.example.com: starts', async () => {
            const server = await start({ENV: 'development', BASE_URL: 'http://login.example.com'});
            await server.stop();
            expect({started: server.started}).toEqual({started: true});
        });
    });
});

/** The super admin signs in to somebody else's app, as on any day. Returns the session id that the app reads in its ID token. */
async function sidThatAnAppGets(server: ServerProcess): Promise<string> {
    const tokens = new TokenFixture(server);
    const {accessToken} = await tokens.fetchAccessTokenFlow(SUPER_ADMIN.email, SUPER_ADMIN.password, SUPER_TENANT);
    const tenant = await new TenantClient(server, accessToken).createTenant('Production Guard', 'production-guard.local');
    const callback = 'https://app.production-guard.local/callback';
    const {client} = await new ClientEntityClient(server, accessToken).createClient(tenant.id, 'Some App', {
        alias: generateAlias('Some App'), redirectUris: [callback], allowedScopes: 'openid profile email', isPublic: true,
    });

    const {id_token} = await tokens.fetchTokenWithAuthCodeFlowAndConsent(
        SUPER_ADMIN.email, SUPER_ADMIN.password, signInTo(client.clientId, callback), VERIFIER,
    );
    const {sid} = server.jwtService().decode(id_token!) as { sid: string };
    expect(sid).toEqual(expect.any(String));
    return sid;
}

/** The cookie of a session, signed the way cookie-parser does it, by somebody who only knows the repository. */
function forgedCookie(sid: string): string {
    const signature = createHmac('sha256', PUBLIC_COOKIE_SECRET).update(sid).digest('base64').replace(/=+$/, '');
    return `sid=${encodeURIComponent(`s:${sid}.${signature}`)}`;
}

/** Whom the server takes the sender of this cookie for, and the roles in the access token it gives them. Null: for nobody. */
async function whoIs(server: ServerProcess, sidCookie: string): Promise<{ email: string; roles: string[] } | null> {
    const session = await server.getHttpServer().get('/api/oauth/session-info').set('Cookie', sidCookie);
    if (session.status === 401) return null;
    expect(session.status).toEqual(200);

    const tokens = new TokenFixture(server);
    const code = await tokens.getAuthorizationCode(ADMIN_UI, sidCookie, '');
    const {access_token} = await tokens.exchangeAuthorizationCode(code, ADMIN_UI.clientId, VERIFIER, ADMIN_UI.redirectUri);
    const {roles} = server.jwtService().decode(access_token) as { roles: string[] };
    return {email: session.body.email, roles};
}

/** The super admin signs in. Returns the cookies of the flow and of the session with their attributes, as the server sends them. */
async function cookiesOfSignIn(server: ServerProcess, app: AuthorizeParams): Promise<{ flow_id?: string; sid?: string }> {
    const sent = (response: superTest.Response, name: string) =>
        ([] as string[]).concat(response.headers['set-cookie'] ?? []).find((cookie) => cookie.startsWith(`${name}=`));

    const authorize = await server.getHttpServer().get('/api/oauth/authorize').query({
        response_type: 'code', client_id: app.clientId, redirect_uri: app.redirectUri, scope: app.scope, state: app.state,
        code_challenge: app.codeChallenge, code_challenge_method: app.codeChallengeMethod,
    });
    const flowId = sent(authorize, 'flow_id');
    const login = await server.getHttpServer().post('/api/oauth/login').set('Cookie', flowId?.split(';')[0] ?? '').send({
        email: SUPER_ADMIN.email, password: SUPER_ADMIN.password, client_id: app.clientId,
        csrf_token: new URL(authorize.headers.location).searchParams.get('csrf_token'),
    });
    return {flow_id: flowId, sid: sent(login, 'sid')};
}

/** The real server as a program of its own. The fixtures of the other tests can use it like the shared one. */
class ServerProcess implements TestFixture {
    /** Whether it ever answered a request. */
    started = false;
    exitCode: number | null = null;
    output = '';

    private readonly ended: Promise<void>;

    private constructor(private readonly child: ChildProcess, private readonly url: string) {
        child.stdout!.setEncoding('utf8').on('data', (text) => this.output += text);
        child.stderr!.setEncoding('utf8').on('data', (text) => this.output += text);
        this.ended = new Promise((resolve) => child.on('close', (exitCode) => {
            this.exitCode = exitCode ?? -1;
            resolve();
        }));
    }

    static async launch(env: Record<string, string>): Promise<ServerProcess> {
        const port = await freePort();
        const child = spawn(process.execPath, ['-r', 'ts-node/register/transpile-only', 'src/main.ts'], {
            cwd: resolve(__dirname, '..'),
            // Without the environment of the tests: .env.testing is loaded into it
            env: {
                PORT: String(port),
                DATABASE_TYPE: 'better-sqlite3',
                DATABASE_NAME: ':memory:',
                ENABLE_FAKE_SMTP_SERVER: 'false',
                ...env,
            },
            stdio: ['ignore', 'pipe', 'pipe'],
        });
        return new ServerProcess(child, `http://127.0.0.1:${port}`);
    }

    async startedOrEnded(): Promise<void> {
        const deadline = Date.now() + START_TIMEOUT;
        while (!this.started && this.exitCode === null) {
            if (Date.now() > deadline) throw new Error(`The server neither started nor ended:\n${this.output}`);
            await new Promise((resolve) => setTimeout(resolve, 200));
            this.started = await fetch(`${this.url}/api/v1/health-check`).then(({ok}) => ok, () => false);
        }
    }

    async stop(): Promise<void> {
        if (this.exitCode === null) this.child.kill('SIGKILL');
        await this.ended;
    }

    getHttpServer() {
        return superTest(this.url) as ReturnType<TestFixture['getHttpServer']>;
    }

    jwtService(): JwtService {
        return new JwtService({});
    }
}

function freePort(): Promise<number> {
    return new Promise((resolve, reject) => {
        const probe = createServer().on('error', reject).listen(0, '127.0.0.1', () => {
            const {port} = probe.address() as { port: number };
            probe.close(() => resolve(port));
        });
    });
}
