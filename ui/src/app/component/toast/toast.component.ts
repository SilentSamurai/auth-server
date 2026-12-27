import {Component, OnDestroy, OnInit, ChangeDetectionStrategy} from '@angular/core';
import {Subscription} from 'rxjs';
import {Message, MessageService} from './message.service';

const DEFAULT_LIFE_MS = 3000;

const ICONS: Record<Message['severity'], string> = {
    success: 'fa-check',
    info: 'fa-info-circle',
    warn: 'fa-exclamation-triangle',
    error: 'fa-times-circle-o',
};

interface Toast {
    message: Message;
    icon: string;
    timer?: ReturnType<typeof setTimeout>;
}

/** Where the toasts of a MessageService appear, as a stack in the corner of the window (see styles.scss) */
@Component({
    selector: 'app-toast',
    template: `
        @for (toast of toasts; track toast) {
            <div class="app-toast-item">
                <div
                    class="app-toast-message app-toast-{{ toast.message.severity }}"
                    role="alert"
                    aria-live="assertive"
                    aria-atomic="true"
                    (mouseenter)="hold(toast)"
                    (mouseleave)="expire(toast)"
                >
                    <i class="app-toast-icon fa {{ toast.icon }}" aria-hidden="true"></i>
                    <div class="app-toast-text">
                        <div class="app-toast-summary">{{ toast.message.summary }}</div>
                        <div class="app-toast-detail">{{ toast.message.detail }}</div>
                    </div>
                    <button type="button" class="app-toast-close btn-close" aria-label="Close" (click)="close(toast)"></button>
                </div>
            </div>
        }
    `,
    changeDetection: ChangeDetectionStrategy.Eager,
    standalone: false
})
export class ToastComponent implements OnInit, OnDestroy {
    toasts: Toast[] = [];

    private subscription?: Subscription;

    constructor(private messageService: MessageService) {
    }

    ngOnInit() {
        this.subscription = this.messageService.messages$.subscribe((message) => {
            const toast: Toast = {message, icon: ICONS[message.severity]};
            this.toasts.push(toast);
            this.expire(toast);
        });
    }

    ngOnDestroy() {
        this.subscription?.unsubscribe();
        this.toasts.forEach((toast) => this.hold(toast));
    }

    /** Starts the time after which the toast goes away by itself */
    expire(toast: Toast) {
        this.hold(toast);
        toast.timer = setTimeout(() => this.close(toast), toast.message.life ?? DEFAULT_LIFE_MS);
    }

    /** Keeps the toast while the pointer is on it */
    hold(toast: Toast) {
        clearTimeout(toast.timer);
    }

    close(toast: Toast) {
        this.hold(toast);
        this.toasts = this.toasts.filter((other) => other !== toast);
    }
}
