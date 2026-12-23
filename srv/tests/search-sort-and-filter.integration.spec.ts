import {v4 as uuidv4} from 'uuid';
import {SharedTestFixture} from "./shared-test.fixture";
import {TokenFixture} from "./token.fixture";
import {UsersClient} from "./api-client/user-client";
import {AdminTenantClient} from "./api-client/admin-tenant-client";
import {SearchClient} from "./api-client/search-client";

/**
 * POST /api/search/{entity}: ordering, paging and filters.
 *
 * Roles are created in admin-lists-test.local, a seeded tenant of this suite's own. Users are
 * found again by a run-specific part of their email, so other suites' users don't matter.
 */
describe('Search API: ordering and filters', () => {
    const TENANT_DOMAIN = 'admin-lists-test.local';
    const run = uuidv4().substring(0, 8);

    let app: SharedTestFixture;
    let accessToken: string;
    let usersClient: UsersClient;
    let tenantClient: AdminTenantClient;
    let tenant: any;
    const users: any[] = [];
    const roles: any[] = [];

    /** Names in the order the users are created; two of them share a name */
    const userNames = ['Charlie', 'Alice', 'Bob', 'Bob', 'Delta'];
    const roleNames = [`${run}-gamma`, `${run}-alpha`, `${run}-beta`];

    beforeAll(async () => {
        app = new SharedTestFixture();
        const token = await new TokenFixture(app).fetchAccessTokenFlow(
            "admin@auth.server.com", "admin9000", "auth.server.com",
        );
        accessToken = token.accessToken;
        usersClient = new UsersClient(app, accessToken);
        tenantClient = new AdminTenantClient(app, accessToken);
        tenant = (await new SearchClient(app, accessToken).searchTenantByDomain(TENANT_DOMAIN))[0];

        for (const [index, name] of userNames.entries()) {
            users.push(await usersClient.createUser(name, `sort-${run}-${index}@example.com`, 'Test@123456'));
        }
        for (const name of roleNames) {
            roles.push(await tenantClient.createRole(tenant.id, name));
        }
    });

    afterAll(async () => {
        for (const user of users) {
            await usersClient.deleteUser(user.id);
        }
        for (const role of roles) {
            await tenantClient.deleteRole(tenant.id, role.name);
        }
        await app.close();
    });

    const search = (entity: string, body: any) => app.getHttpServer()
        .post(`/api/search/${entity}`)
        .set('Authorization', `Bearer ${accessToken}`)
        .set('Accept', 'application/json')
        .send(body);

    const filter = (field: string, operator: string, value: any) => ({field, label: field, operator, value});

    /** The users of this run */
    const ownUsers = filter('email', 'contains', `sort-${run}-`);
    const ownRoles = filter('name', 'contains', `${run}-`);

    describe('orderBy', () => {
        it('sorts ascending and descending', async () => {
            const ascending = await search('Users', {where: [ownUsers], orderBy: [{field: 'name', order: 'asc'}]});
            expect(ascending.status).toBe(201);
            expect(ascending.body.data.map((u: any) => u.name)).toEqual(['Alice', 'Bob', 'Bob', 'Charlie', 'Delta']);

            const descending = await search('Users', {where: [ownUsers], orderBy: [{field: 'name', order: 'desc'}]});
            expect(descending.status).toBe(201);
            expect(descending.body.data.map((u: any) => u.name)).toEqual(['Delta', 'Charlie', 'Bob', 'Bob', 'Alice']);
        });

        it('sorts by more than one column', async () => {
            const response = await search('Users', {
                where: [ownUsers],
                orderBy: [{field: 'name', order: 'asc'}, {field: 'email', order: 'desc'}],
            });
            expect(response.status).toBe(201);
            expect(response.body.data.map((u: any) => u.email)).toEqual([
                `sort-${run}-1@example.com`,
                `sort-${run}-3@example.com`,
                `sort-${run}-2@example.com`,
                `sort-${run}-0@example.com`,
                `sort-${run}-4@example.com`,
            ]);
        });

        it('sorts by a column of the related tenant', async () => {
            for (const [order, sorted] of [['asc', 1], ['desc', -1]] as [string, number][]) {
                const response = await search('Roles', {
                    pageSize: 1000,
                    orderBy: [{field: 'tenant/domain', order}],
                });
                expect(response.status).toBe(201);
                const domains: string[] = response.body.data.map((r: any) => r.tenant.domain);
                expect(new Set(domains).size).toBeGreaterThan(1);
                const expected = [...domains].sort((a, b) => (a < b ? -sorted : a > b ? sorted : 0));
                expect(domains).toEqual(expected);
            }
        });

        it.each([
            ['no order', undefined],
            ['a column with equal values', [{field: 'name', order: 'asc'}]],
        ])('returns every row once over all pages with %s', async (_label, orderBy) => {
            const seen: string[] = [];
            for (let pageNo = 0; pageNo < 3; pageNo++) {
                const response = await search('Users', {
                    pageNo, pageSize: 2, where: [ownUsers], orderBy, expand: ['Tenants'],
                });
                expect(response.status).toBe(201);
                expect(response.body.totalCount).toBe(users.length);
                seen.push(...response.body.data.map((u: any) => u.id));
            }
            expect(seen).toHaveLength(users.length);
            expect([...seen].sort()).toEqual(users.map(u => u.id).sort());
        });

        it('puts the oldest first when no order is asked for, then goes by id', async () => {
            const response = await search('Users', {where: [ownUsers]});
            expect(response.status).toBe(201);
            const keys: string[] = response.body.data.map((u: any) => `${u.createdAt} ${u.id}`);
            expect(keys).toHaveLength(users.length);
            expect(keys).toEqual([...keys].sort());
        });

        it('goes by id when the rows are equal otherwise', async () => {
            const response = await search('Users', {
                where: [ownUsers, filter('name', 'equals', 'Bob')],
                orderBy: [{field: 'name', order: 'desc'}],
            });
            expect(response.status).toBe(201);
            const ids: string[] = response.body.data.map((u: any) => u.id);
            expect(ids).toHaveLength(2);
            expect(ids).toEqual([...ids].sort());
        });

        it.each([
            ['Users', 'surname'],
            ['Users', 'password'],
            ['Users', 'tenants/domain'],
            ['Roles', 'actions'],
            ['Clients', 'clientSecrets'],
        ])('refuses to sort %s by %s', async (entity, field) => {
            const response = await search(entity, {orderBy: [{field, order: 'asc'}]});
            expect(response.status).toBe(400);
            expect(response.body.message).toContain(field);
        });

        it.each([
            [[{field: 'name', order: 'sideways'}]],
            [[{order: 'asc'}]],
            [['name']],
            ['name'],
        ])('refuses the malformed order %j', async (orderBy) => {
            const response = await search('Users', {orderBy});
            expect(response.status).toBe(400);
        });
    });

    describe('where', () => {
        it('applies every condition on the same column', async () => {
            const response = await search('Users', {
                where: [ownUsers, filter('email', 'contains', '-2@')],
            });
            expect(response.status).toBe(201);
            expect(response.body.totalCount).toBe(1);
            expect(response.body.data[0].email).toBe(`sort-${run}-2@example.com`);

            const none = await search('Users', {
                where: [filter('email', 'contains', `sort-${run}-1@`), filter('email', 'contains', `sort-${run}-2@`)],
            });
            expect(none.status).toBe(201);
            expect(none.body.totalCount).toBe(0);
        });

        it('applies every condition on the same column of a related tenant', async () => {
            const both = [filter('tenant/domain', 'contains', 'admin-lists'), filter('tenant/domain', 'contains', '.local')];
            const response = await search('Roles', {where: [ownRoles, ...both]});
            expect(response.status).toBe(201);
            expect(response.body.totalCount).toBe(roles.length);

            const none = await search('Roles', {
                where: [ownRoles, both[0], filter('tenant/domain', 'contains', 'shire')],
            });
            expect(none.status).toBe(201);
            expect(none.body.totalCount).toBe(0);
        });

        it('finds rows by a part of their text, whatever the case', async () => {
            const response = await search('Roles', {where: [filter('name', 'contains', `${run}-ALP`)]});
            expect(response.status).toBe(201);
            expect(response.body.data.map((r: any) => r.name)).toEqual([`${run}-alpha`]);
        });

        it('finds rows by a part of their id', async () => {
            const id: string = users[0].id;
            const response = await search('Users', {where: [ownUsers, filter('id', 'contains', id.substring(4, 23))]});
            expect(response.status).toBe(201);
            expect(response.body.data.map((u: any) => u.id)).toEqual([id]);
        });

        it('finds apps by the name of their owner', async () => {
            const response = await search('Apps', {
                where: [filter('owner/name', 'contains', 'Shire')],
                expand: ['owner'],
            });
            expect(response.status).toBe(201);
            expect(response.body.data.length).toBeGreaterThan(0);
            for (const found of response.body.data) {
                expect(found.owner.name).toContain('Shire');
            }
        });

        it('finds roles by the domain of their tenant', async () => {
            const response = await search('Roles', {
                where: [filter('tenant/domain', 'contains', TENANT_DOMAIN), ownRoles],
                expand: ['Tenants'],
                orderBy: [{field: 'name', order: 'asc'}],
            });
            expect(response.status).toBe(201);
            expect(response.body.data.map((r: any) => r.name)).toEqual([...roleNames].sort());
            expect(response.body.data[0].tenant.domain).toBe(TENANT_DOMAIN);
        });

        it.each([
            ['Users', 'surname'],
            ['Users', 'password'],
            ['Clients', 'clientSecrets'],
            ['Apps', 'owner.name'],
            ['Apps', 'owner/nickname'],
            ['Roles', 'members/domain'],
            ['Roles', 'a/b/c'],
        ])('refuses to filter %s by %s', async (entity, field) => {
            const response = await search(entity, {where: [filter(field, 'contains', 'x')]});
            expect(response.status).toBe(400);
            expect(response.body.message).toContain(field);
        });

        it('applies the filter to the count', async () => {
            const response = await search('Users', {select: 'count', where: [ownUsers]});
            expect(response.status).toBe(201);
            expect(response.body.count).toBe(users.length);
        });
    });
});
