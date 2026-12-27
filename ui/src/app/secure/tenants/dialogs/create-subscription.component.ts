import {Component, ChangeDetectionStrategy} from '@angular/core';
import {NgbActiveModal} from '@ng-bootstrap/ng-bootstrap';
import {AppService} from '../../../_services/app.service';
import {MessageService} from '../../../component/toast/message.service';
import {SubscriptionService} from '../../../_services/subscription.service';
import {StaticSource} from '../../../component/model/StaticSource';
import {AfterModalInit} from "../../../component/dialogs/modal.service";
import {serverMessage} from '../../server-message';

@Component({
    selector: 'app-create-subscription',
    template: `
        <app-standard-dialog title="Subscribe an App" subtitle="Select an app to subscribe">
            @if (!selectedApp) {
                <app-dialog-tab name="Select App">
                    @if (errorMessage) {
                        <div class="alert alert-danger" role="alert">{{ errorMessage }}</div>
                    }
                    <div class="mb-3">
                        <app-table title="Available Apps" [dataSource]="availableAppsDataModel" multi="false">
                            <app-table-col label="Name" name="name"></app-table-col>
                            <app-table-col label="Description" name="description"></app-table-col>
                            <app-table-col label="Actions" name="actions"></app-table-col>
                            <ng-template let-app #table_body>
                                <td>{{ app.name }}</td>
                                <td>{{ app.description }}</td>
                                <td>
                                    <button
                                        (click)="selectApp(app)"
                                        class="btn btn-primary btn-sm"
                                        type="button"
                                    >
                                        Select
                                    </button>
                                </td>
                            </ng-template>
                        </app-table>
                    </div>
                </app-dialog-tab>
            }

            @if (selectedApp) {
                <app-dialog-tab name="Subscribe">
                    @if (errorMessage) {
                        <div class="alert alert-danger" role="alert">{{ errorMessage }}</div>
                    }
                    <div class="mb-3">
                        <app-attribute label="Selected App">
                            {{ selectedApp.name }}
                        </app-attribute>
                        <app-attribute label="Description">
                            {{ selectedApp.description }}
                        </app-attribute>
                    </div>
                </app-dialog-tab>
            }

            <app-dialog-footer>
                @if (selectedApp) {
                    <button
                        (click)="onSubscribe()"
                        [disabled]="saving"
                        class="btn btn-primary"
                        type="button"
                        id="SUBSCRIBE_BTN"
                    >
                        Subscribe
                    </button>
                }
                <button
                    (click)="activeModal.dismiss()"
                    class="btn btn-secondary"
                    type="button"
                >
                    Cancel
                </button>
            </app-dialog-footer>
        </app-standard-dialog>
    `,
    styles: [''],
    changeDetection: ChangeDetectionStrategy.Eager,
    standalone: false
})
export class CreateSubscriptionComponent implements AfterModalInit {
    tenant: any;
    availableApps: any[] = [];
    selectedApp: any = null;
    saving = false;
    errorMessage = '';
    availableAppsDataModel: StaticSource<any>;

    constructor(
        private appService: AppService,
        private subscriptionService: SubscriptionService,
        private messageService: MessageService,
        public activeModal: NgbActiveModal
    ) {
        this.availableAppsDataModel = new StaticSource(['id']);
    }

    async onModalInit() {
        // Get all available apps
        try {
            const allApps: any[] = await this.appService.getAvailableApps();
            this.availableAppsDataModel.setData(allApps);
        } catch (e) {
            this.errorMessage = serverMessage(e, 'Could not load the available apps.');
        }
    }

    selectApp(app: any) {
        this.selectedApp = app;
    }

    async onSubscribe() {
        if (this.saving) {
            return;
        }
        this.saving = true;
        this.errorMessage = '';
        try {
            await this.subscriptionService.subscribeToApp(this.selectedApp.id);
            this.messageService.add({
                severity: 'success',
                summary: 'Success',
                detail: 'Successfully subscribed to app'
            });
            this.activeModal.close(true);
        } catch (e) {
            this.errorMessage = serverMessage(e, 'Could not subscribe to the app.');
        } finally {
            this.saving = false;
        }
    }
}
