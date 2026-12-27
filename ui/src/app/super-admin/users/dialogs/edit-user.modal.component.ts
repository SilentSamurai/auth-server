import {Component, EventEmitter, Input, OnInit, Output, ChangeDetectionStrategy} from '@angular/core';
import {UserService} from '../../../_services/user.service';
import {NgbActiveModal} from '@ng-bootstrap/ng-bootstrap';
import {MessageService} from '../../../component/toast/message.service';
import {errorMessage} from '../../error-message';

@Component({
    selector: 'create-user-modal',
    template: `
        <app-standard-dialog title="Update User">
            <app-dialog-tab>
                <form
                    #editUserForm="ngForm"
                    (ngSubmit)="editUserForm.form.valid && onSubmit()"
                    name="editUserForm"
                    novalidate
                >
                    <div class="mb-3 form-group">
                        <label class="form-label" for="edit.user.name"
                            >Name</label
                        >
                            <input
                                #name="ngModel"
                                [(ngModel)]="form.name"
                                class="form-control"
                                id="edit.user.name"
                                name="name"
                                required
                                type="text"
                            />
                            @if (name.errors && editUserForm.submitted) {
                                <div
                                    class="alert alert-danger"
                                    role="alert"
                                >
                                    Name is required!
                                </div>
                            }
                        </div>
                        <div class="mb-3 form-group">
                            <label class="form-label" for="edit.user.email"
                                >Email address</label
                            >
                                <input
                                    #email="ngModel"
                                    [(ngModel)]="form.email"
                                    class="form-control"
                                    id="edit.user.email"
                                    name="email"
                                    required
                                    type="email"
                                />
                                @if (email.errors && editUserForm.submitted) {
                                    <div
                                        class="alert alert-danger"
                                        role="alert"
                                    >
                                        Email is required!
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
                            type="submit"
                            [disabled]="submitting"
                            (click)="editUserForm.onSubmit($event)"
                        >
                            Update
                        </button>
                    </app-dialog-footer>
                </app-standard-dialog>
    `,
    styles: [''],
    changeDetection: ChangeDetectionStrategy.Eager,
    standalone: false
})
export class EditUserModalComponent implements OnInit {
    @Input() user: any;
    @Output() passEntry: EventEmitter<any> = new EventEmitter();
    submitting = false;
    /** Why the last attempt was refused; shown in the dialog, which stays open */
    errorMessage = '';

    form: any;

    constructor(
        private userService: UserService,
        private messageService: MessageService,
        public activeModal: NgbActiveModal,
    ) {
    }

    ngOnInit() {
        this.form = {
            name: this.user.name,
            email: this.user.email,
        };
    }

    async onSubmit() {
        if (this.submitting) return;
        this.submitting = true;
        this.errorMessage = '';
        try {
            let editedUser: any = await this.userService.editUser(
                this.user.id,
                this.user.name === this.form.name ? null : this.form.name,
                this.user.email === this.form.email ? null : this.form.email,
            );
            this.messageService.add({
                severity: 'success',
                summary: 'Success',
                detail: 'User Updated',
            });
            this.passEntry.emit(editedUser);
            this.activeModal.close(editedUser);
        } catch (e) {
            this.errorMessage = errorMessage(e, 'The user could not be updated.');
        } finally {
            this.submitting = false;
        }
    }
}
