import {Component, OnInit, ViewChild, ChangeDetectionStrategy} from '@angular/core';
import {NgbActiveModal} from '@ng-bootstrap/ng-bootstrap';
import {NgForm} from '@angular/forms';
import {focusFirstInvalid} from '../../../component/dialogs/focus-first-invalid';
import {AppService} from '../../../_services/app.service';
import {HttpClient, HttpHeaders} from '@angular/common/http';
import {lastValueFrom} from 'rxjs';
import {errorMessage} from '../../error-message';

@Component({
    selector: 'app-create-app-admin',
    template: `
        <app-standard-dialog title="Create App" subtitle="Add a new application">
            <app-dialog-tab name="App Details">
                @if (!createdApp) {
                    <form #formElement #createAppForm="ngForm"
                        (ngSubmit)="createAppForm.valid ? onSubmit() : focusFirstInvalid(formElement)">
                        <div class="mb-3">
                            <label for="tenantSelect" class="form-label">Owner Tenant</label>
                            <select #tenantSelect="ngModel" class="form-select" id="tenantSelect" [(ngModel)]="tenantId"
                                name="tenantSelect" required aria-describedby="tenantSelect-error">
                                <option [ngValue]="undefined" disabled>Select a tenant</option>
                                @for (t of tenants; track t) {
                                    <option [ngValue]="t.id">{{ t.name }} ({{ t.domain }})</option>
                                }
                            </select>
                            @if (tenantSelect.errors && createAppForm.submitted) {
                                <div class="text-danger" role="alert" id="tenantSelect-error">Owner Tenant is required!</div>
                            }
                        </div>
                        <div class="mb-3">
                            <label for="name" class="form-label">Name</label>
                            <input #name="ngModel" type="text" class="form-control" id="name" [(ngModel)]="app.name"
                                name="name" required aria-describedby="name-error">
                            @if (name.errors && createAppForm.submitted) {
                                <div class="text-danger" role="alert" id="name-error">Name is required!</div>
                            }
                        </div>
                        <div class="mb-3">
                            <label for="alias" class="form-label">Alias</label>
                            <input #alias="ngModel" type="text" class="form-control" id="alias" [(ngModel)]="app.alias"
                                name="alias" required placeholder="e.g. my-app" aria-describedby="alias-error">
                            <small class="form-text text-muted">Lowercase alphanumeric with hyphens. Combined with tenant domain
                            as the full alias.</small>
                            @if (alias.errors && createAppForm.submitted) {
                                <div class="text-danger" role="alert" id="alias-error">Alias is required!</div>
                            }
                        </div>
                        <div class="mb-3">
                            <label for="appUrl" class="form-label">App URL</label>
                            <input #appUrl="ngModel" type="text" class="form-control" id="appUrl" [(ngModel)]="app.appUrl"
                                name="appUrl" required aria-describedby="appUrl-error">
                            @if (appUrl.errors && createAppForm.submitted) {
                                <div class="text-danger" role="alert" id="appUrl-error">App URL is required!</div>
                            }
                        </div>
                        <div class="mb-3">
                            <label for="description" class="form-label">Description</label>
                            <textarea class="form-control" id="description" [(ngModel)]="app.description" name="description"
                            rows="3"></textarea>
                        </div>
                        <hr>
                            <h6>Onboarding Settings</h6>
                            <div class="mb-3 form-check">
                                <input type="checkbox" class="form-check-input" id="onboardingEnabled"
                                    [(ngModel)]="app.onboardingEnabled" name="onboardingEnabled">
                                <label class="form-check-label" for="onboardingEnabled">Enable tenant onboarding
                                callbacks</label>
                                <small class="form-text text-muted d-block">When enabled, the auth server will call your app's
                                onboard/offboard endpoints when tenants subscribe or unsubscribe.</small>
                            </div>
                            @if (app.onboardingEnabled) {
                                <div class="mb-3">
                                    <label for="onboardingCallbackUrl" class="form-label">Onboarding Callback URL (optional)</label>
                                    <input type="text" class="form-control" id="onboardingCallbackUrl"
                                        [(ngModel)]="app.onboardingCallbackUrl" name="onboardingCallbackUrl"
                                        placeholder="Leave empty to use App URL">
                                    <small class="form-text text-muted">Base URL for onboarding callbacks. If empty, App URL will be
                                    used.</small>
                                </div>
                            }
                        </form>
                    }
                    @if (createdApp) {
                        <div class="app-created-info">
                            <div class="alert alert-success">App created successfully</div>
                            <div class="mb-2">
                                <strong>Client ID:</strong>
                                <code>{{ createdApp.clientId }}</code>
                                <button class="btn btn-sm btn-outline-secondary ms-2"
                                    (click)="copyToClipboard(createdApp.clientId)">Copy
                                </button>
                            </div>
                            <div class="mb-2">
                                <strong>Alias:</strong>
                                <code>{{ createdApp.alias }}</code>
                                <button class="btn btn-sm btn-outline-secondary ms-2"
                                    (click)="copyToClipboard(createdApp.alias)">Copy
                                </button>
                            </div>
                        </div>
                    }
                </app-dialog-tab>

                <app-dialog-footer>
                    @if (errorMessage) {
                        <div class="alert alert-danger w-100 mb-0" role="alert">
                            {{ errorMessage }}
                        </div>
                    }
                    @if (!createdApp) {
                        <button type="button" class="btn btn-primary" (click)="ngForm.onSubmit($event)" [disabled]="submitting"
                            >Create
                        </button>
                    }
                    @if (createdApp) {
                        <button type="button" class="btn btn-primary" (click)="close()">Done</button>
                    }
                    @if (!createdApp) {
                        <button type="button" class="btn btn-secondary" (click)="activeModal.dismiss()"
                            >Cancel
                        </button>
                    }
                </app-dialog-footer>
            </app-standard-dialog>
    `,
    changeDetection: ChangeDetectionStrategy.Eager,
    standalone: false
})
export class CreateAppAdminComponent implements OnInit {
    @ViewChild(NgForm) ngForm!: NgForm;
    readonly focusFirstInvalid = focusFirstInvalid;

    app: any = {
        onboardingEnabled: true
    };
    tenantId?: string = undefined;
    tenants: any[] = [];
    createdApp: any = null;

    submitting = false;
    /** Why the last attempt was refused; shown in the dialog, which stays open */
    errorMessage = '';

    constructor(
        public activeModal: NgbActiveModal,
        private appService: AppService,
        private http: HttpClient,
    ) {
    }

    async ngOnInit() {
        await this.loadTenants();
    }

    copyToClipboard(text: string) {
        navigator.clipboard.writeText(text);
    }

    async onSubmit() {
        if (!this.tenantId || this.submitting) {
            return;
        }
        this.submitting = true;
        this.errorMessage = '';
        try {
            this.createdApp = await this.appService.createApp(
                this.tenantId,
                this.app.name,
                this.app.alias,
                this.app.appUrl,
                this.app.description,
                this.app.onboardingEnabled,
                this.app.onboardingCallbackUrl || undefined
            );
        } catch (e) {
            this.errorMessage = errorMessage(e, 'The app could not be created. The tenant may already have an app with this name.');
        } finally {
            this.submitting = false;
        }
    }

    close() {
        this.activeModal.close(this.createdApp || this.app);
    }

    private async loadTenants() {
        try {
            const result = await lastValueFrom(
                this.http.post<{ data: any[] }>('/api/search/Tenants', {
                    pageNo: 0,
                    pageSize: 1000,
                    where: [],
                    orderBy: [{field: 'name', order: 'asc'}],
                    expand: [],
                }, {headers: new HttpHeaders({'Content-Type': 'application/json'})})
            );
            this.tenants = result.data || [];
        } catch (e) {
            console.error('Failed to load tenants', e);
        }
    }
}
