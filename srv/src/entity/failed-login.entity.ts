import {Column, Entity, PrimaryColumn} from "typeorm";

/**
 * How many wrong passwords were sent for an email address. There need not be an account with it,
 * and the address itself is not stored: people also type other things into that field.
 */
@Entity({name: "failed_logins"})
export class FailedLogin {
    /** SHA-256 of the address, in hex. */
    @PrimaryColumn({name: "email_hash", type: "varchar", length: 64})
    emailHash: string;

    @Column({name: "failures", type: "integer", nullable: false})
    failures: number;

    /** Unix time in seconds. The row counts for nothing from then on. PostgreSQL returns a bigint as a string. */
    @Column({name: "expires_at", type: "bigint", nullable: false, transformer: {from: Number, to: (value) => value}})
    expiresAt: number;
}
