import {Component, OnInit, ChangeDetectionStrategy} from '@angular/core';
import {NgbActiveModal} from '@ng-bootstrap/ng-bootstrap';
import {MessageService} from '../../../component/toast/message.service';
import {GroupService} from '../../../_services/group.service';
import {serverMessage} from '../../server-message';

@Component({
    selector: 'app-create-group',
    template: `
        <app-standard-dialog title="Create Group">
            <app-dialog-tab>
                @if (errorMessage) {
                    <div class="alert alert-danger" role="alert">{{ errorMessage }}</div>
                }
                <form
                    #createGroupForm="ngForm"
                    (ngSubmit)="createGroupForm.form.valid && onSubmit()"
                    name="createGroupForm"
                    novalidate
                >
                    <div class="mb-3 form-group">
                        <label class="form-label" for="create.group.name">Name</label>
                        <input
                            #name="ngModel"
                            [(ngModel)]="form.name"
                            class="form-control"
                            id="create.group.name"
                            name="name"
                            required
                            type="text"
                        />
                        @if (name.errors && createGroupForm.submitted) {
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
                    (click)="createGroupForm.onSubmit($event)"
                    [disabled]="saving"
                >
                    Create
                </button>
            </app-dialog-footer>
        </app-standard-dialog>
    `,
    styles: [''],
    changeDetection: ChangeDetectionStrategy.Eager,
    standalone: false
})
export class CreateGroupComponent implements OnInit {
    tenantId: string = '';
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
            const createdGroup = await this.groupService.createGroup(this.form.name, this.tenantId);
            this.messageService.add({severity: 'success', summary: 'Success', detail: 'Group Created'});
            this.activeModal.close(createdGroup);
        } catch (e) {
            this.errorMessage = serverMessage(e, 'Could not create the group.');
        } finally {
            this.saving = false;
        }
    }
}
