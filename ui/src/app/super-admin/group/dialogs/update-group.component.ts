import {Component, EventEmitter, OnInit, Output, ChangeDetectionStrategy} from '@angular/core';
import {NgbActiveModal} from '@ng-bootstrap/ng-bootstrap';
import {MessageService} from '../../../component/toast/message.service';
import {GroupService} from '../../../_services/group.service';
import {errorMessage} from '../../error-message';

@Component({
    selector: 'app-update-group',
    template: `
        <app-standard-dialog title="Update Group">
            <app-dialog-tab>
                <form
                    #updateGroupForm="ngForm"
                    (ngSubmit)="updateGroupForm.form.valid && onSubmit()"
                    name="updateGroupForm"
                    novalidate
                >
                    <div class="mb-3 form-group">
                        <label class="form-label" for="update.group.name"
                            >Name</label
                        >
                            <input
                                #name="ngModel"
                                [(ngModel)]="form.name"
                                class="form-control"
                                id="update.group.name"
                                name="name"
                                required
                                type="text"
                            />
                            @if (name.errors && updateGroupForm.submitted) {
                                <div
                                    class="alert alert-danger"
                                    role="alert"
                                >
                                    Name is required!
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
                        (click)="updateGroupForm.onSubmit($event)"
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
export class UpdateGroupComponent implements OnInit {
    @Output() passEntry: EventEmitter<any> = new EventEmitter();

    submitting = false;
    /** Why the last attempt was refused; shown in the dialog, which stays open */
    errorMessage = '';

    form = {
        name: '',
    };
    groupId: string = '';

    constructor(
        private groupService: GroupService,
        private messageService: MessageService,
        public activeModal: NgbActiveModal,
    ) {
    }

    ngOnInit(): void {
    }

    async onSubmit() {
        if (this.submitting) return;
        this.submitting = true;
        this.errorMessage = '';
        try {
            const updatedGroup = await this.groupService.updateGroup(
                this.groupId,
                this.form.name,
            );
            this.messageService.add({
                severity: 'success',
                summary: 'Success',
                detail: 'Group Updated',
            });
            this.passEntry.emit(updatedGroup);
            this.activeModal.close(updatedGroup);
        } catch (e) {
            this.errorMessage = errorMessage(e, 'The group could not be updated.');
        } finally {
            this.submitting = false;
        }
    }
}
