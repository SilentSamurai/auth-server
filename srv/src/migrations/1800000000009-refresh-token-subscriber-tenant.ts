import {MigrationInterface, QueryRunner, TableColumn} from "typeorm";

export class RefreshTokenSubscriberTenant1800000000009 implements MigrationInterface {
    name = 'RefreshTokenSubscriberTenant1800000000009'

    // Records the subscriber tenant a user logged in through, so a refresh can
    // issue a token for that same tenant. Existing rows stay NULL: which tenant
    // they were issued for is not known, and guessing one could change whose
    // roles the user gets. A NULL row works for direct members only, as before.
    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.addColumn("refresh_tokens", new TableColumn({
            name: "subscriber_tenant_id",
            type: "VARCHAR",
            length: "36",
            isNullable: true,
        }));
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.dropColumn("refresh_tokens", "subscriber_tenant_id");
    }
}
