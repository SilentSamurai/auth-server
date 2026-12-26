import {MigrationInterface, QueryRunner, TableColumn} from "typeorm";

export class DropAllowRefreshToken1800000000012 implements MigrationInterface {
    name = 'DropAllowRefreshToken1800000000012'

    // The setting is gone: every sign-in of a user gets a refresh token. It never kept them from a client that may ask
    // for offline_access.
    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.dropColumn("clients", "allow_refresh_token");
    }

    // Which clients had it switched off is not known any more
    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.addColumn("clients", new TableColumn({
            name: "allow_refresh_token",
            type: "boolean",
            default: true,
        }));
    }
}
