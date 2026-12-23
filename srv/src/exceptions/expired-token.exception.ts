import {UnauthorizedException} from "@nestjs/common";

/** A token from an email that was genuine but is past its lifetime. */
export class ExpiredTokenException extends UnauthorizedException {
    constructor() {
        super("Token expired");
    }
}
