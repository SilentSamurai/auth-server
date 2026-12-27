import {Component, EventEmitter, Input, OnInit, Output, ChangeDetectionStrategy} from '@angular/core';
import {UserService} from '../../../_services/user.service';
import {NgbActiveModal} from '@ng-bootstrap/ng-bootstrap';
import {MessageService} from '../../../component/toast/message.service';
import {FormBuilder, UntypedFormGroup, Validators} from '@angular/forms';
import {errorMessage} from '../../error-message';

@Component({
    selector: 'change-password-modal',
    template: `
        <app-standard-dialog title="Change Password">
            <app-dialog-tab>
                <form [formGroup]="form" name="CHANGE_PASSWORD" novalidate>
                    <div style="position: relative;">
                        <app-password-input
                            test_id="CHANGE_PASSWORD"
                            formControlName="password"
                            label="New Password"
                        ></app-password-input>
                    </div>
                    <div style="position: relative;">
                        <app-password-input
                            test_id="CHANGE_PASSWORD"
                            formControlName="confirmPassword"
                            label="Confirm Password"
                        >
                            <app-input-error field="confirmedValidator">
                                Both passwords should match.
                            </app-input-error>
                        </app-password-input>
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
                    type="submit"
                    [disabled]="form.invalid || submitting"
                    (click)="onSubmit()"
                >
                    Update Password
                </button>
            </app-dialog-footer>
        </app-standard-dialog>
    `,
    styles: [``],
    changeDetection: ChangeDetectionStrategy.Eager,
    standalone: false
})
export class ChangePasswordModalComponent implements OnInit {
    @Input() user: any;
    @Output() passEntry: EventEmitter<any> = new EventEmitter();

    submitting = false;
    /** Why the last attempt was refused; shown in the dialog, which stays open */
    errorMessage = '';

    form = this.formBuilder.group(
        {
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
        private formBuilder: FormBuilder,
        public activeModal: NgbActiveModal,
    ) {
    }

    ngOnInit() {
    }

    async onSubmit() {
        if (this.form.invalid || this.submitting) return;
        this.submitting = true;
        this.errorMessage = '';
        try {
            const data = this.form.value;
            let updatedUser = await this.userService.changeUserPassword(
                this.user.id,
                data.password,
                data.confirmPassword,
            );
            this.messageService.add({
                severity: 'success',
                summary: 'Success',
                detail: 'Password Updated',
            });
            this.passEntry.emit(updatedUser);
            this.activeModal.close(updatedUser);
        } catch (e) {
            this.errorMessage = errorMessage(e, 'The password could not be changed.');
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
