import {Component, OnInit, ChangeDetectionStrategy} from '@angular/core';
import {FormBuilder, FormGroup, Validators} from '@angular/forms';
import {MessageService} from '../component/toast/message.service';
import {HttpClient} from '@angular/common/http';
import {ActivatedRoute, Params, Router} from '@angular/router';
import {firstValueFrom} from 'rxjs';
import {extractErrorMessage} from '../_helpers/extract-error-message';
import {carriedParams} from './app-request';
import {ClientInfo, ClientInfoService} from './client-info.service';
import {PASSWORD_PATTERN, PASSWORD_RULE} from './password-rule';

const API_URL = '/api/oauth';

/**
 * Sets a new password through the link of an email. The link of an invitation comes here, too: it is for someone
 * who has never had a password, so they also say their name.
 */
@Component({
    selector: 'app-reset-password',
    template: `
        <app-open-navbar></app-open-navbar>
        <app-centered-card
            imageUrl="/assets/logo.svg"
        >
            @if (loading) {
                <div class="align-middle text-center" style="padding-top:25%">
                    <div class="spinner-border m-5" role="status">
                        <span class="visually-hidden">Loading...</span>
                    </div>
                </div>
            }

            @if (isLinkInvalid) {
                <div class="alert alert-warning" role="alert">
                    <h1 class="h4 alert-heading">This link can’t be used any more</h1>
                    <p>
                        It has expired or was used before. If you have set your {{ invitation ? '' : 'new' }} password
                        already, log in with it.
                    </p>
                    <a class="btn btn-primary" [routerLink]="['/forgot-password']" [queryParams]="linkParams">
                        Send a new link
                    </a>
                </div>
            }

            @if (!isPasswordReset && !isLinkInvalid) {
                <div>
                    @if (!invitation) {
                        <h1 class="h2 text-center mb-4">Reset Password</h1>
                        <p class="text-center mb-4">Please enter your new password below.</p>
                    }
                    @if (invitation) {
                        <h1 class="h2 text-center mb-4">Set Up Your Account</h1>
                        @if (client) {
                            <p class="text-center mb-2">You’ve been added to</p>
                            <app-client-name [client]="client"></app-client-name>
                        }
                    }
                    <form
                        (ngSubmit)="resetPasswordForm.valid && onSubmit()"
                        [formGroup]="resetPasswordForm"
                        class="mt-3"
                        novalidate
                    >
                        @if (invitation) {
                            <div class="form-group">
                                <label for="name">Name</label>
                                <input
                                    type="text"
                                    class="form-control"
                                    formControlName="name"
                                    id="name"
                                    autocomplete="name"
                                    placeholder="Enter your name"
                                    aria-describedby="name-error"
                                />
                                @if (resetPasswordForm.get('name')?.errors && (resetPasswordForm.get('name')?.touched || resetPasswordForm.get('name')?.dirty)) {
                                    <div
                                        class="alert alert-danger mt-2"
                                        role="alert"
                                        id="name-error">
                                        @if (resetPasswordForm.get('name')?.errors?.['required']) {
                                            <div>
                                                Name is required
                                            </div>
                                        }
                                        @if (resetPasswordForm.get('name')?.errors?.['minlength']) {
                                            <div>
                                                Name must be at least 3 characters
                                            </div>
                                        }
                                        @if (resetPasswordForm.get('name')?.errors?.['maxlength']) {
                                            <div>
                                                Name must be at most 20 characters
                                            </div>
                                        }
                                    </div>
                                }
                            </div>
                        }
                        <div class="form-group">
                            <label for="password">{{ invitation ? 'Password' : 'New Password' }}</label>
                            <div class="input-group">
                                <input
                                    [type]="isPasswordVisible ? 'text' : 'password'"
                                    class="form-control"
                                    formControlName="password"
                                    id="password"
                                    autocomplete="new-password"
                                    [placeholder]="invitation ? 'Choose a password' : 'Enter new password'"
                                    aria-describedby="password-rule password-error"
                                />
                                <button
                                    (click)="isPasswordVisible = !isPasswordVisible"
                                    class="input-group-text"
                                    type="button"
                                    aria-label="Toggle password visibility"
                                >
                                    <i class="fa {{ !isPasswordVisible ? 'fa-eye' : 'fa-eye-slash' }}"></i>
                                </button>
                            </div>
                            <div class="form-text" id="password-rule">{{ passwordRule }}</div>
                            @if (resetPasswordForm.get('password')?.errors && (resetPasswordForm.get('password')?.touched || resetPasswordForm.get('password')?.dirty)) {
                                <div
                                    class="alert alert-danger mt-2"
                                    role="alert"
                                    id="password-error">
                                    @if (resetPasswordForm.get('password')?.errors?.['required']) {
                                        <div>
                                            Password is required
                                        </div>
                                    }
                                    @if (resetPasswordForm.get('password')?.errors?.['pattern']) {
                                        <div>
                                            The password must have {{ passwordRule }}
                                        </div>
                                    }
                                </div>
                            }
                        </div>
                        <div class="form-group mt-3">
                            <label for="confirmPassword">{{ invitation ? 'Confirm Password' : 'Confirm New Password' }}</label>
                            <div class="input-group">
                                <input
                                    [type]="isConfirmPasswordVisible ? 'text' : 'password'"
                                    class="form-control"
                                    formControlName="confirmPassword"
                                    id="confirmPassword"
                                    autocomplete="new-password"
                                    [placeholder]="invitation ? 'Enter it again' : 'Confirm new password'"
                                    aria-describedby="confirmPassword-error"
                                />
                                <button
                                    (click)="isConfirmPasswordVisible = !isConfirmPasswordVisible"
                                    class="input-group-text"
                                    type="button"
                                    aria-label="Toggle confirm password visibility"
                                >
                                    <i class="fa {{ !isConfirmPasswordVisible ? 'fa-eye' : 'fa-eye-slash' }}"></i>
                                </button>
                            </div>
                            @if (resetPasswordForm.get('confirmPassword')?.errors && (resetPasswordForm.get('confirmPassword')?.touched || resetPasswordForm.get('confirmPassword')?.dirty)) {
                                <div
                                    class="alert alert-danger mt-2"
                                    role="alert"
                                    id="confirmPassword-error">
                                    @if (resetPasswordForm.get('confirmPassword')?.errors?.['required']) {
                                        <div>
                                            Please confirm your password
                                        </div>
                                    }
                                    @if (resetPasswordForm.get('confirmPassword')?.errors?.['passwordMismatch']) {
                                        <div>
                                            Passwords do not match
                                        </div>
                                    }
                                </div>
                            }
                        </div>
                        <div class="form-group d-grid gap-2 py-3">
                            <button [disabled]="resetPasswordForm.invalid || loading"
                                class="btn btn-primary btn-block btn-lg">
                                {{ invitation ? 'Set Up Account' : 'Reset Password' }}
                            </button>
                        </div>
                        @if (errorMessage) {
                            <div class="alert alert-danger" role="alert">
                                {{ errorMessage }}
                            </div>
                        }
                    </form>
                </div>
            }

            @if (isPasswordReset) {
                <div class="alert alert-success" role="status">
                    <h1 class="h4 alert-heading">{{ invitation ? 'Your Account Is Ready!' : 'Password Reset Successful!' }}</h1>
                    @if (!invitation) {
                        <p>Your password has been reset successfully.</p>
                    }
                    <p class="mb-0">You will be redirected to the login page in a few seconds...</p>
                </div>
            }

            <div class="d-flex justify-content-center mt-3">
                <a class="mt-1" routerLink="/login" [queryParams]="linkParams">
                    Back to Login
                </a>
            </div>
        </app-centered-card>
    `,
    styles: [`
        .card-container {
            max-width: 400px;
            margin: 0 auto;
            padding: 20px;
        }

        .profile-img-card {
            width: 96px;
            height: 96px;
            margin: 0 auto 10px;
            display: block;
            border-radius: 50%;
        }

        .form-group {
            margin-bottom: 1rem;
        }

        .alert {
            margin-top: 1rem;
        }

        .btn-block {
            width: 100%;
        }

        .input-group-text {
            cursor: pointer;
        }

        [data-bs-theme="dark"] .card {
            background-color: var(--bs-dark, #212529);
            border-color: var(--bs-border-color, #495057);
            box-shadow: 0px 2px 2px rgba(0, 0, 0, 0.5);
        }

        [data-bs-theme="dark"] .form-control {
            background-color: var(--bs-dark, #212529);
            border-color: var(--bs-border-color, #495057);
            color: var(--bs-body-color, #f8f9fa);
            transition: background-color 0.3s ease, border-color 0.3s ease, color 0.3s ease;
        }

        [data-bs-theme="dark"] .form-control:focus {
            background-color: var(--bs-dark, #212529);
            border-color: var(--bs-primary, #0d6efd);
            color: var(--bs-body-color, #f8f9fa);
            box-shadow: 0 0 0 0.25rem rgba(13, 110, 253, 0.25);
        }

        [data-bs-theme="dark"] .form-control:hover {
            border-color: var(--bs-primary, #0d6efd);
        }

        [data-bs-theme="dark"] .input-group-text {
            background-color: var(--bs-dark, #212529);
            border-color: var(--bs-border-color, #495057);
            color: var(--bs-body-color, #f8f9fa);
            transition: background-color 0.3s ease, border-color 0.3s ease, color 0.3s ease;
        }

        [data-bs-theme="dark"] label {
            color: var(--bs-body-color, #f8f9fa);
            transition: color 0.3s ease;
        }

        [data-bs-theme="dark"] .alert-danger {
            background-color: var(--bs-danger-bg-subtle, rgba(220, 53, 69, 0.15));
            border-color: var(--bs-danger-border-subtle, rgba(220, 53, 69, 0.3));
            color: var(--bs-danger-text-emphasis, #ea868f);
            transition: background-color 0.3s ease, border-color 0.3s ease, color 0.3s ease;
        }

        [data-bs-theme="dark"] .alert-success {
            background-color: var(--bs-success-bg-subtle, rgba(25, 135, 84, 0.15));
            border-color: var(--bs-success-border-subtle, rgba(25, 135, 84, 0.3));
            color: var(--bs-success-text-emphasis, #75b798);
            transition: background-color 0.3s ease, border-color 0.3s ease, color 0.3s ease;
        }

        [data-bs-theme="dark"] .btn-primary {
            background-color: var(--bs-primary, #0d6efd);
            border-color: var(--bs-primary, #0d6efd);
            transition: background-color 0.3s ease, border-color 0.3s ease;
        }

        [data-bs-theme="dark"] .btn-primary:hover {
            background-color: var(--bs-primary-dark, #0b5ed7);
            border-color: var(--bs-primary-dark, #0b5ed7);
        }

        [data-bs-theme="dark"] .btn-primary:focus {
            box-shadow: 0 0 0 0.25rem rgba(13, 110, 253, 0.25);
        }
    `],
    changeDetection: ChangeDetectionStrategy.Eager,
    standalone: false
})
export class ResetPasswordComponent implements OnInit {
    invitation = false;
    /** The tenant that the invitation is for */
    client: ClientInfo | null = null;
    resetPasswordForm: FormGroup;
    loading = false;
    isPasswordReset = false;
    isLinkInvalid = false;
    linkParams: Params = {};
    readonly passwordRule = PASSWORD_RULE;
    errorMessage = '';
    token: string = '';
    isPasswordVisible = false;
    isConfirmPasswordVisible = false;

    constructor(
        private fb: FormBuilder,
        private http: HttpClient,
        private messageService: MessageService,
        private route: ActivatedRoute,
        private router: Router,
        private clientInfoService: ClientInfoService,
    ) {
        this.resetPasswordForm = this.fb.group({
            password: ['', [Validators.required, Validators.pattern(PASSWORD_PATTERN)]],
            confirmPassword: ['', [Validators.required]]
        }, {
            validator: this.passwordMatchValidator
        });
    }

    async ngOnInit(): Promise<void> {
        this.token = this.route.snapshot.params['token'];
        this.linkParams = carriedParams(this.route.snapshot.queryParamMap);
        if (!this.token) {
            this.router.navigate(['/login']);
        }
        this.invitation = this.route.snapshot.data['invitation'] === true;
        if (this.invitation) {
            this.resetPasswordForm.addControl('name', this.fb.control('', [
                Validators.required, Validators.minLength(3), Validators.maxLength(20),
            ]));
            const clientId = this.linkParams['client_id'];
            this.client = clientId ? await this.clientInfoService.find(clientId) : null;
        }
    }

    passwordMatchValidator(form: FormGroup) {
        const password = form.get('password');
        const confirmPassword = form.get('confirmPassword');

        if (password?.value !== confirmPassword?.value) {
            confirmPassword?.setErrors({passwordMismatch: true});
        } else {
            confirmPassword?.setErrors(null);
        }
    }

    async onSubmit() {
        if (this.resetPasswordForm.invalid) return;

        this.loading = true;
        this.errorMessage = '';

        try {
            await firstValueFrom(this.http.post(
                `${API_URL}/reset-password/${this.token}`,
                {password: this.resetPasswordForm.value.password, name: this.resetPasswordForm.value.name?.trim()}
            ));

            this.isPasswordReset = true;
            this.messageService.add({
                severity: 'success',
                summary: 'Success',
                detail: this.invitation ? 'Your account is ready' : 'Your password has been reset successfully'
            });

            // Redirect to login after 3 seconds
            setTimeout(() => {
                const notice = this.invitation ? 'account-ready' : 'password-changed';
                this.router.navigate(['/login'], {queryParams: {...this.linkParams, notice}});
            }, 3000);
        } catch (error: any) {
            if (error.status === 401) {
                this.isLinkInvalid = true;
                return;
            }
            this.errorMessage = extractErrorMessage(
                error, this.invitation ? 'Failed to set up the account' : 'Failed to reset password',
            );
            this.messageService.add({
                severity: 'error',
                summary: 'Error',
                detail: this.errorMessage
            });
        } finally {
            this.loading = false;
        }
    }
}
