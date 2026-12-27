import {Component, Input, OnInit, ChangeDetectionStrategy} from '@angular/core';
import {NgbActiveModal} from '@ng-bootstrap/ng-bootstrap';
import {focusFirstInvalid} from '../../../component/dialogs/focus-first-invalid';
import {AppService} from '../../../_services/app.service';
import {serverMessage} from '../../server-message';

@Component({
    selector: 'app-update-app',
    template: `
        <app-standard-dialog title="Update App" subtitle="Modify application details">
            <app-dialog-tab name="App Details">
                @if (errorMessage) {
                    <div class="alert alert-danger" role="alert">{{ errorMessage }}</div>
                }
                <div class="mb-3">
                    <label class="form-label">Client ID</label>
                    <div><code>{{ app.clientId }}</code></div>
                </div>
                <div class="mb-3">
                    <label class="form-label">Alias</label>
                    <div><code>{{ app.alias }}</code></div>
                </div>
                <form #formElement #updateAppForm="ngForm"
                    (ngSubmit)="updateAppForm.valid ? onSubmit() : focusFirstInvalid(formElement)">
                    <div class="mb-3">
                        <label for="name" class="form-label">Name</label>
                        <input #name="ngModel" type="text" class="form-control" id="name" [(ngModel)]="form.name"
                            name="name" required aria-describedby="name-error">
                        @if (name.errors && updateAppForm.submitted) {
                            <div class="alert alert-danger mt-2" role="alert" id="name-error">Name is required!</div>
                        }
                    </div>
                    <div class="mb-3">
                        <label for="appUrl" class="form-label">App URL</label>
                        <input #appUrl="ngModel" type="text" class="form-control" id="appUrl" [(ngModel)]="form.appUrl"
                            name="appUrl" required aria-describedby="appUrl-error">
                        @if (appUrl.errors && updateAppForm.submitted) {
                            <div class="alert alert-danger mt-2" role="alert" id="appUrl-error">App URL is required!</div>
                        }
                    </div>
                    <div class="mb-3">
                        <label for="description" class="form-label">Description</label>
                        <textarea class="form-control" id="description" [(ngModel)]="form.description" name="description"
                        rows="3"></textarea>
                    </div>
                    <hr>
                        <h6>Onboarding Settings</h6>
                        <div class="mb-3 form-check">
                            <input type="checkbox" class="form-check-input" id="onboardingEnabled"
                                [(ngModel)]="form.onboardingEnabled" name="onboardingEnabled">
                            <label class="form-check-label" for="onboardingEnabled">Enable tenant onboarding
                            callbacks</label>
                            <small class="form-text text-muted d-block">When enabled, the auth server will call your app's
                            onboard/offboard endpoints when tenants subscribe or unsubscribe.</small>
                        </div>
                        @if (form.onboardingEnabled) {
                            <div class="mb-3">
                                <label for="onboardingCallbackUrl" class="form-label">Onboarding Callback URL (optional)</label>
                                <input type="text" class="form-control" id="onboardingCallbackUrl"
                                    [(ngModel)]="form.onboardingCallbackUrl" name="onboardingCallbackUrl"
                                    placeholder="Leave empty to use App URL">
                                <small class="form-text text-muted">Base URL for onboarding callbacks. If empty, App URL will be
                                used.</small>
                            </div>
                        }
                    </form>
                </app-dialog-tab>

                <app-dialog-footer>
                    <button type="button" class="btn btn-primary" (click)="updateAppForm.onSubmit($event)" [disabled]="saving">Update</button>
                    <button type="button" class="btn btn-secondary" (click)="activeModal.dismiss()">Cancel</button>
                </app-dialog-footer>
            </app-standard-dialog>
    `,
    changeDetection: ChangeDetectionStrategy.Eager,
    standalone: false
})
export class UpdateAppComponent implements OnInit {
    readonly focusFirstInvalid = focusFirstInvalid;

    @Input() app: any;
    // A copy: `app` is the row of the list behind the dialog
    form: any = {};
    saving = false;
    errorMessage = '';

    constructor(
        public activeModal: NgbActiveModal,
        private appService: AppService,
    ) {
    }

    ngOnInit() {
        this.form = {
            name: this.app.name,
            appUrl: this.app.appUrl,
            description: this.app.description ?? '',
            onboardingEnabled: this.app.onboardingEnabled ?? true,
            onboardingCallbackUrl: this.app.onboardingCallbackUrl,
        };
    }

    async onSubmit() {
        if (this.saving) {
            return;
        }
        this.saving = true;
        this.errorMessage = '';
        try {
            const updated = await this.appService.updateApp(
                this.app.id,
                this.form.name,
                this.form.appUrl,
                this.form.description,
                this.form.onboardingEnabled,
                this.form.onboardingCallbackUrl || null
            );
            this.activeModal.close(updated);
        } catch (error) {
            console.error('Error updating app:', error);
            this.errorMessage = serverMessage(error, 'Could not update the app.');
        } finally {
            this.saving = false;
        }
    }
}
