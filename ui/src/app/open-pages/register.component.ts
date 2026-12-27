import {Component, ElementRef, OnInit, ViewChild, ChangeDetectionStrategy} from '@angular/core';
import {Router} from '@angular/router';
import {AuthService} from '../_services/auth.service';
import {SessionService} from '../_services/session.service';
import {extractErrorMessage} from '../_helpers/extract-error-message';
import {PASSWORD_PATTERN, PASSWORD_RULE} from './password-rule';
import {FormBuilder, FormGroup, Validators} from '@angular/forms';
import {MessageService} from '../component/toast/message.service';

const DOMAIN_TAKEN = 'This domain is registered already. Choose another one, '
    + 'or ask the administrator of that organization to add you.';

@Component({
    selector: 'app-register',
    template: `
        <app-open-navbar></app-open-navbar>
        <app-centered-card imageUrl="/assets/logo.svg">
            @if (loading) {
                <div class="align-middle text-center" style="padding-top:25%">
                    <div class="spinner-border m-5" role="status">
                        <span class="visually-hidden">Loading...</span>
                    </div>
                </div>
            }

            <h1 class="h4 text-center mt-3">Register your organization</h1>

            <form (ngSubmit)="onSubmit()" [formGroup]="registerForm" class="mt-3" novalidate>
                <!-- STEP 1: Company fields (currentStep=1) -->
                <div>
                    <div class="form-group">
                        <label for="orgName">Organization</label>
                        <div class="input-group">
                            <input class="form-control" formControlName="orgName" id="orgName"
                                [readonly]="currentStep != 1"
                                type="text" autocomplete="organization" placeholder="Organization"
                                aria-describedby="orgName-error"/>
                        </div>
                        @if (registerForm.get('orgName')?.errors && (registerForm.get('orgName')?.touched || registerForm.get('orgName')?.dirty)) {
                            <div
                                class="alert alert-danger mt-2" role="alert" id="orgName-error">
                                Organization is required
                            </div>
                        }
                    </div>
                    <div class="form-group mt-3">
                        <label for="domain">Domain</label>
                        <div class="input-group">
                            <input #domainInput class="form-control" formControlName="domain" id="domain"
                                [readonly]="currentStep != 1"
                                type="text" autocomplete="off" placeholder="Domain"
                                autocapitalize="none" autocorrect="off" spellcheck="false"
                                aria-describedby="domain-error"/>
                        </div>
                        @if (registerForm.get('domain')?.errors && (registerForm.get('domain')?.touched || registerForm.get('domain')?.dirty)) {
                            <div
                                class="alert alert-danger mt-2" role="alert" id="domain-error">
                                @if (registerForm.get('domain')?.errors?.['required']) {
                                    <div>Domain is required</div>
                                }
                                {{ registerForm.get('domain')?.errors?.['refused'] }}
                            </div>
                        }
                    </div>
                    @if (currentStep==1) {
                        <div class="d-grid gap-2 py-3">
                            <button class="btn btn-primary btn-block btn-lg" type="submit">
                                Next
                            </button>
                        </div>
                    }
                </div>
                <!-- STEP 2: Username, Email, Password (currentStep=2) -->
                @if (currentStep === 2) {
                    <div>
                        <!-- Above the fields: a message that comes up below one of them must not move it away -->
                        <button (click)="currentStep = 1" [disabled]="loading" class="btn btn-link px-0" type="button">
                            Back
                        </button>
                        <div class="form-group">
                            <label for="username">Username</label>
                            <div class="input-group">
                                <input #nameInput class="form-control" formControlName="username" id="username" type="text"
                                    autocomplete="name" placeholder="Username" aria-describedby="username-error"/>
                            </div>
                            @if (registerForm.get('username')?.errors && (registerForm.get('username')?.touched || registerForm.get('username')?.dirty)) {
                                <div
                                    class="alert alert-danger mt-2" role="alert" id="username-error">
                                    @if (registerForm.get('username')?.errors?.['required']) {
                                        <div>Username is required</div>
                                    }
                                    @if (registerForm.get('username')?.errors?.['minlength']) {
                                        <div>Username must be at least 3
                                            characters
                                        </div>
                                    }
                                    @if (registerForm.get('username')?.errors?.['maxlength']) {
                                        <div>Username must be at most 20
                                            characters
                                        </div>
                                    }
                                </div>
                            }
                        </div>
                        <div class="form-group mt-3">
                            <label for="email">Email</label>
                            <div class="input-group">
                                <input class="form-control" formControlName="email" id="email" type="email"
                                    autocomplete="username" placeholder="Email" aria-describedby="email-error"/>
                            </div>
                            @if (registerForm.get('email')?.errors && (registerForm.get('email')?.touched || registerForm.get('email')?.dirty)) {
                                <div
                                    class="alert alert-danger mt-2" role="alert" id="email-error">
                                    @if (registerForm.get('email')?.errors?.['required']) {
                                        <div>Email is required</div>
                                    }
                                    @if (registerForm.get('email')?.errors?.['email']) {
                                        <div>Must be a valid email
                                            address
                                        </div>
                                    }
                                </div>
                            }
                        </div>
                        <div class="form-group mt-3">
                            <label for="password">Password</label>
                            <div class="input-group">
                                <input [type]="'password'" class="form-control" formControlName="password" id="password"
                                    autocomplete="new-password" placeholder="Password"
                                    aria-describedby="password-rule password-error"/>
                            </div>
                            <div class="form-text" id="password-rule">{{ passwordRule }}</div>
                            @if (registerForm.get('password')?.errors && (registerForm.get('password')?.touched || registerForm.get('password')?.dirty)) {
                                <div
                                    class="alert alert-danger mt-2" role="alert" id="password-error">
                                    @if (registerForm.get('password')?.errors?.['required']) {
                                        <div>Password is required
                                        </div>
                                    }
                                    @if (registerForm.get('password')?.errors?.['pattern']) {
                                        <div>
                                            The password must have {{ passwordRule }}
                                        </div>
                                    }
                                </div>
                            }
                        </div>
                        <div class="d-grid gap-2 py-3">
                            <button [disabled]="registerForm.invalid || loading" class="btn btn-primary btn-block btn-lg">
                                Create Tenant
                            </button>
                        </div>
                    </div>
                }
                <!-- Show error if sign up failed -->
                @if (isSignUpFailed) {
                    <div class="alert alert-warning" role="alert">
                        Registration failed!<br/>
                        {{ errorMessage }}
                    </div>
                }
            </form>

            <div class="d-flex justify-content-evenly">
                <a class="mt-1" routerLink="/login">
                    Login
                </a>
            </div>
        </app-centered-card>
    `,
    styles: [`
        label {
            display: block;
            margin-top: 10px;
        }

        .card-container.card {
            max-width: 400px !important;
            padding: 40px 40px;
        }

        .card {
            background-color: var(--bs-card-bg, #f7f7f7);
            padding: 20px 25px 30px;
            margin: 0 auto 25px;
            margin-top: 50px;
            border-radius: 2px;
            box-shadow: 0px 2px 2px rgba(0, 0, 0, 0.3);
            transition: background-color 0.3s ease, box-shadow 0.3s ease;
        }

        .profile-img-card {
            width: 96px;
            height: 96px;
            margin: 0 auto 10px;
            display: block;
            border-radius: 50%;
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

        [data-bs-theme="dark"] a {
            color: var(--bs-link-color, #0d6efd);
            transition: color 0.3s ease;
        }

        [data-bs-theme="dark"] a:hover {
            color: var(--bs-link-hover-color, #0a58ca);
            text-decoration: underline;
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
export class RegisterComponent implements OnInit {
    // Reactive form
    registerForm!: FormGroup;

    // Additional states
    isSignUpFailed = false;
    errorMessage = '';
    loading = false;

    // For multi-step flow
    currentStep = 1;
    readonly passwordRule = PASSWORD_RULE;

    @ViewChild('domainInput') private domainInput!: ElementRef<HTMLInputElement>;
    @ViewChild('nameInput') private nameInput?: ElementRef<HTMLInputElement>;

    constructor(
        private authService: AuthService,
        private sessionService: SessionService,
        private router: Router,
        private fb: FormBuilder,
        private messageService: MessageService
    ) {
    }

    ngOnInit(): void {
        // Initialize form controls with validation
        const controls: any = {
            username: [
                '',
                [
                    Validators.required,
                    Validators.minLength(3),
                    Validators.maxLength(20),
                ],
            ],
            email: ['', [Validators.required, Validators.email]],
            password: ['', [Validators.required, Validators.pattern(PASSWORD_PATTERN)]],
            orgName: ['', [Validators.required]],
            domain: ['', [Validators.required]],
        };

        this.registerForm = this.fb.group(controls);
    }

    onNextClick(): void {
        const {orgName, domain} = this.registerForm.value;
        if (
            !orgName ||
            !domain ||
            this.registerForm.get('orgName')!.invalid ||
            this.registerForm.get('domain')!.invalid
        ) {
            this.registerForm.get('orgName')!.markAsTouched();
            this.registerForm.get('domain')!.markAsTouched();
            return; // remain on step 1 if invalid
        }
        this.currentStep = 2;
        setTimeout(() => this.nameInput?.nativeElement.focus());
    }

    async onSubmit(): Promise<void> {
        // If at step 1, move to step 2 first
        if (this.currentStep === 1) {
            this.onNextClick();
            return;
        }

        // Abort if entire form is invalid (step 2 fields are part of the same form)
        if (this.registerForm.invalid) {
            return;
        }

        // Extract form values
        const {username, email, password, orgName, domain} =
            this.registerForm.value;
        this.isSignUpFailed = false;
        this.loading = true;

        try {
            await this.authService.registerTenant(
                username,
                email,
                password,
                orgName,
                domain,
            );

            // Show success toast
            this.messageService.add({
                severity: 'success',
                summary: 'Success',
                detail: 'Registration successful! Please check your email for verification.'
            });

            // The login page keeps saying what to do next, and knows the new tenant's client:
            // its ID is the domain
            await this.endSession();
            await this.router.navigate(['/login'], {
                queryParams: {notice: 'registered', client_id: domain, redirect_uri: '/home'},
            });
        } catch (e: any) {
            console.error(e);
            const problem = extractErrorMessage(e, 'Registration failed. Please try again.');
            if (e.status === 400 && /^domain/i.test(problem)) {
                this.askForAnotherDomain(/already/i.test(problem) ? DOMAIN_TAKEN : problem);
                return;
            }
            this.isSignUpFailed = true;
            // The message must not tell that an address has an account
            this.errorMessage = e.status === 409
                ? 'These details can’t be used to register. If you have an account already, log in with it or use another email address.'
                : problem;

            // Show error toast
            this.messageService.add({
                severity: 'error',
                summary: 'Error',
                detail: this.errorMessage
            });
        } finally {
            this.loading = false;
        }
    }

    /** Back to step 1. What the user has typed so far stays, also in step 2. */
    private askForAnotherDomain(reason: string): void {
        this.currentStep = 1;
        this.registerForm.get('domain')!.setErrors({refused: reason});
        // The field is read-only until the view has been updated
        setTimeout(() => this.domainInput.nativeElement.focus());
    }

    /** Whoever is signed in in this tab is not the new administrator. */
    private async endSession(): Promise<void> {
        const refreshToken = this.sessionService.getRefreshToken();
        if (refreshToken) {
            await this.authService.logout(refreshToken).catch((e) => console.error(e));
        }
        this.sessionService.clearSession();
    }
}
