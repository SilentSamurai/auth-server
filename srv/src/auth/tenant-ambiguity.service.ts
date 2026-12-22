import {Injectable} from '@nestjs/common';
import {Client} from '../entity/client.entity';
import {SecurityService} from '../casl/security.service';
import {SubscriptionService} from '../services/subscription.service';

export interface TenantInfo {
    id: string;
    name: string;
    domain: string;
}

/** Subscriber tenants for the login flow, where there is no token to take a permission from yet. */
@Injectable()
export class TenantAmbiguityService {
    constructor(
        private readonly subscriptionService: SubscriptionService,
        private readonly securityService: SecurityService,
    ) {
    }

    async findSubscriberTenants(userId: string, client: Client): Promise<TenantInfo[]> {
        const permission = this.securityService.createPermissionForTokenIssuance(client.tenant.id);
        const tenants = await this.subscriptionService.findSubscriberTenants(permission, {id: userId}, client);
        return tenants.map(({id, name, domain}) => ({id, name, domain}));
    }

    async validateHint(userId: string, client: Client, hint: string): Promise<boolean> {
        const subscriberTenants = await this.findSubscriberTenants(userId, client);
        return subscriberTenants.some(t => t.domain === hint || t.id === hint);
    }
}
