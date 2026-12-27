import {Component, EventEmitter, OnInit, Output, ChangeDetectionStrategy} from '@angular/core';
import {NgbActiveModal} from '@ng-bootstrap/ng-bootstrap';
import {lastValueFrom} from 'rxjs';
import {AdminTenantService} from '../../../_services/admin-tenant.service';
import {MessageService} from '../../../component/toast/message.service';
import {errorMessage} from '../../error-message';

@Component({
    selector: 'app-create-tenant',
    template: `
        <app-standard-dialog
            title="Create Tenant"
            subtitle="Create a new tenant"
        >
            <app-dialog-tab name="Basic">
                <form
                    #createTenantForm="ngForm"
                    (ngSubmit)="createTenantForm.form.valid && onSubmit()"
                    name="createTenantForm"
                    novalidate
                >
                    <div class="mb-3 form-group">
                        <label
                            class="form-label control-label-required"
                            for="create.tenant.name"
                            >Name:
                        </label>
                        <input
                            #name="ngModel"
                            [(ngModel)]="form.name"
                            class="form-control"
                            id="create.tenant.name"
                            name="name"
                            required
                            type="text"
                        />
                        @if (name.errors && createTenantForm.submitted) {
                            <div
                                class="text-danger"
                                role="alert"
                            >
                                Name is required!
                            </div>
                        }
                    </div>
                    <div class="mb-3 form-group">
                        <label
                            class="form-label control-label-required"
                            for="create.tenant.domain"
                            >Domain:
                        </label>
                        <input
                            #domain="ngModel"
                            [(ngModel)]="form.domain"
                            aria-describedby="emailHelp"
                            class="form-control"
                            id="create.tenant.domain"
                            name="domain"
                            required
                            type="text"
                        />
                        @if (domain.errors && createTenantForm.submitted) {
                            <div
                                class="text-danger"
                                role="alert"
                            >
                                Domain is required!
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
                    (click)="createTenantForm.onSubmit($event)"
                    type="submit"
                    id="CREATE_TENANT_SUBMIT_BTN"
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
export class CreateTenantComponent implements OnInit {
    @Output() passEntry: EventEmitter<any> = new EventEmitter();

    submitting = false;
    /** Why the last attempt was refused; shown in the dialog, which stays open */
    errorMessage = '';

    form = {
        name: '',
        domain: '',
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
            const createdTenant = await lastValueFrom(
                this.adminTenantService.createTenant(
                    this.form.name,
                    this.form.domain,
                ),
            );
            this.messageService.add({
                severity: 'success',
                summary: 'Success',
                detail: 'Tenant Created',
            });
            this.passEntry.emit(createdTenant);
            this.activeModal.close(createdTenant);
        } catch (e) {
            this.errorMessage = errorMessage(e, 'The tenant could not be created. The domain may already be in use.');
        } finally {
            this.submitting = false;
        }
    }
}
