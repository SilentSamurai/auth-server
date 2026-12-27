import {Component, Input, ChangeDetectionStrategy} from '@angular/core';
import {ClientInfo} from './client-info.service';

/**
 * Names the app a page is about. The ID goes with the name: a tenant can give its app any name,
 * but the ID starts with the tenant's own domain.
 */
@Component({
    selector: 'app-client-name',
    template: `
        <div class="h5 text-center mb-0" data-client-name>
            {{ client.name }}
            @if (client.name !== client.client_id) {
                <small class="client-id text-body-secondary" data-client-id>
                    {{ client.client_id }}
                </small>
            }
        </div>
    `,
    styles: [`
        .client-id {
            display: block;
            font-size: 0.875rem;
            font-weight: normal;
            overflow-wrap: anywhere;
        }
    `],
    changeDetection: ChangeDetectionStrategy.Eager,
    standalone: false
})
export class ClientNameComponent {
    @Input() client!: ClientInfo;
}
