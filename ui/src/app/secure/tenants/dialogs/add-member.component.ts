import {Component, EventEmitter, Input, OnInit, Output} from '@angular/core';
import {NgbActiveModal} from '@ng-bootstrap/ng-bootstrap';
import {MessageService} from 'primeng/api';
import {TenantService} from '../../../_services/tenant.service';
import {serverMessage} from '../../server-message';

@Component({
    selector: 'app-add-member',
    template: `
        <app-standard-dialog title="Add Member">
            <app-dialog-tab>
                <div *ngIf="errorMessage" class="alert alert-danger" role="alert">{{ errorMessage }}</div>
                <form
                    #addMemberForm="ngForm"
                    (ngSubmit)="addMemberForm.form.valid && onSubmit()"
                    name="addMemberForm"
                    novalidate
                >
                    <div class="mb-3 form-group">
                        <label class="form-label" for="add.member.name"
                        >Email</label
                        >
                        <input
                            #email="ngModel"
                            [(ngModel)]="form.email"
                            class="form-control"
                            id="add.member.name"
                            name="email"
                            required
                            type="email"
                        />
                        <div
                            *ngIf="email.errors && addMemberForm.submitted"
                            class="alert alert-danger"
                            role="alert"
                        >
                            Email is required!
                        </div>
                    </div>
                </form>
            </app-dialog-tab>
            <app-dialog-footer>
                <button
                    class="btn btn-primary"
                    type="submit"
                    id="ADD_TENANT_MEMBER_BTN"
                    (click)="addMemberForm.onSubmit($event)"
                    [disabled]="saving"
                >
                    Add Member
                </button>
            </app-dialog-footer>
        </app-standard-dialog>
    `,
    styles: [''],
})
export class AddMemberComponent implements OnInit {
    @Input() readonly tenant: any;
    @Output() passEntry: EventEmitter<any> = new EventEmitter();

    form = {
        email: '',
    };

    saving = false;
    errorMessage = '';

    constructor(
        private tenantService: TenantService,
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
            const addedMember = await this.tenantService.addMember(
                this.form.email.trim(),
            );
            this.messageService.add({
                severity: 'success',
                summary: 'Success',
                detail: 'Member Added',
            });
            this.passEntry.emit(addedMember);
            this.activeModal.close(addedMember);
        } catch (e) {
            this.errorMessage = serverMessage(e, 'Could not add the member.');
        } finally {
            this.saving = false;
        }
    }
}
