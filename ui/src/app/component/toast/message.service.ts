import {Injectable} from '@angular/core';
import {Subject} from 'rxjs';

export interface Message {
    severity: 'success' | 'info' | 'warn' | 'error';
    summary: string;
    detail?: string;
    /** How long the toast stays, in milliseconds */
    life?: number;
}

/**
 * Shows toasts. A message appears in the <app-toast> that was given the same instance of this service:
 * the app shell's for the root instance, the admin layout's for the admin module's own.
 */
@Injectable()
export class MessageService {
    private readonly messages = new Subject<Message>();

    readonly messages$ = this.messages.asObservable();

    add(message: Message) {
        this.messages.next(message);
    }
}
