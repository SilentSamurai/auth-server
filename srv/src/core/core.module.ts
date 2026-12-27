import {forwardRef, Module} from "@nestjs/common";
import {TypeOrmModule} from "@nestjs/typeorm";
import {ConfigModule} from "../config/config.module";
import {CaslModule} from "../casl/casl.module";
import {User} from "../entity/user.entity";
import {Tenant} from "../entity/tenant.entity";
import {TenantKey} from "../entity/tenant-key.entity";
import {TenantMember} from "../entity/tenant.members.entity";
import {Role} from "../entity/role.entity";
import {UserRole} from "../entity/user.roles.entity";
import {GroupUser} from "../entity/group.users.entity";
import {Group} from "../entity/group.entity";
import {App} from "../entity/app.entity";
import {Subscription} from "../entity/subscription.entity";
import {Client} from "../entity/client.entity";
import {RefreshToken} from "../entity/refresh-token.entity";
import {UsersService} from "../services/users.service";
import {TenantService} from "../services/tenant.service";
import {RoleService} from "../services/role.service";
import {SubscriptionService} from "../services/subscription.service";
import {AppSubscriptionService} from "../services/app-subscription.service";
import {KeyManagementService} from "../services/key-management.service";
import {ClientService} from "../services/client.service";
import {TechnicalTokenService} from "./technical-token.service";
import {RS256TokenGenerator} from "./rs256-token-generator.service";
import {HS256TokenGenerator} from "./hs256-token-generator.service";
import {ES256TokenGenerator} from "./es256-token-generator.service";
import {PS256TokenGenerator} from "./ps256-token-generator.service";
import {NodeCryptoJwsTokenGenerator} from "./node-crypto-jws-token-generator.service";
import {Environment} from "../config/environment.service";
import {RS256SigningKeyProvider} from "./rs256-signing-key-provider.service";
import {TokenVerificationService} from "./token-verification.service";
import {TokenSigningService} from "./token-signing.service";
import {
    ED25519_TOKEN_GENERATOR,
    EDDSA_TOKEN_GENERATOR,
    ES256_TOKEN_GENERATOR,
    HS256_TOKEN_GENERATOR,
    ML_DSA_44_TOKEN_GENERATOR,
    ML_DSA_65_TOKEN_GENERATOR,
    ML_DSA_87_TOKEN_GENERATOR,
    PS256_TOKEN_GENERATOR,
    RS256_TOKEN_GENERATOR,
    SIGNING_KEY_PROVIDER,
    TOKEN_SIGNING_SERVICE,
    TOKEN_VERIFICATION_SERVICE,
} from "./token-abstraction";

@Module({
    imports: [
        ConfigModule,
        forwardRef(() => CaslModule),
        TypeOrmModule.forFeature([User, Tenant, TenantKey, TenantMember, Role, UserRole, GroupUser, Group, App, Subscription, Client, RefreshToken]),
    ],
    providers: [
        UsersService,
        TenantService,
        RoleService,
        SubscriptionService,
        AppSubscriptionService,
        ClientService,
        RS256TokenGenerator,
        HS256TokenGenerator,
        ES256TokenGenerator,
        PS256TokenGenerator,
        RS256SigningKeyProvider,
        KeyManagementService,
        {
            provide: RS256_TOKEN_GENERATOR,
            useClass: RS256TokenGenerator,
        },
        {
            provide: HS256_TOKEN_GENERATOR,
            useClass: HS256TokenGenerator,
        },
        {
            provide: ES256_TOKEN_GENERATOR,
            useClass: ES256TokenGenerator,
        },
        {
            provide: PS256_TOKEN_GENERATOR,
            useClass: PS256TokenGenerator,
        },
        // jsonwebtoken supports neither Ed25519 nor ML-DSA: one node:crypto
        // compact-JWS generator per algorithm.
        {
            provide: ED25519_TOKEN_GENERATOR,
            useFactory: (configService: Environment) => new NodeCryptoJwsTokenGenerator(configService, "Ed25519"),
            inject: [Environment],
        },
        {
            provide: EDDSA_TOKEN_GENERATOR,
            useFactory: (configService: Environment) => new NodeCryptoJwsTokenGenerator(configService, "EdDSA"),
            inject: [Environment],
        },
        {
            provide: ML_DSA_44_TOKEN_GENERATOR,
            useFactory: (configService: Environment) => new NodeCryptoJwsTokenGenerator(configService, "ML-DSA-44"),
            inject: [Environment],
        },
        {
            provide: ML_DSA_65_TOKEN_GENERATOR,
            useFactory: (configService: Environment) => new NodeCryptoJwsTokenGenerator(configService, "ML-DSA-65"),
            inject: [Environment],
        },
        {
            provide: ML_DSA_87_TOKEN_GENERATOR,
            useFactory: (configService: Environment) => new NodeCryptoJwsTokenGenerator(configService, "ML-DSA-87"),
            inject: [Environment],
        },
        {
            provide: SIGNING_KEY_PROVIDER,
            useClass: RS256SigningKeyProvider,
        },
        {
            provide: TOKEN_VERIFICATION_SERVICE,
            useClass: TokenVerificationService,
        },
        {
            provide: TOKEN_SIGNING_SERVICE,
            useClass: TokenSigningService,
        },
        TokenVerificationService,
        TokenSigningService,
        TechnicalTokenService,
    ],
    exports: [
        UsersService,
        TenantService,
        RoleService,
        SubscriptionService,
        AppSubscriptionService,
        ClientService,
        RS256_TOKEN_GENERATOR,
        HS256_TOKEN_GENERATOR,
        ES256_TOKEN_GENERATOR,
        PS256_TOKEN_GENERATOR,
        ED25519_TOKEN_GENERATOR,
        EDDSA_TOKEN_GENERATOR,
        ML_DSA_44_TOKEN_GENERATOR,
        ML_DSA_65_TOKEN_GENERATOR,
        ML_DSA_87_TOKEN_GENERATOR,
        SIGNING_KEY_PROVIDER,
        TOKEN_VERIFICATION_SERVICE,
        TOKEN_SIGNING_SERVICE,
        KeyManagementService,
        TechnicalTokenService,
        TypeOrmModule,
    ],
})
export class CoreModule {
}
