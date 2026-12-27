/**
 * Moves to the first field that keeps a form from being sent: in a long dialog it is off the screen when the button at
 * the end is clicked
 */
export function focusFirstInvalid(form: HTMLElement) {
    form.querySelector<HTMLElement>('.ng-invalid')?.focus();
}
