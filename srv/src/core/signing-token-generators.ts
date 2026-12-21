import {Environment} from "../config/environment.service";
import {SigningTokenGenerators, TokenService} from "./token-abstraction";
import {NodeCryptoJwsTokenGenerator} from "./node-crypto-jws-token-generator.service";

/**
 * Map every registered signing algorithm to the generator that signs and
 * verifies it:
 * - RS256 / ES256: the jsonwebtoken-backed generators
 * - EdDSA / ML-DSA-44 / ML-DSA-65 / ML-DSA-87: node:crypto compact JWS, one
 *   NodeCryptoJwsTokenGenerator per algorithm (jsonwebtoken supports neither)
 */
export function createSigningTokenGenerators(
    rs256TokenGenerator: TokenService,
    es256TokenGenerator: TokenService,
    configService: Environment,
): SigningTokenGenerators {
    return Object.freeze({
        "RS256": rs256TokenGenerator,
        "ES256": es256TokenGenerator,
        "EdDSA": new NodeCryptoJwsTokenGenerator(configService, "EdDSA"),
        "ML-DSA-44": new NodeCryptoJwsTokenGenerator(configService, "ML-DSA-44"),
        "ML-DSA-65": new NodeCryptoJwsTokenGenerator(configService, "ML-DSA-65"),
        "ML-DSA-87": new NodeCryptoJwsTokenGenerator(configService, "ML-DSA-87"),
    });
}
