import {Column, CreateDateColumn, Entity, JoinColumn, ManyToOne, PrimaryGeneratedColumn} from "typeorm";
import {Exclude} from "class-transformer"; // Used with ClassSerializerInterceptor to exclude from responses.
import {Tenant} from "./tenant.entity";
import {SigningAlgorithm} from "../core/signing-algorithms";

@Entity({name: "clients"})
export class Client {
    @PrimaryGeneratedColumn("uuid")
    id: string;

    @Column({unique: true, nullable: false, name: "client_id"})
    clientId: string;

    @Column({type: "simple-json", nullable: true, name: "client_secrets"})
    @Exclude() // Exclude from responses.
    clientSecrets: { secret: string; salt: string; created_at: string; expires_at: string | null }[];

    @Column({type: "simple-json", nullable: true, name: "redirect_uris"})
    redirectUris: string[];

    @Column({nullable: true, name: "allowed_scopes"})
    allowedScopes: string;

    @Column({nullable: true, name: "grant_types"})
    grantTypes: string;

    @Column({nullable: true, name: "response_types"})
    responseTypes: string;

    @Column({name: "token_endpoint_auth_method", default: "client_secret_basic"})
    tokenEndpointAuthMethod: string;

    @Column({name: "is_public", type: "boolean", default: false})
    isPublic: boolean;

    @Column({name: "require_pkce", type: "boolean", default: false})
    requirePkce: boolean;

    @Column({name: "pkce_method_used", nullable: true})
    pkceMethodUsed: string;

    @Column({name: "allow_password_grant", type: "boolean", default: false})
    allowPasswordGrant: boolean;

    @Column({name: "allow_refresh_token", type: "boolean", default: true})
    allowRefreshToken: boolean;

    @Column({nullable: true})
    name: string;

    @Column({nullable: false, unique: true, name: "alias"})
    alias: string;

    @Column({type: "simple-json", nullable: true, name: "allowed_resources"})
    allowedResources: string[] | null;

    /**
     * id_token_signed_response_alg (OIDC Registration 1.0 §2): the algorithm of
     * this client's ID tokens. RS256 unless the client registers its tenant's
     * signing algorithm (idTokenSigningAlgorithmsForTenant).
     */
    @Column({name: "id_token_signed_response_alg", type: "varchar", length: 32, nullable: false, default: "RS256"})
    idTokenSignedResponseAlg: SigningAlgorithm;

    @CreateDateColumn({name: "created_at"})
    createdAt: Date;

    @Column({name: "tenant_id"})
    tenantId: string;

    @ManyToOne(() => Tenant, tenant => tenant.clients, {onDelete: "CASCADE"})
    @JoinColumn({name: "tenant_id"})
    tenant: Tenant;
}
