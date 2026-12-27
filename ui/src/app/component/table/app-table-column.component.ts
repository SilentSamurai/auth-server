import {booleanAttribute, Component, Input, OnInit, TemplateRef, ViewChild, ChangeDetectionStrategy} from '@angular/core';
import {Util} from '../util/utils';

@Component({
    selector: 'app-table-col',
    template: `
        <ng-template #TBCLCH>
            <ng-content></ng-content>
        </ng-template>
    `,
    styles: [],
    changeDetection: ChangeDetectionStrategy.Eager,
    standalone: false
})
export class TableColumnComponent implements OnInit {
    @Input() label: string = '';
    @Input() name: string = '';
    @Input() field: string = '';
    @Input() width?: number;
    @Input() isId: string | boolean = false;
    @Input() isTemplateProvided: boolean = false;
    @Input() template?: TemplateRef<any>;
    /** false for a column whose name the data source can't sort by, such as a computed one */
    @Input({transform: booleanAttribute}) sortable: boolean = true;
    /** false leaves the column out of the CSV export */
    @Input({transform: booleanAttribute}) exportable: boolean = true;

    @ViewChild('TBCLCH', {static: true}) templateRef!: TemplateRef<any>;

    constructor() {
    }

    /** The column with the buttons of each row */
    get isActions(): boolean {
        return this.isTemplateProvided || this.name === 'actions';
    }

    async ngOnInit(): Promise<void> {
        if (typeof this.isId === 'string') {
            this.isId = Util.parseBoolean(this.isId);
        }
        if (this.label.length <= 0 && this.name.length <= 0) {
            this.isTemplateProvided = true;
        }
    }
}
