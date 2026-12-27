import {Component, EventEmitter, Input, OnInit, Output, ChangeDetectionStrategy} from '@angular/core';
import {NgbActiveModal} from '@ng-bootstrap/ng-bootstrap';
import {MessageService} from '../../../component/toast/message.service';
import {TenantService} from '../../../_services/tenant.service';
import {serverMessage} from '../../server-message';

@Component({
    selector: 'app-add-member',
    template: `
        <app-standard-dialog title="Add Member">
            <app-dialog-tab>
                @if (errorMessage) {
                    <div class="alert alert-danger" role="alert">{{ errorMessage }}</div>
                }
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
                            @if (email.errors && addMemberForm.submitted) {
                                <div
                                    class="alert alert-danger"
                                    role="alert"
                                >
                                    Email is required!
                                </div>
                            }
                        </div>
                        @if (roles.length) {
                            <fieldset class="mb-3">
                                <legend class="form-label fs-6">Roles</legend>
                                <div class="roles">
                                    @for (role of roles; track role; let i = $index) {
                                        <div class="form-check">
                                            <input
                                                [(ngModel)]="role.chosen"
                                                [id]="'add.member.role.' + i"
                                                [name]="'role' + i"
                                                class="form-check-input"
                                                type="checkbox"
                                            />
                                            <label class="form-check-label" [for]="'add.member.role.' + i">
                                                {{ role.name }}
                                                @if (role.description) {
                                                    <small class="d-block text-body-secondary">
                                                        {{ role.description }}
                                                    </small>
                                                }
                                            </label>
                                        </div>
                                    }
                                </div>
                            </fieldset>
                        }
                        <p class="form-text mb-0">They get an email that tells them how to get in.</p>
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
    styles: [`
        .roles {
            max-height: 14rem;
            overflow-y: auto;
        }
    `],
    changeDetection: ChangeDetectionStrategy.Eager,
    standalone: false
})
export class AddMemberComponent implements OnInit {
    @Input() readonly tenant: any;
    @Output() passEntry: EventEmitter<any> = new EventEmitter();

    form = {
        email: '',
    };

    roles: { name: string; description?: string; chosen: boolean }[] = [];

    saving = false;
    errorMessage = '';

    constructor(
        private tenantService: TenantService,
        private messageService: MessageService,
        public activeModal: NgbActiveModal,
    ) {
    }

    async ngOnInit(): Promise<void> {
        try {
            const roles: any[] = await this.tenantService.getTenantRoles();
            this.roles = roles.map(({name, description}) => ({name, description, chosen: false}));
        } catch (e) {
            this.errorMessage = serverMessage(e, 'Could not load the roles. You can still add the member without one.');
        }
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
                this.roles.filter(({chosen}) => chosen).map(({name}) => name),
            );
            this.showResult(addedMember);
            this.passEntry.emit(addedMember);
            this.activeModal.close(addedMember);
        } catch (e) {
            this.errorMessage = serverMessage(e, 'Could not add the member.');
        } finally {
            this.saving = false;
        }
    }

    /** What the server did besides adding the member. */
    private showResult({emailed, notEmailed}: { emailed: string[]; notEmailed: string[] }) {
        if (notEmailed.length) {
            this.messageService.add({
                severity: 'warn',
                summary: 'Member Added',
                detail: `The email to ${notEmailed[0]} could not be sent. You can send it again from the member list.`,
            });
        } else {
            this.messageService.add({
                severity: 'success',
                summary: 'Success',
                detail: emailed.length ? 'Member Added. We have sent them an email.' : 'They were a member already.',
            });
        }
    }
}
