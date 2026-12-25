import {randomUUID} from "crypto";
import {MigrationInterface, QueryRunner} from "typeorm";

export class CliClientForEveryTenant1800000000010 implements MigrationInterface {
    name = 'CliClientForEveryTenant1800000000010'

    // Registers auth-idp (the command line in cli/) in the tenants that exist already. New ones get it when they are
    // created, see TenantService.provision and CLI_CLIENT. It happens once: a tenant whose admin deletes the client
    // later does not get it again. A tenant that has a client with this alias keeps its own.
    public async up(queryRunner: QueryRunner): Promise<void> {
        const taken = new Set((await queryRunner.query(`SELECT alias FROM clients`)).map(({alias}) => alias));
        const tenants: { id: string; domain: string }[] = await queryRunner.query(`SELECT id, domain FROM tenants`);
        // PostgreSQL and SQLite write parameters differently
        const parameters = [0, 1, 2, 3].map((index) => queryRunner.connection.driver.createParameter("value", index));
        for (const {id, domain} of tenants) {
            const alias = `${domain}.auth-idp`;
            if (taken.has(alias) || alias.length > 253) continue;
            await queryRunner.query(`
                INSERT INTO clients (id, client_id, alias, tenant_id, name, client_secrets, redirect_uris, allowed_scopes,
                                     grant_types, response_types, token_endpoint_auth_method, is_public, require_pkce,
                                     allow_password_grant, allow_refresh_token)
                VALUES (${parameters.join(", ")}, 'auth-idp', '[]', '["http://127.0.0.1/callback"]',
                        'openid profile email offline_access', 'authorization_code', 'code', 'none', true, true,
                        false, true)
            `, [randomUUID(), randomUUID(), alias, id]);
        }
    }

    // The clients stay: which of them came from here and which an admin created is not known
    public async down(): Promise<void> {
    }
}
