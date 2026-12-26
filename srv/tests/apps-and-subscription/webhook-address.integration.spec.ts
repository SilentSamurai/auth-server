/**
 * Where the auth server may be sent by the webhook address of an app (server-side request forgery).
 *
 * The attacker is any tenant admin, and anyone can register a tenant. They set the webhook of their app to their own
 * server, which answers with a redirect to an address only the auth server can reach. The auth server follows it, and
 * test-webhook hands the attacker the status and the JSON body of the internal service (on AWS, for example, the role
 * credentials that http://169.254.169.254 gives without a token). No RFC section covers it: OWASP API7:2023, CWE-918.
 *
 * All servers here are this test's own. Loopback stays allowed outside production, so the "internal service" is just a
 * second loopback server that nobody configured as a webhook.
 */
import {execFileSync} from 'child_process';
import * as http from 'http';
import * as net from 'net';
import {hostname, networkInterfaces} from 'os';
import {SharedTestFixture} from '../shared-test.fixture';
import {TokenFixture} from '../token.fixture';
import {AppClient} from '../api-client/app-client';
import {generateAlias} from '../api-client/client';

const OWNER = 'webhook-address-test.local';
const SUBSCRIBER = 'webhook-subscriber-test.local';
const PASSWORD = 'admin9000';

const SECRET = 'internal-secret-4f1c9a';
/** How a failed webhook test says that the address, and not the connection, is the problem. */
const ADDRESS_NOT_ALLOWED = /private|internal|public|not allowed/i;

/** An address of this machine in its private network: traffic to it does not leave the machine. */
const ownPrivateAddress = Object.values(networkInterfaces()).flat()
    .find(({family, address}) => family === 'IPv4' && /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(address))?.address;

/** Whether this machine's own name leads to that address, as an attacker's DNS name could. */
function ownNameIsPrivate(): boolean {
    const script = 'require("dns").lookup(process.argv[1], {all: true}, (_, all) => console.log(JSON.stringify(all || [])))';
    const addresses = JSON.parse(execFileSync(process.execPath, ['-e', script, hostname()], {encoding: 'utf8'}));
    return addresses.some(({address}) => address === ownPrivateAddress);
}

describe('webhook address of an app', () => {
    let app: SharedTestFixture;
    let owner: AppClient;
    let subscriber: AppClient;
    let ownerTenantId: string;
    let subscriberTenantId: string;
    let closeServers: (() => void)[] = [];

    beforeAll(async () => {
        app = new SharedTestFixture();
        const tokens = new TokenFixture(app);
        const ownerLogin = await tokens.fetchAccessTokenFlow(`admin@${OWNER}`, PASSWORD, OWNER);
        owner = new AppClient(app, ownerLogin.accessToken);
        ownerTenantId = ownerLogin.jwt.tenant.id;
        const subscriberLogin = await tokens.fetchAccessTokenFlow(`admin@${SUBSCRIBER}`, PASSWORD, SUBSCRIBER);
        subscriber = new AppClient(app, subscriberLogin.accessToken);
        subscriberTenantId = subscriberLogin.jwt.tenant.id;
    });

    afterEach(() => {
        closeServers.forEach((close) => close());
        closeServers = [];
    });

    afterAll(async () => {
        await app.close();
    });

    /** Starts a loopback server and records the requests it gets. */
    async function startServer(answer: http.RequestListener) {
        const requests: { method: string; url: string; headers: http.IncomingHttpHeaders }[] = [];
        const server = http.createServer((req, res) => {
            requests.push({method: req.method, url: req.url, headers: req.headers});
            req.resume();
            answer(req, res);
        });
        await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
        closeServers.push(() => {
            server.close();
            server.closeAllConnections();
        });
        return {
            url: `http://127.0.0.1:${(server.address() as net.AddressInfo).port}`,
            requests,
            log: () => requests.map(({method, url}) => `${method} ${url}`),
        };
    }

    const json = (res: http.ServerResponse, body: object) => {
        res.writeHead(200, {'Content-Type': 'application/json'}).end(JSON.stringify(body));
    };

    const startInternalService = () => startServer((_req, res) => json(res, {SecretAccessKey: SECRET}));

    /** Saves an app and gives the raw answer, because the server may refuse the address already here. */
    function saveApp(addresses: { appUrl?: string; onboardingCallbackUrl?: string }) {
        const alias = generateAlias('webhook-address');
        return owner.post('/api/apps/create')
            .send({tenantId: ownerTenantId, name: alias, alias, appUrl: 'http://localhost:3000', ...addresses});
    }

    async function createApp(onboardingCallbackUrl: string): Promise<string> {
        const saved = await saveApp({onboardingCallbackUrl});
        expect(saved.status).toBe(201);
        return saved.body.id;
    }

    describe('a webhook that answers', () => {
        it('is called by test-webhook, which shows its answer', async () => {
            const webhook = await startServer((_req, res) => json(res, {appNames: [], greeting: 'hello'}));

            const result = await owner.testWebhook(await createApp(webhook.url));

            for (const probe of [result.onboard, result.offboard]) {
                expect(probe).toMatchObject({ok: true, status: 200, body: {greeting: 'hello'}});
            }
            expect(webhook.log()).toEqual(['POST /api/onboard/tenant', 'POST /api/offboard/tenant']);
            expect(webhook.requests[0].headers['x-webhook-test']).toBe('true');
        });

        it('is called when a tenant subscribes and unsubscribes', async () => {
            const webhook = await startServer((_req, res) => json(res, {appNames: []}));
            const appId = await createApp(webhook.url);
            await owner.publishApp(appId);

            await subscriber.subscribeApp(appId, subscriberTenantId);
            await subscriber.unsubscribeApp(appId, subscriberTenantId);

            expect(webhook.log()).toEqual(['POST /api/onboard/tenant', 'POST /api/offboard/tenant']);
        });
    });

    describe('a webhook that redirects to an internal service', () => {
        // 302 turns the call into a GET, 307 repeats the POST with its body
        it.each([302, 307])('is not followed by test-webhook (%i)', async (status) => {
            const internal = await startInternalService();
            const webhook = await startServer((_req, res) => {
                res.writeHead(status, {Location: `${internal.url}/latest/meta-data/role`}).end();
            });

            const result = await owner.testWebhook(await createApp(webhook.url));

            expect({
                requestsToInternalService: internal.log(),
                callerGotTheSecret: JSON.stringify(result).includes(SECRET),
                onboardOk: result.onboard.ok,
                offboardOk: result.offboard.ok,
            }).toEqual({requestsToInternalService: [], callerGotTheSecret: false, onboardOk: false, offboardOk: false});
            expect(webhook.log()).toEqual(['POST /api/onboard/tenant', 'POST /api/offboard/tenant']);
        });

        it.each([302, 307])('is not followed when a tenant subscribes (%i)', async (status) => {
            const internal = await startInternalService();
            const webhook = await startServer((_req, res) => {
                res.writeHead(status, {Location: `${internal.url}/onboard`}).end();
            });
            const appId = await createApp(webhook.url);
            await owner.publishApp(appId);

            const response = await subscriber.post(`/api/apps/${appId}/my/subscribe`);

            expect(internal.log()).toEqual([]);
            expect(JSON.stringify(response.body)).not.toContain(SECRET);
            // As for any webhook that does not do its job (docs/app-management-api.md)
            expect(response.status).toBe(502);
        });

        it.each([302, 307])('is not followed when a tenant unsubscribes (%i)', async (status) => {
            const internal = await startInternalService();
            const webhook = await startServer((req, res) => {
                if (req.url === '/api/onboard/tenant') return json(res, {appNames: []});
                res.writeHead(status, {Location: `${internal.url}/offboard`}).end();
            });
            const appId = await createApp(webhook.url);
            await owner.publishApp(appId);
            await subscriber.subscribeApp(appId, subscriberTenantId);

            const response = await subscriber.post(`/api/apps/${appId}/my/unsubscribe`);

            expect(internal.log()).toEqual([]);
            expect(JSON.stringify(response.body)).not.toContain(SECRET);
        });
    });

    describe('a webhook on a private, link-local or metadata address', () => {
        /** Refused when the app is saved, or by test-webhook with an error that says the address is the reason. */
        async function expectRefused(saved: { status: number; body: any }, appId = saved.body.id) {
            if (saved.status === 400) return;
            expect([200, 201]).toContain(saved.status);
            const result = await owner.testWebhook(appId);
            for (const probe of [result.onboard, result.offboard]) {
                expect(probe).toMatchObject({
                    ok: false,
                    status: null,
                    error: expect.stringMatching(ADDRESS_NOT_ALLOWED),
                });
            }
        }

        // Port 1 is on the list of ports that fetch never connects to, so even a server that does not check the address
        // sends nothing to a stranger's machine here.
        it.each([
            ['10.0.0.0/8', 'https://10.0.0.1:1'],
            ['172.16.0.0/12, its start', 'https://172.16.0.1:1'],
            ['172.16.0.0/12, its end', 'https://172.31.255.254:1'],
            ['192.168.0.0/16', 'https://192.168.0.1:1'],
            ['cloud metadata', 'https://169.254.169.254:1'],
            ['cloud metadata, written as one number', 'https://2852039166:1'],
            ['unique local IPv6', 'https://[fc00::1]:1'],
            ['cloud metadata over IPv6', 'https://[fd00:ec2::254]:1'],
            ['link-local IPv6', 'https://[fe80::1]:1'],
            ['private IPv4 as IPv4-mapped IPv6', 'https://[::ffff:10.0.0.1]:1'],
            ['cloud metadata as IPv4-mapped IPv6', 'https://[::ffff:169.254.169.254]:1'],
        ])('is refused: %s', async (_name, address) => {
            await expectRefused(await saveApp({onboardingCallbackUrl: address}));
        });

        it('is refused as the App URL, which is called when there is no callback URL', async () => {
            await expectRefused(await saveApp({appUrl: 'https://10.0.0.1:1'}));
        });

        it('is refused as the new callback URL of an existing app', async () => {
            const {body: {id, name, appUrl}} = await saveApp({onboardingCallbackUrl: 'http://localhost:3000'});
            const updated = await owner.patch(`/api/apps/${id}`)
                .send({name, appUrl, onboardingCallbackUrl: 'https://10.0.0.1:1'});
            await expectRefused(updated, id);
        });

        it.each([
            'https://172.15.255.254',
            'https://172.32.0.1',
            'https://webhook.example.com',
        ])('is not confused with a public address: %s can be saved', async (address) => {
            await createApp(address);
        });

        /** Saves the address, tests it and subscribes to it. Gives how often each of the two connected to it. */
        async function connectionsTo(host: string) {
            let connections = 0;
            const server = net.createServer((socket) => {
                connections++;
                socket.on('error', () => undefined).destroy();
            });
            await new Promise<void>((resolve) => server.listen(0, ownPrivateAddress, resolve));
            closeServers.push(() => server.close());
            const port = (server.address() as net.AddressInfo).port;

            const saved = await saveApp({onboardingCallbackUrl: `https://${host}:${port}`});
            if (saved.status === 400) return {byTestWebhook: 0, bySubscribe: 0};
            await owner.testWebhook(saved.body.id);
            const byTestWebhook = connections;
            await owner.publishApp(saved.body.id);
            await subscriber.post(`/api/apps/${saved.body.id}/my/subscribe`);
            return {byTestWebhook, bySubscribe: connections - byTestWebhook};
        }

        (ownPrivateAddress ? it : it.skip)('gets no connection', async () => {
            expect(await connectionsTo(ownPrivateAddress)).toEqual({byTestWebhook: 0, bySubscribe: 0});
        });

        (ownPrivateAddress && ownNameIsPrivate() ? it : it.skip)('gets no connection through a name either', async () => {
            expect(await connectionsTo(hostname())).toEqual({byTestWebhook: 0, bySubscribe: 0});
        });
    });
});
