import {existsSync, readFileSync, statSync} from 'node:fs';
import {join} from 'node:path';
import {ClientEntityClient} from '../api-client/client-entity-client';
import {SharedTestFixture} from '../shared-test.fixture';
import {TokenFixture} from '../token.fixture';
import {AuthIdp, isBuilt} from './auth-idp';

/**
 * auth-idp (cli/), run as a program against the real server: each test starts the commands a tenant admin or their
 * AI agent would start, and checks the result with another command or with the API.
 */
const TENANT = 'tenant-cli-test.local';
const OTHER_TENANT = 'tenant-cli-other-test.local';
const ADMIN = `admin@${TENANT}`;
const OTHER_ADMIN = `admin@${OTHER_TENANT}`;
const PASSWORD = 'admin9000';

(isBuilt ? describe : describe.skip)('auth-idp', () => {
    let app: SharedTestFixture;
    let tokens: TokenFixture;
    let cli: AuthIdp;
    let address: string;
    let otherAddress: string;

    const issuerOf = async (domain: string): Promise<string> =>
        (await app.getHttpServer().get(`/${domain}/.well-known/openid-configuration`)).body.issuer;

    /** What an admin does once in the UI, with the values that "auth-idp login" tells them. */
    async function registerCli(domain: string, scopes = 'openid profile email offline_access'): Promise<void> {
        const {accessToken, jwt} = await tokens.fetchAccessTokenFlow(`admin@${domain}`, PASSWORD, domain);
        await new ClientEntityClient(app, accessToken).createClient(jwt.tenant.id, 'auth-idp', {
            alias: 'auth-idp',
            redirectUris: ['http://127.0.0.1/callback'],
            allowedScopes: scopes,
            isPublic: true,
            requirePkce: true,
        });
    }

    beforeAll(async () => {
        app = new SharedTestFixture();
        tokens = new TokenFixture(app);
        cli = new AuthIdp(app);
        address = await issuerOf(TENANT);
        otherAddress = await issuerOf(OTHER_TENANT);
    });

    afterAll(() => cli.remove());

    describe('before the first sign-in', () => {
        it('asks to sign in', async () => {
            expect(await cli.error('member', 'list')).toMatchObject({exitCode: 3, code: 'sign_in_needed'});
        });

        it('explains the setup when the tenant has no client for it yet', async () => {
            const {exitCode, code, message} = await cli.error('login', address, '--no-browser');
            expect(exitCode).toEqual(1);
            expect(code).toEqual('setup_needed');
            expect(message).toContain('http://127.0.0.1/callback');
            expect(message).toMatch(/Alias +auth-idp\n/);
            expect(message).toMatch(/Allowed Scopes +openid profile email offline_access\n/);
        });

        it('refuses an address that is not the address of a tenant', async () => {
            const server = new URL(address);
            expect(await cli.error('login', `${server.origin}/nobody.example.com`)).toMatchObject({code: 'no_tenant', status: 404});
            expect(await cli.error('login', server.origin)).toMatchObject({code: 'bad_address'});
            // The issuer must match exactly (OpenID Connect Discovery 1.0 §4.3)
            server.hostname = server.hostname === 'localhost' ? '127.0.0.1' : 'localhost';
            expect(await cli.error('login', server.href)).toMatchObject({code: 'wrong_address'});
        });

        it('refuses to send tokens over plain http', async () => {
            expect(await cli.error('login', `http://auth.example.com/${TENANT}`)).toMatchObject({code: 'bad_address'});
        });
    });

    describe('signing in', () => {
        beforeAll(() => registerCli(TENANT));

        it('signs an admin in through the browser and keeps the sign-in', async () => {
            const {exitCode, stdout} = await cli.login(address, ADMIN);
            expect(exitCode).toEqual(0);
            expect(stdout).toContain(`Signed in to ${TENANT} as ${ADMIN}. You are an admin of this tenant.`);
            expect(await cli.json('status')).toEqual({
                tenant: TENANT, address, signedInAs: ADMIN, roles: expect.arrayContaining(['TENANT_ADMIN']), staysSignedIn: true,
            });
        });

        // Windows keeps other users out of the home folder instead
        (process.platform === 'win32' ? it.skip : it)('saves the sign-in where only the user can read it', () => {
            expect(statSync(cli.sessionsFile).mode & 0o777).toEqual(0o600);
        });

        it('stays signed in when the session in the browser ends', async () => {
            const {accessToken, userId} = JSON.parse(readFileSync(cli.sessionsFile, 'utf8')).sessions[address];
            const {id} = await cli.json('tenant', 'show');
            const {body: sessions} = await app.getHttpServer().get(`/api/test-utils/sessions/user/${userId}/tenant/${id}`);
            expect(sessions.length).toBeGreaterThan(0);
            for (const {sid} of sessions) {
                const signOut = await app.getHttpServer().post('/api/oauth/logout').send({sid}).set('Authorization', `Bearer ${accessToken}`);
                expect(signOut.status).toEqual(200);
            }

            cli.endAccessTokens();
            expect((await cli.run('member', 'list')).exitCode).toEqual(0);
        });

        it('ignores an answer that does not belong to the sign-in, and goes on waiting for the right one', async () => {
            const login = cli.startLogin(address);
            const url = await login.address;
            const redirectUri = new URL(url).searchParams.get('redirect_uri');
            const stray = await fetch(`${redirectUri}?code=stolen&state=wrong`);
            expect(stray.status).toEqual(400);

            expect((await cli.finishInBrowser(url, ADMIN, PASSWORD)).status).toEqual(200);
            expect((await login.done).exitCode).toEqual(0);
        });

        it('says so when the person does not agree', async () => {
            const login = cli.startLogin(address);
            const {searchParams} = new URL(await login.address);
            const answer = new URLSearchParams({error: 'access_denied', state: searchParams.get('state')!});
            const page = await fetch(`${searchParams.get('redirect_uri')}?${answer}`);
            expect(await page.text()).toContain('The sign-in was cancelled.');
            expect(await login.done).toMatchObject({exitCode: 1, stderr: expect.stringContaining('The sign-in was cancelled.')});
        });

        it('renews an ended access token once, also when several commands need it at the same time', async () => {
            cli.endAccessTokens();
            const runs = await Promise.all(Array.from({length: 5}, () => cli.run('role', 'list')));
            expect(runs.map(({exitCode, stderr}) => ({exitCode, stderr}))).toEqual(Array(5).fill({exitCode: 0, stderr: ''}));

            // Had two of them used the same refresh token, the server would have ended the sign-in
            cli.endAccessTokens();
            expect((await cli.run('role', 'list')).exitCode).toEqual(0);
        });
    });

    describe('tenant', () => {
        it('shows and changes the tenant', async () => {
            expect(await cli.json('tenant', 'show')).toMatchObject({
                domain: TENANT, issuer: address, discoveryUrl: `${address}/.well-known/openid-configuration`, allowSignUp: false,
            });
            await cli.json('tenant', 'update', '--name', 'Renamed CLI Tenant');
            expect(await cli.json('tenant', 'show')).toMatchObject({name: 'Renamed CLI Tenant', allowSignUp: false});
        });

        it('opens the tenant to everyone only when a person agreed', async () => {
            expect(await cli.error('tenant', 'update', '--allow-sign-up', 'yes')).toMatchObject({exitCode: 4, code: 'confirmation_needed'});
            expect(await cli.json('tenant', 'show')).toMatchObject({allowSignUp: false});
            await cli.json('tenant', 'update', '--allow-sign-up', 'yes', '--yes');
            expect(await cli.json('tenant', 'show')).toMatchObject({allowSignUp: true});
            await cli.json('tenant', 'update', '--allow-sign-up', 'no');
            expect(await cli.json('tenant', 'show')).toMatchObject({allowSignUp: false});
        });
    });

    describe('members, roles and groups', () => {
        const ANNA = 'anna@tenant-cli.example.com';
        const BEN = 'ben@tenant-cli.example.com';

        it('adds members and says who already was one', async () => {
            const {stdout} = await cli.run('member', 'add', ANNA, BEN);
            expect(stdout).toContain(`Added ${ANNA}, ${BEN} to ${TENANT} and sent them an email.`);
            expect((await cli.run('member', 'add', ANNA)).stdout).toContain(`Already a member: ${ANNA}.`);
            const members: any[] = await cli.json('member', 'list');
            expect(members.map(({email}) => email).sort()).toEqual([ADMIN, ANNA, BEN].sort());
        });

        it('sends the email again', async () => {
            const emails = async () => (await app.smtp.listEmails({to: ANNA, subject: "You've been added to"})).emails.length;
            const before = await emails();
            expect(await cli.json('member', 'send-invitation', ANNA)).toEqual({emailed: [ANNA]});
            expect(await emails()).toEqual(before + 1);
        });

        it('adds a member with roles, and says when the email could not be sent', async () => {
            const REFUSED = 'rita-cli@refused.example.com';
            expect(await cli.error('member', 'add', REFUSED, '--role', 'TENANT_VIEWR')).toMatchObject({code: 'not_found'});
            expect(await cli.error('member', 'add', REFUSED, '--role', 'TENANT_ADMIN')).toMatchObject({exitCode: 4});
            expect(await cli.error('member', 'show', REFUSED)).toMatchObject({code: 'not_found'});

            expect(await cli.json('member', 'add', REFUSED, '--role', 'TENANT_VIEWER')).toMatchObject([{email: REFUSED, roles: ['TENANT_VIEWER'], emailed: false}]);
            expect((await cli.error('member', 'send-invitation', REFUSED)).status).toEqual(503);
            await cli.json('member', 'remove', REFUSED, '--yes');
        });

        it('creates a role with policies and gives it to a member', async () => {
            await cli.json('role', 'create', 'accountant', '--description', 'Works with invoices');
            const policy = await cli.json('policy', 'add', 'accountant', '--action', 'read', '--subject', 'Invoice', '--condition', 'country=IE');
            await cli.json('policy', 'update', policy.id, '--action', 'manage');
            await cli.json('member', 'add-role', ANNA, 'accountant');

            expect(await cli.json('role', 'show', 'accountant')).toMatchObject({
                description: 'Works with invoices',
                builtIn: false,
                members: [ANNA],
                policies: [{id: policy.id, effect: 'ALLOW', action: 'manage', subject: 'Invoice', conditions: {country: 'IE'}}],
            });
            expect(await cli.json('member', 'show', ANNA)).toMatchObject({roles: ['accountant'], appRoles: []});
        });

        it('refuses a role that does not exist and changes nothing', async () => {
            expect(await cli.error('member', 'add-role', ANNA, 'acountant')).toMatchObject({exitCode: 1, code: 'not_found'});
            expect(await cli.error('member', 'add-role', ANNA, 'app.example.com:editor')).toMatchObject({exitCode: 1, code: 'not_found'});
            expect(await cli.json('member', 'show', ANNA)).toMatchObject({roles: ['accountant']});
        });

        it('makes someone an admin only when a person agreed', async () => {
            expect(await cli.error('member', 'add-role', ANNA, 'TENANT_ADMIN')).toMatchObject({exitCode: 4});
            expect(await cli.json('member', 'show', ANNA)).toMatchObject({roles: ['accountant']});
        });

        it('gives roles through a group and takes them away with it', async () => {
            await cli.json('group', 'create', 'Finance');
            await cli.json('group', 'add-role', 'Finance', 'accountant');
            await cli.json('group', 'add-member', 'Finance', BEN);
            expect(await cli.json('group', 'show', 'Finance')).toMatchObject({roles: ['accountant'], members: [BEN]});
            expect(await cli.json('member', 'show', BEN)).toMatchObject({roles: ['accountant']});

            await cli.json('group', 'rename', 'Finance', 'Money');
            expect(await cli.error('group', 'remove-member', 'Money', ANNA)).toMatchObject({code: 'not_found'});
            await cli.json('group', 'remove-member', 'Money', BEN, '--yes');
            expect(await cli.json('member', 'show', BEN)).toMatchObject({roles: []});
            await cli.json('group', 'remove-role', 'Money', 'accountant', '--yes');
            await cli.json('group', 'delete', 'Money', '--yes');
            expect(await cli.json('group', 'list')).toEqual([]);
        });

        it('takes roles away and deletes them only when a person agreed', async () => {
            expect(await cli.error('member', 'remove-role', ANNA, 'accountant')).toMatchObject({exitCode: 4});
            expect(await cli.json('member', 'show', ANNA)).toMatchObject({roles: ['accountant']});
            expect((await cli.error('role', 'delete', 'accountant', '--yes')).message).toContain('assigned to members');

            expect(await cli.json('member', 'remove-role', ANNA, 'accountant', '--yes')).toMatchObject({roles: []});
            expect(await cli.json('member', 'show', ANNA)).toMatchObject({roles: []});
            const [policy] = await cli.json('policy', 'list', 'accountant');
            await cli.json('policy', 'delete', policy.id, '--yes');
            await cli.json('role', 'update', 'accountant', '--name', 'bookkeeper', '--yes');
            await cli.json('role', 'delete', 'bookkeeper', '--yes');
            const roles: any[] = await cli.json('role', 'list');
            expect(roles.map(({name}) => name).sort()).toEqual(['TENANT_ADMIN', 'TENANT_VIEWER']);
        });

        it('removes a member only when a person agreed', async () => {
            const refused = await cli.run('member', 'remove', BEN);
            expect(refused.exitCode).toEqual(4);
            expect(refused.stderr).toContain(`${BEN} will lose access to ${TENANT}`);
            expect(await cli.json('member', 'show', BEN)).toMatchObject({email: BEN});

            await cli.json('member', 'remove', ANNA, BEN, '--yes');
            expect((await cli.json('member', 'list')).map(({email}: any) => email)).toEqual([ADMIN]);
        });
    });

    describe('clients', () => {
        const requestToken = (clientId: string, clientSecret: string) => app.getHttpServer().post('/api/oauth/token')
            .send({grant_type: 'client_credentials', client_id: clientId, client_secret: clientSecret});

        it('asks where the secret goes before it creates a client', async () => {
            expect(await cli.error('client', 'create', 'billing')).toMatchObject({exitCode: 2, code: 'usage'});
            expect(await cli.error('client', 'show', 'billing')).toMatchObject({code: 'not_found'});
        });

        it('saves the secret of a client in a file, without printing it', async () => {
            const file = join(cli.home, 'billing.secret');
            const {exitCode, stdout, stderr} = await cli.run('client', 'create', 'billing', '--grant-type', 'client_credentials', '--secret-file', file);
            expect({exitCode, stderr}).toEqual({exitCode: 0, stderr: ''});
            const secret = readFileSync(file, 'utf8').trim();
            expect(stdout).not.toContain(secret);

            const {clientId} = await cli.json('client', 'show', 'billing');
            expect((await requestToken(clientId, secret)).status).toEqual(200);

            // Never writes over a file, which could hold the only copy of another secret
            expect((await cli.error('client', 'rotate-secret', 'billing', '--yes', '--secret-file', file)).message).toContain('exists already');
        });

        it('gives a client a new secret only when a person agreed, and leaves no empty file behind', async () => {
            const file = join(cli.home, 'billing-2.secret');
            expect(await cli.error('client', 'rotate-secret', 'billing', '--secret-file', file)).toMatchObject({exitCode: 4});
            expect(existsSync(file)).toBe(false);

            const {clientId, clientSecret} = await cli.json('client', 'rotate-secret', 'billing', '--show-secret', '--yes');
            expect((await requestToken(clientId, clientSecret)).status).toEqual(200);
        });

        it('changes what is named and leaves the rest', async () => {
            await cli.json('client', 'create', 'web', '--public', '--name', 'Web', '--redirect-uri', 'https://web.example.com/a', '--refresh-token', 'no');
            await cli.json('client', 'update', 'web', '--add-redirect-uri', 'https://web.example.com/b', '--add-scope', 'offline_access');
            expect(await cli.json('client', 'show', 'web')).toMatchObject({
                name: 'Web',
                type: 'public',
                requirePkce: true,
                allowRefreshToken: false,
                redirectUris: ['https://web.example.com/a', 'https://web.example.com/b'],
                allowedScopes: 'openid profile email offline_access',
            });
            expect(await cli.error('client', 'update', 'web', '--remove-redirect-uri', 'https://web.example.com/a')).toMatchObject({exitCode: 4});
            await cli.json('client', 'update', 'web', '--remove-redirect-uri', 'https://web.example.com/a', '--yes');
            expect(await cli.json('client', 'show', 'web')).toMatchObject({redirectUris: ['https://web.example.com/b']});
        });

        it('passes on why the server refuses a value', async () => {
            const {exitCode, message, status} = await cli.error('client', 'update', 'web', '--add-redirect-uri', 'http://web.example.com/plain');
            expect({exitCode, status}).toEqual({exitCode: 1, status: 400});
            expect(message).toContain('each redirectUri must be a valid URL');
        });

        it('deletes clients', async () => {
            await cli.json('client', 'delete', 'web', '--yes');
            await cli.json('client', 'delete', 'billing', '--yes');
            const clients: any[] = await cli.json('client', 'list');
            expect(clients.map(({alias}) => alias).sort()).toEqual([TENANT, `${TENANT}.auth-idp`]);
        });
    });

    describe('apps and a second tenant', () => {
        const EDITOR = `${TENANT}.notes:editor`;

        beforeAll(async () => {
            // Registered without offline_access
            await registerCli(OTHER_TENANT, 'openid profile email');
            const {stdout} = await cli.login(otherAddress, OTHER_ADMIN);
            expect(stdout).toContain('an admin adds the scope offline_access to the client');
        });

        it('works with the tenant that was signed in last, or with the one that is named', async () => {
            expect(await cli.json('tenant', 'show')).toMatchObject({domain: OTHER_TENANT});
            expect(await cli.json('tenant', 'show', '--tenant', TENANT)).toMatchObject({domain: TENANT});
            expect(await cli.json('tenants')).toHaveLength(2);
            await cli.json('use', TENANT);
            expect(await cli.json('tenant', 'show')).toMatchObject({domain: TENANT});
        });

        it('offers an app, and lets the other tenant use it and give its roles', async () => {
            await cli.json('app', 'create', 'notes', '--name', 'CLI Notes', '--url', 'https://notes.example.com', '--onboarding', 'no');
            await cli.json('role', 'create', 'editor', '--app', 'notes');
            await cli.json('app', 'update', 'notes', '--description', 'Shared notes');
            expect(await cli.error('app', 'publish', 'notes')).toMatchObject({exitCode: 4});
            await cli.json('app', 'publish', 'notes', '--yes');
            expect(await cli.json('app', 'show', 'notes')).toMatchObject({
                name: 'CLI Notes', url: 'https://notes.example.com', description: 'Shared notes', published: true, onboarding: false,
            });

            const other = ['--tenant', OTHER_TENANT];
            await cli.json('app', 'subscribe', 'CLI Notes', '--yes', ...other);
            expect(await cli.json('app', 'subscriptions', ...other)).toMatchObject([{app: 'CLI Notes', status: 'success'}]);
            expect(await cli.json('app', 'subscribers', 'notes')).toMatchObject([{domain: OTHER_TENANT, status: 'success'}]);
            expect(await cli.json('app', 'roles', ...other)).toEqual([{name: EDITOR, app: 'CLI Notes'}]);

            await cli.json('member', 'add-role', OTHER_ADMIN, EDITOR, ...other);
            expect(await cli.json('member', 'show', OTHER_ADMIN, ...other)).toMatchObject({appRoles: [EDITOR]});
            await cli.json('member', 'remove-role', OTHER_ADMIN, EDITOR, '--yes', ...other);
            expect(await cli.json('member', 'show', OTHER_ADMIN, ...other)).toMatchObject({appRoles: []});

            await cli.json('app', 'unsubscribe', 'CLI Notes', '--yes', ...other);
            expect(await cli.json('app', 'subscriptions', ...other)).toEqual([]);
        });

        it('sends the deletion of an app client to the app', async () => {
            expect((await cli.error('client', 'delete', 'notes', '--yes')).message).toContain('auth-idp app delete');
            await cli.json('app', 'delete', 'notes', '--yes');
            expect(await cli.json('app', 'list')).toEqual([]);
        });
    });

    describe('someone who may only look', () => {
        let viewer: AuthIdp;

        beforeAll(async () => {
            viewer = new AuthIdp(app);
            await cli.json('member', 'add', OTHER_ADMIN, '--role', 'TENANT_VIEWER', '--tenant', TENANT);
        });

        afterAll(async () => {
            await cli.json('member', 'remove', OTHER_ADMIN, '--yes', '--tenant', TENANT);
            viewer.remove();
        });

        it('sees the tenant and is refused every change by the server', async () => {
            const {stdout} = await viewer.login(address, OTHER_ADMIN);
            expect(stdout).toContain('You can look at this tenant, but not change it.');
            expect(await viewer.json('member', 'list')).toHaveLength(2);
            expect(await viewer.error('role', 'create', 'boss')).toMatchObject({exitCode: 1, code: 'forbidden', status: 403});
        });
    });

    describe('signing out', () => {
        it('ends the sign-in on the server as well', async () => {
            const {refreshToken, clientId} = JSON.parse(readFileSync(cli.sessionsFile, 'utf8')).sessions[address];
            const {stdout} = await cli.run('logout', '--tenant', TENANT);
            expect(stdout).toContain(`Signed out of ${TENANT}.`);

            const renewal = await app.getHttpServer().post('/api/oauth/token')
                .send({grant_type: 'refresh_token', refresh_token: refreshToken, client_id: clientId});
            expect(renewal.status).toEqual(400);
            expect(renewal.body.error).toEqual('invalid_grant');

            expect(await cli.error('member', 'list', '--tenant', TENANT)).toMatchObject({exitCode: 3});
            // The other tenant stays signed in
            expect(await cli.json('tenant', 'show')).toMatchObject({domain: OTHER_TENANT});
        });
    });
});
