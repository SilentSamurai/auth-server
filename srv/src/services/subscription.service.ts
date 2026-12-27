import {Injectable, Logger} from '@nestjs/common';
import {InjectRepository} from '@nestjs/typeorm';
import {In, Repository} from 'typeorm';
import {Subscription, SubscriptionStatus} from '../entity/subscription.entity';
import {Tenant} from '../entity/tenant.entity';
import {App} from '../entity/app.entity';
import {Client} from '../entity/client.entity';
import {User} from "../entity/user.entity";
import {TenantService} from "./tenant.service";
import {AppSubscriptionService} from './app-subscription.service';
import {Permission} from "../auth/auth.decorator";
import {OAuthException} from "../exceptions/oauth-exception";

const logger = new Logger("SubscriptionService");

/**
 * Interface for the response from app's onboard endpoint
 */
interface OnboardResponse {
    appNames?: string[];
}

/**
 * Interface for the response from app's off board endpoint
 */
interface OffboardResponse {
    appNames?: string[];
}

@Injectable()
export class SubscriptionService {
    constructor(
        @InjectRepository(Subscription)
        private readonly subscriptionRepo: Repository<Subscription>,
        @InjectRepository(App)
        private readonly appRepo: Repository<App>,
        private readonly tenantService: TenantService,
        private readonly appSubscriptionService: AppSubscriptionService,
    ) {
    }

    async subscribeApp(
        subscriberTenant: Tenant,
        app: App,
        visited: Set<string> = new Set<string>()
    ): Promise<Subscription> {
        return this.appSubscriptionService.subscribeApp(subscriberTenant, app, visited);
    }

    async unsubscribe(
        tenant: Tenant,
        app: App,
        visited: Set<string> = new Set<string>()
    ): Promise<{ status: boolean }> {
        return this.appSubscriptionService.unsubscribe(tenant, app, visited);
    }

    async forceUnsubscribe(tenant: Tenant, app: App): Promise<void> {
        return this.appSubscriptionService.forceUnsubscribe(tenant, app);
    }

    public async findAllByAppId(appId: string): Promise<Subscription[]> {
        return this.subscriptionRepo.find({
            where: {app: {id: appId}},
            relations: ['subscriber', 'app']
        });
    }

    /**
     * Returns all apps to which the specified tenant is subscribed.
     * @param tenantId The UUID of the tenant whose subscriptions we want to list.
     */
    public async findByTenantId(tenantId: string): Promise<Subscription[]> {
        const subscriptions = await this.subscriptionRepo.find({
            where: {subscriber: {id: tenantId}},
            relations: ['app'],
        });

        // Map each subscription to its associated app
        return subscriptions;
    }

    async isUserSubscribedToTenant(permission: Permission, user: User, appOwnerTenant: Tenant): Promise<boolean> {
        // Get all tenants the user belongs to
        const userTenants = await this.tenantService.findByMembership(permission, user);
        // For each user tenant, check if it is subscribed to any app owned by the logging-in tenant
        for (const tenant of userTenants) {
            if (tenant.id == appOwnerTenant.id) continue;
            if (await this.canLoginToTenant(tenant, appOwnerTenant)) {
                return true
            }
        }
        return false;
    }

    /**
     * The user's tenants that are subscribed to what the client gives access to: the client's own App,
     * or any App of the client's tenant if the client has none (the tenant's default client).
     *
     * Login, authorize, token and refresh must all use this rule. If they differ, a login ends with a code
     * that the token endpoint rejects.
     */
    async findSubscriberTenants(permission: Permission, user: Pick<User, 'id'>, client: Client): Promise<Tenant[]> {
        const clientApp = await this.appRepo.findOneBy({client: {id: client.id}});
        const apps = clientApp ? [clientApp] : await this.appRepo.findBy({owner: {id: client.tenant.id}});
        const userTenants = await this.tenantService.findByMembership(permission, user);

        const subscriptions = await this.subscriptionRepo.find({
            where: {
                subscriber: {id: In(userTenants.map(t => t.id))},
                app: {id: In(apps.map(a => a.id))},
                status: SubscriptionStatus.SUCCESS,
            },
            relations: ['subscriber'],
        });
        const subscriberIds = new Set(subscriptions.map(s => s.subscriber.id));

        return userTenants.filter(t => t.id !== client.tenant.id && subscriberIds.has(t.id));
    }

    /**
     * Resolves subscription tenant ambiguity for a user and a client.
     * Returns { resolvedTenant } if unambiguous, or { ambiguousTenants: [...] } if ambiguous.
     * Throws invalid_request if the hint is not one of the user's own subscribed tenants.
     */
    async resolveSubscriptionTenantAmbiguity(permission: Permission, user: User, client: Client, subscriberTenantHint: string | null): Promise<{
        resolvedTenant?: Tenant,
        ambiguousTenants?: Tenant[]
    }> {
        const validTenants = await this.findSubscriberTenants(permission, user, client);

        if (subscriberTenantHint) {
            // The hint comes from the request, so it may only select one of the user's own tenants.
            const resolvedTenant = validTenants.find(
                t => t.domain === subscriberTenantHint || t.id === subscriberTenantHint,
            );
            if (!resolvedTenant) {
                throw OAuthException.invalidRequest('Invalid subscriber_tenant_hint');
            }
            return {resolvedTenant};
        }

        if (validTenants.length == 0) {
            // no subscription: provider login, logs into its own tenant
            return {}
        } else if (validTenants.length === 1) {
            // exactly 1 subscription
            return {resolvedTenant: validTenants[0]};
        } else {
            // multiple subscription
            return {ambiguousTenants: validTenants};
        }
    }

    /**
     * Returns the given subscriber tenant if the user may use the client through it, by the rule of
     * findSubscriberTenants. Returns null if that is not (or no longer) the case.
     */
    async findSubscribedTenantOfUser(
        permission: Permission,
        user: User,
        client: Client,
        subscriberTenantId: string,
    ): Promise<Tenant | null> {
        const subscriberTenants = await this.findSubscriberTenants(permission, user, client);
        return subscriberTenants.find(t => t.id === subscriberTenantId) ?? null;
    }

    async canLoginToTenant(loggingTenant: Tenant, appOwnerTenant: Tenant): Promise<boolean> {
        // Get all apps owned by the app owner tenant
        const ownedApps = await this.appRepo.findBy({
            owner: {
                id: appOwnerTenant.id
            }
        });
        for (const app of ownedApps) {
            if (await this.hasValidSubscription(loggingTenant, app)) {
                return true;
            }
        }
        return false;
    }

    /**
     * Checks if a subscriber tenant has a valid subscription to any app owned by the target tenant.
     * @param subscriberTenant The tenant to check subscription status for
     * @param targetTenant The tenant whose apps we want to check subscription against
     * @param app subscription for this app
     * @returns true if the subscriber has at least one valid subscription to any app owned by the target tenant
     */
    async hasValidSubscription(subscriberTenant: Tenant, app: App): Promise<boolean> {
        return await this.subscriptionRepo.exists({
            where: {
                subscriber: {id: subscriberTenant.id},
                app: {id: app.id},
                status: SubscriptionStatus.SUCCESS
            }
        });
    }
}
