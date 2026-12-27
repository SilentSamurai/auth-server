/**
 * Tests a super admin ending subscriptions: one by one, and all at once by deleting the app.
 *
 * Every test creates tenants of its own, and deletes them. The app is a server of the test.
 *
 *   - the app is told about each tenant that leaves, but can't stop it by failing or by not answering
 *   - the members of the tenant lose the roles of the app, and keep their others
 *   - who is not a super admin has to wait until the subscribers have left, and is told who they are
 */
import * as http from 'http';
import * as net from 'net';
import {SharedTestFixture} from "../shared-test.fixture";
import {TokenFixture} from "../token.fixture";
import {TenantClient} from "../api-client/tenant-client";
import {AdminTenantClient} from "../api-client/admin-tenant-client";
import {AppClient} from "../api-client/app-client";

describe('subscriptions ended by a super admin', () => {
    // Invited by the first test
    const MEMBER = "member@super-admin-subscriptions.local";

    let app: SharedTestFixture;
    let token: string;
    let tenants: TenantClient;
    let admin: AdminTenantClient;
    let apps: AppClient;

    let webhook: http.Server;
    let webhookUrl: string;
    /** How the app answers */
    let answer: (res: http.ServerResponse) => void;
    let offboarded: string[];
    const succeed = (res: http.ServerResponse) => res.writeHead(200, {'Content-Type': 'application/json'}).end('{}');

    beforeAll(async () => {
        app = new SharedTestFixture();
        token = (await new TokenFixture(app)
            .fetchAccessTokenFlow("admin@auth.server.com", "admin9000", "auth.server.com")).accessToken;
        tenants = new TenantClient(app, token);
        admin = new AdminTenantClient(app, token);
        apps = new AppClient(app, token);

        webhook = http.createServer((req, res) => {
            let body = '';
            req.on('data', (chunk) => body += chunk).on('end', () => {
                if (req.url === '/api/offboard/tenant') {
                    offboarded.push(JSON.parse(body).tenantId);
                }
                answer(res);
            });
        });
        await new Promise<void>((resolve) => webhook.listen(0, '127.0.0.1', resolve));
        webhookUrl = `http://127.0.0.1:${(webhook.address() as net.AddressInfo).port}`;
    });

    beforeEach(() => {
        answer = succeed;
        offboarded = [];
    });

    afterAll(async () => {
        webhook.close();
        webhook.closeAllConnections();
        await app.close();
    });

    const createTenant = async (name: string): Promise<string> =>
        (await tenants.createTenant(name, `${name}.local`)).id;

    /** A published app with a role of its own */
    async function createApp(ownerId: string, alias: string) {
        const created = await apps.createApp(ownerId, `App ${alias}`, webhookUrl, alias, "An app", true);
        await apps.publishApp(created.id);
        const role = await admin.createRole(ownerId, "editor");
        const response = await app.getHttpServer().patch(`/api/role/${role.id}`)
            .set('Authorization', `Bearer ${token}`)
            .send({name: "editor", description: "", appId: created.id});
        expect(response.status).toEqual(200);
        return created;
    }

    /** A subscriber of the app, whose member has a role of the tenant and one of the app */
    async function createSubscriber(name: string, used: any): Promise<{ id: string; memberId: string }> {
        const id = await createTenant(name);
        await admin.addMembers(id, [MEMBER]);
        const memberId = (await admin.getTenantMembers(id)).find((member: any) => member.email === MEMBER).id;
        await admin.updateMemberRoles(id, memberId, ["TENANT_VIEWER"]);
        await admin.subscribeToApp(id, used.id);
        await admin.addMemberAppRoles(id, memberId, [`${used.alias}:editor`]);
        expect(await admin.getMemberAppRoles(id, memberId)).toHaveLength(1);
        return {id, memberId};
    }

    async function subscriptionsOf(tenantId: string): Promise<any[]> {
        const response = await app.getHttpServer().get(`/api/admin/tenant/${tenantId}/apps/subscriptions`)
            .set('Authorization', `Bearer ${token}`);
        expect(response.status).toEqual(200);
        return response.body;
    }

    async function expectUnsubscribed({id, memberId}: { id: string; memberId: string }) {
        expect(await subscriptionsOf(id)).toEqual([]);
        expect(await admin.getMemberAppRoles(id, memberId)).toEqual([]);
        expect((await admin.getMemberRoles(id, memberId)).map((role: any) => role.name)).toEqual(["TENANT_VIEWER"]);
    }

    it('deletes an app that is in use, and tells it about every tenant that leaves', async () => {
        const ownerId = await createTenant("sas-owner");
        const used = await createApp(ownerId, "sas-used");
        const second = await createSubscriber("sas-b", used);
        const first = await createSubscriber("sas-a", used);

        // The way that is open to a tenant admin
        await expect(apps.deleteApp(used.id)).rejects.toMatchObject({
            status: 409,
            body: {message: "Cannot delete app with subscriptions. Still subscribed: sas-a.local, sas-b.local"},
        });
        expect(offboarded).toEqual([]);

        await admin.deleteApp(ownerId, used.id);

        expect(offboarded.sort()).toEqual([first.id, second.id].sort());
        await expect(apps.getAppDetails(used.id)).rejects.toMatchObject({status: 404});
        for (const subscriber of [first, second]) {
            await expectUnsubscribed(subscriber);
            await admin.deleteTenant(subscriber.id);
        }
        await admin.deleteTenant(ownerId);
    });

    it.each<[string, (res: http.ServerResponse) => void]>([
        ['answers with an error', (res) => res.writeHead(500).end()],
        ['closes the connection', (res) => res.destroy()],
        ['never answers', () => undefined],
    ])('unsubscribes a tenant from an app that %s', async (_case, failure) => {
        const ownerId = await createTenant("sas-dead-owner");
        const used = await createApp(ownerId, "sas-dead");
        const subscriber = await createSubscriber("sas-dead-user", used);

        answer = failure;
        await admin.unsubscribeFromApp(subscriber.id, used.id);

        expect(offboarded).toEqual([subscriber.id]);
        await expectUnsubscribed(subscriber);
        await admin.deleteApp(ownerId, used.id);
        await admin.deleteTenant(subscriber.id);
        await admin.deleteTenant(ownerId);
    }, 20_000);

    it('ends a subscription that never got past pending', async () => {
        const ownerId = await createTenant("sas-pending-owner");
        const used = await createApp(ownerId, "sas-pending");
        const subscriberId = await createTenant("sas-pending-user");

        let stuck: http.ServerResponse;
        const asked = new Promise<void>((resolve) => answer = (res) => {
            stuck = res;
            resolve();
        });
        const subscribing = admin.subscribeToApp(subscriberId, used.id).catch(() => undefined);
        await asked;
        expect(await subscriptionsOf(subscriberId)).toMatchObject([{status: "pending"}]);

        answer = succeed;
        await admin.deleteApp(ownerId, used.id);
        expect(await subscriptionsOf(subscriberId)).toEqual([]);

        // The app answers after all: too late to bring the subscription back
        succeed(stuck);
        await subscribing;
        expect(await subscriptionsOf(subscriberId)).toEqual([]);
        await admin.deleteTenant(subscriberId);
        await admin.deleteTenant(ownerId);
    });

    it('is for super admins only, and only for an app of the tenant in the address', async () => {
        const ownerId = await createTenant("sas-guard-owner");
        const otherId = await createTenant("sas-guard-other");
        const used = await createApp(ownerId, "sas-guard");

        const {accessToken} = await new TokenFixture(app)
            .fetchAccessTokenFlow("admin@shire.local", "admin9000", "shire.local");
        await expect(new AdminTenantClient(app, accessToken).deleteApp(ownerId, used.id))
            .rejects.toMatchObject({status: 403});
        await expect(admin.deleteApp(otherId, used.id)).rejects.toMatchObject({status: 404});
        expect((await apps.getAppDetails(used.id)).id).toEqual(used.id);

        await admin.deleteApp(ownerId, used.id);
        await admin.deleteTenant(otherId);
        await admin.deleteTenant(ownerId);
    });
});
