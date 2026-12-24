import {
    Body,
    ClassSerializerInterceptor,
    Controller,
    Delete,
    Get,
    Param,
    Patch,
    Post,
    UseGuards,
    UseInterceptors,
} from '@nestjs/common';
import {JwtAuthGuard} from '../auth/jwt-auth.guard';
import {ClientService} from '../services/client.service';
import {schemaPipe} from '../validation/validation.pipe';
import {CurrentPermission, CurrentTenantId, Permission} from '../auth/auth.decorator';
import {isValidRedirectUri} from '../util/redirect-uri.validator';
import {ResourceIndicatorValidator} from '../auth/resource-indicator.validator';
import {ScopeNormalizer} from '../casl/scope-normalizer';
import {Action} from '../casl/actions.enum';
import {SubjectEnum} from '../entity/subjectEnum';
import * as yup from 'yup';
import {SELECTABLE_SIGNING_ALGORITHMS, SigningAlgorithm, SUPPORTED_SIGNING_ALGORITHMS} from '../core/signing-algorithms';

const aliasSchema = yup.string()
    .required('alias is required')
    .matches(/^[a-z0-9]+(-[a-z0-9]+)*$/, 'alias must be lowercase alphanumeric with hyphens (e.g. my-app)')
    .max(253);

const aliasUpdateSchema = yup.string()
    .matches(/^[a-z0-9]+(-[a-z0-9]+)*$/, 'alias must be lowercase alphanumeric with hyphens (e.g. my-app)')
    .max(253);

/**
 * id_token_signed_response_alg (OIDC Registration 1.0 §2). The registry bounds
 * the values (no `none`, no HS*); ClientService also requires the tenant to
 * have a current key of that algorithm (RS256 or the tenant's algorithm).
 */
const idTokenSignedResponseAlgSchema = yup.string().strict(true).oneOf(
    [...SUPPORTED_SIGNING_ALGORITHMS],
    `idTokenSignedResponseAlg must be one of: ${SELECTABLE_SIGNING_ALGORITHMS.join(', ')}`,
);

const redirectUriSchema = yup.string().test(
    'is-redirect-uri',
    'each redirectUri must be a valid URL: https, http on localhost, or the scheme of a native app (com.example.app:/callback)',
    (value) => isValidRedirectUri(value),
);

/** The scopes a client may request: the `scope` client metadata of RFC 7591 §2, in the syntax of RFC 6749 §3.3. */
const allowedScopesSchema = yup.string().strict(true).max(1024).test(
    'is-scope',
    'allowedScopes must be scope values separated by spaces (RFC 6749 §3.3)',
    (value) => ScopeNormalizer.validate(value),
);

/** The resources a client may name in the `resource` parameter; null and an empty list both mean none. */
const allowedResourcesSchema = yup.array().strict(true).nullable().of(yup.string().test(
    'is-absolute-uri',
    'each allowedResource must be an absolute URI (RFC 8707 §2)',
    (value) => ResourceIndicatorValidator.isValidResourceUri(value) && !/\s/.test(value),
));

const CreateClientSchema = yup.object().shape({
    tenantId: yup.string().uuid('tenantId must be a valid UUID').required('tenantId is required'),
    name: yup.string().required('name is required').max(128),
    alias: aliasSchema,
    redirectUris: yup.array().of(redirectUriSchema).default([]),
    allowedScopes: allowedScopesSchema,
    grantTypes: yup.string().max(256),
    responseTypes: yup.string().max(256),
    tokenEndpointAuthMethod: yup.string().max(64),
    isPublic: yup.boolean(),
    requirePkce: yup.boolean(),
    allowPasswordGrant: yup.boolean(),
    allowRefreshToken: yup.boolean(),
    allowedResources: allowedResourcesSchema,
    idTokenSignedResponseAlg: idTokenSignedResponseAlgSchema,
});

const UpdateClientSchema = yup.object().shape({
    name: yup.string().max(128),
    alias: aliasUpdateSchema,
    redirectUris: yup.array().of(redirectUriSchema),
    allowedScopes: allowedScopesSchema,
    allowedResources: allowedResourcesSchema,
    requirePkce: yup.boolean(),
    allowPasswordGrant: yup.boolean(),
    allowRefreshToken: yup.boolean(),
    idTokenSignedResponseAlg: idTokenSignedResponseAlgSchema,
});

@Controller('/api/clients')
@UseInterceptors(ClassSerializerInterceptor)
export class ClientController {
    constructor(
        private readonly clientService: ClientService,
    ) {
    }

    @Post('/create')
    @UseGuards(JwtAuthGuard)
    async createClient(
        @CurrentPermission() permission: Permission,
        @Body(schemaPipe(CreateClientSchema)) body: {
            tenantId: string;
            name: string;
            alias: string;
            redirectUris?: string[];
            allowedScopes?: string;
            grantTypes?: string;
            responseTypes?: string;
            tokenEndpointAuthMethod?: string;
            isPublic?: boolean;
            requirePkce?: boolean;
            allowPasswordGrant?: boolean;
            allowRefreshToken?: boolean;
            allowedResources?: string[] | null;
            idTokenSignedResponseAlg?: SigningAlgorithm;
        },
    ) {
        const result = await this.clientService.createClient(
            permission,
            body.tenantId,
            body.name,
            body.redirectUris || [],
            body.alias,
            body.allowedScopes,
            body.grantTypes,
            body.responseTypes,
            body.tokenEndpointAuthMethod,
            body.isPublic,
            body.requirePkce,
            body.allowPasswordGrant,
            body.allowRefreshToken,
            body.allowedResources,
            body.idTokenSignedResponseAlg,
        );
        return {
            client: result.client,
            clientSecret: result.plainSecret,
        };
    }

    // ─── New token-derived route ───

    @Get('/my/clients')
    @UseGuards(JwtAuthGuard)
    async getMyClients(
        @CurrentPermission() permission: Permission,
        @CurrentTenantId() tenantId: string,
    ) {
        permission.isAuthorized(Action.Read, SubjectEnum.TENANT, {id: tenantId});
        return this.clientService.findByTenantId(tenantId);
    }

    @Get('/:clientId')
    @UseGuards(JwtAuthGuard)
    async getClient(
        @CurrentPermission() permission: Permission,
        @Param('clientId') clientId: string,
    ) {
        const client = await this.clientService.findByClientId(clientId);
        // Whoever may read the tenant (its viewers too) may read its clients.
        permission.isAuthorized(Action.Read, SubjectEnum.TENANT, {id: client.tenantId});
        return client;
    }

    @Post('/:clientId/rotate-secret')
    @UseGuards(JwtAuthGuard)
    async rotateSecret(
        @CurrentPermission() permission: Permission,
        @Param('clientId') clientId: string,
    ) {
        const result = await this.clientService.rotateSecret(permission, clientId);
        return {
            client: result.client,
            clientSecret: result.plainSecret,
        };
    }

    @Patch('/:clientId')
    @UseGuards(JwtAuthGuard)
    async updateClient(
        @CurrentPermission() permission: Permission,
        @Param('clientId') clientId: string,
        @Body(schemaPipe(UpdateClientSchema)) body: {
            name?: string;
            alias?: string;
            redirectUris?: string[];
            allowedScopes?: string;
            allowedResources?: string[] | null;
            requirePkce?: boolean;
            allowPasswordGrant?: boolean;
            allowRefreshToken?: boolean;
            idTokenSignedResponseAlg?: SigningAlgorithm;
        },
    ) {
        return this.clientService.updateClient(permission, clientId, body);
    }

    @Delete('/:clientId')
    @UseGuards(JwtAuthGuard)
    async deleteClient(
        @CurrentPermission() permission: Permission,
        @Param('clientId') clientId: string,
    ) {
        await this.clientService.deleteClient(permission, clientId);
        return {status: 'success'};
    }
}
