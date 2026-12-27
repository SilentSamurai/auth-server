import {Component, Input, OnInit, TemplateRef, ViewChild, ChangeDetectionStrategy} from '@angular/core';

@Component({
    selector: 'app-dialog-tab',
    template: `
        <ng-template #SDTB>
            <ng-content></ng-content>
        </ng-template>
    `,
    styles: [],
    changeDetection: ChangeDetectionStrategy.Eager,
    standalone: false
})
export class DialogTabComponent implements OnInit {
    @Input() name: string = '';

    @ViewChild('SDTB', {static: true}) template!: TemplateRef<any>;

    constructor() {
    }

    async ngOnInit(): Promise<void> {
    }
}
