import {Component, EventEmitter, Input, Output, ChangeDetectionStrategy} from '@angular/core';

@Component({
    selector: 'app-button-link',
    template: `
        @if (isDisabled) {
            <span
                class="disabled"
                (click)="_haltDisabledEvents($event)"
            >
                <ng-container *ngTemplateOutlet="content"></ng-container>
            </span>
        }
        @if (!isDisabled) {
            <button class="btn-link">
                <ng-container *ngTemplateOutlet="content"></ng-container>
            </button>
        }

        <ng-template #content>
            <ng-content></ng-content>
        </ng-template>
    `,
    styles: ['.disabled { color: gray; }'],
    changeDetection: ChangeDetectionStrategy.Eager,
    standalone: false
})
export class ButtonLinkComponent {
    @Input() disabled: any = null;

    @Output() click: EventEmitter<any> = new EventEmitter();

    get isDisabled(): boolean {
        return this.disabled != null;
    }

    _haltDisabledEvents(event: Event) {
        // A disabled button shouldn't apply any actions
        if (this.isDisabled) {
            event.preventDefault();
            event.stopImmediatePropagation();
        }
    }
}
