import {Component, OnInit, ViewChild, ChangeDetectionStrategy} from '@angular/core';
import {NgbActiveModal} from '@ng-bootstrap/ng-bootstrap';
import {NgForm} from '@angular/forms';
import {focusFirstInvalid} from '../../../component/dialogs/focus-first-invalid';
import {MessageService} from '../../../component/toast/message.service';
import {AppService} from '../../../_services/app.service';
import {serverMessage} from '../../server-message';

@Component({
    selector: 'app-create-app',
    template: `
        <app-standard-dialog title="Create App" subtitle="Add a new application to your tenant">
            <app-dialog-tab name="App Details">
                @if (errorMessage) {
                    <div class="alert alert-danger" role="alert">{{ errorMessage }}</div>
                }
                @if (!createdApp) {
                    <form #formElement #createAppForm="ngForm"
                        (ngSubmit)="createAppForm.valid ? onSubmit() : focusFirstInvalid(formElement)">
                        <div class="mb-3">
                            <label for="name" class="form-label">Name</label>
                            <input #name="ngModel" type="text" class="form-control" id="name" [(ngModel)]="app.name"
                                name="name" required aria-describedby="name-error">
                            @if (name.errors && createAppForm.submitted) {
                                <div class="alert alert-danger mt-2" role="alert" id="name-error">Name is required!</div>
                            }
                        </div>
                        <div class="mb-3">
                            <label for="alias" class="form-label">Alias</label>
                            <input #alias="ngModel" type="text" class="form-control" id="alias" [(ngModel)]="app.alias"
                                name="alias" required placeholder="e.g. my-app" aria-describedby="alias-error">
                            <small class="form-text text-muted">Lowercase alphanumeric with hyphens. Combined with your tenant
                            domain as the full alias.</small>
                            @if (alias.errors && createAppForm.submitted) {
                                <div class="alert alert-danger mt-2" role="alert" id="alias-error">Alias is required!</div>
                            }
                        </div>
                        <div class="mb-3">
                            <label for="appUrl" class="form-label">App URL</label>
                            <input #appUrl="ngModel" type="text" class="form-control" id="appUrl" [(ngModel)]="app.appUrl"
                                name="appUrl" required aria-describedby="appUrl-error">
                            @if (appUrl.errors && createAppForm.submitted) {
                                <div class="alert alert-danger mt-2" role="alert" id="appUrl-error">App URL is required!</div>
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
                    @if (!createdApp) {
                        <button type="button" class="btn btn-primary" (click)="ngForm.onSubmit($event)" [disabled]="saving"
                        >Create</button>
                    }
                    @if (createdApp) {
                        <button type="button" class="btn btn-primary" (click)="close()">Done</button>
                    }
                    <button type="button" class="btn btn-secondary"
                        (click)="activeModal.close()">{{ createdApp ? 'Cancel' : 'Cancel' }}
                    </button>
                </app-dialog-footer>
            </app-standard-dialog>
    `,
    changeDetection: ChangeDetectionStrategy.Eager,
    standalone: false
})
export class CreateAppComponent implements OnInit {
    @ViewChild(NgForm) ngForm!: NgForm;
    readonly focusFirstInvalid = focusFirstInvalid;

    app: any = {
        onboardingEnabled: true
    };
    tenantId?: string = undefined;
    createdApp: any = null;
    saving = false;
    errorMessage = '';

    constructor(
        public activeModal: NgbActiveModal,
        private appService: AppService,
        private messageService: MessageService,
    ) {
    }

    ngOnInit() {
    }

    async copyToClipboard(text: string) {
        try {
            await navigator.clipboard.writeText(text);
        } catch (e) {
            this.messageService.add({severity: 'error', summary: 'Error', detail: 'Copy not supported'});
        }
    }

    async onSubmit() {
        if (this.saving) {
            return;
        }
        this.errorMessage = '';
        if (!this.tenantId) {
            this.errorMessage = 'The tenant is not loaded. Please reload the page.';
            return;
        }
        this.saving = true;
        try {
            const result = await this.appService.createApp(
                this.tenantId,
                this.app.name,
                this.app.alias,
                this.app.appUrl,
                this.app.description,
                this.app.onboardingEnabled,
                this.app.onboardingCallbackUrl || undefined
            );
            this.createdApp = result;
        } catch (error) {
            console.error('Error creating app:', error);
            this.errorMessage = serverMessage(error, 'Could not create the app.');
        } finally {
            this.saving = false;
        }
    }

    close() {
        this.activeModal.close(this.createdApp || this.app);
    }
}
