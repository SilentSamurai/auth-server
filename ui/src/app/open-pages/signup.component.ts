import {Component, OnInit, ChangeDetectionStrategy} from '@angular/core';
import {FormBuilder, FormGroup, Validators} from '@angular/forms';
import {ActivatedRoute, Params} from '@angular/router';
import {MessageService} from '../component/toast/message.service';
import {AuthService} from '../_services/auth.service';
import {extractErrorMessage} from '../_helpers/extract-error-message';
import {carriedParams, loginUrl} from './app-request';
import {ClientInfo, ClientInfoService} from './client-info.service';
import {PASSWORD_PATTERN, PASSWORD_RULE} from './password-rule';

@Component({
    selector: 'app-signup',
    template: `
        <app-open-navbar></app-open-navbar>
        <app-centered-card imageUrl="/assets/logo.svg">
            <h1 class="h4 text-center mt-3">Sign up</h1>
            @if (client) {
                <app-client-name [client]="client"></app-client-name>
            }

            @if (loading) {
                <div class="align-middle text-center" style="padding-top:25%">
                    <div class="spinner-border m-5" role="status">
                        <span class="visually-hidden">Loading...</span>
                    </div>
                </div>
            }

            @if (!loading && !client) {
                <div class="mt-3" data-no-client>
                    <p>Open the app you want to use and choose “Sign Up” on its login page.</p>
                    <p>To use this service for your own organization, register its domain.</p>
                    <div class="d-grid py-2">
                        <a class="btn btn-primary btn-lg" routerLink="/register">Register Domain</a>
                    </div>
                </div>
            }

            @if (!isSuccessful && !loading && client) {
                <form (ngSubmit)="onSubmit()" [formGroup]="signupForm"
                    class="mt-3" novalidate>
                    <!-- Details -->
                    <div class="form-group mt-3">
                        <label for="name">Name</label>
                        <div class="input-group">
                            <input class="form-control" formControlName="name" id="name" placeholder="Name" type="text"
                                autocomplete="name"
                                aria-describedby="name-error"/>
                        </div>
                        @if (signupForm.get('name')?.errors && signupForm.get('name')?.touched && signupForm.get('name')?.dirty) {
                            <div
                                class="alert alert-danger mt-2" role="alert" id="name-error">
                                @if (signupForm.get('name')?.errors?.['required']) {
                                    <div>Name is required</div>
                                }
                                @if (signupForm.get('name')?.errors?.['minlength']) {
                                    <div>Name must be at least 3
                                        characters
                                    </div>
                                }
                                @if (signupForm.get('name')?.errors?.['maxlength']) {
                                    <div>Name must be at most 20
                                        characters
                                    </div>
                                }
                            </div>
                        }
                    </div>
                    <div class="form-group mt-3">
                        <label for="email">Email</label>
                        <div class="input-group">
                            <input class="form-control" formControlName="email" id="email" placeholder="Email"
                                type="email" autocomplete="username" aria-describedby="email-error"/>
                        </div>
                        @if (signupForm.get('email')?.errors && signupForm.get('email')?.touched && signupForm.get('email')?.dirty) {
                            <div
                                class="alert alert-danger mt-2" role="alert" id="email-error">
                                @if (signupForm.get('email')?.errors?.['required']) {
                                    <div>Email is required</div>
                                }
                                @if (signupForm.get('email')?.errors?.['email']) {
                                    <div>Must be a valid email address</div>
                                }
                            </div>
                        }
                    </div>
                    <div class="form-group mt-3">
                        <label for="password">Password</label>
                        <div class="input-group">
                            <input [type]="'password'" class="form-control" formControlName="password" id="password"
                                autocomplete="new-password"
                                placeholder="Password" aria-describedby="password-rule password-error"/>
                        </div>
                        <div class="form-text" id="password-rule">{{ passwordRule }}</div>
                        @if (signupForm.get('password')?.errors && signupForm.get('password')?.touched && signupForm.get('password')?.dirty) {
                            <div
                                class="alert alert-danger mt-2" role="alert" id="password-error">
                                @if (signupForm.get('password')?.errors?.['required']) {
                                    <div>Password is required</div>
                                }
                                @if (signupForm.get('password')?.errors?.['pattern']) {
                                    <div>
                                        The password must have {{ passwordRule }}
                                    </div>
                                }
                            </div>
                        }
                    </div>
                    <!-- Actions: Submit -->
                    <div class="d-grid gap-2 py-3">
                        <button [disabled]="signupForm.invalid" class="btn btn-primary btn-block btn-lg">Sign Up
                        </button>
                    </div>
                    @if (isSignUpFailed) {
                        <div class="alert alert-warning" role="alert">
                            Signup failed!<br/>
                            {{ errorMessage }}
                        </div>
                    }
                </form>
            }

            @if (isSuccessful) {
                <div class="alert alert-success mt-3" role="status">
                    Sign up successful! Please verify your email, then try logging in again.
                </div>
            }
            <div class="d-flex justify-content-evenly">
                <a class="mt-1" [href]="loginUrl">Login</a>
                <a class="mt-1" routerLink="/forgot-password" [queryParams]="linkParams">Forgot Password</a>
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
export class SignUpComponent implements OnInit {
    signupForm!: FormGroup;
    isSignUpFailed = false;
    errorMessage = '';
    loading = true;
    isSuccessful = false;
    /** The app to sign up for, once the server has confirmed it */
    client: ClientInfo | null = null;
    loginUrl = '/login';
    linkParams: Params = {};
    readonly passwordRule = PASSWORD_RULE;

    constructor(
        private fb: FormBuilder,
        private actRoute: ActivatedRoute,
        private authService: AuthService,
        private messageService: MessageService,
        private clientInfoService: ClientInfoService,
    ) {
    }

    async ngOnInit(): Promise<void> {
        const params = this.actRoute.snapshot.queryParamMap;
        this.loginUrl = loginUrl(params);
        this.linkParams = carriedParams(params);
        this.signupForm = this.fb.group({
            name: ['', [Validators.required, Validators.minLength(3), Validators.maxLength(20)]],
            email: ['', [Validators.required, Validators.email]],
            password: ['', [Validators.required, Validators.pattern(PASSWORD_PATTERN)]],
        });

        const clientId = params.get('client_id');
        this.client = clientId ? await this.clientInfoService.find(clientId) : null;
        this.loading = false;
    }

    async onSubmit(): Promise<void> {
        if (!this.client || this.signupForm.invalid) return;

        const {name, email, password} = this.signupForm.value;
        this.isSignUpFailed = false;
        this.loading = true;

        try {
            await this.authService.signUp(name, email, password, this.client.client_id);

            this.messageService.add({
                severity: 'success',
                summary: 'Success',
                detail: 'Sign up successful! Please verify your email, then try logging in again.'
            });
            this.isSuccessful = true;
        } catch (e: any) {
            console.error(e);
            // The server checks the password of an address that has an account. The message must not
            // tell that there is one.
            const msg = e.status === 401
                ? 'These details can’t be used to sign up. If you have an account already, enter its password.'
                : extractErrorMessage(e, 'Registration failed. Please try again.');
            this.isSignUpFailed = true;
            this.errorMessage = msg;
            this.messageService.add({severity: 'error', summary: 'Error', detail: msg});
        } finally {
            this.loading = false;
        }
    }
}
