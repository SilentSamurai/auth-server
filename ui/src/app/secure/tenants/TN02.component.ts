import {Component, OnInit, ChangeDetectionStrategy} from '@angular/core';
import {ActivatedRoute, Router} from '@angular/router';
import {MessageService} from '../../component/toast/message.service';
import {TenantService} from '../../_services/tenant.service';
import {SessionService} from '../../_services/session.service';
import {UpdateTenantComponent} from './dialogs/update-tenant.component';
import {AddMemberComponent} from './dialogs/add-member.component';
import {AddRoleComponent} from './dialogs/add-role.component';
import {AuthDefaultService} from '../../_services/auth.default.service';
import {ConfirmationService} from '../../component/dialogs/confirmation.service';
import {Location} from '@angular/common';
import {AppService} from '../../_services/app.service';
import {CreateAppComponent} from '../apps/dialogs/create-app.component';
import {UpdateAppComponent} from '../apps/dialogs/update-app.component';
import {TestWebhookComponent} from '../apps/dialogs/test-webhook.component';
import {CreateSubscriptionComponent} from "./dialogs/create-subscription.component";
import {ModalService} from "../../component/dialogs/modal.service";
import {SubscriptionService} from "../../_services/subscription.service";
import {ClientService} from "../../_services/client.service";
import {CreateClientComponent} from "../clients/dialogs/create-client.component";
import {SecretDisplayComponent} from "../clients/dialogs/secret-display.component";
import {GroupService} from "../../_services/group.service";
import {CreateGroupComponent} from "../group/dialogs/create-group.component";
import {ServerListSource} from '../server-list-source';
import {serverMessage} from '../server-message';

@Component({
    selector: 'view-tenant',
    template: `
        <secure-nav-bar></secure-nav-bar>
        <app-object-page [loading]="loading">
            <app-op-title>
                {{ tenant.name }}
            </app-op-title>
            <app-op-subtitle>
                {{ tenant.domain }}
            </app-op-subtitle>
            <app-op-actions>
                <button
                    (click)="onUpdateTenant()"
                    [disabled]="!isTenantAdmin"
                    id="UPDATE_TENANT_BTN"
                    class="btn btn-primary btn-sm"
                >
                    Update
                </button>
                <button
                    (click)="onDeleteTenant()"
                    [disabled]="!isTenantAdmin"
                    id="DELETE_TENANT_BTN"
                    class="btn btn-danger btn-sm ms-2 "
                >
                    Delete Tenant
                </button>
            </app-op-actions>
            <app-op-header>
                @if (loadError) {
                    <div class="alert alert-danger" role="alert">{{ loadError }}</div>
                }
                <div class="row">
                    <div class="col-lg-5">
                        <app-attribute label="Tenant Domain">
                            {{ tenant.domain }}
                        </app-attribute>
                        <app-attribute label="Tenant Id">
                            {{ tenant_id }}
                        </app-attribute>
                        <app-attribute label="Tenant Name">
                            {{ tenant.name }}
                        </app-attribute>
                        <app-attribute label="Allow Sign Up">
                            {{ tenant.allowSignUp ? 'Yes' : 'No' }}
                        </app-attribute>
                    </div>
                    <div class="col-lg-7">
                        <app-attribute label="Client Id">
                            <code>
                                <pre class="text-wrap text-break">{{
                                    credentials.clientId
                                }}</pre>
                            </code>
                        </app-attribute>
                        <app-attribute label="Client Secret">
                            <span class="text-muted">Secret is only shown at client creation time. Use the Clients tab to rotate secrets.</span>
                        </app-attribute>
                        <app-attribute label="Public Key">
                            <!-- Closed at first: the key is long enough to push the lists off the screen -->
                            <details>
                                <summary>Show</summary>
                                <code>
                                    <pre class="text-wrap text-break">{{
                                        credentials.publicKey
                                    }}</pre>
                                </code>
                            </details>
                        </app-attribute>
                    </div>
                </div>
            </app-op-header>
            <app-op-tab name="Members">
                <app-op-section name="Members">
                    <app-section-content>
                        <app-table
                            title="Member List"
                            [dataSource]="memberDataModel"
                        >
                            <app-table-col
                                label="Name"
                                name="name"
                            ></app-table-col>
                            <app-table-col
                                label="Email"
                                name="email"
                            ></app-table-col>
                            <app-table-col
                                label="Assigned Roles"
                                name="roles"
                                sortable="false"
                            ></app-table-col>
                            <app-table-col
                                label="Actions"
                                name="actions"
                            ></app-table-col>

                            <app-table-actions>
                                <button
                                    (click)="onAddMember()"
                                    [disabled]="!isTenantAdmin"
                                    id="OPEN_ADD_MEMBER_DIALOG_BTN"
                                    class="btn btn-primary btn-sm"
                                >
                                    Add
                                </button>
                            </app-table-actions>

                            <ng-template let-user #table_body>
                                <td>{{ user.name }}</td>
                                <td>{{ user.email }}</td>
                                <td>
                                    <a
                                                                        [routerLink]="[
                                                                                '/TNRL01/',
                                                                                tenant_id,
                                                                                user.id,
                                                                        ]"

                                        >View Role Assignments
                                    </a>
                                </td>
                                <td class="text-nowrap">
                                    <button
                                        (click)="sendInvitationAgain(user)"
                                        [disabled]="!isTenantAdmin || sendingTo === user.id"
                                        class="btn"
                                        [attr.data-cy-invite]="user.email"
                                        type="button"
                                        title="Send the email again that tells them how to get in"
                                        aria-label="Send email again"
                                    >
                                        <i class="fa fa-solid fa-envelope"></i>
                                    </button>
                                    <button
                                        (click)="removeMember(user)"
                                        [disabled]="!isTenantAdmin"
                                        class="btn"
                                        [attr.data-cy-id]="user.email"
                                        type="button"
                                        aria-label="Remove member"
                                    >
                                        <i class="fa fa-solid fa-trash"></i>
                                    </button>
                                </td>
                            </ng-template>
                        </app-table>
                    </app-section-content>
                </app-op-section>
            </app-op-tab>

            <app-op-tab name="Roles">
                <app-op-section name="Roles">
                    <app-section-content>
                        <app-table
                            title="Role List"
                            [dataSource]="rolesDataModel"
                        >
                            <app-table-col
                                label="Name"
                                name="name"
                            ></app-table-col>
                            <app-table-col
                                label="Description"
                                name="description"
                            ></app-table-col>
                            <app-table-col
                                label="Actions"
                                name="actions"
                            ></app-table-col>

                            <app-table-actions>
                                <button
                                    (click)="onAddRole()"
                                    [disabled]="!isTenantAdmin"
                                    id="ADD_ROLE_DIALOG_BTN"
                                    class="btn btn-primary btn-sm"
                                >
                                    Create
                                </button>
                            </app-table-actions>

                            <ng-template let-role #table_body>
                                <td>
                                    <a
                                                                        [routerLink]="[
                                                                                '/RL02',
                                                                                tenant.id,
                                                                                role.id,
                                                                        ]"

                                        >{{ role.name }}
                                    </a>
                                </td>
                                <td>{{ role.description }}</td>
                                <td>
                                    @if (role.removable) {
                                        <button
                                            (click)="onRemoveRole(role)"
                                            [disabled]="!isTenantAdmin"
                                            class="btn btn-sm"
                                            [attr.data-cy-id]="role.name"
                                            type="button"
                                            aria-label="Remove role"
                                        >
                                            <i class="fa fa-solid fa-trash"></i>
                                        </button>
                                    }
                                </td>
                            </ng-template>
                        </app-table>
                    </app-section-content>
                </app-op-section>
            </app-op-tab>

            <app-op-tab name="Apps">
                <app-op-section name="Apps">
                    <app-section-content>
                        <app-table
                            title="Created Apps"
                            [dataSource]="createdAppsDataModel"
                        >
                            <app-table-col
                                label="Name"
                                name="name"
                            ></app-table-col>
                            <app-table-col
                                label="Description"
                                name="description"
                            ></app-table-col>
                            <app-table-col
                                label="Visibility"
                                name="isPublic"
                            ></app-table-col>
                            <app-table-col
                                label="Actions"
                                name="actions"
                            ></app-table-col>

                            <app-table-actions>
                                <button
                                    (click)="onAddApp()"
                                    [disabled]="!isTenantAdmin"
                                    id="ADD_APP_DIALOG_BTN"
                                    class="btn btn-primary btn-sm"
                                >
                                    Create
                                </button>
                            </app-table-actions>

                            <ng-template let-app #table_body>
                                <td>{{ app.name }}</td>
                                <td>{{ app.description }}</td>
                                <td>
                                    @if (app.isPublic) {
                                        <span class="badge bg-success me-2">Public</span>
                                    }
                                    @if (!app.isPublic) {
                                        <span class="badge bg-secondary me-2">Private</span>
                                    }
                                </td>
                                <td>
                                    @if (!app.isPublic && isTenantAdmin) {
                                        <button
                                            (click)="onPublishApp(app)"
                                            class="btn btn-sm btn-warning me-2"
                                            type="button"
                                        >
                                            <i class="fa fa-bullhorn"></i> Publish
                                        </button>
                                    }
                                    <button
                                        (click)="onUpdateApp(app)"
                                        [disabled]="!isTenantAdmin"
                                        class="btn btn-sm"
                                        data-test-id="edit"
                                        type="button"
                                        aria-label="Edit app"
                                    >
                                        <i class="fa fa-solid fa-pencil"></i>
                                    </button>
                                    @if (app.onboardingEnabled) {
                                        <button
                                            (click)="onTestWebhook(app)"
                                            [disabled]="!isTenantAdmin"
                                            class="btn btn-sm btn-outline-info"
                                            type="button"
                                            title="Test onboarding webhook"
                                            aria-label="Test webhook"
                                        >
                                            <i class="fa fa-solid fa-plug"></i>
                                        </button>
                                    }
                                    <button
                                        (click)="onDeleteApp(app)"
                                        [disabled]="!isTenantAdmin"
                                        class="btn btn-sm"
                                        data-test-id="delete"
                                        type="button"
                                        aria-label="Delete app"
                                    >
                                        <i class="fa fa-solid fa-trash"></i>
                                    </button>
                                </td>
                            </ng-template>
                        </app-table>
                    </app-section-content>
                </app-op-section>
            </app-op-tab>

            <app-op-tab name="Subscriptions">
                <app-op-section name="Subscriptions">
                    <app-section-content>
                        <app-table
                            title="Subscribed Apps"
                            [dataSource]="subscribedAppsDataModel"
                        >
                            <app-table-actions>
                                <button
                                    (click)="onCreateSubscription()"
                                    [disabled]="!isTenantAdmin"
                                    id="CREATE_SUBSCRIPTION_BTN"
                                    class="btn btn-success btn-sm ms-2"
                                >
                                    Subscribe App
                                </button>
                            </app-table-actions>
                            <app-table-col
                                label="Name"
                                name="app.name"
                            ></app-table-col>
                            <app-table-col
                                label="Description"
                                name="app.description"
                            ></app-table-col>
                            <app-table-col
                                label="Status"
                                name="status"
                            ></app-table-col>
                            <app-table-col
                                label="Message"
                                name="message"
                            ></app-table-col>
                            <app-table-col
                                label="Subscribed At"
                                name="subscribedAt"
                            ></app-table-col>
                            <app-table-col
                                label="Application"
                                name="application"
                                sortable="false"
                                exportable="false"
                            ></app-table-col>
                            <app-table-col
                                label="Actions"
                                name="actions"
                            ></app-table-col>

                            <ng-template let-subscription #table_body>
                                <td>{{ subscription.app.name }}</td>
                                <td>{{ subscription.app.description }}</td>
                                <td>{{ subscription.status }}</td>
                                <td>{{ subscription.message }}</td>
                                <td>{{ subscription.subscribedAt | date }}</td>

                                <td>
                                    <button
                                        (click)="onViewApp(subscription)"
                                        class="btn btn-sm btn-primary me-2"
                                        type="button"
                                    >
                                        View App
                                    </button>
                                </td>

                                <td class="">
                                    <button
                                        (click)="onUnsubscribe(subscription)"
                                        [disabled]="!isTenantAdmin"
                                        class="btn btn-sm btn-danger me-2"
                                        type="button"
                                        aria-label="Unsubscribe"
                                    >
                                        <i class="fa fa-solid fa-trash"></i>
                                    </button>
                                </td>

                            </ng-template>
                        </app-table>
                    </app-section-content>
                </app-op-section>
            </app-op-tab>

            <app-op-tab name="Clients">
                <app-op-section name="Clients">
                    <app-section-content>
                        <app-table
                            title="Clients"
                            [dataSource]="clientsDataModel"
                        >
                            <app-table-col label="Name" name="name"></app-table-col>
                            <app-table-col label="Client ID" name="clientId"></app-table-col>
                            <app-table-col label="Client Type" name="isPublic"></app-table-col>
                            <app-table-col label="Grant Types" name="grantTypes"></app-table-col>
                            <app-table-col label="Actions" name="actions"></app-table-col>

                            <app-table-actions>
                                <button
                                    (click)="onCreateClient()"
                                    [disabled]="!isTenantAdmin"
                                    id="CREATE_CLIENT_BTN"
                                    class="btn btn-primary btn-sm"
                                >
                                    Create
                                </button>
                            </app-table-actions>

                            <ng-template let-client #table_body>
                                <td>
                                    <a
                                        [routerLink]="['/CL02', tenant_id, client.clientId]"

                                    >{{ client.name }}</a>
                                </td>
                                <td>{{ client.clientId }}</td>
                                <td>
                                    @if (client.isPublic) {
                                        <span class="badge bg-info">Public</span>
                                    }
                                    @if (!client.isPublic) {
                                        <span class="badge bg-secondary">Confidential</span>
                                    }
                                </td>
                                <td>{{ client.grantTypes }}</td>
                                <td>
                                    <button
                                        (click)="onDeleteClient(client)"
                                        [disabled]="!isTenantAdmin"
                                        class="btn btn-sm"
                                        type="button"
                                        aria-label="Delete client"
                                    >
                                        <i class="fa fa-solid fa-trash"></i>
                                    </button>
                                </td>
                            </ng-template>
                        </app-table>
                    </app-section-content>
                </app-op-section>
            </app-op-tab>

            <app-op-tab name="Groups">
                <app-op-section name="Groups">
                    <app-section-content>
                        <app-table
                            title="Group List"
                            [dataSource]="groupsDataModel"
                        >
                            <app-table-col label="Name" name="name"></app-table-col>
                            <app-table-col label="Actions" name="actions"></app-table-col>

                            <app-table-actions>
                                <button
                                    (click)="onCreateGroup()"
                                    [disabled]="!isTenantAdmin"
                                    id="CREATE_GROUP_BTN"
                                    class="btn btn-primary btn-sm"
                                >
                                    Create
                                </button>
                            </app-table-actions>

                            <ng-template let-group #table_body>
                                <td>
                                    <a
                                        [routerLink]="['/GP02', tenant_id, group.id]"

                                    >{{ group.name }}</a>
                                </td>
                                <td>
                                    <button
                                        (click)="onDeleteGroup(group)"
                                        [disabled]="!isTenantAdmin"
                                        class="btn btn-sm"
                                        type="button"
                                        aria-label="Delete group"
                                    >
                                        <i class="fa fa-solid fa-trash"></i>
                                    </button>
                                </td>
                            </ng-template>
                        </app-table>
                    </app-section-content>
                </app-op-section>
            </app-op-tab>
        </app-object-page>
    `,
    styles: [''],
    changeDetection: ChangeDetectionStrategy.Eager,
    standalone: false
})
export class TN02Component implements OnInit {
    loading: boolean = false;
    loadError = '';

    tenant_id: string = '';
    tenant: any = {};
    credentials: any = {
        clientId: 'NA',
        publicKey: 'NA',
    };
    isTenantAdmin = false;
    /** The member who is being sent the email again */
    sendingTo: string | null = null;
    // Each list loads on its own, when its tab opens
    memberDataModel: ServerListSource<any>;
    rolesDataModel: ServerListSource<any>;
    createdAppsDataModel: ServerListSource<any>;
    subscribedAppsDataModel: ServerListSource<any>;
    clientsDataModel: ServerListSource<any>;
    groupsDataModel: ServerListSource<any>;

    constructor(
        private tenantService: TenantService,
        private tokenStorageService: SessionService,
        private messageService: MessageService,
        private actRoute: ActivatedRoute,
        private router: Router,
        private _location: Location,
        private confirmationService: ConfirmationService,
        private authDefaultService: AuthDefaultService,
        private modalService: ModalService,
        private appService: AppService,
        private subscriptionService: SubscriptionService,
        private clientService: ClientService,
        private groupService: GroupService,
    ) {
        this.memberDataModel = new ServerListSource(
            () => this.tenantService.getMembers(), 'Could not load the members.');
        this.rolesDataModel = new ServerListSource(
            () => this.tenantService.getTenantRoles(), 'Could not load the roles.');
        this.createdAppsDataModel = new ServerListSource(
            () => this.appService.getAppCreatedByTenantId(), 'Could not load the apps.');
        this.subscribedAppsDataModel = new ServerListSource(
            () => this.subscriptionService.getTenantSubscription() as Promise<any[]>,
            'Could not load the subscriptions.');
        this.clientsDataModel = new ServerListSource(
            () => this.clientService.getClientsByTenant(), 'Could not load the clients.');
        this.groupsDataModel = new ServerListSource(
            () => this.groupService.getGroupsByTenant(), 'Could not load the groups.');
    }

    async ngOnInit() {
        this.tenant_id = this.actRoute.snapshot.params['tenantId'];
        this.isTenantAdmin = this.tokenStorageService.isTenantAdmin();
        this.loading = true;
        await Promise.all([this.loadTenant(), this.loadCredentials()]);
        this.loading = false;
    }

    async loadTenant() {
        try {
            this.tenant = await this.tenantService.getTenantDetails();
            this.loadError = '';
            this.authDefaultService.setTitle('TN02: ' + this.tenant.name);
        } catch (e) {
            this.loadError = serverMessage(e, 'Could not load the tenant.');
        }
    }

    async loadCredentials() {
        if (!this.isTenantAdmin) {
            return;
        }
        try {
            this.credentials = await this.tenantService.getTenantCredentials();
        } catch (e) {
            this.messageService.add({
                severity: 'error',
                summary: 'Error',
                detail: serverMessage(e, 'Could not load the client ID and public key.'),
            });
        }
    }

    async onUpdateTenant() {
        const modalRef = await this.modalService.open(UpdateTenantComponent, {
            initData: {
                tenant: this.tenant
            }
        });
        if (modalRef.is_ok()) {
            await this.loadTenant();
        }
    }

    async onAddMember() {
        const modalRef = await this.modalService.open(AddMemberComponent, {
            initData: {tenant: this.tenant}
        });
        if (modalRef.is_ok()) {
            this.memberDataModel.refresh();
        }
    }

    async onAddRole() {
        const modalRef = await this.modalService.open(AddRoleComponent, {
            initData: {
                tenant: this.tenant
            }
        });
        if (modalRef.is_ok()) {
            this.rolesDataModel.refresh();
        }
    }

    async onRemoveRole(role: any) {
        const deletedRole = await this.confirmationService.confirm({
            message: `Are you sure you want to delete the role ${role.name}?`,
            header: 'Confirmation',
            icon: 'fa fa-info-circle',
            accept: async () => {
                try {
                    let deletedRole = await this.tenantService.deleteRole(
                        role.name,
                    );
                    this.messageService.add({
                        severity: 'success',
                        summary: 'Success',
                        detail: 'Role Deleted',
                    });
                    return deletedRole;
                } catch (e) {
                    this.messageService.add({
                        severity: 'error',
                        summary: 'Role Deletion Failed',
                        detail: serverMessage(e, 'The role was not deleted.'),
                    });
                }
                return null;
            },
        });
        if (deletedRole) {
            this.rolesDataModel.refresh();
        }
    }

    async sendInvitationAgain(user: any) {
        this.sendingTo = user.id;
        try {
            await this.tenantService.sendInvitationAgain(user.id);
            this.messageService.add({severity: 'success', summary: 'Success', detail: `Email sent to ${user.email}`});
        } catch (e) {
            this.messageService.add({
                severity: 'error',
                summary: 'Email not sent',
                detail: serverMessage(e, 'The email could not be sent.'),
            });
        } finally {
            this.sendingTo = null;
        }
    }

    async removeMember(user: any) {
        const removedMember = await this.confirmationService.confirm({
            message: `Are you sure you want to remove ${user.email} from this tenant?`,
            header: 'Confirmation',
            icon: 'fa fa-info-circle',
            accept: async () => {
                try {
                    const removedMember = await this.tenantService.removeMember(
                        user.email,
                    );
                    this.messageService.add({
                        severity: 'success',
                        summary: 'Success',
                        detail: 'Member Removed',
                    });
                    return removedMember;
                } catch (e) {
                    this.messageService.add({
                        severity: 'error',
                        summary: 'Failed to remove member',
                        detail: serverMessage(e, 'The member was not removed.'),
                    });
                }
                return null;
            },
        });
        if (removedMember) {
            this.memberDataModel.refresh();
        }
    }

    async onDeleteTenant() {
        const deletedTenant = await this.confirmationService.confirm({
            message: `Are you sure you want to delete the tenant ${this.tenant.domain}?`,
            header: 'Confirmation',
            icon: 'fa fa-info-circle',
            accept: async () => {
                try {
                    let deletedTenant = await this.tenantService.deleteTenant();
                    this.messageService.add({
                        severity: 'success',
                        summary: 'Success',
                        detail: 'Tenant Deleted',
                    });
                    return deletedTenant;
                } catch (e) {
                    this.messageService.add({
                        severity: 'error',
                        summary: 'Tenant Deletion Failed',
                        detail: serverMessage(e, 'The tenant was not deleted.'),
                    });
                }
                return null;
            },
        });
        if (deletedTenant) {
            this._location.back();
        }
    }

    async onAddApp() {
        if (!this.tenant?.id) {
            this.messageService.add({
                severity: 'error',
                summary: 'Error',
                detail: 'Tenant information is not loaded. Please refresh the page.',
            });
            return;
        }
        await this.modalService.open(CreateAppComponent, {
            initData: {tenantId: this.tenant.id}
        });
        // Also when the dialog was closed with X: the app may have been created before that
        this.createdAppsDataModel.refresh();
    }

    async onUpdateApp(app: any) {
        const modalRef = await this.modalService.open(UpdateAppComponent, {
            initData: {app}
        });
        if (modalRef.is_ok()) {
            this.createdAppsDataModel.refresh();
        }
    }

    async onDeleteApp(app: any) {
        const deletedApp = await this.confirmationService.confirm({
            message: `Are you sure you want to delete the app ${app.name}?`,
            header: 'Confirmation',
            icon: 'fa fa-info-circle',
            accept: async () => {
                try {
                    await this.appService.deleteApp(app.id);
                    this.messageService.add({
                        severity: 'success',
                        summary: 'Success',
                        detail: 'App Deleted'
                    });
                    return app;
                } catch (e: any) {
                    this.messageService.add({
                        severity: 'error',
                        summary: 'App Deletion Failed',
                        detail: serverMessage(e, 'The app was not deleted.')
                    });
                }
                return null;
            },
        });
        if (deletedApp) {
            this.createdAppsDataModel.refresh();
        }
    }

    async onTestWebhook(app: any) {
        await this.modalService.open(TestWebhookComponent, {initData: {app}});
    }

    async onCreateSubscription() {
        await this.modalService.open(CreateSubscriptionComponent, {
            initData: {tenant: this.tenant}
        });
        // Also when it was cancelled: a subscription that failed is listed too
        this.subscribedAppsDataModel.refresh();
    }

    async onUnsubscribe(subscription: any) {
        const unsubscribed = await this.confirmationService.confirm({
            message: `Are you sure you want to unsubscribe from ${subscription.app.name}?`,
            header: 'Confirmation',
            icon: 'fa fa-info-circle',
            accept: async () => {
                try {
                    await this.subscriptionService.unsubscribeFromApp(subscription.app.id);
                    this.messageService.add({
                        severity: 'success',
                        summary: 'Success',
                        detail: 'Successfully unsubscribed from app'
                    });
                    return true;
                } catch (e) {
                    this.messageService.add({
                        severity: 'error',
                        summary: 'Failed to unsubscribe from app',
                        detail: serverMessage(e, 'The subscription is unchanged.')
                    });
                }
                return false;
            },
        });
        if (unsubscribed) {
            this.subscribedAppsDataModel.refresh();
        }
    }

    onViewApp(subscription: any) {
        // Only a web page: an address of another kind could run as a script of this page.
        const appUrl = String(subscription.app.appUrl ?? '');
        if (!/^https?:\/\//i.test(appUrl)) {
            this.messageService.add({
                severity: 'error',
                summary: 'Error',
                detail: 'This app has no web address that can be opened.'
            });
            return;
        }
        window.open(appUrl, '_blank', 'noopener');
    }

    async onPublishApp(app: any) {
        const published = await this.confirmationService.confirm({
            message: `Are you sure you want to publish the app ${app.name}?`,
            header: 'Confirmation',
            icon: 'fa fa-info-circle',
            accept: async () => {
                try {
                    await this.appService.publishApp(app.id);
                    this.messageService.add({
                        severity: 'success',
                        summary: 'Success',
                        detail: 'App published and now visible to other tenants.'
                    });
                    return true;
                } catch (e) {
                    this.messageService.add({
                        severity: 'error',
                        summary: 'Failed to publish app',
                        detail: serverMessage(e, 'The app is still private.')
                    });
                }
                return false;
            },
        });
        if (published) {
            this.createdAppsDataModel.refresh();
        }
    }

    async onCreateClient() {
        const result = await this.modalService.open<{
            client: any;
            clientSecret: string | null
        }>(CreateClientComponent, {
            initData: {tenantId: this.tenant_id, tenantSigningAlgorithm: this.tenant.signingAlgorithm}
        });
        if (result.is_ok()) {
            const data = result.data;
            if (data?.clientSecret) {
                // Escape doesn't close it: the secret can't be shown again
                await this.modalService.open(SecretDisplayComponent, {
                    initData: {clientSecret: data.clientSecret},
                    keyboard: false,
                });
            }
            this.clientsDataModel.refresh();
        }
    }

    async onDeleteClient(client: any) {
        const deleted = await this.confirmationService.confirm({
            message: `Are you sure you want to delete the client ${client.name}?`,
            header: 'Confirmation',
            icon: 'fa fa-info-circle',
            accept: async () => {
                try {
                    await this.clientService.deleteClient(client.clientId);
                    this.messageService.add({severity: 'success', summary: 'Success', detail: 'Client Deleted'});
                    return true;
                } catch (e) {
                    this.messageService.add({
                        severity: 'error',
                        summary: 'Client Deletion Failed',
                        detail: serverMessage(e, 'The client was not deleted.'),
                    });
                }
                return null;
            },
        });
        if (deleted) {
            this.clientsDataModel.refresh();
        }
    }

    async onCreateGroup() {
        const result = await this.modalService.open(CreateGroupComponent, {
            initData: {tenantId: this.tenant_id}
        });
        if (result.is_ok()) {
            this.groupsDataModel.refresh();
        }
    }

    async onDeleteGroup(group: any) {
        const deleted = await this.confirmationService.confirm({
            message: `Are you sure you want to delete the group ${group.name}?`,
            header: 'Confirmation',
            icon: 'fa fa-info-circle',
            accept: async () => {
                try {
                    await this.groupService.deleteGroup(group.id);
                    this.messageService.add({severity: 'success', summary: 'Success', detail: 'Group Deleted'});
                    return true;
                } catch (e) {
                    this.messageService.add({
                        severity: 'error',
                        summary: 'Group Deletion Failed',
                        detail: serverMessage(e, 'The group was not deleted.'),
                    });
                }
                return null;
            },
        });
        if (deleted) {
            this.groupsDataModel.refresh();
        }
    }
}
