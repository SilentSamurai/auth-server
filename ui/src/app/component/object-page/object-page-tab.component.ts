import {Component, Input, OnInit, TemplateRef, ViewChild, ChangeDetectionStrategy} from '@angular/core';

@Component({
    selector: 'app-op-tab',
    template: `
        <ng-template #OPTC>
            <ng-content></ng-content>
        </ng-template>
    `,
    styles: [''],
    providers: [],
    changeDetection: ChangeDetectionStrategy.Eager,
    standalone: false
})
export class ObjectPageTabComponent implements OnInit {
    @Input() name: string = '';

    loading = true;

    @ViewChild('OPTC', {static: true}) template!: TemplateRef<any>;

    constructor() {
    }

    async ngOnInit() {
        this.loading = true;
        this.loading = false;
    }
}
