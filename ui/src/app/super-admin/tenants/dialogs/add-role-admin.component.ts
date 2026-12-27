import {Component, EventEmitter, Input, OnInit, Output, ChangeDetectionStrategy} from '@angular/core';
import {NgbActiveModal} from '@ng-bootstrap/ng-bootstrap';
import {MessageService} from '../../../component/toast/message.service';
import {AdminTenantService} from '../../../_services/admin-tenant.service';
import {errorMessage} from '../../error-message';

@Component({
    selector: 'app-add-role-admin',
    template: `
        <app-standard-dialog title="Add Role">
            <app-dialog-tab>
                <form
                    #addRoleForm="ngForm"
                    (ngSubmit)="addRoleForm.form.valid && onSubmit()"
                    name="addRoleForm"
                    novalidate
                >
                    <div class="mb-3">
                        <label class="form-label" for="add.role.name">Role Name</label>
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
                @if (errorMessage) {
                    <div class="alert alert-danger w-100 mb-0" role="alert">
                        {{ errorMessage }}
                    </div>
                }
                <button
                    class="btn btn-primary"
                    type="submit"
                    (click)="addRoleForm.onSubmit($event)"
                    id="ADD_TENANT_ROLE_BTN"
                    [disabled]="submitting"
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
export class AddRoleAdminComponent implements OnInit {
    @Input() readonly tenant: any;
    @Output() passEntry: EventEmitter<any> = new EventEmitter();

    submitting = false;
    /** Why the last attempt was refused; shown in the dialog, which stays open */
    errorMessage = '';

    form = {
        name: '',
    };

    constructor(
        private adminTenantService: AdminTenantService,
        private messageService: MessageService,
        public activeModal: NgbActiveModal,
    ) {
    }

    ngOnInit(): void {
    }

    async onSubmit() {
        if (this.submitting) return;
        this.submitting = true;
        this.errorMessage = '';
        try {
            const result = await this.adminTenantService.createRole(
                this.tenant.id,
                this.form.name,
            );
            this.messageService.add({
                severity: 'success',
                summary: 'Success',
                detail: 'Role Added',
            });
            this.passEntry.emit(result);
            this.activeModal.close(result);
        } catch (e) {
            this.errorMessage = errorMessage(e, 'The role could not be created. The tenant may already have a role with this name.');
        } finally {
            this.submitting = false;
        }
    }
}
