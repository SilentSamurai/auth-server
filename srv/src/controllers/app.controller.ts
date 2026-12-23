import {
    Body,
    ClassSerializerInterceptor,
    Controller,
    Delete,
    ForbiddenException,
    Get,
    Param,
    ParseUUIDPipe,
    Patch,
    Post,
    UseGuards,
    UseInterceptors
} from '@nestjs/common';

import {SubscriptionService} from '../services/subscription.service';
import {AppService} from "../services/app.service";
import {TenantService} from "../services/tenant.service";
import {schemaPipe} from "../validation/validation.pipe";
import * as yup from "yup";
import {JwtAuthGuard} from "../auth/jwt-auth.guard";
import {CurrentPermission, CurrentTenantId, Permission} from "../auth/auth.decorator";
import {SecurityService} from "../casl/security.service";
import {OnboardingService} from "../services/onboarding.service";
import {OnboardCustomerDto, OnboardCustomerSchema} from "../dto/onboard-customer.dto";
import {subject} from "@casl/ability";
import {Action} from "../casl/actions.enum";
import {SubjectEnum} from "../entity/subjectEnum";
import {App} from "../entity/app.entity";

@Controller('/api/apps')
@UseInterceptors(ClassSerializerInterceptor)
export class AppController {
    constructor(
        private readonly tenantService: TenantService,
        private readonly appService: AppService,
        private readonly subscriptionService: SubscriptionService,
        private readonly securityService: SecurityService,
        private readonly onboardingService: OnboardingService
    ) {
    }

    @Post("/create")
    @UseGuards(JwtAuthGuard)
    async createApp(
        @CurrentPermission() permission: Permission,
        @Body('tenantId', ParseUUIDPipe) tenantId: string,
        @Body('name', schemaPipe(yup.string().required('name is required').max(128))) name: string,
        @Body('alias', schemaPipe(yup.string().required('alias is required').matches(/^[a-z0-9]+(-[a-z0-9]+)*$/, 'alias must be lowercase alphanumeric with hyphens (e.g. my-app)').max(253))) alias: string,
        @Body('appUrl', schemaPipe(yup.string().required('app url is required').max(2048))) appUrl: string,
        @Body('description', schemaPipe(yup.string().max(128))) description: string,
        @Body('onboardingEnabled', schemaPipe(yup.boolean().optional())) onboardingEnabled?: boolean,
        @Body('onboardingCallbackUrl', schemaPipe(yup.string().max(2048).nullable().optional())) onboardingCallbackUrl?: string,
    ) {
        const app = await this.appService.createApp(permission, tenantId, name, appUrl, alias, description, onboardingEnabled, onboardingCallbackUrl);
        return this.mapAppResponse(app);
    }

    @Patch('/:appId')
    @UseGuards(JwtAuthGuard)
    async updateApp(
        @CurrentPermission() permission: Permission,
        @Param('appId', ParseUUIDPipe) appId: string,
        @Body('name', schemaPipe(yup.string().required('name is required').max(128))) name: string,
        @Body('appUrl', schemaPipe(yup.string().required('app url is required').max(2048))) appUrl: string,
        @Body('description', schemaPipe(yup.string().max(128))) description: string,
        @Body('onboardingEnabled', schemaPipe(yup.boolean().optional())) onboardingEnabled?: boolean,
        @Body('onboardingCallbackUrl', schemaPipe(yup.string().max(2048).nullable().optional())) onboardingCallbackUrl?: string | null,
    ) {
        const app = await this.appService.updateApp(permission, appId, name, appUrl, description, onboardingEnabled, onboardingCallbackUrl);
        return this.mapAppResponse(app);
    }

    @Delete('/:appId')
    @UseGuards(JwtAuthGuard)
    async deleteApp(
        @CurrentPermission() permission: Permission,
        @Param('appId', ParseUUIDPipe) appId: string
    ) {
        await this.appService.deleteApp(permission, appId);
        return {status: 'success'};
    }

    @Post('/:appId/my/subscribe')
    @UseGuards(JwtAuthGuard)
    async subscribeMyTenantToApp(
        @CurrentPermission() permission: Permission,
        @Param('appId', ParseUUIDPipe) appId: string,
        @CurrentTenantId() tenantId: string,
    ) {
        return this._subscribeToApp(permission, appId, tenantId);
    }

    @Post('/:appId/my/unsubscribe')
    @UseGuards(JwtAuthGuard)
    async unsubscribeMyTenantFromApp(
        @CurrentPermission() permission: Permission,
        @Param('appId', ParseUUIDPipe) appId: string,
        @CurrentTenantId() tenantId: string,
    ) {
        return this._unsubscribeFromApp(permission, appId, tenantId);
    }

    // ─── New token-derived routes (no :tenantId in URL) ───

    @Get('/my/subscriptions')
    @UseGuards(JwtAuthGuard)
    async getMyTenantSubscriptions(
        @CurrentPermission() permission: Permission,
        @CurrentTenantId() tenantId: string,
    ) {
        permission.isAuthorized(Action.Read, SubjectEnum.TENANT, {id: tenantId});
        const subscriptions = await this.subscriptionService.findByTenantId(tenantId);
        // The webhook address is the app owner's business
        return subscriptions.map(({app: {onboardingCallbackUrl, ...app}, ...subscription}) => ({...subscription, app}));
    }

    @Get('/:appId')
    @UseGuards(JwtAuthGuard)
    async getAppDetail(
        @CurrentPermission() permission: Permission,
        @Param('appId', ParseUUIDPipe) appId: string,
    ) {
        const app = await this.appService.getAppById(appId);
        if (app.isPublic && !this.canReadOwner(permission, app)) {
            return this.mapPublishedAppResponse(app);
        }
        permission.isAuthorized(Action.Read, SubjectEnum.TENANT, {id: app.owner.id});
        return this.mapAppDetailResponse(app);
    }

    @Get('/my/created')
    @UseGuards(JwtAuthGuard)
    async getMyAppsCreated(
        @CurrentPermission() permission: Permission,
        @CurrentTenantId() tenantId: string,
    ) {
        permission.isAuthorized(Action.Read, SubjectEnum.TENANT, {id: tenantId});
        const apps = await this.appService.findByTenantId(tenantId);
        return apps.map(a => this.mapAppResponse(a));
    }

    @Get('/my/available')
    @UseGuards(JwtAuthGuard)
    async getMyAvailableApps(
        @CurrentPermission() permission: Permission,
        @CurrentTenantId() tenantId: string,
    ) {
        const apps = await this.appService.findAllApps(tenantId);
        return apps.map(a => this.mapPublishedAppResponse(a));
    }

    @Get('/subscriptions/:appId')
    @UseGuards(JwtAuthGuard)
    async getAllSubscriptions(
        @CurrentPermission() permission: Permission,
        @Param('appId', ParseUUIDPipe) appId: string
    ) {
        const app = await this.appService.getAppById(appId);
        permission.isAuthorized(Action.Read, SubjectEnum.TENANT, {id: app.owner.id});
        return this.subscriptionService.findAllByAppId(appId);
    }

    @Patch('/:appId/publish')
    @UseGuards(JwtAuthGuard)
    async publishApp(
        @CurrentPermission() permission: Permission,
        @Param('appId', ParseUUIDPipe) appId: string
    ) {
        const app = await this.appService.publishApp(permission, appId);
        return app;
    }

    @Post('/:appId/test-webhook')
    @UseGuards(JwtAuthGuard)
    async testWebhook(
        @CurrentPermission() permission: Permission,
        @Param('appId', ParseUUIDPipe) appId: string,
    ) {
        return this.appService.testWebhook(permission, appId);
    }

    @Post('/:appId/onboard-customer')
    @UseGuards(JwtAuthGuard)
    async onboardCustomer(
        @CurrentPermission() permission: Permission,
        @Param('appId', ParseUUIDPipe) appId: string,
        @Body(schemaPipe(OnboardCustomerSchema)) body: OnboardCustomerDto
    ) {
        // Extract token via SecurityService
        const technicalToken = this.securityService.getTechnicalToken(permission.authContext);

        // Get the app with owner relation
        const app = await this.appService.getAppById(appId);

        // Verify token is TechnicalToken (client_credentials grant) and belongs to app owner
        if (technicalToken.tenant.id !== app.owner.id) {
            throw new ForbiddenException('Technical token does not belong to app owner');
        }

        // Call OnboardingService.onboardCustomer()
        const response = await this.onboardingService.onboardCustomer(
            appId,
            app.owner.id,
            body
        );

        return response;
    }

    private mapAppResponse(app: any): any {
        return {
            id: app.id,
            name: app.name,
            appUrl: app.appUrl,
            description: app.description,
            isPublic: app.isPublic,
            ownerTenantId: app.owner?.id,
            createdAt: app.createdAt,
            clientId: app.client?.clientId,
            alias: app.client?.alias,
            onboardingEnabled: app.onboardingEnabled,
            onboardingCallbackUrl: app.onboardingCallbackUrl,
        };
    }

    private mapAppDetailResponse(app: any): any {
        const base = this.mapAppResponse(app);
        if (app.client) {
            const {clientSecrets, ...safeClient} = app.client;
            base.client = safeClient;
        }
        return base;
    }

    /** What every tenant may know about a published app: the app without its owner's configuration. */
    private mapPublishedAppResponse(app: App): any {
        const {onboardingEnabled, onboardingCallbackUrl, ...published} = this.mapAppResponse(app);
        return published;
    }

    private canReadOwner(permission: Permission, app: App): boolean {
        return permission.authContext.SCOPE_ABILITIES.can(Action.Read, subject(SubjectEnum.TENANT, {id: app.owner.id}));
    }

    // ─── Shared implementation methods ───

    private async _subscribeToApp(permission: Permission, appId: string, tenantId: string) {
        permission.isAuthorized(Action.Update, SubjectEnum.TENANT, {id: tenantId});
        const app = await this.appService.getAppById(appId);
        if (!app.isPublic && app.owner.id !== tenantId) {
            throw new ForbiddenException('This app is not published');
        }
        await this.subscriptionService.subscribeApp(await this.tenantService.findById(permission, tenantId), app);
        return {status: "success"};
    }

    private async _unsubscribeFromApp(permission: Permission, appId: string, tenantId: string) {
        permission.isAuthorized(Action.Update, SubjectEnum.TENANT, {id: tenantId});
        await this.subscriptionService.unsubscribe(
            await this.tenantService.findById(permission, tenantId),
            await this.appService.getAppById(appId)
        );
        return {status: "success"};
    }
}
