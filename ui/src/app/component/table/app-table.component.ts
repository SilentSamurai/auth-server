import {HttpErrorResponse} from '@angular/common/http';
import {
  booleanAttribute,
  Component,
  ContentChild,
  ContentChildren,
  EventEmitter,
  Input,
  OnDestroy,
  OnInit,
  Output,
  QueryList,
  TemplateRef,
  ChangeDetectionStrategy
} from '@angular/core';
import {TableColumnComponent} from './app-table-column.component';
import {DataSource, IDataModel, Query} from '../model/DataModels';
import {Filter} from '../model/Filters';
import {Subscription} from 'rxjs';
import {DataModel} from '../model/DataModel';
import {SelectionModel} from './selection-model';
import {SortModel} from './sort-model';
import {TableState} from './table-state';
import {exportToCsv} from './csv-export';

/** Rows per request of a CSV export; the search API allows up to 1000 */
const EXPORT_PAGE_SIZE = 500;

@Component({
    selector: 'app-table',
    template: `
        <!-- Toolbar -->
        <div class="a-table-caption h6 p-2 mb-0 border-bottom">
            <div class="d-flex align-items-center justify-content-between">
                <div class="app-table-body">
                    {{ title }} <span>({{ dataModel.totalRowCount() }})</span>
                </div>
                <div class="d-flex gap-2">
                    <ng-content select="app-table-actions"></ng-content>
                    <button type="button" class="btn btn-sm" (click)="refresh()" aria-label="Refresh">
                        <i class="fa fa-refresh"></i>
                    </button>
                    <button type="button" class="btn btn-sm" (click)="onExportCsv()" [disabled]="exporting"
                        aria-label="Export CSV">
                        <i class="fa fa-download"></i>
                    </button>
                </div>
            </div>
            @if (exportError) {
                <div class="small text-danger text-end" role="alert">{{ exportError }}</div>
            }
        </div>

        <!-- Error state -->
        @if (state.kind === 'error') {
            <div class="p-4 text-center text-danger">
                <i class="fa fa-exclamation-triangle me-2"></i>
                {{ state.message }}
                <button class="btn btn-sm btn-outline-secondary ms-2" (click)="refresh()">Retry</button>
            </div>
        }

        <!-- Table -->
        @if (state.kind !== 'error') {
            <div
                class="table-responsive"
                [style.max-height]="scrollHeight"
                appInfiniteScroll
                (reachedEnd)="onLoadMore()"
            >
                <table class="table a-table table-striped table-hover table-sm"
                    [class.a-table-stacked]="!selectable"
                    [style]="columnLabels">
                    <thead class="sticky-top top-0 bg-body">
                        <tr style="min-height:35px">
                            @if (selectable) {
                                <th style="width:40px">
                                    @if (multi) {
                                        <input
                                            class="form-check-input"
                                            type="checkbox"
                                            value=""
                                            aria-label="Select all rows"
                                            [checked]="state.kind === 'data' && selectionModel.areAllSelected(state.rows)"
                                            (click)="onSelectAll()"/>
                                    }
                                </th>
                            }
                            @for (col of columns; track col) {
                                @if (col.isTemplateProvided) {
                                    <ng-container
                                        [ngTemplateOutlet]="col.templateRef"
                                    ></ng-container>
                                }
                                @if (!col.isTemplateProvided) {
                                    <th
                                        scope="col"
                                        [class.sortable]="canSort(col)"
                                        [attr.aria-sort]="canSort(col) ? sortModel.getAriaSort(col.name) : null"
                                        [style.min-width.px]="col.width || 150"
                                    >
                                        @if (canSort(col)) {
                                            <button
                                                type="button"
                                                class="sort-button"
                                                (click)="onSort(col.name)"
                                            >
                                                {{ col.label }}
                                                <i [class]="sortModel.getIcon(col.name)"
                                                    class="ms-1"
                                                aria-hidden="true"></i>
                                            </button>
                                        } @else {
                                            {{ col.label }}
                                        }
                                    </th>
                                }
                            }
                        </tr>
                    </thead>
                    <tbody>
                        @if (state.kind === 'data') {
                            @for (row of state.rows; track row) {
                                <tr
                                    class="a-table-row"
                                    style="height:35px"
                                    (click)="selectable && onRowSelect(row)">
                                    @if (selectable) {
                                        <td style="width:40px">
                                            @if (multi) {
                                                <input
                                                    class="form-check-input"
                                                    type="checkbox" value="" readonly
                                                    [attr.aria-label]="'Select ' + getRowName(row)"
                                                    [checked]="selectionModel.isSelected(row)"/>
                                            }
                                            @if (!multi) {
                                                <input
                                                    class="form-check-input"
                                                    name="table-selection"
                                                    type="radio" value="" readonly
                                                    [attr.aria-label]="'Select ' + getRowName(row)"
                                                    [checked]="selectionModel.isSelected(row)"/>
                                            }
                                        </td>
                                    }
                                    @if (body) {
                                        <ng-container
                                            *ngTemplateOutlet="body; context: {$implicit: row}"
                                        ></ng-container>
                                    }
                                    @if (!body) {
                                        No data
                                    }
                                </tr>
                            }
                        }
                        <!-- Empty state -->
                        @if (state.kind === 'empty') {
                            <tr>
                                <td [attr.colspan]="(columns.length || 0) + (selectable ? 1 : 0)" class="text-center text-muted p-4">
                                    No data available.
                                </td>
                            </tr>
                        }
                        <!-- Loading indicator -->
                        @if (state.kind === 'loading' || (state.kind === 'data' && state.loadingMore)) {
                            <tr style="height:40px">
                                @if (selectable) {
                                    <td>
                                        <div class="loading-text"></div>
                                        <div class="placeholder-glow"><span class="placeholder w-100"></span></div>
                                    </td>
                                }
                                @for (col of columns; track col) {
                                    <td>
                                        <div class="loading-text"></div>
                                        <div class="placeholder-glow"><span class="placeholder w-100"></span></div>
                                    </td>
                                }
                            </tr>
                        }
                    </tbody>
                </table>
            </div>
        }
    `,
    styles: [
        `
            .a-table-caption {
                background-color: var(--bs-card-bg);
                color: var(--bs-body-color);
            }

            .a-table {
                color: var(--bs-body-color);
            }

            .a-table thead th {
                background-color: var(--bs-card-bg);
                color: var(--bs-body-color);
                border-color: var(--bs-border-color);
            }

            .a-table tbody td {
                border-color: var(--bs-border-color);
            }

            .a-table-row:hover {
                background-color: var(
                    --bs-table-hover-bg,
                    rgba(var(--bs-primary-rgb, 13, 110, 253), 0.05)
                );
            }

            .a-table-row.selected {
                background-color: var(
                    --bs-table-active-bg,
                    rgba(var(--bs-primary-rgb, 13, 110, 253), 0.1)
                );
            }

            .btn-sm {
                color: var(--bs-body-color);
            }

            .sort-button {
                padding: 0;
                border: 0;
                background: none;
                color: inherit;
                font: inherit;
                text-align: start;
                user-select: none;
            }

            .sort-button:hover {
                background-color: var(
                    --bs-table-hover-bg,
                    rgba(var(--bs-primary-rgb, 13, 110, 253), 0.1)
                );
            }

            [data-bs-theme='dark'] {
                .a-table-caption {
                    background-color: var(--bs-dark);
                    color: var(--bs-light);
                }

                .a-table {
                    color: var(--bs-light);
                }

                .a-table thead th {
                    background-color: var(--bs-dark);
                    color: var(--bs-light);
                    border-color: var(--bs-border-color);
                }

                .a-table tbody td {
                    border-color: var(--bs-border-color);
                }

                .a-table-row:hover {
                    background-color: var(
                        --bs-table-hover-bg,
                        rgba(255, 255, 255, 0.075)
                    );
                }

                .a-table-row.selected {
                    background-color: var(
                        --bs-table-active-bg,
                        rgba(255, 255, 255, 0.1)
                    );
                }

                .btn-sm {
                    color: var(--bs-light);
                }
            }
        `,
    ],
    changeDetection: ChangeDetectionStrategy.Eager,
    standalone: false
})
export class AppTableComponent implements OnInit, OnDestroy {
    @Input() title: string = '';
    @Input() scrollHeight: string = '65vh';
    /** Shows a checkbox (or, without multi, a radio button) in each row; for pickers */
    @Input({transform: booleanAttribute}) selectable: boolean = false;
    @Input({transform: booleanAttribute}) multi: boolean = true;

    @Input() selection: any[] = [];
    @Output() selectionChange = new EventEmitter<any[]>();

    @ContentChild('table_body') body: TemplateRef<any> | null = null;
    @ContentChildren(TableColumnComponent) columns!: QueryList<TableColumnComponent>;

    state: TableState = {kind: 'loading'};
    selectionModel!: SelectionModel;
    sortModel = new SortModel();

    exporting = false;
    exportError = '';

    private idFields: string[] = [];
    private lastRequest = 0;
    private query = new Query({});
    private _subscriptions = new Subscription();

    _dataModel!: IDataModel<any>;

    get dataModel(): IDataModel<any> {
        return this._dataModel;
    }

    @Input({required: true})
    set dataSource(dataSource: DataSource<any>) {
        // Tear down previous model subscription if re-bound
        this._subscriptions.unsubscribe();
        this._subscriptions = new Subscription();

        this._dataModel = new DataModel(dataSource);
        this.idFields = dataSource.keyFields();
        this.selectionModel = new SelectionModel(
            (row: any) => this.getKeyValue(row),
            this.multi,
        );
    }

    // --- Lifecycle ---

    async ngOnInit(): Promise<void> {
        this._subscriptions.add(
            this._dataModel.dataSourceEvents().subscribe((x) => {
                if (x.type === 'data-updated') {
                    this.refresh();
                }
            }),
        );

        this.selectionModel.setMulti(this.multi);
        this.selection.forEach(item => this.selectRow(item));
        this.refresh();
    }

    ngOnDestroy(): void {
        this._subscriptions.unsubscribe();
    }

    // --- Public API (used by parent via @ViewChild) ---

    filter(filters: Filter[]): void {
        this.fetchData(this.query.update({filters, pageNo: 0}), false);
    }

    refresh(): void {
        this._dataModel.reset();
        this.fetchData(this.query.update({pageNo: 0}), false);
    }

    selectRow(row: any): void {
        this.selectionModel.toggle(row);
    }

    // --- Template event handlers ---

    onSort(column: string): void {
        const orderBy = this.sortModel.toggle(column);
        this.fetchData(this.query.update({orderBy, pageNo: 0}), false);
    }

    onRowSelect(row: any): void {
        this.selectRow(row);
        this.selection = this.selectionModel.getSelectedRows();
        this.selectionChange.emit(this.selection);
    }

    onSelectAll(): void {
        if (this.state.kind === 'data') {
            this.selectionModel.toggleAll(this.state.rows);
            this.selection = this.selectionModel.getSelectedRows();
            this.selectionChange.emit(this.selection);
        }
    }

    /**
     * The column labels as CSS variables (--col-1, --col-2, ...). On a phone each row is a block
     * with one line per cell, and each line starts with its column's label; see styles.scss
     */
    get columnLabels(): string {
        return (this.columns?.toArray() ?? [])
            .map((column, index) => `--col-${index + 1}: ${JSON.stringify(column.isActions ? '' : column.label)}`)
            .join('; ');
    }

    canSort(column: TableColumnComponent): boolean {
        return column.sortable && !column.isActions;
    }

    /** What the checkbox of a row is about, for screen readers */
    getRowName(row: any): string {
        return [row.name, row.email ?? row.domain].filter(Boolean).join(' ') || this.getKeyValue(row);
    }

    onLoadMore(): void {
        if (this.state.kind === 'data' && !this.state.loadingMore) {
            this.fetchData(this.query, true);
        }
    }

    /** Exports every row that matches the current filter, with the text the table shows */
    async onExportCsv(): Promise<void> {
        this.exporting = true;
        this.exportError = '';
        try {
            const columns = this.columns.toArray();
            const isExported = (_: any, index: number) =>
                columns[index] && columns[index].exportable && !columns[index].isActions;
            const rows = await this.fetchAllRows();
            exportToCsv(
                columns.filter(isExported).map(column => column.label),
                rows.map(row => this.renderCells(row).filter(isExported)),
                `${this.title || 'table'}_export.csv`,
            );
        } catch (error) {
            console.error('CSV export error:', error);
            this.exportError = 'The export failed. Please try again.';
        } finally {
            this.exporting = false;
        }
    }

    // --- Internal ---

    /** Reads the pages with queries of its own, so what the table has loaded stays as it is */
    private async fetchAllRows(): Promise<any[]> {
        const {filters, orderBy} = this.query;
        const rows: any[] = [];
        for (let pageNo = 0; ; pageNo++) {
            const page = await this._dataModel.dataSource().fetchData(
                new Query({filters, orderBy, pageNo, pageSize: EXPORT_PAGE_SIZE}),
            );
            rows.push(...page.data);
            if (page.data.length < EXPORT_PAGE_SIZE) {
                return rows;
            }
        }
    }

    /** The text of a row's cells, from the same template as the rows on screen */
    private renderCells(row: any): string[] {
        const view = this.body!.createEmbeddedView({$implicit: row});
        try {
            view.detectChanges();
            return view.rootNodes
                .filter((node: Node) => node.nodeName === 'TD')
                .map((cell: Node) => (cell.textContent ?? '').replace(/\s+/g, ' ').trim());
        } finally {
            view.destroy();
        }
    }

    private getKeyValue(row: any): string {
        return this.idFields
            .map(kf => row[kf]?.toString() ?? 'null')
            .join('|');
    }

    private fetchData(query: Query, append: boolean): void {
        const pageNo = append ? query.pageNo + 1 : 0;
        if (!this.dataModel.hasPage(pageNo, query.pageSize)) {
            return;
        }
        query.pageNo = pageNo;

        if (!append) {
            this.state = {kind: 'loading'};
        } else if (this.state.kind === 'data') {
            this.state = {...this.state, loadingMore: true};
        }

        // Answers can arrive in another order than the requests: only the last one counts
        const request = ++this.lastRequest;
        this.dataModel.execute(query).then(
            (response) => {
                if (request !== this.lastRequest) {
                    return;
                }
                if (append && this.state.kind === 'data') {
                    this.state = {kind: 'data', rows: [...this.state.rows, ...response.data], loadingMore: false};
                } else {
                    this.state = response.data.length > 0
                        ? {kind: 'data', rows: response.data, loadingMore: false}
                        : {kind: 'empty'};
                }
            },
            (error) => {
                if (request !== this.lastRequest) {
                    return;
                }
                console.error('Table fetch error:', error);
                // Angular's own text for an HTTP error is not for the user
                const reason = error instanceof HttpErrorResponse ? error.error?.message : error?.message;
                this.state = {kind: 'error', message: reason || 'The list could not be loaded.'};
            },
        );
    }
}
