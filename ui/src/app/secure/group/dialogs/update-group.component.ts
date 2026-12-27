import {Component, OnInit, ChangeDetectionStrategy} from '@angular/core';
import {NgbActiveModal} from '@ng-bootstrap/ng-bootstrap';
import {MessageService} from '../../../component/toast/message.service';
import {GroupService} from '../../../_services/group.service';
import {serverMessage} from '../../server-message';

@Component({
    selector: 'app-update-group',
    template: `
        <app-standard-dialog title="Update Group">
            <app-dialog-tab>
                @if (errorMessage) {
                    <div class="alert alert-danger" role="alert">{{ errorMessage }}</div>
                }
                <form
                    #updateGroupForm="ngForm"
                    (ngSubmit)="updateGroupForm.form.valid && onSubmit()"
                    name="updateGroupForm"
                    novalidate
                >
                    <div class="mb-3 form-group">
                        <label class="form-label" for="update.group.name">Name</label>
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
                <button
                    class="btn btn-primary"
                    type="submit"
                    (click)="updateGroupForm.onSubmit($event)"
                    [disabled]="saving"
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
    groupId: string = '';
    form = {name: ''};
    saving = false;
    errorMessage = '';

    constructor(
        private groupService: GroupService,
        private messageService: MessageService,
        public activeModal: NgbActiveModal,
    ) {
    }

    ngOnInit(): void {
    }

    async onSubmit() {
        if (this.saving) {
            return;
        }
        this.saving = true;
        this.errorMessage = '';
        try {
            const updatedGroup = await this.groupService.updateGroup(this.groupId, this.form.name);
            this.messageService.add({severity: 'success', summary: 'Success', detail: 'Group Updated'});
            this.activeModal.close(updatedGroup);
        } catch (e) {
            this.errorMessage = serverMessage(e, 'Could not update the group.');
        } finally {
            this.saving = false;
        }
    }
}
