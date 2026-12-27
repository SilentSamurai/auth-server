import {Component, Input, OnInit, ChangeDetectionStrategy} from '@angular/core';
import {Operators} from '../model/Operator';
import {Filter} from '../model/Filters';

export interface FilterSelectOption {
    label: string;
    value: string;
}

@Component({
    selector: 'app-filter-select-field',
    template: `
        <div class="filter-field">
            <label class="d-block text-truncate text-muted" for="FILTER_FIELD_{{ name }}">
                <strong>{{ label }}:</strong>
            </label>
            <div class="">
                <div class="input-group-sm input-group">
                    <select
                        class="form-select form-select-sm"
                        id="FILTER_FIELD_{{ name }}"
                        [(ngModel)]="selectedValue"
                    >
                        @for (opt of options; track opt) {
                            <option [value]="opt.value">{{ opt.label }}</option>
                        }
                    </select>
                </div>
            </div>
        </div>
    `,
    styles: [
        `
            .filter-field {
                width: 300px;
            }

            @media (max-width: 767.98px) {
                .filter-field {
                    width: 100%;
                }
            }

            .form-select {
                background-color: var(--bs-body-bg);
                color: var(--bs-body-color);
                border-color: var(--bs-border-color);
                transition: background-color 0.3s ease,
                color 0.3s ease,
                border-color 0.3s ease;
            }

            .form-select:focus {
                background-color: var(--bs-body-bg);
                color: var(--bs-body-color);
                border-color: var(--bs-primary);
                box-shadow: 0 0 0 0.25rem rgba(var(--bs-primary-rgb), 0.25);
            }

            .text-muted {
                color: var(--bs-secondary-color) !important;
            }

            [data-bs-theme='dark'] .form-select {
                background-color: var(--bs-dark);
                color: var(--bs-body-color);
                border-color: var(--bs-border-color);
            }
        `,
    ],
    changeDetection: ChangeDetectionStrategy.Eager,
    standalone: false
})
export class FilterSelectFieldComponent implements OnInit {
    @Input() label!: string;
    @Input() name!: string;
    @Input() options: FilterSelectOption[] = [];

    selectedValue = '';

    ngOnInit(): void {
        if (this.options.length > 0) {
            this.selectedValue = this.options[0].value;
        }
    }

    getFilters(): Filter[] {
        if (!this.selectedValue) return [];
        return [
            new Filter(
                this.name,
                this.label,
                this.selectedValue,
                Operators.EQ,
            ),
        ];
    }
}
