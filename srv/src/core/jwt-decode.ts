import {JwtService} from "@nestjs/jwt";

/**
 * Decode a JWT without checking its signature.
 *
 * Reading the header or claims of a compact JWS does not depend on how it was
 * signed, so code that only decodes uses these helpers instead of injecting a
 * signing algorithm's generator. Behaviour is that of JwtService.decode
 * (jsonwebtoken), which the RS256 generator used before.
 *
 * Never trust the result before the token has been verified
 * (TokenVerificationService).
 */
const decoder = new JwtService();

/** The payload, or null when the token is not a decodable JWS. */
export function decodeJwtPayload(token: string): any {
    return decoder.decode(token, {json: true});
}

/** Header and payload; both empty objects when the token is not a decodable JWS. */
export function decodeJwtComplete(token: string): { header: any; payload: any } {
    const decoded = decoder.decode(token, {complete: true}) as { header: any; payload: any } | null;
    return decoded ?? {header: {}, payload: {}};
}
