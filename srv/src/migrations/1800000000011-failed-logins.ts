import {MigrationInterface, QueryRunner, Table} from "typeorm";

export class FailedLogins1800000000011 implements MigrationInterface {
    name = 'FailedLogins1800000000011'

    // Counts the wrong passwords per email address, see FailedLoginService. It has no key to users:
    // an address without an account is counted as well.
    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.createTable(
            new Table({
                name: "failed_logins",
                columns: [
                    {name: "email_hash", type: "VARCHAR", length: "64", isPrimary: true},
                    {name: "failures", type: "int", isNullable: false},
                    {name: "expires_at", type: "bigint", isNullable: false},
                ],
            }),
            true,
        );
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.dropTable("failed_logins", true);
    }
}
