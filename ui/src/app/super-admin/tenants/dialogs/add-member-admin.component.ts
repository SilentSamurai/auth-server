import {Component, EventEmitter, Input, OnInit, Output, ChangeDetectionStrategy} from '@angular/core';
import {NgbActiveModal} from '@ng-bootstrap/ng-bootstrap';
import {MessageService} from '../../../component/toast/message.service';
import {AdminTenantService} from '../../../_services/admin-tenant.service';
import {errorMessage} from '../../error-message';

@Component({
    selector: 'app-add-member-admin',
    template: `
        <app-standard-dialog title="Add Member">
            <app-dialog-tab>
                <form
                    #addMemberForm="ngForm"
                    (ngSubmit)="addMemberForm.form.valid && onSubmit()"
                    name="addMemberForm"
                    novalidate
                >
                    <div class="mb-3 form-group">
                        <label class="form-label" for="add.member.name">Email</label>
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
                @if (errorMessage) {
                    <div class="alert alert-danger w-100 mb-0" role="alert">
                        {{ errorMessage }}
                    </div>
                }
                <button
                    class="btn btn-primary"
                    type="submit"
                    id="ADD_TENANT_MEMBER_BTN"
                    [disabled]="submitting"
                    (click)="addMemberForm.onSubmit($event)"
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
export class AddMemberAdminComponent implements OnInit {
    @Input() readonly tenant: any;
    @Output() passEntry: EventEmitter<any> = new EventEmitter();

    submitting = false;
    /** Why the last attempt was refused; shown in the dialog, which stays open */
    errorMessage = '';

    form = {
        email: '',
    };

    roles: { name: string; description?: string; chosen: boolean }[] = [];

    constructor(
        private adminTenantService: AdminTenantService,
        private messageService: MessageService,
        public activeModal: NgbActiveModal,
    ) {
    }

    async ngOnInit(): Promise<void> {
        try {
            const roles: any[] = await this.adminTenantService.getTenantRoles(this.tenant.id);
            this.roles = roles.map(({name, description}) => ({name, description, chosen: false}));
        } catch (e) {
            this.errorMessage = errorMessage(e, 'The roles could not be loaded. You can still add the member without one.');
        }
    }

    async onSubmit() {
        if (this.submitting) return;
        this.submitting = true;
        this.errorMessage = '';
        try {
            const result = await this.adminTenantService.addMember(
                this.tenant.id,
                [this.form.email.trim()],
                this.roles.filter(({chosen}) => chosen).map(({name}) => name),
            );
            this.showResult(result);
            this.passEntry.emit(result);
            this.activeModal.close(result);
        } catch (e) {
            this.errorMessage = errorMessage(e, 'The member could not be added.');
        } finally {
            this.submitting = false;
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
