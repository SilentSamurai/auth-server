import {AfterContentInit, Component, ChangeDetectionStrategy} from '@angular/core';
import {ActivatedRoute} from '@angular/router';
import {TenantService} from '../../_services/tenant.service';
import {MessageService} from '../../component/toast/message.service';
import {AuthDefaultService} from '../../_services/auth.default.service';
import {SessionService} from '../../_services/session.service';
import {CloseType, ValueHelpResult,} from '../../component/value-help/value-help.component';
import {StaticSource} from "../../component/model/StaticSource";
import {serverMessage} from '../server-message';

@Component({
    selector: 'app-TNRL01',
    template: `
        <secure-nav-bar></secure-nav-bar>
        @if (loadError) {
            <div class="container mt-4">
                <div class="alert alert-danger" role="alert">{{ loadError }}</div>
                <a [routerLink]="['/TN02', tenantId]" fragment="MEMBERS">Back to the members</a>
            </div>
        }
        @if (!loading && !loadError) {
            <app-object-page>
                <app-op-title>
                    {{ member.email }}
                </app-op-title>
                <app-op-subtitle>
                    {{ tenant.name }}
                </app-op-subtitle>
                <app-op-header>
                    <div class="row mb-2">
                        <div class="col-md">
                            <app-attribute label="Email">
                                {{ member.email }}
                            </app-attribute>
                            <app-attribute label="Name">
                                {{ member.name }}
                            </app-attribute>
                        </div>
                        <div class="col-md">
                            <app-attribute label="Tenant Name">
                                {{ tenant.name }}
                            </app-attribute>
                            <app-attribute label="Tenant Id">
                                {{ tenant.id }}
                            </app-attribute>
                        </div>
                    </div>
                </app-op-header>
                <app-op-tab name="Roles">
                    <app-op-section name="Roles">
                        <app-section-content>
                            <app-table
                                title="Role List"
                                [dataSource]="rolesDataModel"
                            >
                                <app-table-actions>
                                    <app-value-help-button
                                        classStyle="btn-sm btn-primary "
                                        [dataSource]="tenantRolesDM"
                                        [disabled]="!isTenantAdmin"
                                        [multi]="true"
                                        name="Assign Roles"
                                        [selection]="roles"
                                        (onClose)="onAddRoles($event)"
                                    >
                                        <app-btn-content>
                                            Assign Roles
                                        </app-btn-content>
                                        <app-vh-col
                                            label="Name"
                                            name="name"
                                        ></app-vh-col>
                                        <ng-template #vh_body let-row>
                                            <td>{{ row.name }}</td>
                                        </ng-template>
                                    </app-value-help-button>
                                </app-table-actions>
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
                                <ng-template let-role #table_body>
                                    <td>
                                        <a
                                                                        [routerLink]="[
                                                                                '/RL02',
                                                                                tenant.id,
                                                                                role.id,
                                                                        ]"
                                            >{{ role.name }}</a
                                        >
                                        </td>
                                        <td>{{ role.description }}</td>
                                        <td>
                                            <!-- If role.removable is true, user can remove -->
                                            @if (role.removable) {
                                                <button
                                                    (click)="onRemoveAssignment(role)"
                                                    [disabled]="!isTenantAdmin"
                                                    class="btn btn-sm"
                                                    type="button"
                                                    aria-label="Remove role assignment"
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
                </app-object-page>
            }
    `,
    styles: [''],
    changeDetection: ChangeDetectionStrategy.Eager,
    standalone: false
})
export class TNRL01Component implements AfterContentInit {
    tenantId: string = '';
    userId: string = '';
    member: any = {
        roles: [],
    };
    roles: any[] = [];
    tenant: any;
    loading = true;
    loadError = '';
    isTenantAdmin = false;
    rolesDataModel = new StaticSource<any>(['id']);
    tenantRolesDM = new StaticSource<any>(['id']);

    constructor(
        private tenantService: TenantService,
        private route: ActivatedRoute,
        private messageService: MessageService,
        private authDefaultService: AuthDefaultService,
        private sessionService: SessionService,
    ) {
    }

    async ngOnInit(): Promise<void> {
        this.authDefaultService.setTitle('TNRL01: Role Assignment of User');

        this.tenantId = this.route.snapshot.params['tenantId'];
        this.userId = this.route.snapshot.params['userId'];
        this.isTenantAdmin = this.sessionService.isTenantAdmin();

        try {
            this.tenant = await this.tenantService.getTenantDetails();
            await this.loadTable();
            this.tenantRolesDM.setData(this.tenant.roles);
        } catch (exception: any) {
            console.error(exception);
            this.loadError = exception?.status === 404
                ? 'Member not found.'
                : serverMessage(exception, 'Could not load this member.');
        } finally {
            this.loading = false;
        }
    }

    ngAfterContentInit(): void {
    }

    async loadTable() {
        this.member = await this.tenantService.getMemberDetails(this.userId);
        this.roles = this.member.roles;
        this.rolesDataModel.setData(this.roles);
    }

    async onAddRoles(valueHelpResult: ValueHelpResult) {
        if (valueHelpResult.closeType != CloseType.Confirm) {
            return;
        }
        // The dialog also returns the roles the member already has
        const newRoles = valueHelpResult.selection.filter(
            (selected) => !this.roles.some((role) => role.id === selected.id),
        );
        if (newRoles.length === 0) {
            return;
        }
        try {
            await this.tenantService.addRolesToMember(newRoles, this.userId);
            this.messageService.add({
                severity: 'success',
                summary: 'Assigned',
                detail: 'Roles assigned successfully',
            });
            // Reload table
            await this.loadTable();
        } catch (err: any) {
            console.error(err);
            this.messageService.add({
                severity: 'error',
                summary: 'Failed',
                detail: serverMessage(err, 'Error assigning roles'),
            });
        }
    }

    async onRemoveAssignment(role: any) {
        try {
            await this.tenantService.removeRolesFromMember(
                [role],
                this.userId,
            );
            this.messageService.add({
                severity: 'success',
                summary: 'Removed',
                detail: `${role.name} removed.`,
            });
            await this.loadTable();
        } catch (err: any) {
            console.error(err);
            this.messageService.add({
                severity: 'error',
                summary: 'Failed',
                detail: serverMessage(err, 'Error removing role'),
            });
        }
    }
}
