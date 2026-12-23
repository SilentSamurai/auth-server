/**
 * Tests which domains a new tenant may have, and which emails can be added as members.
 *
 * The domain becomes part of the tenant's issuer URL, so it must be a host name, however the tenant is created.
 */
import {SharedTestFixture} from "../shared-test.fixture";
import {TokenFixture} from "../token.fixture";
import {HelperFixture} from "../helper.fixture";
import {TenantClient} from "../api-client/tenant-client";
import {AdminTenantClient} from "../api-client/admin-tenant-client";

const suffix = Date.now();
const DOMAIN_MESSAGE = "Domain must be a valid host name in lower case, for example acme.example.com";

const INVALID_DOMAINS = [
    "not a domain", "https://acme.com", "acme.com/path", "acme.com:443", "user@acme.com", "acme..com", ".acme.com",
    "acme.com.", "-acme.com", "acme-.com", "acme_1.com", "Acme.com", "acme.com?x=1", "acme.com#x", "../acme",
    `${"a".repeat(64)}.com`,
];

describe('tenant domains and member emails', () => {
    let app: SharedTestFixture;
    let superAdminToken: string;
    let superAdmin: AdminTenantClient;

    beforeAll(async () => {
        app = new SharedTestFixture();
        superAdminToken = (await new TokenFixture(app).fetchAccessTokenFlow(
            "admin@auth.server.com", "admin9000", "auth.server.com",
        )).accessToken;
        superAdmin = new AdminTenantClient(app, superAdminToken);
    });

    afterAll(async () => {
        await app.close();
    });

    const create = (domain: any) => app.getHttpServer()
        .post('/api/tenant/create')
        .send({name: "domain-check", domain})
        .set('Authorization', `Bearer ${superAdminToken}`)
        .set('Accept', 'application/json');

    const register = (domain: any, email: string) => app.getHttpServer()
        .post('/api/register-domain')
        .send({name: "Domain Check", password: "domain9000", email, orgName: "Domain Check", domain})
        .set('Accept', 'application/json');

    it.each(INVALID_DOMAINS)('should refuse the domain "%s"', async (domain) => {
        const created = await create(domain);
        expect(created.status).toBe(400);
        expect(created.body.message).toEqual(DOMAIN_MESSAGE);

        const registered = await register(domain, `domain-check-${suffix}@example.com`);
        expect(registered.status).toBe(400);
        expect(registered.body.message).toEqual(DOMAIN_MESSAGE);
    });

    it('should ask for a missing domain', async () => {
        expect((await create(undefined)).body.message).toEqual("Domain is required");
        expect((await create("")).body.message).toEqual("Domain is required");
    });

    it.each([
        `acme-${suffix}.example.com`, `a${suffix}`, `xn--bcher-kva-${suffix}.example`, `${suffix}.com`,
    ])('should accept the domain "%s", which then works in the issuer', async (domain) => {
        const tenant = await new TenantClient(app, superAdminToken).createTenant("domain-check", domain);
        expect(tenant.domain).toEqual(domain);

        const discovery = await app.getHttpServer().get(`/${domain}/.well-known/openid-configuration`);
        expect(discovery.status).toBe(200);
        expect(discovery.body.issuer.endsWith(`/${domain}`)).toBe(true);
    });

    describe('members', () => {
        let tenant: any;
        let adminToken: string;

        const add = (path: string, token: string, emails: any) => app.getHttpServer()
            .post(path)
            .send({emails})
            .set('Authorization', `Bearer ${token}`)
            .set('Accept', 'application/json');

        beforeAll(async () => {
            const domain = `member-email-${suffix}.test`;
            const helper = new HelperFixture(app, superAdminToken);
            ({tenant} = await helper.createTenantWithAdmin("member-email", domain, "user63@example.com"));
            adminToken = (await helper.login("user63@example.com", "password63", domain)).accessToken;
        });

        it('should refuse an invalid email and name it, and add nobody', async () => {
            const before = (await superAdmin.getTenantMembers(tenant.id)).length;
            for (const [path, token] of [
                ['/api/tenant/my/members/add', adminToken],
                [`/api/admin/tenant/${tenant.id}/members/add`, superAdminToken],
            ]) {
                for (const email of ["not-an-email", "a b@example.com", "@example.com", "someone@"]) {
                    const response = await add(path, token, [`fine-${suffix}@example.com`, email]);
                    expect(response.status).toBe(400);
                    expect(response.body.message).toEqual(`${email} is not a valid email address`);
                }
                for (const emails of [undefined, [], [""]]) {
                    const response = await add(path, token, emails);
                    expect(response.status).toBe(400);
                    expect(response.body.message).toEqual("Email is required");
                }
            }
            expect((await superAdmin.getTenantMembers(tenant.id)).length).toEqual(before);
        });

        it('should add and remove a member with a valid email', async () => {
            const admin = new TenantClient(app, adminToken);
            const email = `first.last+tag-${suffix}@mail.example.com`;
            const added = await admin.addMembers(tenant.id, [email]);
            expect(added.members.map((m: any) => m.email)).toContain(email);
            const removed = await admin.removeMembers(tenant.id, [email]);
            expect(removed.members.map((m: any) => m.email)).not.toContain(email);
        });
    });
});
