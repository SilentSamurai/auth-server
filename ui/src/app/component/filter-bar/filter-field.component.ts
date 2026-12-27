import {Component, Input, OnInit, ChangeDetectionStrategy} from '@angular/core';
import {Operator, Operators} from '../model/Operator';
import {NgbModal} from '@ng-bootstrap/ng-bootstrap';
import {FilterValueHelpComponent} from './filter-value-help.component';
import {Filter} from '../model/Filters';

export class Condition {
    operator: Operator;
    value: string;

    constructor(operator: Operator = Operators.CONTAINS, value: string = '') {
        this.operator = operator;
        this.value = value;
    }
}

export class InternalFilter {
    name!: string;
    label!: string;
    conditions: Condition[] = [new Condition()];

    constructor(name: string, label: string) {
        this.name = name;
        this.label = label;
    }

    clear() {
        this.conditions = [new Condition()];
    }
}

@Component({
    selector: 'app-filter-field',
    template: `
        <div class="filter-field">
            <label class="d-block text-truncate text-muted" for="FILTER_FIELD_{{ internalFilter.name }}">
                <strong>{{ internalFilter.label }}:</strong>
            </label>
            <div class="">
                <div class="input-group-sm input-group">
                    @if (internalFilter.conditions.length <= 1) {
                        <input
                            class="form-control form-control-sm"
                            id="FILTER_FIELD_{{ internalFilter.name }}"
                            [attr.aria-label]="internalFilter.label"
                            [(ngModel)]="internalFilter.conditions[0].value"
                            type="text"
                        />
                    }
                    @if (internalFilter.conditions.length > 1) {
                        <div
                            class="form-control form-control-sm d-flex align-items-center gap-1"
                            style="cursor: pointer; height: calc(1.5em + 0.5rem + 2px); padding: 0.15rem 0.35rem; overflow-x: auto; overflow-y: hidden; flex-wrap: nowrap;"
                            (click)="openValueHelp()"
                        >
                            @for (c of internalFilter.conditions; track c; let i = $index) {
                                <span class="filter-chip">
                                    {{ c.operator.symbol }} {{ c.value }}
                                    <button
                                        type="button"
                                        class="filter-chip-remove"
                                        [attr.aria-label]="'Remove ' + c.operator.symbol + ' ' + c.value"
                                        (click)="$event.stopPropagation(); removeCondition(i)"
                                    >
                                        <i class="fa fa-times-circle" aria-hidden="true"></i>
                                    </button>
                                </span>
                            }
                        </div>
                    }
                    <button
                        (click)="openValueHelp()"
                        class="input-group-text btn btn-outline-secondary"
                        type="button"
                        [attr.aria-label]="'Define conditions for ' + internalFilter.label"
                    >
                        <i class="fa fa-clone"></i>
                    </button>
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

            .filter-chip {
                display: inline-flex;
                align-items: center;
                font-size: 0.75rem;
                line-height: 1.2;
                white-space: nowrap;
                background-color: var(--bs-primary);
                color: #fff;
                padding: 0.1rem 0.4rem;
                border-radius: 4px;
            }

            .filter-chip-remove {
                margin-left: 0.5rem;
                padding: 0;
                border: 0;
                background: none;
                color: inherit;
            }

            .form-control {
                background-color: var(--bs-body-bg);
                color: var(--bs-body-color);
                border-color: var(--bs-border-color);
                transition: background-color 0.3s ease,
                color 0.3s ease,
                border-color 0.3s ease;
            }

            .form-control:focus {
                background-color: var(--bs-body-bg);
                color: var(--bs-body-color);
                border-color: var(--bs-primary);
                box-shadow: 0 0 0 0.25rem rgba(var(--bs-primary-rgb), 0.25);
            }

            .btn-outline-secondary {
                color: var(--bs-secondary-color);
                border-color: var(--bs-border-color);
                background-color: var(--bs-body-bg);
                transition: color 0.3s ease,
                border-color 0.3s ease,
                background-color 0.3s ease;
            }

            .btn-outline-secondary:hover {
                color: var(--bs-body-color);
                background-color: var(--bs-secondary-bg);
                border-color: var(--bs-secondary-border);
            }

            .text-muted {
                color: var(--bs-secondary-color) !important;
            }

            [data-bs-theme='dark'] .form-control {
                background-color: var(--bs-dark);
                color: var(--bs-body-color);
                border-color: var(--bs-border-color);
            }

            [data-bs-theme='dark'] .btn-outline-secondary {
                color: var(--bs-secondary-color);
                border-color: var(--bs-border-color);
                background-color: var(--bs-dark);
            }
        `,
    ],
    changeDetection: ChangeDetectionStrategy.Eager,
    standalone: false
})
export class FilterFieldComponent implements OnInit {
    readonly Operators = Operators;

    @Input() label!: string;
    @Input() name!: string;

    internalFilter!: InternalFilter;

    constructor(private modalService: NgbModal) {
    }

    async ngOnInit(): Promise<void> {
        this.internalFilter = new InternalFilter(this.name, this.label);
    }

    async openValueHelp() {
        const modalRef = this.modalService.open(FilterValueHelpComponent, {
            size: 'lg',
            backdrop: true,
        });
        let modalInstance =
            modalRef.componentInstance as FilterValueHelpComponent;
        modalInstance.internalFilter = this.internalFilter;
        // Escape rejects: the dialog changes the filter only on Done
        await modalRef.result.catch(() => null);
    }

    removeCondition(index: number) {
        if (this.internalFilter.conditions.length > 1) {
            this.internalFilter.conditions.splice(index, 1);
        }
    }

    getFilters(): Filter[] {
        return this.internalFilter.conditions
            .filter(condition => condition.value.trim() !== '')
            .map(({operator, value}) =>
                new Filter(
                    this.internalFilter.name,
                    this.internalFilter.label,
                    value.trim(),
                    // * stands for any text, which only "matches" understands
                    operator === Operators.CONTAINS && value.includes('*') ? Operators.MATCHES : operator,
                ),
            );
    }
}
