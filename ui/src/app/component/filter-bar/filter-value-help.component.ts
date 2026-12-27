import {Component, Input, OnInit, ChangeDetectionStrategy} from '@angular/core';
import {Operators} from '../model/Operator';
import {NgbActiveModal} from '@ng-bootstrap/ng-bootstrap';
import {Condition, InternalFilter} from './filter-field.component';

@Component({
    selector: 'app-fvh',
    template: `
        <app-standard-dialog
            title="Filter {{ internalFilter.label }}"
            subtitle="Define additional filters for {{ internalFilter.label }}"
        >
            <app-dialog-tab name="Define Conditions">
                @for (
                    condition of editConditions; track
                    condition; let i = $index) {
                    <div
                        class="row my-2"
                    >
                        <div class="col-12 col-md-3">
                            <select
                                class="form-select"
                                [attr.aria-label]="'Operator of condition ' + (i + 1)"
                                [(ngModel)]="condition.operator"
                            >
                                @for (opr of Operators.ALL_OPERATORS; track opr) {
                                    <option [ngValue]="opr">
                                        {{ opr.label }}
                                    </option>
                                }
                            </select>
                        </div>
                        <div class="col-10 col-md-8 mt-2 mt-md-0">
                            <input
                                type="text"
                                [attr.aria-label]="'Value of condition ' + (i + 1)"
                                [(ngModel)]="condition.value"
                                class="form-control"
                            />
                        </div>
                        <div class="col-2 col-md-1 px-0 py-1 mt-2 mt-md-0">
                            <button
                                class="btn btn-sm py-0"
                                (click)="removeFilter(i)"
                                type="button"
                                [attr.aria-label]="'Remove condition ' + (i + 1)"
                            >
                                <i class="fa fa-close"></i>
                            </button>
                        </div>
                    </div>
                }

                <div class="row my-2">
                    <div class="col d-flex justify-content-end mt-3">
                        <button
                            (click)="addFilter()"
                            class="btn btn-sm btn-success"
                        >
                            <i class="fa fa-plus-circle"></i> Add Condition
                        </button>
                    </div>
                </div>
            </app-dialog-tab>
            <app-dialog-footer>
                <button
                    (click)="confirm()"
                    class="btn btn-primary btn-block btn-sm"
                >
                    Done
                </button>
            </app-dialog-footer>
        </app-standard-dialog>
    `,
    styles: [],
    changeDetection: ChangeDetectionStrategy.Eager,
    standalone: false
})
export class FilterValueHelpComponent implements OnInit {
    @Input() internalFilter!: InternalFilter;

    editConditions: Condition[] = [];

    readonly Operators = Operators;

    constructor(private activeModal: NgbActiveModal) {
    }

    async ngOnInit(): Promise<void> {
        this.editConditions = this.internalFilter.conditions.map(
            c => new Condition(c.operator, c.value)
        );
    }

    addFilter() {
        this.editConditions.push(new Condition());
    }

    removeFilter(index: number) {
        if (this.editConditions.length > 1) {
            this.editConditions.splice(index, 1);
        }
    }

    cancel() {
        this.activeModal.close();
    }

    confirm() {
        this.internalFilter.conditions = this.editConditions;
        this.activeModal.close(this.internalFilter);
    }
}
