import {Component, Input, OnInit, ChangeDetectionStrategy} from '@angular/core';

@Component({
    selector: 'app-attribute',
    template: `
        <div class="row mb-2 py-md-1">
            <span class="col-4 col-md-4 label-muted fw-semibold text-md-end attribute-label"
            >{{ label }}:</span
            >
            <span class="col-8 col-md-8 fw-semibold text-break {{ valueClass }}">
                <ng-content></ng-content>
            </span>
        </div>
    `,
    styles: [
        `
            /* One column of labels and one of values, like the lines of a list */
            @media (max-width: 767.98px) {
                .attribute-label {
                    padding-right: 0;
                    font-size: 0.875rem;
                    line-height: 1.5rem;
                }
            }
        `,
    ],
    changeDetection: ChangeDetectionStrategy.Eager,
    standalone: false
})
export class AttributeComponent implements OnInit {
    @Input() label: string = '';
    @Input() value: string = '';
    @Input() valueClass: string = '';

    constructor() {
    }

    async ngOnInit(): Promise<void> {
    }
}
