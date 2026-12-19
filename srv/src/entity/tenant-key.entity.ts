import {Column, CreateDateColumn, Entity, JoinColumn, ManyToOne, PrimaryGeneratedColumn,} from "typeorm";
import {Exclude} from "class-transformer";
import {Tenant} from "./tenant.entity";

@Entity({name: "tenant_keys"})
export class TenantKey {
    @PrimaryGeneratedColumn("uuid")
    id: string;

    @Column({name: "tenant_id", type: "varchar"})
    tenantId: string;

    @ManyToOne(() => Tenant, {onDelete: "CASCADE"})
    @JoinColumn({name: "tenant_id"})
    tenant: Tenant;

    @Column({name: "key_version", type: "int"})
    keyVersion: number;

    @Column({name: "kid", type: "varchar", length: 64, unique: true})
    kid: string;

    @Column({name: "algorithm", type: "varchar", length: 32, default: "RS256"})
    algorithm: string;

    @Column({name: "public_key", type: "text"})
    publicKey: string;

    @Column({name: "private_key", type: "text"})
    @Exclude()
    privateKey: string;

    @Column({name: "is_current", type: "boolean", default: false})
    isCurrent: boolean;

    @CreateDateColumn({name: "created_at"})
    createdAt: Date;

    @Column({name: "superseded_at", type: Date, nullable: true})
    supersededAt: Date | null;

    @Column({name: "deactivated_at", type: Date, nullable: true})
    deactivatedAt: Date | null;
}
