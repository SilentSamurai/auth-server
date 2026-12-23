import {Component, Input} from '@angular/core';
import {ClientInfo} from './client-info.service';

/**
 * Names the app a page is about. The ID goes with the name: a tenant can give its app any name,
 * but the ID starts with the tenant's own domain.
 */
@Component({
    selector: 'app-client-name',
    template: `
        <div class="text-center" data-client-name>
            <div class="h5 mb-0">{{ client.name }}</div>
            <small *ngIf="client.name !== client.client_id" class="text-body-secondary" data-client-id>
                {{ client.client_id }}
            </small>
        </div>
    `,
})
export class ClientNameComponent {
    @Input() client!: ClientInfo;
}
