import {Component, OnInit, ViewChild, ChangeDetectionStrategy} from '@angular/core';
import {UserService} from '../../_services/user.service';
import {AppTableComponent,} from '../../component/table/app-table.component';

import {AuthDefaultService} from '../../_services/auth.default.service';
import {ActivatedRoute, Router} from '@angular/router';
import {GroupService} from '../../_services/group.service';
import {CreateGroupComponent} from './dialogs/create-group.component';
import {ConfirmationService} from '../../component/dialogs/confirmation.service';
import {MessageService} from '../../component/toast/message.service';
import {UpdateGroupComponent} from './dialogs/update-group.component';
import {DataSource} from '../../component/model/DataSource';
import {Filter} from '../../component/model/Filters';
import {ModalService} from '../../component/dialogs/modal.service';
import {errorMessage} from '../error-message';

@Component({
    selector: 'app-GP01A',
    template: `
        <app-page-view>
            <app-page-view-header>
                <app-fb (onFilter)="onFilter($event)">
                    <app-fb-col label="Name" name="name"></app-fb-col>
                    <app-fb-col label="Tenant" name="tenant/name"></app-fb-col>
                    <app-fb-col label="Tenant Id" name="tenantId"></app-fb-col>
                </app-fb>
                <div class="d-flex justify-content-between">
                    <span class="h4"></span>
                    <button
                        (click)="openCreateModal()"
                        class="btn btn-outline-success btn-sm"
                        type="button"
                    >
                        <i class="fa fa-solid fa-plus me-2"></i>Create Group
                    </button>
                </div>
            </app-page-view-header>
            <app-page-view-body>
                <app-table
                    title="Groups"
                    [dataSource]="groupsDM"
                    scrollHeight="75vh"
                >
                    <app-table-col label="Name" name="name"></app-table-col>
                    <app-table-col
                        label="Tenant"
                        name="tenant/name"
                    ></app-table-col>
                    <app-table-col
                        label="Created At"
                        name="createdAt"
                    ></app-table-col>
                    <app-table-col label="Action" name="actions"></app-table-col>

                    <ng-template #table_body let-group>
                        <td>
                            <a
                                [routerLink]="['/admin/GP02/', group.id]"
                                
                            >{{ group.name }}</a
                            >
                        </td>
                        <td>
                            <a
                                [routerLink]="['/admin/TN02/', group.tenantId]"
                                
                            >{{ group.tenant?.name }}</a
                            >
                        </td>
                        <td>{{ group.createdAt | date }}</td>
                        <td class="d-flex ">
                            <button
                                (click)="openUpdateModal(group)"
                                class="btn "
                                type="button"
                                aria-label="Edit group"
                            >
                                <i class="fa fa-edit"></i>
                            </button>
                            <button
                                (click)="openDeleteModal(group)"
                                class="btn "
                                type="button"
                                aria-label="Delete group"
                            >
                                <i class="fa fa-solid fa-trash"></i>
                            </button>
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
export class GP01AComponent implements OnInit {
    @ViewChild(AppTableComponent)
    table!: AppTableComponent;

    tenantId: string = '';

    groups: any = [];
    groupsDM: DataSource<any>;

    constructor(
        private userService: UserService,
        private authDefaultService: AuthDefaultService,
        private groupService: GroupService,
        private route: ActivatedRoute,
        private router: Router,
        private messageService: MessageService,
        private confirmationService: ConfirmationService,
        private modalService: ModalService,
    ) {
        this.groupsDM = this.groupService.createDataModel([]);
    }

    async ngOnInit(): Promise<void> {
        this.authDefaultService.setTitle('GP01: Manage Groups');
    }

    async openCreateModal() {
        const result = await this.modalService.open(CreateGroupComponent);
        if (result.is_ok()) {
            this.groupsDM.refresh();
        }
    }

    async openUpdateModal(group: any) {
        const result = await this.modalService.open(UpdateGroupComponent, {
            initData: {groupId: group.id, form: {name: group.name}},
        });
        if (result.is_ok()) {
            this.groupsDM.refresh();
        }
    }

    async openDeleteModal(group: any) {
        const deleted = await this.confirmationService.confirm({
            message: `Are you sure you want to delete the group "${group.name}" of ${group.tenant?.name}?`,
            accept: async () => {
                try {
                    await this.groupService.deleteGroup(group.id);
                    this.messageService.add({
                        severity: 'success',
                        summary: 'Successful',
                        detail: 'Group removed',
                    });
                    return true;
                } catch (e) {
                    this.messageService.add({
                        severity: 'error',
                        summary: 'Error',
                        detail: errorMessage(e, 'Group Deletion Failed'),
                    });
                }
                return null;
            },
        });
        if (deleted) {
            this.groupsDM.refresh();
        }
    }

    onFilter(filters: Filter[]) {
        this.table.filter(filters);
    }
}
