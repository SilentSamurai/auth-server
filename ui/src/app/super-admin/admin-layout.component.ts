import {Component, ChangeDetectionStrategy} from '@angular/core';

@Component({
    selector: 'admin-layout',
    // The admin module provides its own MessageService (see AdminModule), which the app
    // shell's <app-toast> never sees: admin toasts are shown by this host.
    template: `
        <app-toast></app-toast>
        <admin-nav-bar></admin-nav-bar>
        <router-outlet></router-outlet>
    `,
    changeDetection: ChangeDetectionStrategy.Eager,
    standalone: false
})
export class AdminLayoutComponent {
}
