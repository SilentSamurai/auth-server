/**
 * The server's rule for a new password: PASSWORD_REGEXP in srv/src/dto/validation-common.ts.
 * The server checks it in any case; the forms show it and check it first.
 */
export const PASSWORD_PATTERN = /^[a-zA-Z]+(.){7,20}$/;
export const PASSWORD_RULE = '8 to 20 characters, starting with a letter';
