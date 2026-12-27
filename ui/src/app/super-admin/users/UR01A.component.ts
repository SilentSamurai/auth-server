import {Component, OnInit, ViewChild, ChangeDetectionStrategy} from '@angular/core';
import {UserService} from '../../_services/user.service';
import {CreateUserModalComponent} from './dialogs/create-user.modal.component';
import {AppTableComponent,} from '../../component/table/app-table.component';
import {AuthDefaultService} from '../../_services/auth.default.service';
import {ConfirmationService} from '../../component/dialogs/confirmation.service';
import {MessageService} from '../../component/toast/message.service';
import {DataSource} from "../../component/model/DataSource";
import {Filter} from "../../component/model/Filters";
import {ModalService} from '../../component/dialogs/modal.service';
import {errorMessage} from '../error-message';

@Component({
    selector: 'app-UR01A',
    template: `
        <app-page-view>
            <app-page-view-header>
                <app-fb (onFilter)="onFilter($event)">
                    <app-fb-col label="Name" name="name"></app-fb-col>
                    <app-fb-col label="Email" name="email"></app-fb-col>
                </app-fb>
                <div class="d-flex justify-content-between">
                    <span class="h4"></span>
                    <button
                        (click)="openCreateModal()"
                        id="CREATE_USER_DIALOG_BTN"
                        class="btn btn-success btn-sm"
                        type="button"
                    >
                        <i class="fa fa-solid fa-plus me-2"></i>Create User
                    </button>
                </div>
            </app-page-view-header>
            <app-page-view-body>
                <app-table
                    [dataSource]="usersDM"
                    title="Users"
                    scrollHeight="65vh"
                >
                    <app-table-col label="Name" name="name"></app-table-col>
                    <app-table-col label="Email" name="email"></app-table-col>
                    <app-table-col
                        label="Created At"
                        name="createdAt"
                    ></app-table-col>
                    <app-table-col label="Action" name="actions"></app-table-col>

                    <ng-template #table_body let-user>
                        <td>{{ user.name }} {{ user.surname }}</td>
                        <td>
                            <a
                                [routerLink]="['/admin/UR02/', user.id]"
                                
                            >{{ user.email }}</a
                            >
                        </td>
                        <td>{{ user.createdAt | date }}</td>
                        <td class="">
                            <button
                                (click)="openDeleteModal(user)"
                                class="btn btn-sm btn-danger"
                                type="button"
                                data-test-id="delete"
                                aria-label="Delete user"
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
export class UR01AComponent implements OnInit {
    @ViewChild(AppTableComponent)
    table!: AppTableComponent;

    users: any = [];
    usersDM!: DataSource<any>;

    constructor(
        private userService: UserService,
        private authDefaultService: AuthDefaultService,
        private confirmationService: ConfirmationService,
        private messageService: MessageService,
        private modalService: ModalService,
    ) {
        this.usersDM = this.userService.createDataModel();
    }

    async ngOnInit(): Promise<void> {
        this.authDefaultService.setTitle('UR01: Manage Users');
    }

    async openCreateModal() {
        const result = await this.modalService.open(CreateUserModalComponent);
        if (result.is_ok()) {
            this.usersDM.refresh();
        }
    }

    async openDeleteModal(user: any) {
        const deleted = await this.confirmationService.confirm({
            message: `Are you sure you want to delete the user ${user.email}?`,
            header: 'Confirmation',
            icon: 'fa fa-info-circle',
            accept: async () => {
                try {
                    await this.userService.deleteUser(user.id);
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
            this.usersDM.refresh();
        }
    }

    onFilter(filters: Filter[]) {
        this.table.filter(filters);
    }
}
