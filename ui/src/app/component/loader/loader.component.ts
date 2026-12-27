import {booleanAttribute, Component, Input, ChangeDetectionStrategy} from '@angular/core';

@Component({
    selector: 'app-loader',
    template: `
        @if (loading) {
            <div class="align-middle text-center" style="padding-top:25%">
                <div class="spinner-border m-5" role="status">
                    <span class="visually-hidden">Loading...</span>
                </div>
            </div>
        }
        @if (!loading) {
            <div>
                <ng-content></ng-content>
            </div>
        }
    `,
    styles: [`

    `],
    changeDetection: ChangeDetectionStrategy.Eager,
    standalone: false
})
export class LoaderComponent {
    @Input({transform: booleanAttribute}) loading: boolean = false;
}
