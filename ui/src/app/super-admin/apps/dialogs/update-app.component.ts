import {Component, Input, OnInit, ChangeDetectionStrategy} from '@angular/core';
import {NgbActiveModal} from '@ng-bootstrap/ng-bootstrap';
import {AppService} from '../../../_services/app.service';
import {errorMessage} from '../../error-message';

@Component({
    selector: 'app-update-app',
    template: `
        <app-standard-dialog title="Update App" subtitle="Modify application details">
            <app-dialog-tab name="App Details">
                <div class="mb-3">
                    <div class="form-label">Client ID</div>
                    <div><code id="APP_CLIENT_ID">{{ app.client?.clientId }}</code></div>
                </div>
                <div class="mb-3">
                    <div class="form-label">Alias</div>
                    <div><code id="APP_ALIAS">{{ app.client?.alias }}</code></div>
                </div>
                <form (ngSubmit)="onSubmit()">
                    <div class="mb-3">
                        <label for="name" class="form-label">Name</label>
                        <input type="text" class="form-control" id="name" [(ngModel)]="form.name" name="name" required>
                    </div>
                    <div class="mb-3">
                        <label for="appUrl" class="form-label">App URL</label>
                        <input type="text" class="form-control" id="appUrl" [(ngModel)]="form.appUrl" name="appUrl"
                            required>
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
                    @if (errorMessage) {
                        <div class="alert alert-danger w-100 mb-0" role="alert">
                            {{ errorMessage }}
                        </div>
                    }
                    <button type="button" class="btn btn-primary" (click)="onSubmit()" [disabled]="submitting">Update
                    </button>
                    <button type="button" class="btn btn-secondary" (click)="activeModal.dismiss()">Cancel</button>
                </app-dialog-footer>
            </app-standard-dialog>
    `,
    changeDetection: ChangeDetectionStrategy.Eager,
    standalone: false
})
export class UpdateAppComponent implements OnInit {
    @Input() app: any;

    /** What is being edited: the app of the list stays as it is until it is saved */
    form: any = {};

    submitting = false;
    /** Why the last attempt was refused; shown in the dialog, which stays open */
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
        if (this.submitting) {
            return;
        }
        this.submitting = true;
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
        } catch (e) {
            this.errorMessage = errorMessage(e, 'The app could not be updated. The tenant may already have an app with this name.');
        } finally {
            this.submitting = false;
        }
    }
}
