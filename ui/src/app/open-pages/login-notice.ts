import {ParamMap} from '@angular/router';

/** Why the user is on the login page, when they didn't just open it. */
export interface LoginNotice {
    tone: 'success' | 'warning';
    title: string;
    text: string;
}

const NOTICES: Record<string, LoginNotice> = {
    'session-expired': {
        tone: 'warning',
        title: 'Your session has expired',
        text: 'Log in again to go on where you were.',
    },
    'password-changed': {
        tone: 'success',
        title: 'Your password has been changed',
        text: 'Log in with your new password.',
    },
    'account-ready': {
        tone: 'success',
        title: 'Your account is ready',
        text: 'Log in with your email address and the password you just chose.',
    },
    'registered': {
        tone: 'success',
        title: 'Your organization is registered',
        text: 'We have sent you an email. Open the link in it to confirm your address, then log in here.',
    },
    'verified': {
        tone: 'success',
        title: 'Email Verified',
        text: 'Your email address is confirmed. You can log in now.',
    },
    'verification-expired': {
        tone: 'warning',
        title: 'Verification Failed',
        text: 'This link has expired. Choose “Forgot Password” below: setting a new password also confirms your email address.',
    },
    'verification-failed': {
        tone: 'warning',
        title: 'Verification Failed',
        text: 'This link is not valid. Open the complete link from the latest email, or choose “Forgot Password” below: '
            + 'setting a new password also confirms your email address.',
    },
    'email-changed': {
        tone: 'success',
        title: 'Your email address has been changed',
        text: 'Log in with your new address.',
    },
    'email-not-changed': {
        tone: 'warning',
        title: 'This link can’t be used any more',
        text: 'It has expired or was used before. If your address was changed already, log in with the new one. '
            + 'Otherwise log in with the old one and ask for the change again.',
    },
    'interrupted': {
        tone: 'warning',
        title: 'Sign-in interrupted',
        text: 'The last sign-in was not completed. Please log in again.',
    },
};

/**
 * The notice the address asks for. Only which one comes from there, never its text: anyone can
 * make a link to this page.
 */
export function loginNotice(params: ParamMap): LoginNotice | null {
    return NOTICES[noticeName(params)] ?? null;
}

function noticeName(params: ParamMap): string {
    // The first two are redirects of the server, from the links in its emails
    if (params.has('verified')) {
        return params.get('verified') === 'true' ? 'verified'
            : params.get('reason') === 'expired' ? 'verification-expired'
                : 'verification-failed';
    }
    if (params.has('emailChanged')) {
        return params.get('emailChanged') === 'true' ? 'email-changed' : 'email-not-changed';
    }
    if (params.has('error')) {
        return 'interrupted';
    }
    return params.get('notice') ?? '';
}
