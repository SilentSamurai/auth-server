/**
 * Tests that a group name is used once per tenant, when a group is created and when it is renamed.
 *
 * Tenants: group-names-test.local and group-names-other-test.local.
 */
import {SharedTestFixture} from "../shared-test.fixture";
import {TokenFixture} from "../token.fixture";
import {TenantClient} from "../api-client/tenant-client";
import {GroupClient} from "../api-client/group-client";

describe('group names', () => {
    const DOMAIN = "group-names-test.local";
    const OTHER_DOMAIN = "group-names-other-test.local";
    const taken = (name: string) => `A group named "${name}" already exists`;

    let app: SharedTestFixture;
    let token: string;
    let tenantId: string;
    let groups: GroupClient;

    const send = (method: 'post' | 'patch', path: string, body: any) => app.getHttpServer()[method](path)
        .set('Authorization', `Bearer ${token}`)
        .set('Accept', 'application/json')
        .send(body);

    const groupNames = async () => (await groups.getAllTenantGroups(tenantId)).map((g: any) => g.name).sort();

    async function login(domain: string) {
        const {accessToken} = await new TokenFixture(app).fetchAccessTokenFlow(`admin@${domain}`, "admin9000", domain);
        return {accessToken, id: (await new TenantClient(app, accessToken).getTenantDetails()).id};
    }

    beforeAll(async () => {
        app = new SharedTestFixture();
        const admin = await login(DOMAIN);
        token = admin.accessToken;
        tenantId = admin.id;
        groups = new GroupClient(app, token);
        await groups.createGroup("Editors", tenantId);
    });

    afterAll(async () => {
        await app.close();
    });

    it('should refuse a second group with the same name', async () => {
        const response = await send('post', '/api/group/create', {name: "Editors", tenantId});

        expect(response.status).toBe(409);
        expect(response.body.message).toBe(taken("Editors"));
        expect(await groupNames()).toEqual(["Editors"]);
    });

    it('should accept the name in another tenant', async () => {
        const other = await login(OTHER_DOMAIN);
        await new GroupClient(app, other.accessToken).createGroup("Editors", other.id);
    });

    it('should refuse to rename a group to a name that is taken', async () => {
        const group = await groups.createGroup("Reviewers", tenantId);

        const response = await send('patch', `/api/group/${group.id}/update`, {name: "Editors"});

        expect(response.status).toBe(409);
        expect(response.body.message).toBe(taken("Editors"));
        expect(await groupNames()).toEqual(["Editors", "Reviewers"]);
    });

    it('should accept the name a group already has, and a free one', async () => {
        const group = await groups.createGroup("Writers", tenantId);

        expect((await send('patch', `/api/group/${group.id}/update`, {name: "Writers"})).status).toBe(200);
        expect((await send('patch', `/api/group/${group.id}/update`, {name: "Authors"})).status).toBe(200);
        expect(await groupNames()).toEqual(["Authors", "Editors", "Reviewers"]);
    });
});
