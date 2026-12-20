import {Injectable} from "@nestjs/common";
import {createPrivateKey, createPublicKey, KeyObject, sign, verify} from "crypto";
import * as ms from "ms";
import {JwtSignOptions} from "@nestjs/jwt/dist/interfaces/jwt-module-options.interface";
import {JwtVerifyOptions} from "@nestjs/jwt/dist/interfaces";
import {Environment} from "../config/environment.service";
import {TokenService} from "./token-abstraction";

const EDDSA_ALGORITHM = "EdDSA";

function base64UrlEncode(value: string): string {
    return Buffer.from(value, "utf8").toString("base64url");
}

/**
 * Convert a relative JWTs time span (number of seconds or ms string such as
 * "1h") into an absolute NumericDate, mirroring jsonwebtoken's timespan().
 */
function timespan(time: string | number, timestamp: number): number | undefined {
    if (typeof time === "string") {
        const milliseconds = ms(time as ms.StringValue);
        if (typeof milliseconds !== "number" || Number.isNaN(milliseconds)) {
            return undefined;
        }
        return Math.floor(timestamp + milliseconds / 1000);
    }
    if (typeof time === "number" && Number.isInteger(time)) {
        return timestamp + time;
    }
    return undefined;
}

/**
 * Compact JWS signer/verifier for JOSE EdDSA (Ed25519).
 *
 * jsonwebtoken (used by the RS256/ES256 generators) does not implement EdDSA,
 * so this generator implements the same TokenService contract directly with
 * node:crypto. Signature is over the ASCII signing input
 * `base64url(header).base64url(payload)`; Ed25519 signs the message directly
 * (algorithm parameter is null).
 *
 * Verification mirrors jsonwebtoken's security checks: the `alg` allowlist is
 * enforced before signature verification and time-based claims respect
 * ignoreExpiration / ignoreNotBefore / clockTolerance.
 */
@Injectable()
export class EddsaTokenGenerator implements TokenService {
    constructor(private readonly configService: Environment) {
    }

    async sign(payload: any, options: JwtSignOptions): Promise<string> {
        if (payload === null || typeof payload !== "object" || Buffer.isBuffer(payload)) {
            throw new Error("EdDSA JWT payload must be an object");
        }

        // Mirror @nestjs/jwt signAsync: generator defaults merged with per-call
        // options (a per-call option always wins, including explicit undefined).
        const signOptions: JwtSignOptions = {
            algorithm: EDDSA_ALGORITHM as unknown as JwtSignOptions["algorithm"],
            expiresIn: this.configService.get("TOKEN_EXPIRATION_TIME"),
            issuer: this.configService.get("ISSUER"),
            ...options,
        };
        const algorithm = signOptions.algorithm ?? EDDSA_ALGORITHM;
        if (algorithm !== EDDSA_ALGORITHM) {
            throw new Error(`EddsaTokenGenerator cannot sign with algorithm ${algorithm}`);
        }

        const header: Record<string, any> = {
            alg: EDDSA_ALGORITHM,
            typ: "JWT",
            ...(signOptions.keyid !== undefined ? {kid: signOptions.keyid} : {}),
            ...(signOptions.header ?? {}),
        };
        if (header.alg !== EDDSA_ALGORITHM) {
            throw new Error(`EddsaTokenGenerator cannot produce tokens with alg ${header.alg}`);
        }

        const claims: Record<string, any> = {...payload};
        if (claims.exp !== undefined && signOptions.expiresIn !== undefined) {
            throw new Error('Bad "options.expiresIn" option the payload already has an "exp" property.');
        }
        if (claims.nbf !== undefined && signOptions.notBefore !== undefined) {
            throw new Error('Bad "options.notBefore" option the payload already has an "nbf" property.');
        }

        const timestamp = typeof claims.iat === "number" && claims.iat
            ? claims.iat
            : Math.floor(Date.now() / 1000);

        if (signOptions.noTimestamp) {
            delete claims.iat;
        } else {
            claims.iat = timestamp;
        }

        if (signOptions.notBefore !== undefined) {
            const nbf = timespan(signOptions.notBefore as string | number, timestamp);
            if (nbf === undefined) {
                throw new Error(
                    '"notBefore" should be a number of seconds or string representing a timespan eg: "1d", "20h", 60',
                );
            }
            claims.nbf = nbf;
        }

        if (signOptions.expiresIn !== undefined) {
            const exp = timespan(signOptions.expiresIn as string | number, timestamp);
            if (exp === undefined) {
                throw new Error(
                    '"expiresIn" should be a number of seconds or string representing a timespan eg: "1d", "20h", 60',
                );
            }
            claims.exp = exp;
        }

        const claimOptions: Record<string, any> = {
            iss: signOptions.issuer,
            aud: signOptions.audience,
            sub: signOptions.subject,
            jti: signOptions.jwtid,
        };
        for (const [claim, value] of Object.entries(claimOptions)) {
            if (value !== undefined) {
                if (claims[claim] !== undefined) {
                    throw new Error(
                        `Bad "options" option the payload already has an "${claim}" property.`,
                    );
                }
                claims[claim] = value;
            }
        }

        const privateKey = this.toPrivateKey(signOptions.privateKey);
        const signingInput = `${base64UrlEncode(JSON.stringify(header))}.${base64UrlEncode(JSON.stringify(claims))}`;
        const signature = sign(null, Buffer.from(signingInput, "ascii"), privateKey);
        return `${signingInput}.${signature.toString("base64url")}`;
    }

    async verify(token: string, options: JwtVerifyOptions): Promise<any> {
        if (!token) {
            throw new Error("jwt must be provided");
        }
        if (typeof token !== "string") {
            throw new Error("jwt must be a string");
        }
        const parts = token.split(".");
        if (parts.length !== 3) {
            throw new Error("jwt malformed");
        }

        const decoded = this.decodeToken(token);
        if (!decoded) {
            throw new Error("invalid token");
        }
        const {header, payload} = decoded;

        const allowedAlgorithms = (options.algorithms ?? [EDDSA_ALGORITHM]) as string[];
        if (!allowedAlgorithms.includes(EDDSA_ALGORITHM) || header.alg !== EDDSA_ALGORITHM) {
            throw new Error("invalid algorithm");
        }

        if (!parts[2]) {
            throw new Error("jwt signature is required");
        }
        if (!options.publicKey && !options.secret) {
            throw new Error("secret or public key must be provided");
        }

        const publicKey = this.toPublicKey(options.publicKey ?? options.secret);
        let valid = false;
        try {
            valid = verify(
                null,
                Buffer.from(`${parts[0]}.${parts[1]}`, "ascii"),
                publicKey,
                Buffer.from(parts[2], "base64url"),
            );
        } catch {
            valid = false;
        }
        if (!valid) {
            throw new Error("invalid signature");
        }

        const clockTimestamp = options.clockTimestamp || Math.floor(Date.now() / 1000);
        const clockTolerance = options.clockTolerance || 0;

        if (payload.nbf !== undefined && !options.ignoreNotBefore) {
            if (typeof payload.nbf !== "number") {
                throw new Error("invalid nbf value");
            }
            if (payload.nbf > clockTimestamp + clockTolerance) {
                throw new Error("jwt not active");
            }
        }

        if (payload.exp !== undefined && !options.ignoreExpiration) {
            if (typeof payload.exp !== "number") {
                throw new Error("invalid exp value");
            }
            if (clockTimestamp >= payload.exp + clockTolerance) {
                throw new Error("jwt expired");
            }
        }

        if (options.audience) {
            const audiences = Array.isArray(options.audience) ? options.audience : [options.audience];
            const target = Array.isArray(payload.aud) ? payload.aud : [payload.aud];
            const match = target.some((targetAudience: any) =>
                audiences.some((audience: any) =>
                    audience instanceof RegExp
                        ? audience.test(targetAudience)
                        : audience === targetAudience,
                ),
            );
            if (!match) {
                throw new Error(`jwt audience invalid. expected: ${audiences.join(" or ")}`);
            }
        }

        if (options.issuer) {
            const invalidIssuer =
                (typeof options.issuer === "string" && payload.iss !== options.issuer) ||
                (Array.isArray(options.issuer) && options.issuer.indexOf(payload.iss) === -1);
            if (invalidIssuer) {
                throw new Error(`jwt issuer invalid. expected: ${options.issuer}`);
            }
        }

        if (options.subject && payload.sub !== options.subject) {
            throw new Error(`jwt subject invalid. expected: ${options.subject}`);
        }

        if (options.jwtid && payload.jti !== options.jwtid) {
            throw new Error(`jwt jwtid invalid. expected: ${options.jwtid}`);
        }

        if (options.nonce && payload.nonce !== options.nonce) {
            throw new Error(`jwt nonce invalid. expected: ${options.nonce}`);
        }

        if (options.maxAge) {
            if (typeof payload.iat !== "number") {
                throw new Error("iat required when maxAge is specified");
            }
            const maxAgeTimestamp = timespan(options.maxAge, payload.iat);
            if (maxAgeTimestamp === undefined) {
                throw new Error(
                    '"maxAge" should be a number of seconds or string representing a timespan eg: "1d", "20h", 60',
                );
            }
            if (clockTimestamp >= maxAgeTimestamp + clockTolerance) {
                throw new Error("maxAge exceeded");
            }
        }

        if (options.complete === true) {
            return {header, payload, signature: parts[2]};
        }
        return payload;
    }

    decode(token: string): any {
        const decoded = this.decodeToken(token);
        return decoded ? decoded.payload : null;
    }

    decodeComplete(token: string): { header: any; payload: any } {
        return this.decodeToken(token) ?? {header: {}, payload: {}};
    }

    private decodeToken(token: string): { header: any; payload: any } | null {
        if (typeof token !== "string") {
            return null;
        }
        const parts = token.split(".");
        if (parts.length !== 3) {
            return null;
        }
        try {
            const header = JSON.parse(Buffer.from(parts[0], "base64url").toString("utf-8"));
            const payload = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf-8"));
            if (!header || typeof header !== "object") {
                return null;
            }
            return {header, payload};
        } catch {
            return null;
        }
    }

    private toPrivateKey(key: any): KeyObject {
        let keyObject: KeyObject;
        try {
            keyObject = key instanceof KeyObject ? key : createPrivateKey(key);
        } catch {
            throw new Error("EdDSA signing requires a valid Ed25519 private key");
        }
        if (keyObject.asymmetricKeyType !== "ed25519") {
            throw new Error("EdDSA signing requires an Ed25519 private key");
        }
        return keyObject;
    }

    private toPublicKey(key: any): KeyObject {
        let keyObject: KeyObject;
        try {
            keyObject = key instanceof KeyObject ? key : createPublicKey(key);
        } catch {
            throw new Error("secretOrPublicKey is not valid key material");
        }
        if (keyObject.asymmetricKeyType !== "ed25519") {
            throw new Error("secretOrPublicKey must be an Ed25519 public key when using EdDSA");
        }
        return keyObject;
    }
}
