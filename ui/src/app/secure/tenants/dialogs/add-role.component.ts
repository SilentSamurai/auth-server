import {Component, EventEmitter, Input, OnInit, Output, ChangeDetectionStrategy} from '@angular/core';
import {NgbActiveModal} from '@ng-bootstrap/ng-bootstrap';
import {MessageService} from '../../../component/toast/message.service';
import {TenantService} from '../../../_services/tenant.service';
import {serverMessage} from '../../server-message';

@Component({
    selector: 'app-add-role',
    template: `
        <app-standard-dialog title="Add Role">
            <app-dialog-tab>
                @if (errorMessage) {
                    <div class="alert alert-danger" role="alert">{{ errorMessage }}</div>
                }
                <form
                    #addRoleForm="ngForm"
                    (ngSubmit)="addRoleForm.form.valid && onSubmit()"
                    name="addRoleForm"
                    novalidate
                >
                    <div class="mb-3">
                        <label class="form-label" for="add.role.name"
                            >Role Name</label
                        >
                            <input
                                #name="ngModel"
                                [(ngModel)]="form.name"
                                class="form-control"
                                id="add.role.name"
                                name="name"
                                required
                                type="text"
                            />

                            @if (name.errors && addRoleForm.submitted) {
                                <div
                                    class="alert alert-danger"
                                    role="alert"
                                >
                                    Role Name is required!
                                </div>
                            }
                        </div>
                    </form>
                </app-dialog-tab>
                <app-dialog-footer>
                    <button
                        class="btn btn-primary"
                        type="submit"
                        (click)="addRoleForm.onSubmit($event)"
                        [disabled]="saving"
                        id="ADD_TENANT_ROLE_BTN"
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
export class AddRoleComponent implements OnInit {
    @Input() readonly tenant: any;
    @Output() passEntry: EventEmitter<any> = new EventEmitter();

    form = {
        name: '',
    };

    saving = false;
    errorMessage = '';

    constructor(
        private tenantService: TenantService,
        private messageService: MessageService,
        public activeModal: NgbActiveModal,
    ) {
    }

    ngOnInit(): void {
    }

    async onSubmit() {
        if (this.saving) {
            return;
        }
        this.saving = true;
        this.errorMessage = '';
        try {
            const addedRoles = await this.tenantService.createRole(
                this.form.name,
            );
            this.messageService.add({
                severity: 'success',
                summary: 'Success',
                detail: 'Role Added',
            });
            this.passEntry.emit(addedRoles);
            this.activeModal.close(addedRoles);
        } catch (e) {
            console.error(e);
            this.errorMessage = serverMessage(e, 'Could not add the role.');
        } finally {
            this.saving = false;
        }
    }
}
