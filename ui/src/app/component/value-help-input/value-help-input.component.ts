import {
  Component,
  ContentChild,
  ContentChildren,
  EventEmitter,
  Input,
  OnInit,
  Output,
  QueryList,
  TemplateRef,
  ChangeDetectionStrategy
} from '@angular/core';
import {ActivatedRoute} from '@angular/router';
import {ValueHelpComponent, ValueHelpResult,} from '../value-help/value-help.component';
import {ValueHelpColumnComponent} from './value-help-column.component';
import {FilterBarColumnComponent} from '../filter-bar/filter-bar.component';
import {ModalResult, ModalService} from '../dialogs/modal.service';
import {DataSource} from '../model/DataSource';

function parseBoolean(value: string): boolean {
    const lowerCaseStr = value.toLowerCase();
    return lowerCaseStr === 'true';
}

@Component({
    selector: 'app-value-help-input',
    template: `
        <div class="input-group">
            @if (multi) {
                <div class="form-control text-truncate">
                    @for (row of selection; track row; let i = $index; let isFirst = $first) {
                        <span class="value-chip">{{ getLabel(i) }}</span>
                    }
                </div>
            }
            @if (!multi) {
                <input
                    class="form-control text-truncate"
                    id="{{ name }}"
                    name="{{ name }}"
                    readonly
                    placeholder="{{ placeholder }}"
                    required
                    type="text"
                    value="{{ getLabel(0) }}"
                />
            }
            <button
                (click)="openValueHelp()"
                class="input-group-text btn btn-outline-secondary"
                id="{{ name }}-vh-btn"
                type="button"
                [attr.aria-label]="'Choose ' + (label || name)"
            >
                <i class="fa fa-clone"></i>
            </button>
        </div>
    `,
    styles: [
        `
            .value-chip {
                display: inline-block;
                line-height: 1;
                padding: 0.25rem 0.75rem;
                border-radius: 16px;
                background-color: var(--bs-secondary-bg);
                color: var(--bs-body-color);
            }
        `,
    ],
    changeDetection: ChangeDetectionStrategy.Eager,
    standalone: false
})
export class ValueHelpInputComponent implements OnInit {
    @Input({required: true}) dataSource!: DataSource<any>;

    @Input() required = false;
    @Input() name: string = '';
    /** What is chosen, for screen readers; the name when not given */
    @Input() label: string = '';
    @Input() multi: string | boolean = false;
    @Input() labelField!: string;
    @Input() placeholder: string = '';

    @Input() selection: any[] = [];
    @Output() selectionChange = new EventEmitter<any[]>();

    @ContentChild('vh_body')
    body: TemplateRef<any> | null = null;

    modalInstance!: ValueHelpComponent;

    @ContentChildren(ValueHelpColumnComponent)
    columns!: QueryList<ValueHelpColumnComponent>;

    @ContentChildren(FilterBarColumnComponent)
    filters!: QueryList<FilterBarColumnComponent>;

    constructor(
        private route: ActivatedRoute,
        private modalService: ModalService,
    ) {
    }

    async ngOnInit(): Promise<void> {
        if (typeof this.multi === 'string') {
            this.multi = parseBoolean(this.multi);
        }
    }

    changeValue(value: ValueHelpResult) {
        if (!value) {
            return;
        }
        if (Array.isArray(value.selection)) {
            this.selection = value.selection;
            this.selectionChange.emit(this.selection);
        } else {
            this.selection = [value.selection];
            this.selectionChange.emit(this.selection);
        }
    }

    async openValueHelp() {
        const result: ModalResult<ValueHelpResult> =
            await this.modalService.open(ValueHelpComponent, {
                initData: {
                    name: this.name,
                    body: this.body,
                    columns: this.columns,
                    filters: this.filters,
                    dataSource: this.dataSource,
                    selectedItem: this.selection,
                    multi: this.multi as boolean,
                },
            });
        if (result.is_ok()) {
            const row = result.data!;
            this.changeValue(row);
        }
    }

    getLabel(index: number) {
        if (this.selection && index >= 0 && index < this.selection.length) {
            const row = this.selection[index] as any;
            return row[this.labelField];
        }
        return '';
    }
}
