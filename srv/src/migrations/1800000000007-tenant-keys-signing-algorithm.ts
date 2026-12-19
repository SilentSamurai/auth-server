import {MigrationInterface, QueryRunner, TableColumn} from "typeorm";

export class TenantKeysSigningAlgorithm1800000000007 implements MigrationInterface {
    name = 'TenantKeysSigningAlgorithm1800000000007'

    // Adds the `algorithm` column to tenant_keys so each signing key records
    // the JOSE algorithm it belongs to. Existing rows are backfilled with the
    // only algorithm currently supported (RS256) via the column default.
    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.addColumn("tenant_keys", new TableColumn({
            name: "algorithm",
            type: "VARCHAR",
            length: "32",
            isNullable: false,
            default: "'RS256'",
        }));
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.dropColumn("tenant_keys", "algorithm");
    }
}
