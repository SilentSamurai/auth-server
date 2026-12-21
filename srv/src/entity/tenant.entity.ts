import {Column, CreateDateColumn, Entity, JoinTable, ManyToMany, OneToMany, PrimaryGeneratedColumn,} from "typeorm";
import {Role} from "./role.entity";
import {User} from "./user.entity";
import {Group} from "./group.entity";
import {App} from "./app.entity";
import {Subscription} from "./subscription.entity";
import {Client} from "./client.entity";
import {SigningAlgorithm} from "../core/signing-algorithms";

@Entity({name: "tenants"})
export class Tenant {
    @PrimaryGeneratedColumn("uuid")
    id: string;

    @Column({nullable: false})
    name: string;

    @Column({unique: true, nullable: false})
    domain: string;


    // privateKey and publicKey columns REMOVED — keys live in tenant_keys table

    @Column({nullable: false, name: "allow_sign_up", default: false})
    allowSignUp: boolean;

    @Column({nullable: false, name: "skip_session_confirm", default: false})
    skipSessionConfirm: boolean;

    /**
     * Algorithm of the tenant's access and technical tokens (its primary key).
     * Set from TOKEN_SIGNING_ALGORITHM when the tenant is created, changed only
     * by a key rotation that names an algorithm, and used as the algorithm of
     * every rotation that does not. The tenant also always has a current RS256
     * key (DEFAULT_ID_TOKEN_SIGNING_ALGORITHM).
     */
    @Column({nullable: false, name: "signing_algorithm", type: "varchar", length: 32, default: "RS256"})
    signingAlgorithm: SigningAlgorithm;

    @OneToMany((type) => Role, (role) => role.tenant, {
        cascade: true,
        onDelete: "CASCADE",
    })
    roles: Role[];

    @ManyToMany(() => User, (user) => user.tenants)
    @JoinTable({
        name: "tenant_members",
        joinColumn: {
            name: "tenant_id",
            referencedColumnName: "id",
        },
        inverseJoinColumn: {
            name: "user_id",
            referencedColumnName: "id",
        },
    })
    members: User[];

    @CreateDateColumn({name: "created_at"})
    createdAt: Date;

    @OneToMany((type) => Group, (group) => group.tenant, {
        cascade: true,
        onDelete: "CASCADE",
    })
    groups: Group[];

    @OneToMany(() => App, app => app.owner)
    createdApps: App[];

    @OneToMany(() => Subscription, subscription => subscription.subscriber)
    appSubscriptions: Subscription[];

    @OneToMany(() => Client, client => client.tenant)
    clients: Client[];

}
