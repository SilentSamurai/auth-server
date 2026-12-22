import {MigrationInterface, QueryRunner, TableColumn} from "typeorm";

export class TenantAndClientSigningAlgorithms1800000000008 implements MigrationInterface {
    name = 'TenantAndClientSigningAlgorithms1800000000008'

    // tenants.signing_algorithm: the tenant's access-token algorithm, used by
    // key rotations that do not name one. Backfilled from the algorithm of each
    // tenant's primary key (its newest current key), which is what signs its
    // access tokens today; tenants without a current key keep the RS256 default.
    //
    // clients.id_token_signed_response_alg (OIDC Registration 1.0 §2): every
    // existing client keeps RS256, the algorithm of every ID token issued so far.
    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.addColumn("tenants", new TableColumn({
            name: "signing_algorithm",
            type: "VARCHAR",
            length: "32",
            isNullable: false,
            default: "'RS256'",
        }));

        await queryRunner.query(`
            UPDATE tenants
            SET signing_algorithm = (
                SELECT tk.algorithm
                FROM tenant_keys tk
                WHERE tk.tenant_id = tenants.id
                  AND tk.is_current = true
                ORDER BY tk.key_version DESC
                LIMIT 1
            )
            WHERE EXISTS (
                SELECT 1
                FROM tenant_keys tk
                WHERE tk.tenant_id = tenants.id
                  AND tk.is_current = true
            )
        `);

        await queryRunner.addColumn("clients", new TableColumn({
            name: "id_token_signed_response_alg",
            type: "VARCHAR",
            length: "32",
            isNullable: false,
            default: "'RS256'",
        }));
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.dropColumn("clients", "id_token_signed_response_alg");
        await queryRunner.dropColumn("tenants", "signing_algorithm");
    }
}
