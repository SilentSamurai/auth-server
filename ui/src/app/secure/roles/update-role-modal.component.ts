import {Component, Input, ChangeDetectionStrategy} from '@angular/core';
import {NgbActiveModal} from '@ng-bootstrap/ng-bootstrap';
import {RoleService} from '../../_services/role.service';
import {MessageService} from '../../component/toast/message.service';
import {serverMessage} from '../server-message';

@Component({
    selector: 'app-update-role-modal',
    template: `
        <app-standard-dialog
            [title]="'Update Role'"
            [subtitle]="role?.tenant ? 'Tenant : ' + role.tenant.name : ''"
        >
            <app-dialog-tab name="Main">
                @if (errorMessage) {
                    <div class="alert alert-danger" role="alert">{{ errorMessage }}</div>
                }
                <div class="mb-3">
                    <label for="roleName" class="form-label">Name</label>
                    <input
                        type="text"
                        class="form-control"
                        id="roleName"
                        [readonly]="!role.removable"
                        [(ngModel)]="role.name"
                        name="roleName"
                    />
                </div>
                <div class="mb-3">
                    <label for="roleDescription" class="form-label"
                        >Description</label
                    >
                        <textarea
                            id="roleDescription"
                            class="form-control"
                            rows="3"
                            [(ngModel)]="role.description"
                            name="roleDescription"
                        ></textarea>
                    </div>
                </app-dialog-tab>

                <app-dialog-footer>
                    <button
                        type="button"
                        class="btn btn-light me-2"
                        (click)="onDismiss()"
                    >
                        Cancel
                    </button>
                    <button
                        type="button"
                        class="btn btn-primary"
                        [disabled]="saving"
                        (click)="onSave()"
                    >
                        Save
                    </button>
                </app-dialog-footer>
            </app-standard-dialog>
    `,
    changeDetection: ChangeDetectionStrategy.Eager,
    standalone: false
})
export class UpdateRoleModalComponent {
    @Input() role: any;
    @Input() tenantId!: string;
    saving = false;
    errorMessage = '';

    constructor(
        public activeModal: NgbActiveModal,
        private roleService: RoleService,
        private messageService: MessageService,
    ) {
    }

    async onSave() {
        if (this.saving) {
            return;
        }
        this.errorMessage = '';
        if (!this.role.name?.trim()) {
            this.errorMessage = 'Name is required.';
            return;
        }
        this.saving = true;
        try {
            await this.roleService.updateRole(
                this.role.id,
                this.role.name,
                this.role.description ?? '',
            );
            this.messageService.add({
                severity: 'success',
                summary: 'Role Updated',
                detail: 'Role name/description updated successfully',
            });
            this.activeModal.close(this.role);
        } catch (e: any) {
            this.errorMessage = serverMessage(e, 'Could not update the role.');
        } finally {
            this.saving = false;
        }
    }

    onDismiss() {
        this.activeModal.dismiss('cancel');
    }
}
