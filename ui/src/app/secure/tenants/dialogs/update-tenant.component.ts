import {Component, EventEmitter, Input, OnInit, Output, ChangeDetectionStrategy} from '@angular/core';
import {NgbActiveModal} from '@ng-bootstrap/ng-bootstrap';
import {MessageService} from '../../../component/toast/message.service';
import {NoChangesException, TenantService,} from '../../../_services/tenant.service';
import {serverMessage} from '../../server-message';

@Component({
    selector: 'app-update-tenant',
    template: `
        <app-standard-dialog title="Update Tenant" subtitle="{{ subtitle }}">
            <app-dialog-tab>
                @if (errorMessage) {
                    <div class="alert alert-danger" role="alert">{{ errorMessage }}</div>
                }
                <form
                    #updateTenantForm="ngForm"
                    (ngSubmit)="updateTenantForm.form.valid && onSubmit()"
                    name="updateTenantForm"
                    novalidate
                >
                    <div class="mb-3 form-group">
                        <label class="form-label" for="update.tenant.name">Name</label>
                        <input
                            #name="ngModel"
                            [(ngModel)]="form.name"
                            class="form-control"
                            id="update.tenant.name"
                            name="name"
                            required
                            type="text"
                        />
                        @if (name.errors && updateTenantForm.submitted) {
                            <div
                                class="text-danger"
                                role="alert"
                            >
                                Name is required!
                            </div>
                        }
                    </div>
                    <div class="mb-3">
                        <label class="form-label" for="update.tenant.domain"
                            >Domain</label
                        >
                            <input
                                #domain="ngModel"
                                [(ngModel)]="form.domain"
                                aria-describedby="emailHelp"
                                class="form-control"
                                id="update.tenant.domain"
                                name="domain"
                                readonly
                                type="text"
                            />
                            @if (domain.errors && updateTenantForm.submitted) {
                                <div
                                    class="text-danger"
                                    role="alert"
                                >
                                    Domain is required!
                                </div>
                            }
                        </div>

                        <div class="mb-3 form-check">
                            <input
                                type="checkbox"
                                class="form-check-input"
                                id="update.tenant.allowSignUp"
                                name="allowSignUp"
                                [(ngModel)]="form.allowSignUp"
                            />
                            <label
                                class="form-check-label"
                                for="update.tenant.allowSignUp"
                            >
                                Allow Sign Up
                            </label>
                        </div>
                    </form>
                </app-dialog-tab>

                <app-dialog-footer>
                    <button
                        id="UPDATE_TENANT_SAVE_BTN"
                        class="btn btn-primary"
                        type="submit"
                        (click)="updateTenantForm.onSubmit($event)"
                        [disabled]="saving"
                    >
                        Update
                    </button>
                </app-dialog-footer>
            </app-standard-dialog>
    `,
    styles: [``],
    changeDetection: ChangeDetectionStrategy.Eager,
    standalone: false
})
export class UpdateTenantComponent implements OnInit {
    @Input() tenant: any;
    @Output() passEntry: EventEmitter<any> = new EventEmitter();

    subtitle: string = '';
    saving = false;
    errorMessage = '';

    form = {
        name: '',
        domain: '',
        allowSignUp: false,
    };

    constructor(
        private tenantService: TenantService,
        private messageService: MessageService,
        public activeModal: NgbActiveModal,
    ) {
    }

    ngOnInit(): void {
        this.form = {
            name: this.tenant.name,
            domain: this.tenant.domain,
            allowSignUp: this.tenant.allowSignUp,
        };
        this.subtitle = 'Update: ' + this.tenant.name;
    }

    async onSubmit() {
        if (this.saving) {
            return;
        }
        this.saving = true;
        this.errorMessage = '';
        try {
            let editedTenant = await this.tenantService.editTenant(
                this.tenant.name === this.form.name ? null : this.form.name,
                this.tenant.allowSignUp === this.form.allowSignUp
                    ? null
                    : this.form.allowSignUp,
            );
            this.messageService.add({
                severity: 'success',
                summary: 'Success',
                detail: 'Tenant Updated',
            });
            this.passEntry.emit(editedTenant);
            this.activeModal.close(editedTenant);
        } catch (e: any) {
            if (e instanceof NoChangesException) {
                this.messageService.add({
                    severity: 'info',
                    summary: 'Info',
                    detail: 'No changes were made to the tenant',
                });
                this.activeModal.close(this.tenant);
            } else {
                this.errorMessage = serverMessage(e, 'Could not update the tenant.');
            }
        } finally {
            this.saving = false;
        }
    }
}
