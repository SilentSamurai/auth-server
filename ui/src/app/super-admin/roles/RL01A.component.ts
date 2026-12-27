import {Component, OnInit, ViewChild, ChangeDetectionStrategy} from '@angular/core';
import {UserService} from '../../_services/user.service';
import {ActivatedRoute, Router} from '@angular/router';
import {AdminTenantService} from '../../_services/admin-tenant.service';
import {MessageService} from '../../component/toast/message.service';
import {AuthDefaultService} from '../../_services/auth.default.service';
import {AppTableComponent} from '../../component/table/app-table.component';
import {RoleService} from '../../_services/role.service';
import {ConfirmationService} from '../../component/dialogs/confirmation.service';
import {DataSource} from '../../component/model/DataSource';
import {Filter} from '../../component/model/Filters';
import {errorMessage} from '../error-message';

@Component({
    selector: 'app-RL01A',
    template: `
        <app-page-view>
            <app-page-view-header>
                <div class="d-flex justify-content-between">
                    <span class="h4">Roles</span>
                </div>
                <app-fb (onFilter)="onFilter($event)">
                    <app-fb-col label="Name" name="name"></app-fb-col>
                    <app-fb-col
                        label="Email via Assignment"
                        name="users/email"
                    ></app-fb-col>
                    <app-fb-col
                        label="Tenant Domain"
                        name="tenant/domain"
                    ></app-fb-col>
                </app-fb>
            </app-page-view-header>
            <app-page-view-body>
                <app-table
                    [dataSource]="rolesDM"
                    title="Roles"
                    scrollHeight="75vh"
                >
                    <app-table-col
                        label="Role Name"
                        name="name"
                    ></app-table-col>
                    <app-table-col
                        label="Tenant Domain"
                        name="tenant/domain"
                    ></app-table-col>
                    <app-table-col
                        label="Tenant Name"
                        name="tenant/name"
                    ></app-table-col>
                    <app-table-col label="Action" name="actions"></app-table-col>

                    <ng-template #table_body let-role>
                        <td>
                            <a
                                                        [routerLink]="[
                                                                '/admin/RL02/',
                                                                role.tenant.id,
                                                                role.id,
                                                        ]"

                                >{{ role.name }}</a
                            >
                            </td>
                            <td>
                                <a
                                    [routerLink]="['/admin/TN02/', role.tenant.id]"

                                    >{{ role.tenant.domain }}</a
                                >
                                </td>
                                <td>{{ role.tenant.name }}</td>
                                <td class="d-flex ">
                                    <a
                                        class="btn"
                                        [routerLink]="['/admin/RL02/', role.tenant.id, role.id]"
                                        [attr.aria-label]="'View role ' + role.name"
                                    >
                                        <i class="fa fa-solid fa-eye"></i>
                                    </a>
                                    @if (role.removable) {
                                        <button
                                            (click)="openDeleteModal(role)"
                                            class="btn "
                                            type="button"
                                            aria-label="Delete role"
                                        >
                                            <i class="fa fa-solid fa-trash"></i>
                                        </button>
                                    }
                                </td>
                            </ng-template>
                        </app-table>
                    </app-page-view-body>
                </app-page-view>
    `,
    styles: [''],
    changeDetection: ChangeDetectionStrategy.Eager,
    standalone: false
})
export class RL01AComponent implements OnInit {
    @ViewChild(AppTableComponent)
    table!: AppTableComponent;

    roles: any;
    rolesDM: DataSource<any>;

    constructor(
        private userService: UserService,
        private adminTenantService: AdminTenantService,
        private roleService: RoleService,
        private route: ActivatedRoute,
        private router: Router,
        private messageService: MessageService,
        private authDefaultService: AuthDefaultService,
        private confirmationService: ConfirmationService,
    ) {
        this.rolesDM = this.roleService.createDataModel();
    }

    async ngOnInit(): Promise<void> {
        this.authDefaultService.setTitle('RL01: Role List');
    }

    onFilter(filters: Filter[]) {
        this.table.filter(filters);
    }

    async openDeleteModal(role: any) {
        const deleted = await this.confirmationService.confirm({
            message: `Are you sure you want to delete the role "${role.name}" of ${role.tenant.domain}?`,
            accept: async () => {
                try {
                    await this.adminTenantService.deleteRole(role.tenant.id, role.name);
                    this.messageService.add({
                        severity: 'success',
                        summary: 'Successful',
                        detail: 'Role deleted',
                    });
                    return true;
                } catch (e) {
                    this.messageService.add({
                        severity: 'error',
                        summary: 'Error',
                        detail: errorMessage(e, 'Role deletion failed'),
                    });
                }
                return null;
            },
        });
        if (deleted) {
            this.rolesDM.refresh();
        }
    }
}
