import {Component, EventEmitter, OnInit, Output, ChangeDetectionStrategy} from '@angular/core';
import {UserService} from '../../../_services/user.service';
import {NgbActiveModal} from '@ng-bootstrap/ng-bootstrap';
import {MessageService} from '../../../component/toast/message.service';
import {UntypedFormBuilder, UntypedFormGroup, Validators} from '@angular/forms';
import {errorMessage} from '../../error-message';

@Component({
    selector: 'create-user-modal',
    template: `
        <app-standard-dialog
            title="Create User"
            subtitle="Create a system user"
        >
            <app-dialog-tab>
                <form [formGroup]="form" name="CREATE_USER" novalidate>
                    <app-text-input
                        test_id="CREATE_USER"
                        formControlName="name"
                        label="Name"
                    ></app-text-input>

                    <app-text-input
                        test_id="CREATE_USER"
                        formControlName="email"
                        label="Email"
                    ></app-text-input>

                    <app-password-input
                        test_id="CREATE_USER"
                        formControlName="password"
                        label="Password"
                    ></app-password-input>

                    <app-password-input
                        test_id="CREATE_USER"
                        formControlName="confirmPassword"
                        label="Confirm Password"
                    >
                        <app-input-error field="confirmedValidator">
                            Both password should match.
                        </app-input-error>
                    </app-password-input>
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
                    type="submit"
                    id="CREATE_USER_SUBMIT_BTN"
                    [disabled]="form.invalid || submitting"
                    (click)="onSubmit()"
                >
                    Create
                </button>
            </app-dialog-footer>
        </app-standard-dialog>
    `,
    styles: [``],
    changeDetection: ChangeDetectionStrategy.Eager,
    standalone: false
})
export class CreateUserModalComponent implements OnInit {
    @Output() passEntry: EventEmitter<any> = new EventEmitter();

    submitting = false;
    /** Why the last attempt was refused; shown in the dialog, which stays open */
    errorMessage = '';

    form = this.formBuilder.group(
        {
            email: ['', Validators.required],
            name: ['', Validators.required],
            password: ['', Validators.required],
            confirmPassword: ['', Validators.required],
        },
        {
            validator: this.ConfirmedValidator('password', 'confirmPassword'),
        },
    );

    constructor(
        private userService: UserService,
        private messageService: MessageService,
        private formBuilder: UntypedFormBuilder,
        public activeModal: NgbActiveModal,
    ) {
    }

    ngOnInit() {
    }

    async onSubmit() {
        if (this.submitting) return;
        this.submitting = true;
        this.errorMessage = '';
        const data = this.form.value;
        try {
            let createdUser = await this.userService.createUser(
                data.name,
                data.email,
                data.password,
            );
            this.messageService.add({
                severity: 'success',
                summary: 'Success',
                detail: 'User Created',
            });
            this.passEntry.emit(createdUser);
            this.activeModal.close(createdUser);
        } catch (e) {
            this.errorMessage = errorMessage(e, 'The user could not be created.');
        } finally {
            this.submitting = false;
        }
    }

    ConfirmedValidator(controlName: string, matchingControlName: string) {
        return (formGroup: UntypedFormGroup) => {
            const control = formGroup.controls[controlName];
            const matchingControl = formGroup.controls[matchingControlName];
            if (
                matchingControl.errors &&
                !matchingControl.errors['confirmedValidator']
            ) {
                return;
            }
            if (control.value !== matchingControl.value) {
                matchingControl.setErrors({confirmedValidator: true});
            } else {
                matchingControl.setErrors(null);
            }
        };
    }
}
