import {Component, Input, ChangeDetectionStrategy} from '@angular/core';

/** Shown by a detail page instead of a record that can't be shown */
@Component({
    selector: 'admin-load-error',
    template: `
        <div class="container py-5 text-center" id="LOAD_ERROR" role="alert">
            <h1 class="h4">{{ message }}</h1>
            <a [routerLink]="listLink">{{ listLabel }}</a>
        </div>
    `,
    changeDetection: ChangeDetectionStrategy.Eager,
    standalone: false
})
export class AdminLoadErrorComponent {
    @Input({required: true}) message: string = '';
    @Input({required: true}) listLink: string = '';
    @Input({required: true}) listLabel: string = '';
}
