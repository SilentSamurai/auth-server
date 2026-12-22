import {Component} from '@angular/core';

@Component({
    selector: 'admin-layout',
    // The admin module provides its own MessageService (see AdminModule), which the app
    // shell's <p-toast> never sees: admin toasts are shown by this host.
    template: `
        <p-toast position="bottom-right"></p-toast>
        <admin-nav-bar></admin-nav-bar>
        <router-outlet></router-outlet>
    `,
})
export class AdminLayoutComponent {
}
