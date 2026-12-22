import {Inject, Injectable, Logger, NotFoundException} from "@nestjs/common";
import {TOKEN_SIGNING_SERVICE, TokenSigner} from "../core/token-abstraction";
import {Environment} from "../config/environment.service";
import {User} from "../entity/user.entity";
import {createHash, randomUUID} from "crypto";
import {ClaimsResolverService} from "./claims-resolver.service";
import {idTokenAtHashAlgorithm, SigningAlgorithm} from "../core/signing-algorithms";
import {tenantIssuer} from "../core/tenant-issuer";
import {OAuthException} from "../exceptions/oauth-exception";

export interface GenerateIdTokenParams {
    user: Pick<User, "id" | "email" | "name" | "verified">;
    tenantId: string;
    /** Domain of that tenant: the ID token's `iss` is this tenant's issuer */
    tenantDomain: string;
    clientId: string;
    /** The audience client's id_token_signed_response_alg (OIDC Registration 1.0 §2) */
    signingAlgorithm: SigningAlgorithm;
    grantedScopes: string[];
    accessToken: string;
    nonce?: string;
    authTime?: number;
    sessionId?: string;
    amr?: string[];
    acr?: string;
}

@Injectable()
export class IdTokenService {
    private readonly logger = new Logger(IdTokenService.name);

    constructor(
        @Inject(TOKEN_SIGNING_SERVICE)
        private readonly tokenSigningService: TokenSigner,
        private readonly configService: Environment,
        private readonly claimsResolverService: ClaimsResolverService,
    ) {
    }

    /**
     * at_hash (OIDC Core 1.0 §3.1.3.6): base64url of the left-most half of the
     * access token hashed with the hash of the ID token's `alg`
     * (idTokenAtHashAlgorithm). Undefined for an `alg` with no defined hash
     * (ML-DSA): the claim is OPTIONAL for ID tokens from the token endpoint.
     */
    static computeAtHash(accessToken: string, algorithm: SigningAlgorithm): string | undefined {
        const hashAlgorithm = idTokenAtHashAlgorithm(algorithm);
        if (hashAlgorithm === null) {
            return undefined;
        }
        const hash = createHash(hashAlgorithm).update(accessToken, 'ascii').digest();
        const leftHalf = hash.subarray(0, hash.length / 2);
        return leftHalf.toString('base64url');
    }

    async generateIdToken(params: GenerateIdTokenParams): Promise<string | undefined> {
        const {user, tenantId, tenantDomain, clientId, grantedScopes} = params;

        // Return undefined if openid scope is not granted
        if (!grantedScopes.includes("openid")) {
            return undefined;
        }

        const expirationSeconds = parseInt(
            this.configService.get("ID_TOKEN_EXPIRATION_TIME_IN_SECONDS", "3600"),
            10,
        ) || 3600;

        const iat = Math.floor(Date.now() / 1000);

        const claims: Record<string, any> = {
            sub: user.id,
            aud: [clientId],
            azp: clientId,
            iat,
            auth_time: params.authTime ?? Math.floor(Date.now() / 1000),
            sid: params.sessionId ?? randomUUID(),
            amr: params.amr ?? ["pwd"],
        };

        // Conditionally add acr only when provided
        if (params.acr !== undefined) {
            claims.acr = params.acr;
        }

        // Conditionally add nonce only when provided
        if (params.nonce !== undefined) {
            claims.nonce = params.nonce;
        }

        // Compute at_hash from the access token with the hash of the ID token's alg
        const atHash = IdTokenService.computeAtHash(params.accessToken, params.signingAlgorithm);
        if (atHash !== undefined) {
            claims.at_hash = atHash;
        }

        // Resolve identity claims via centralized scope-to-claims mapping
        const identityClaims = this.claimsResolverService.resolveClaims(grantedScopes, user);
        const {sub: _sub, ...additionalClaims} = identityClaims;
        Object.assign(claims, additionalClaims);

        try {
            return await this.tokenSigningService.signIdTokenForTenant(tenantId, params.signingAlgorithm, claims, {
                issuer: tenantIssuer(this.configService.get("ISSUER"), tenantDomain),
                expiresIn: expirationSeconds,
            });
        } catch (error) {
            if (error instanceof NotFoundException) {
                // Client registration and key rotation both prevent this; if the
                // tenant still has no current key of the client's algorithm, fail
                // rather than sign with an algorithm the client did not register.
                this.logger.error(
                    `Cannot sign ID token for client ${clientId}: tenant ${tenantId} has no current ` +
                    `${params.signingAlgorithm} key (id_token_signed_response_alg)`,
                );
                throw OAuthException.serverError();
            }
            throw error;
        }
    }
}