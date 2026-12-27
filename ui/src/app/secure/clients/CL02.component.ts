import {Component, OnInit, ChangeDetectionStrategy} from '@angular/core';
import {ActivatedRoute, Router} from '@angular/router';
import {MessageService} from '../../component/toast/message.service';
import {Client, ClientService} from '../../_services/client.service';
import {AuthDefaultService} from '../../_services/auth.default.service';
import {SessionService} from '../../_services/session.service';
import {ConfirmationService} from '../../component/dialogs/confirmation.service';
import {ModalService} from '../../component/dialogs/modal.service';
import {SecretDisplayComponent} from './dialogs/secret-display.component';
import {EditClientComponent} from './dialogs/edit-client.component';
import {serverMessage} from '../server-message';

@Component({
    selector: 'app-CL02',
    template: `
        <secure-nav-bar></secure-nav-bar>
        @if (loadError) {
            <div class="container mt-4">
                <div class="alert alert-danger" role="alert">{{ loadError }}</div>
                <a [routerLink]="['/TN02', tenantId]" fragment="CLIENTS">Back to the clients</a>
            </div>
        }
        @if (!loadError) {
            <app-object-page [loading]="loading">
                <app-op-title>
                    {{ client?.name }}
                </app-op-title>
                <app-op-subtitle>
                    {{ client?.clientId }}
                </app-op-subtitle>
                <app-op-actions>
                    <button
                        (click)="onEditClient()"
                        [disabled]="!isTenantAdmin"
                        id="EDIT_CLIENT_BTN"
                        class="btn btn-primary btn-sm"
                    >
                        Edit
                    </button>
                    @if (client) {
                        <button
                            (click)="onRotateSecret()"
                            [disabled]="!isTenantAdmin"
                            id="ROTATE_SECRET_BTN"
                            class="btn btn-primary btn-sm ms-2"
                        >
                            Rotate Secret
                        </button>
                    }
                    <button
                        (click)="onDeleteClient()"
                        [disabled]="!isTenantAdmin"
                        id="DELETE_CLIENT_BTN"
                        class="btn btn-danger btn-sm ms-2"
                    >
                        Delete Client
                    </button>
                </app-op-actions>
                <app-op-header>
                    @if (client) {
                        <div class="row">
                            <div class="col-lg-6">
                                <app-attribute label="Name">
                                    {{ client.name }}
                                </app-attribute>
                                <app-attribute label="Client ID">
                                    {{ client.clientId }}
                                </app-attribute>
                                @if (client.alias) {
                                    <app-attribute label="Alias">
                                        {{ client.alias }}
                                    </app-attribute>
                                }
                                <app-attribute label="Client Type">
                                    @if (client.isPublic) {
                                        <span class="badge bg-info">Public</span>
                                    }
                                    @if (!client.isPublic) {
                                        <span class="badge bg-secondary">Confidential</span>
                                    }
                                </app-attribute>
                                <app-attribute label="Redirect URIs">
                                    {{ client.redirectUris.join(', ') }}
                                </app-attribute>
                                <app-attribute label="Allowed Scopes">
                                    <span id="CLIENT_ALLOWED_SCOPES">{{ client.allowedScopes }}</span>
                                </app-attribute>
                                <app-attribute label="Allowed Resources">
                                    <span id="CLIENT_ALLOWED_RESOURCES">{{ client.allowedResources?.join(', ') }}</span>
                                </app-attribute>
                                <app-attribute label="Grant Types">
                                    {{ client.grantTypes }}
                                </app-attribute>
                            </div>
                            <div class="col-lg-6">
                                <app-attribute label="Discovery URL">
                                    <div class="d-flex flex-wrap flex-md-nowrap align-items-center gap-2 gap-md-1 mb-1">
                                        <code class="small text-wrap text-break">{{ getDiscoveryPath() }}</code>
                                        <button class="btn btn-sm btn-outline-secondary p-md-0 px-md-1"
                                            type="button"
                                            (click)="copyDiscoveryUrl()"
                                            aria-label="Copy discovery URL">
                                            <i class="fa fa-copy"></i>
                                        </button>
                                        <button class="btn btn-sm btn-outline-secondary p-md-0 px-md-1"
                                            type="button"
                                            (click)="openDiscoveryUrl()"
                                            aria-label="Open discovery URL in new tab">
                                            <i class="fa fa-external-link"></i>
                                        </button>
                                        <button class="btn btn-sm btn-outline-info p-md-0 px-md-1"
                                            type="button"
                                            (click)="toggleDiscoveryDocument()"
                                            aria-label="Toggle discovery document view">
                                            <i class="fa" [ngClass]="showDiscoveryDoc ? 'fa-eye-slash' : 'fa-eye'"></i>
                                        </button>
                                    </div>
                                    @if (showDiscoveryDoc) {
                                        <div class="mt-1">
                                            @if (discoveryLoading) {
                                                <div class="text-muted small">Loading...</div>
                                            }
                                            @if (discoveryDocument) {
                                                <pre class="bg-body-secondary p-2 rounded small"
                                                style="max-height: 400px; overflow-y: auto; white-space: pre-wrap;">{{ discoveryDocument | json }}</pre>
                                            }
                                            @if (discoveryError) {
                                                <div class="text-danger small">{{ discoveryError }}</div>
                                            }
                                        </div>
                                    }
                                </app-attribute>
                                <app-attribute label="Response Types">
                                    {{ client.responseTypes }}
                                </app-attribute>
                                <app-attribute label="Token Endpoint Auth Method">
                                    {{ client.tokenEndpointAuthMethod }}
                                </app-attribute>
                                <app-attribute label="ID Token Signing Algorithm">
                                    <span id="CLIENT_ID_TOKEN_ALGORITHM">{{ client.idTokenSignedResponseAlg }}</span>
                                </app-attribute>
                                <app-attribute label="Require PKCE">
                                    {{ client.isPublic || client.requirePkce ? 'Yes' : 'No' }}
                                </app-attribute>
                                <app-attribute label="Allow Password Grant">
                                    {{ client.allowPasswordGrant ? 'Yes' : 'No' }}
                                </app-attribute>
                            </div>
                        </div>
                    }
                </app-op-header>
            </app-object-page>
        }
    `,
    styles: [''],
    changeDetection: ChangeDetectionStrategy.Eager,
    standalone: false
})
export class CL02Component implements OnInit {
    loading: boolean = false;
    loadError = '';
    client: Client | null = null;
    tenantId: string = '';
    isTenantAdmin = false;
    showDiscoveryDoc = false;
    discoveryLoading = false;
    discoveryDocument: any = null;
    discoveryError = '';

    constructor(
        private clientService: ClientService,
        private messageService: MessageService,
        private actRoute: ActivatedRoute,
        private router: Router,
        private confirmationService: ConfirmationService,
        private authDefaultService: AuthDefaultService,
        private sessionService: SessionService,
        private modalService: ModalService,
    ) {
    }

    async ngOnInit() {
        this.loading = true;
        try {
            this.tenantId = this.actRoute.snapshot.params['tenantId'];
            this.isTenantAdmin = this.sessionService.isTenantAdmin();
            const clientId = this.actRoute.snapshot.params['clientId'];
            this.client = await this.clientService.getClient(clientId);
            this.authDefaultService.setTitle('CL02: ' + this.client.name);
        } catch (e: any) {
            this.loadError = e?.status === 404
                ? 'Client not found.'
                : serverMessage(e, 'Could not load this client.');
        } finally {
            this.loading = false;
        }
    }

    async onEditClient() {
        if (!this.client) return;
        const result = await this.modalService.open<Client>(EditClientComponent, {
            initData: {client: this.client},
        });
        if (result.is_ok() && result.data) {
            this.client = result.data;
        }
    }

    async onRotateSecret() {
        if (!this.client) return;
        const rotated = await this.confirmationService.confirm({
            message: `Are you sure you want to rotate the secret for ${this.client.name}?`,
            header: 'Confirmation',
            icon: 'fa fa-info-circle',
            accept: async () => {
                try {
                    const response = await this.clientService.rotateSecret(this.client!.clientId);
                    return response;
                } catch (e) {
                    this.messageService.add({
                        severity: 'error',
                        summary: 'Failed to rotate client secret',
                        detail: serverMessage(e, 'The secret is unchanged.'),
                    });
                }
                return null;
            },
        });
        if (rotated) {
            this.client = rotated.client;
            // Escape doesn't close it: the secret can't be shown again
            await this.modalService.open(SecretDisplayComponent, {
                initData: {
                    clientSecret: rotated.clientSecret,
                },
                keyboard: false,
            });
        }
    }

    async onDeleteClient() {
        if (!this.client) return;
        const deleted = await this.confirmationService.confirm({
            message: `Are you sure you want to delete the client ${this.client.name}?`,
            header: 'Confirmation',
            icon: 'fa fa-info-circle',
            accept: async () => {
                try {
                    await this.clientService.deleteClient(this.client!.clientId);
                    this.messageService.add({
                        severity: 'success',
                        summary: 'Success',
                        detail: 'Client Deleted',
                    });
                    return true;
                } catch (e) {
                    this.messageService.add({
                        severity: 'error',
                        summary: 'Client Deletion Failed',
                        detail: serverMessage(e, 'The client was not deleted.'),
                    });
                }
                return null;
            },
        });
        if (deleted) {
            await this.router.navigate(['/TN02', this.tenantId], {fragment: 'CLIENTS'});
        }
    }

    getDiscoveryPath(): string {
        if (!this.client) return '';
        return `/${this.client.tenant.domain}/.well-known/openid-configuration`;
    }

    getDiscoveryUrl(): string {
        if (!this.client) return '';
        return `${window.location.origin}/${this.client.tenant.domain}/.well-known/openid-configuration`;
    }

    async copyDiscoveryUrl() {
        const url = this.getDiscoveryUrl();
        try {
            await navigator.clipboard.writeText(url);
            this.messageService.add({
                severity: 'success',
                summary: 'Copied',
                detail: 'Discovery URL copied to clipboard'
            });
        } catch (e) {
            this.messageService.add({severity: 'error', summary: 'Error', detail: 'Copy not supported'});
        }
    }

    openDiscoveryUrl() {
        window.open(this.getDiscoveryUrl(), '_blank');
    }

    async toggleDiscoveryDocument() {
        if (this.showDiscoveryDoc) {
            this.showDiscoveryDoc = false;
            return;
        }
        if (this.discoveryDocument) {
            this.showDiscoveryDoc = true;
            return;
        }
        this.showDiscoveryDoc = true;
        this.discoveryLoading = true;
        this.discoveryError = '';
        try {
            this.discoveryDocument = await this.clientService.getDiscoveryDocument(this.client!.tenant.domain);
        } catch (e) {
            this.discoveryError = 'Failed to load discovery document';
        } finally {
            this.discoveryLoading = false;
        }
    }
}
