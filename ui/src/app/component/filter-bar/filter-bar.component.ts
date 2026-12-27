import {
  booleanAttribute,
  Component,
  ContentChildren,
  EventEmitter,
  HostBinding,
  Input,
  OnInit,
  Output,
  QueryList,
  ViewChildren,
  ChangeDetectionStrategy
} from '@angular/core';
import {Operators} from '../model/Operator';
import {FilterFieldComponent} from './filter-field.component';
import {FilterSelectFieldComponent, FilterSelectOption} from './filter-select-field.component';
import {Filter} from '../model/Filters';

@Component({
    selector: 'app-fb-col',
    template: '', // No template needed, acts as a data provider
    styles: [],
    changeDetection: ChangeDetectionStrategy.Eager,
    standalone: false
})
export class FilterBarColumnComponent implements OnInit {
    @Input() label: string = '';
    @Input() name: string = '';
    @Input() type: 'text' | 'select' = 'text';
    @Input() options: FilterSelectOption[] = [];

    constructor() {
    }

    ngOnInit(): void {
    }
}

@Component({
    selector: 'app-fb',
    template: `
        <div class="row">
            <div class="col-md col-sm-12 my-2" [class.closed]="!visibility">
                <div class="row row-cols-auto" [class.d-none]="!visibility" (keydown.enter)="onEnter($event)">
                    <!-- Render a filter field for each projected column -->
                    @for (column of columns; track column) {
                        <div class="col-12 col-md-auto">
                            @if (column.type === 'text') {
                                <app-filter-field
                                    [name]="column.name"
                                    [label]="column.label"
                                >
                                </app-filter-field>
                            }
                            @if (column.type === 'select') {
                                <app-filter-select-field
                                    [name]="column.name"
                                    [label]="column.label"
                                    [options]="column.options"
                                >
                                </app-filter-select-field>
                            }
                        </div>
                    }
                </div>
            </div>
            <div class="col-md-auto col-sm-12 my-2">
                <div class="d-flex justify-content-end align-items-center">
                    <!-- Go Button: Triggers filtering -->
                    @if (visibility) {
                        <button
                            type="button"
                            (click)="onGo()"
                            [id]="goButtonId"
                            class="btn btn-primary btn-block btn-sm me-2"
                        >
                            Go
                        </button>
                    }
                    <!-- Clear Button: Resets all filters -->
                    @if (visibility) {
                        <button
                            type="button"
                            (click)="onClear()"
                            class="btn btn-outline-secondary btn-block btn-sm me-2"
                        >
                            Clear
                        </button>
                    }
                    <!-- Visibility Toggle Button -->
                    <button
                        type="button"
                        (click)="toggleVisibility()"
                        class="btn btn-sm px-3"
                                        [attr.aria-label]="
                                                (visibility ? 'Hide Filters' : 'Show Filters') + activeCountLabel
                                        "
                                        title="{{
                                                visibility ? 'Hide Filters' : 'Show Filters'
                                        }}"
                    >
                        <i
                                                class=" fa {{
                                                        visibility ? 'fa-eye-slash' : 'fa-filter'
                                                }}"
                        ></i>
                        <span class="d-md-none ms-2">{{ visibility ? 'Hide' : 'Filters' }}{{ activeCountLabel }}</span>
                    </button>
                </div>
            </div>
        </div>
    `,
    styles: [
        // Styles remain the same as they are functional and theme-aware
        `
            /* On a desktop its empty space keeps the button at the right */
            @media (max-width: 767.98px) {
                .closed {
                    display: none;
                }
            }

            .btn {
                transition: background-color 0.3s ease,
                color 0.3s ease,
                border-color 0.3s ease;
            }

            .btn-primary {
                background-color: var(--bs-primary);
                border-color: var(--bs-primary);
            }

            .btn-primary:hover {
                background-color: var(--bs-primary-dark);
                border-color: var(--bs-primary-dark);
            }

            .btn:not(.btn-primary) {
                color: var(--bs-body-color);
                background-color: var(--bs-body-bg);
                border-color: var(--bs-border-color);
            }

            .btn:not(.btn-primary):hover {
                background-color: var(--bs-secondary-bg);
                color: var(--bs-body-color);
            }

            [data-bs-theme='dark'] .btn:not(.btn-primary) {
                background-color: var(--bs-dark);
                color: var(--bs-body-color);
                border-color: var(--bs-border-color);
            }

            [data-bs-theme='dark'] .btn:not(.btn-primary):hover {
                background-color: var(--bs-secondary-bg);
            }
        `,
    ],
    changeDetection: ChangeDetectionStrategy.Eager,
    standalone: false
})
export class FilterBarComponent implements OnInit {
    // Make Operators enum available in the template if needed by FilterFieldComponent implicitly
    Operators = Operators;

    /** Optional identifier for the filter bar, used for generating unique element IDs. */
    @Input() name: string = 'default';

    /** Controls the visibility of the filter fields and Go button. */
    @Input() visibility: boolean = true;

    /**
     * On a phone the fields start behind the Filters button and go back there after 'Go', so the
     * list is on the first screen. False where a search is the first step, such as in a picker.
     */
    @Input({transform: booleanAttribute}) closedOnPhone: boolean = true;

    /** Emits an array of active filters when the 'Go' button is clicked. */
    @Output() onFilter = new EventEmitter<Filter[]>();

    // Query projected FilterBarColumnComponent instances
    @ContentChildren(FilterBarColumnComponent)
    columns!: QueryList<FilterBarColumnComponent>;

    // Query rendered FilterFieldComponent instances
    @ViewChildren(FilterFieldComponent)
    filterFields!: QueryList<FilterFieldComponent>;

    // Query rendered FilterSelectFieldComponent instances
    @ViewChildren(FilterSelectFieldComponent)
    filterSelectFields!: QueryList<FilterSelectFieldComponent>;

    goButtonId: string = '';

    /** How many filters the list has now; the button shows it on a phone, where the fields are closed */
    activeCount = 0;

    constructor() {
    }

    ngOnInit(): void {
        this.goButtonId = `${this.name}_FILTER_BAR_GO_BTN`;
        this.closeOnPhone();
    }

    /** Takes the whole width while its fields are shown, see styles.scss */
    @HostBinding('class.open')
    get isOpen(): boolean {
        return this.visibility;
    }

    get activeCountLabel(): string {
        return this.activeCount > 0 ? ` (${this.activeCount})` : '';
    }

    private closeOnPhone(): void {
        if (this.closedOnPhone && window.matchMedia('(max-width: 767.98px)').matches) {
            this.visibility = false;
        }
    }

    getFilters(): Filter[] {
        const textFilters = this.filterFields
            ? this.filterFields.toArray().flatMap(
                (ff: FilterFieldComponent) =>
                    ff.getFilters ? ff.getFilters() : [],
            )
            : [];
        const selectFilters = this.filterSelectFields
            ? this.filterSelectFields.toArray().flatMap(
                (ff: FilterSelectFieldComponent) =>
                    ff.getFilters ? ff.getFilters() : [],
            )
            : [];
        return [...textFilters, ...selectFilters];
    }

    toggleVisibility(): void {
        this.visibility = !this.visibility;
    }

    /** Enter in a field runs the filter; on the buttons next to it, it only presses them */
    onEnter(event: Event): void {
        if (event.target instanceof HTMLInputElement || event.target instanceof HTMLSelectElement) {
            event.preventDefault();
            this.onGo();
        }
    }

    onGo(): void {
        const activeFilters = this.getFilters();
        this.activeCount = activeFilters.length;
        this.onFilter.emit(activeFilters);
        this.closeOnPhone();
    }

    onClear(): void {
        this.filterFields?.forEach(f => f.internalFilter.clear());
        this.filterSelectFields?.forEach(f => {
            f.selectedValue = f.options.length > 0 ? f.options[0].value : '';
        });
        this.activeCount = 0;
        this.onFilter.emit([]);
    }
}
