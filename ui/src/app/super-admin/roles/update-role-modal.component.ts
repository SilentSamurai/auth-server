import {Component, Input, ChangeDetectionStrategy} from '@angular/core';
import {NgbActiveModal} from '@ng-bootstrap/ng-bootstrap';
import {RoleService} from '../../_services/role.service';
import {MessageService} from '../../component/toast/message.service';
import {errorMessage} from '../error-message';

/**
 * Updated version of UpdateRoleModalComponent that uses StandardDialogComponent
 * for consistent layout and styling.
 */
@Component({
    selector: 'app-update-role-modal',
    template: `
        <app-standard-dialog
            [title]="'Update Role'"
            [subtitle]="role?.tenant ? 'Tenant : ' + role.tenant.name : ''"
        >
            <app-dialog-tab name="Main">
                <div class="mb-3">
                    <label for="roleName" class="form-label">Name</label>
                    <input
                        type="text"
                        class="form-control"
                        id="roleName"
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
                    @if (errorMessage) {
                        <div class="alert alert-danger w-100 mb-0" role="alert">
                            {{ errorMessage }}
                        </div>
                    }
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
                        [disabled]="submitting"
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
    @Input() role: any; // minimal shape: { id, name, description, tenantId }
    @Input() tenantId!: string;

    submitting = false;
    /** Why the last attempt was refused; shown in the dialog, which stays open */
    errorMessage = '';

    constructor(
        public activeModal: NgbActiveModal,
        private roleService: RoleService,
        private messageService: MessageService,
    ) {
    }

    async onSave() {
        if (this.submitting) return;
        this.errorMessage = '';
        if (!this.role.name.trim()) {
            this.errorMessage = 'The role needs a name.';
            return;
        }
        this.submitting = true;
        try {
            await this.roleService.updateRole(
                this.role.id,
                this.role.name.trim(),
                // The API takes a text, and a role without a description has null
                this.role.description ?? '',
            );
            this.messageService.add({
                severity: 'success',
                summary: 'Role Updated',
                detail: 'Role name/description updated successfully',
            });
            this.activeModal.close(this.role);
        } catch (e) {
            this.errorMessage = errorMessage(e, 'The role could not be updated. The tenant may already have a role with this name.');
        } finally {
            this.submitting = false;
        }
    }

    onDismiss() {
        this.activeModal.dismiss('cancel');
    }
}
