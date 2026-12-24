/** Makes text safe to put into HTML, also inside quotes. */
export function escapeHtml(text: string): string {
    return text.replace(/[&<>"']/g, (character) => `&#${character.charCodeAt(0)};`);
}

/**
 * Makes text that someone else chose safe to put into an email. Mail programs turn everything that looks like a web
 * address into a link. An invisible character after each dot and colon prevents that.
 */
export function escapeForMail(text: string): string {
    return escapeHtml(text).replace(/[.:]/g, '$&&#8203;');
}
