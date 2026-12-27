import {Component, OnInit, ChangeDetectionStrategy} from '@angular/core';
import {ActivatedRoute} from '@angular/router';
import {EditUserModalComponent} from './dialogs/edit-user.modal.component';
import {UserService} from '../../_services/user.service';
import {ConfirmationService} from '../../component/dialogs/confirmation.service';
import {MessageService} from '../../component/toast/message.service';
import {Location} from '@angular/common';
import {AuthDefaultService} from '../../_services/auth.default.service';
import {StaticSource} from "../../component/model/StaticSource";
import {ChangePasswordModalComponent} from './dialogs/change-password.modal.component';
import {ModalService} from '../../component/dialogs/modal.service';
import {errorMessage, loadErrorMessage} from '../error-message';

@Component({
    selector: 'app-UR02A',
    template: `
        @if (loadError) {
            <admin-load-error
                [message]="loadError"
                listLink="/admin/UR01"
                listLabel="All users"
            ></admin-load-error>
        }
        @if (!loadError) {
            <app-object-page [loading]="loading">
                <app-op-title>
                    {{ user.email }}
                </app-op-title>
                <app-op-subtitle>
                    {{ user.name }}
                </app-op-subtitle>
                <app-op-header>
                    <div class="row">
                        <div class="col-md">
                            <app-attribute label="Email">
                                {{ user.email }}
                            </app-attribute>
                            <app-attribute label="Name">
                                {{ user.name }}
                            </app-attribute>
                            <app-attribute label="is Verified">
                                {{ user.verified ? 'Yes' : 'No' }}
                            </app-attribute>
                        </div>
                        <div class="col-md">
                            <app-attribute label="Created At">
                                {{ user.createdAt | date }}
                            </app-attribute>
                            <app-attribute label="Lock Status">
                                {{ user.locked ? 'Locked' : 'Unlocked' }}
                            </app-attribute>
                        </div>
                    </div>
                </app-op-header>
                <app-op-actions>
                    <button
                        (click)="openUpdateModal()"
                        class="btn btn-sm btn-primary mx-2"
                    >
                        Update
                    </button>
                    <button
                        (click)="openChangePasswordModal()"
                        class="btn btn-sm  btn-primary mx-2"
                    >
                        Change Password
                    </button>
                    <button
                        (click)="onToggleLock()"
                        class="btn btn-sm  btn-primary mx-2"
                    >
                        {{ user.locked ? 'Unlock' : 'Lock' }}
                    </button>
                    <button
                        (click)="onDelete()"
                        class="btn btn-sm  btn-danger mx-2"
                    >
                        Delete
                    </button>
                    @if (!user.verified) {
                        <button
                            (click)="onVerifyUser()"
                            class="btn btn-sm btn-success mx-2"
                        >
                            Verify User
                        </button>
                    }
                </app-op-actions>
                <app-op-tab name="Tenants">
                    <app-op-section name="Tenants">
                        <app-section-content>
                            <app-table title="Tenant List" [dataSource]="tenantsDM">
                                <app-table-col
                                    label="Name"
                                    name="name"
                                ></app-table-col>
                                <app-table-col
                                    label="Domain"
                                    name="domain"
                                ></app-table-col>
                                <app-table-col
                                    label="Roles"
                                    name="roles"
                                    sortable="false"
                                    exportable="false"
                                ></app-table-col>
                                <ng-template let-tenant #table_body>
                                    <td>{{ tenant.name }}</td>
                                    <td>
                                        <a
                                            [routerLink]="['/admin/TN02/', tenant.id]"
                                            >{{ tenant.domain }}</a
                                        >
                                        </td>
                                        <td>
                                            <a
                                                                        [routerLink]="[
                                                                                '/admin/TNRL01/',
                                                                                tenant.id,
                                                                                user.id,
                                                                        ]"
                                                >View Role Assignments
                                            </a>
                                        </td>
                                    </ng-template>
                                </app-table>
                            </app-section-content>
                        </app-op-section>
                    </app-op-tab>
                </app-object-page>
            }
    `,
    styles: [],
    changeDetection: ChangeDetectionStrategy.Eager,
    standalone: false
})
export class UR02AComponent implements OnInit {
    loading = true;
    /** Why there is no user to show; empty when there is one */
    loadError = '';
    userId: string = '';
    user: any = {
        name: '',
        createdAt: '',
    };
    tenants: any = [];
    tenantsDM = new StaticSource<any>(['id']);

    constructor(
        private userService: UserService,
        private actRoute: ActivatedRoute,
        private confirmationService: ConfirmationService,
        private messageService: MessageService,
        private _location: Location,
        private authDefaultService: AuthDefaultService,
        private modalService: ModalService,
    ) {
    }

    async ngOnInit(): Promise<void> {
        this.userId = this.actRoute.snapshot.params['userId'];
        await this.loadData();
    }

    async loadData() {
        this.authDefaultService.setTitle('UR02: Manage User');
        try {
            const [user, tenants] = await Promise.all([
                this.userService.getUser(this.userId),
                this.userService.getUserTenants(this.userId),
            ]);
            this.user = user;
            this.tenants = tenants;
            this.tenantsDM.setData(this.tenants);
            this.loadError = '';
        } catch (e) {
            this.loadError = loadErrorMessage(e, 'User');
        } finally {
            this.loading = false;
        }
    }

    async openUpdateModal() {
        const result = await this.modalService.open(EditUserModalComponent, {initData: {user: this.user}});
        if (result.is_ok()) {
            await this.loadData();
        }
    }

    async openChangePasswordModal() {
        await this.modalService.open(ChangePasswordModalComponent, {initData: {user: this.user}});
    }

    async onDelete() {
        const deleted = await this.confirmationService.confirm({
            message: `Are you sure you want to delete the user ${this.user.email}?`,
            header: 'Confirmation',
            icon: 'fa fa-info-circle',
            accept: async () => {
                try {
                    await this.userService.deleteUser(this.user.id);
                    this.messageService.add({
                        severity: 'success',
                        summary: 'Success',
                        detail: 'User Deleted',
                    });
                    return true;
                } catch (e) {
                    this.messageService.add({
                        severity: 'error',
                        summary: 'Error',
                        detail: errorMessage(e, 'User Deletion Failed'),
                    });
                }
                return null;
            },
        });
        if (deleted) {
            this._location.back();
        }
    }

    async onVerifyUser() {
        await this.confirmationService.confirm({
            message: `Are you sure you want to verify ${this.user.email}?`,
            header: 'Verify User',
            icon: 'fa fa-info-circle',
            accept: async () => {
                try {
                    await this.userService.verifyUser(this.user.email, true);
                    this.messageService.add({
                        severity: 'success',
                        summary: 'Success',
                        detail: 'User Verified',
                    });
                    await this.loadData();
                } catch (e) {
                    this.messageService.add({
                        severity: 'error',
                        summary: 'Error',
                        detail: errorMessage(e, 'User Verification Failed'),
                    });
                }
            },
        });
    }

    async onToggleLock() {
        const action = this.user.locked ? 'unlock' : 'lock';
        await this.confirmationService.confirm({
            message: `Are you sure you want to ${action} ${this.user.email}?`,
            header: `${action === 'lock' ? 'Lock' : 'Unlock'} User`,
            icon: 'fa fa-info-circle',
            accept: async () => {
                try {
                    if (action === 'lock') {
                        await this.userService.lockUser(this.user.id);
                    } else {
                        await this.userService.unlockUser(this.user.id);
                    }
                    this.messageService.add({
                        severity: 'success',
                        summary: 'Success',
                        detail: `User ${action}ed`,
                    });
                    await this.loadData();
                } catch (e) {
                    this.messageService.add({
                        severity: 'error',
                        summary: 'Error',
                        detail: errorMessage(e, `Failed to ${action} user`),
                    });
                }
            },
        });
    }
}
