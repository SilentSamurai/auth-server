import {Component, ContentChild, ContentChildren, Input, QueryList, ChangeDetectionStrategy} from '@angular/core';
import {MessageService} from '../toast/message.service';
import {NgbActiveModal} from '@ng-bootstrap/ng-bootstrap';
import {DialogActionsComponent} from './dialog-actions.component';
import {DialogTabComponent} from './dialog-tab.component';
import {DialogFooterComponent} from './dialog-footer.component';

let dialogCount = 0;

@Component({
    selector: 'app-standard-dialog',
    template: `
        <div
            class="modal-header d-flex justify-content-between bg-primary-subtle px-0 pb-0 pt-2"
        >
            <div class="container-fluid">
                <div class="row mb-2">
                    <div class="col d-flex justify-content-between ">
                        <div class="mb-0 modal-title">
                            <div
                                [id]="titleId"
                                class="fw-semibold fs-4"
                                style="margin-bottom: -0.25rem"
                            >
                                {{ title }}
                            </div>
                            <div class="label-muted" style="font-size:small">
                                {{ subtitle }}
                            </div>
                        </div>
                        <div>
                            @if (actions) {
                                <ng-container
                                    [ngTemplateOutlet]="actions.template"
                                ></ng-container>
                            }
                            <button
                                (click)="activeModal.close('Cross click')"
                                aria-label="Close"
                                class="btn-sm btn"
                                type="button"
                            >
                                <span aria-hidden="true">
                                    <i class="fa fa-icons fa-close"></i>
                                </span>
                            </button>
                        </div>
                    </div>
                </div>
                @if (tabs.length > 1) {
                    <div class="row">
                        <ul class="nav nav-tabs" role="tablist">
                            @for (tab of tabs; track tab) {
                                <li
                                    class="nav-item"
                                    role="presentation"
                                >
                                    <button
                                                        class="nav-link {{
                                                                isTabVisible(tab) ? 'tab-bottom-color' : ''
                                                        }}
                                                text-capitalize dialog-tab
                                                  bg-primary-subtle py-0 fw-semibold"
                                        id="{{ tab.name }}_DIALOG_TAB_NAV"
                                        (click)="onNavLink(tab)"
                                    >
                                        {{ tab.name }}
                                    </button>
                                </li>
                            }
                        </ul>
                    </div>
                }
            </div>
        </div>
        <div class="modal-body tab-content">
            @for (tab of tabs; track tab) {
                @if (isTabVisible(tab)) {
                    <div
                                class="tab-pane fade show {{
                                        isTabVisible(tab) ? 'active' : ''
                                }}"
                    >
                        <ng-container
                            [ngTemplateOutlet]="tab.template"
                        ></ng-container>
                    </div>
                }
            }
        </div>
        <div class="modal-footer py-2">
            @if (footer) {
                <ng-container
                    [ngTemplateOutlet]="footer.template"
                ></ng-container>
            }
        </div>
    `,
    styles: [
        `
            .dialog-tab {
                color: var(--bs-body-color);
                font-size: smaller !important;
                transition: color 0.3s ease;
            }

            .nav-tabs .nav-link:hover,
            .nav-tabs .nav-link:focus {
                border-top-color: transparent !important;
                border-left-color: transparent !important;
                border-right-color: transparent !important;
            }

            .modal-header {
                border-bottom: 1px solid var(--bs-border-color);
            }

            .modal-footer {
                border-top: 1px solid var(--bs-border-color);
            }

            .modal-body {
                color: var(--bs-body-color);
            }

            [data-bs-theme='dark'] .dialog-tab {
                color: var(--bs-body-color);
            }

            [data-bs-theme='dark'] .modal-header {
                background-color: var(--bs-dark);
            }

            [data-bs-theme='dark'] .modal-body {
                background-color: var(--bs-dark);
            }

            [data-bs-theme='dark'] .modal-footer {
                background-color: var(--bs-dark);
            }
        `,
    ],
    changeDetection: ChangeDetectionStrategy.Eager,
    standalone: false
})
export class StandardDialogComponent {
    @Input() title: string = '';
    @Input() subtitle: string = '';

    /** Of this dialog only: a dialog can open on top of another one */
    readonly titleId = `DIALOG_TITLE_${dialogCount++}`;

    @ContentChild(DialogActionsComponent)
    actions!: DialogActionsComponent;

    @ContentChildren(DialogTabComponent)
    tabs!: QueryList<DialogTabComponent>;
    activeTab!: DialogTabComponent;

    @ContentChild(DialogFooterComponent)
    footer!: DialogFooterComponent;

    constructor(
        private messageService: MessageService,
        public activeModal: NgbActiveModal,
    ) {
    }

    async ngOnInit(): Promise<void> {
        // The title is also what a screen reader calls the dialog
        this.activeModal.update({ariaLabelledBy: this.titleId});
    }

    isTabVisible(tab: DialogTabComponent): boolean {
        if (this.activeTab) {
            if (this.activeTab.name === tab.name) {
                return true;
            }
        } else {
            return this.tabs.first.name == tab.name;
        }
        return false;
    }

    onNavLink(tab: DialogTabComponent) {
        this.activeTab = tab;
    }
}
