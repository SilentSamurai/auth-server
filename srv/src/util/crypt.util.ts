import {createHash, generateKeyPairSync, randomBytes, randomInt} from "crypto";
import {generate} from "otp-generator";
import {DEFAULT_SIGNING_ALGORITHM, NODE_CRYPTO_JWS_KEY_TYPES, SigningAlgorithm} from "../core/signing-algorithms";
import {GeneratedSigningKeyPair} from "../core/token-abstraction";

const SPKI_PEM = {type: "spki", format: "pem"} as const;
const PKCS8_PEM = {type: "pkcs8", format: "pem"} as const;

/**
 * generateKeyPairSync for key types newer than the installed @types/node
 * (ML-DSA). The runtime call is the same; only the typing is widened.
 */
const generatePemKeyPairSync = generateKeyPairSync as unknown as (
    type: string,
    options: { publicKeyEncoding: typeof SPKI_PEM; privateKeyEncoding: typeof PKCS8_PEM },
) => { publicKey: string; privateKey: string };

function base64UrlEncode(input: Buffer | string): string {
    let encoded = Buffer.from(input).toString("base64");
    encoded = encoded
        .replace(/\+/g, "-")
        .replace(/\//g, "_")
        .replace(/=+$/, "");
    return encoded;
}

export class CryptUtil {
    /**
     * Generate a signing key pair for the given JOSE algorithm.
     *
     * The returned `algorithm` identifies how the key MUST be used when signing
     * tokens (it is persisted with the key and later checked against the JWT
     * header `alg` to prevent algorithm confusion, RFC 8725 §3.1).
     *
     * Only algorithms registered in SUPPORTED_SIGNING_ALGORITHMS may be used.
     */
    public static generateKeyPair(
        algorithm: SigningAlgorithm = DEFAULT_SIGNING_ALGORITHM,
    ): GeneratedSigningKeyPair {
        switch (algorithm) {
            case "RS256": {
                const pair = generateKeyPairSync("rsa", {
                    modulusLength: 2048,
                    publicKeyEncoding: SPKI_PEM,
                    privateKeyEncoding: PKCS8_PEM,
                });
                return {
                    privateKey: pair.privateKey,
                    publicKey: pair.publicKey,
                    algorithm,
                };
            }
            case "ES256": {
                const pair = generateKeyPairSync("ec", {
                    namedCurve: "P-256",
                    publicKeyEncoding: SPKI_PEM,
                    privateKeyEncoding: PKCS8_PEM,
                });
                return {
                    privateKey: pair.privateKey,
                    publicKey: pair.publicKey,
                    algorithm,
                };
            }
            case "Ed25519":
            case "EdDSA": {
                const pair = generateKeyPairSync("ed25519", {
                    publicKeyEncoding: SPKI_PEM,
                    privateKeyEncoding: PKCS8_PEM,
                });
                return {
                    privateKey: pair.privateKey,
                    publicKey: pair.publicKey,
                    algorithm,
                };
            }
            case "ML-DSA-44":
            case "ML-DSA-65":
            case "ML-DSA-87": {
                // FIPS 204 key pair (Node 24 with OpenSSL 3.5). SPKI/PKCS8 PEM
                // like the other algorithms; the JWKS publishes it as an RFC 9964
                // AKP key.
                const pair = generatePemKeyPairSync(NODE_CRYPTO_JWS_KEY_TYPES[algorithm], {
                    publicKeyEncoding: SPKI_PEM,
                    privateKeyEncoding: PKCS8_PEM,
                });
                return {
                    privateKey: pair.privateKey,
                    publicKey: pair.publicKey,
                    algorithm,
                };
            }
            default:
                throw new Error(`Unsupported signing algorithm: ${algorithm}`);
        }
    }

    public static generateECKeyPair() {
        return generateKeyPairSync("ec", {
            namedCurve: "P-256",
            publicKeyEncoding: SPKI_PEM,
            privateKeyEncoding: PKCS8_PEM,
        });
    }

    public static generateCodeVerifier(length: number = 64): string {
        const verifier = randomBytes(length);
        return base64UrlEncode(verifier).substring(0, length);
    }

    public static generateCodeChallenge(
        verifier: string,
        method: string,
    ): string {
        if (method === "S256") {
            // commenting as cannot use in http context only https allowed.
            const hash = createHash("sha256").update(verifier).digest();
            return base64UrlEncode(hash).replace(/=+$/, "");
        }
        return verifier;
    }

    /**
     * Generate an authorization code with 256 bits of entropy, per the
     * RFC 6749 §10.10 requirement that codes not be guessable.
     */
    public static generateAuthorizationCode(): string {
        return base64UrlEncode(randomBytes(32));
    }

    public static generateRandomString(length: number): string {
        const characters =
            "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
        let randomString = "";
        for (let i = 0; i < length; i++) {
            randomString += characters.charAt(randomInt(characters.length));
        }
        return randomString;
    }

    public static generateOTP(length: number): string {
        return generate(length, {
            digits: true,
            lowerCaseAlphabets: false,
            upperCaseAlphabets: false,
            specialChars: false,
        });
    }


}
