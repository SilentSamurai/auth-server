/** What the super admin is asked before an app is deleted: its subscriptions are deleted with it. */
export function deleteAppQuestion(app: string, subscriberDomains: string[]): string {
    const question = `Are you sure you want to delete the app ${app}?`;
    return subscriberDomains.length > 0
        ? `${question} These tenants still subscribe to it and lose access: ${subscriberDomains.join(', ')}`
        : question;
}
