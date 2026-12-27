import {Component, OnInit, ChangeDetectionStrategy} from '@angular/core';
import {UserService} from '../../_services/user.service';
import {NgbModal} from '@ng-bootstrap/ng-bootstrap';
import {ActivatedRoute, Router} from '@angular/router';
import {AdminTenantService} from '../../_services/admin-tenant.service';
import {MessageService} from '../../component/toast/message.service';
import {AuthDefaultService} from '../../_services/auth.default.service';
import {DataSource} from "../../component/model/DataSource";

@Component({
    selector: 'app-TN02A-sel',
    template: `
        <div class="container-fluid">
            <div class="row">
                <div class="h4 py-2">Select Tenant</div>
                <div class="col-12 col-md-6 col-lg-4">
                    <form class="form-group g-3">
                        <label class="col-form-label" for="Tenant">
                            Tenant
                        </label>

                        <app-value-help-input
                            id="select-tenant"
                            [dataSource]="tenantsDM"
                            [(selection)]="selectedTenant"
                            labelField="name"
                            name="Tenant"
                        >
                            <app-fb-col name="name" label="Name"></app-fb-col>
                            <app-fb-col
                                name="domain"
                                label="Domain"
                            ></app-fb-col>

                            <app-vh-col name="name" label="Name"></app-vh-col>
                            <app-vh-col
                                name="domain"
                                label="Domain"
                            ></app-vh-col>

                            <ng-template #vh_body let-row>
                                <td>{{ row.name }}</td>
                                <td>
                                    {{ row.domain }}
                                </td>
                            </ng-template>
                        </app-value-help-input>

                        <div
                            class=" d-grid gap-2 py-3 d-flex justify-content-end "
                        >
                            <button
                                (click)="continue()"
                                class="btn btn-primary btn-block btn-sm"
                                id="TN02_SEL_CONT_BTN"
                            >
                                Continue
                            </button>
                        </div>
                    </form>
                </div>
            </div>
        </div>
    `,
    styles: [``],
    changeDetection: ChangeDetectionStrategy.Eager,
    standalone: false
})
export class TN02ASelectionComponent implements OnInit {
    tenants: [] = [];
    selectedTenant: any[] = [];
    tenantsDM!: DataSource<any>;

    constructor(
        private userService: UserService,
        private adminTenantService: AdminTenantService,
        private route: ActivatedRoute,
        private router: Router,
        private authDefaultService: AuthDefaultService,
        private messageService: MessageService,
        private modalService: NgbModal,
    ) {
    }

    async ngOnInit(): Promise<void> {
        this.authDefaultService.setTitle('TN02: Select Tenant');
        this.tenantsDM = this.adminTenantService.createDataModel();
    }

    async continue() {
        if (this.selectedTenant.length > 0) {
            await this.router.navigate(['/admin/TN02', this.selectedTenant[0].id]);
        }
    }
}
