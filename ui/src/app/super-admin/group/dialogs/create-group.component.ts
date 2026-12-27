import {Component, EventEmitter, Input, OnInit, Output, ChangeDetectionStrategy} from '@angular/core';
import {NgbActiveModal} from '@ng-bootstrap/ng-bootstrap';
import {MessageService} from '../../../component/toast/message.service';
import {GroupService} from '../../../_services/group.service';
import {AdminTenantService} from '../../../_services/admin-tenant.service';
import {DataSource} from '../../../component/model/DataSource';
import {errorMessage} from '../../error-message';

@Component({
    selector: 'app-create-group',
    template: `
        <app-standard-dialog title="Create Group">
            <app-dialog-tab>
                <form
                    #createGroupForm="ngForm"
                    (ngSubmit)="createGroupForm.form.valid && onSubmit()"
                    name="createGroupForm"
                    novalidate
                >
                    <div class="mb-3 form-group">
                        <label class="form-label" for="create.group.name"
                            >Name</label
                        >
                            <input
                                #name="ngModel"
                                [(ngModel)]="form.name"
                                class="form-control"
                                id="create.group.name"
                                name="name"
                                required
                                type="text"
                            />
                            @if (name.errors && createGroupForm.submitted) {
                                <div
                                    class="alert alert-danger"
                                    role="alert"
                                >
                                    Name is required!
                                </div>
                            }
                        </div>
                        <div class="mb-3 form-group">
                            <label class="form-label" for="tenantId"
                                >Tenant</label
                            >
                                <app-value-help-input
                                    [dataSource]="tenantsDM"
                                    [(selection)]="form.tenantId"
                                    id="create.group.tenantId"
                                    labelField="name"
                                    name="tenantId"
                                    label="tenant"
                                >
                                    <app-fb-col name="name" label="Name"></app-fb-col>
                                    <app-fb-col
                                        name="domain"
                                        label="Domain"
                                    ></app-fb-col>

                                    <app-vh-col name="name" label="Name"></app-vh-col>
                                    <app-vh-col
                                        name="domain"
                                        label="Domain"
                                    ></app-vh-col>

                                    <ng-template #vh_body let-row>
                                        <td>{{ row.name }}</td>
                                        <td>
                                            {{ row.domain }}
                                        </td>
                                    </ng-template>
                                </app-value-help-input>
                            </div>
                        </form>
                    </app-dialog-tab>
                    <app-dialog-footer>
                        @if (errorMessage) {
                            <div class="alert alert-danger w-100 mb-0" role="alert">
                                {{ errorMessage }}
                            </div>
                        }
                        <button
                            class="btn btn-primary"
                            type="submit"
                            [disabled]="submitting"
                            (click)="createGroupForm.onSubmit($event)"
                        >
                            Create
                        </button>
                    </app-dialog-footer>
                </app-standard-dialog>
    `,
    styles: [''],
    changeDetection: ChangeDetectionStrategy.Eager,
    standalone: false
})
export class CreateGroupComponent implements OnInit {
    /** The tenant to create the group in, when the page knows it */
    @Input() tenant: any;
    @Output() passEntry: EventEmitter<any> = new EventEmitter();

    submitting = false;
    /** Why the last attempt was refused; shown in the dialog, which stays open */
    errorMessage = '';

    form = {
        name: '',
        tenantId: [] as any[],
    };
    tenantsDM: DataSource<any>;

    constructor(
        private groupService: GroupService,
        private adminTenantService: AdminTenantService,
        private messageService: MessageService,
        public activeModal: NgbActiveModal,
    ) {
        this.tenantsDM = this.adminTenantService.createDataModel();
    }

    ngOnInit(): void {
        if (this.tenant) {
            this.form.tenantId = [this.tenant];
        }
    }

    async onSubmit() {
        if (this.submitting) return;
        if (this.form.tenantId.length === 0) {
            this.errorMessage = 'Choose a tenant.';
            return;
        }
        this.submitting = true;
        this.errorMessage = '';
        try {
            const createdGroup = await this.groupService.createGroup(
                this.form.name,
                this.form.tenantId[0].id,
            );
            this.messageService.add({
                severity: 'success',
                summary: 'Success',
                detail: 'Group Created',
            });
            this.passEntry.emit(createdGroup);
            this.activeModal.close(createdGroup);
        } catch (e) {
            this.errorMessage = errorMessage(e, 'The group could not be created.');
        } finally {
            this.submitting = false;
        }
    }
}
