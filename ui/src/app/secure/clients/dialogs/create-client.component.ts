import {Component, OnInit} from '@angular/core';
import {NgbActiveModal} from '@ng-bootstrap/ng-bootstrap';
import {ClientService, CreateClientRequest} from '../../../_services/client.service';
import {serverMessage} from '../../server-message';

@Component({
    selector: 'app-create-client',
    template: `
        <app-standard-dialog title="Create Client" subtitle="Register a new OAuth client for your tenant">
            <app-dialog-tab name="Client Details">
                <form (ngSubmit)="onSubmit()">
                    <div class="mb-3">
                        <label for="name" class="form-label">Name</label>
                        <input type="text" class="form-control" id="name" [(ngModel)]="name" name="name" required>
                    </div>
                    <div class="mb-3">
                        <label for="alias" class="form-label">Alias</label>
                        <input type="text" class="form-control" id="alias" [(ngModel)]="alias" name="alias" required
                               placeholder="e.g. my-api">
                        <small class="form-text text-muted">Lowercase alphanumeric with hyphens. Combined with your tenant
                            domain as the full alias.</small>
                    </div>
                    <div class="mb-3">
                        <label for="redirectUris" class="form-label">Redirect URIs</label>
                        <textarea class="form-control" id="redirectUris" [(ngModel)]="redirectUris" name="redirectUris"
                                  rows="3" placeholder="Comma-separated URIs"></textarea>
                    </div>
                    <div class="mb-3">
                        <label for="allowedScopes" class="form-label">Allowed Scopes</label>
                        <input type="text" class="form-control" id="allowedScopes" [(ngModel)]="allowedScopes"
                               name="allowedScopes">
                        <small class="form-text text-muted">Separated by spaces, for example openid profile email. A
                            sign-in that asks for none of these is refused.</small>
                    </div>
                    <div class="mb-3">
                        <label for="allowedResources" class="form-label">Allowed Resources</label>
                        <textarea class="form-control" id="allowedResources" [(ngModel)]="allowedResources"
                                  name="allowedResources"
                                  rows="2" placeholder="Comma-separated URIs"></textarea>
                        <small class="form-text text-muted">The APIs this client can ask for access to, for example
                            https://api.example.com. Needed only if it sends the resource parameter.</small>
                    </div>
                    <div class="mb-3">
                        <label for="grantTypes" class="form-label">Grant Types</label>
                        <input type="text" class="form-control" id="grantTypes" [(ngModel)]="grantTypes"
                               name="grantTypes">
                    </div>
                    <div class="mb-3">
                        <label for="responseTypes" class="form-label">Response Types</label>
                        <input type="text" class="form-control" id="responseTypes" [(ngModel)]="responseTypes"
                               name="responseTypes">
                    </div>
                    <div class="mb-3">
                        <label for="idTokenSignedResponseAlg" class="form-label">ID Token Signing Algorithm</label>
                        <select class="form-select" id="idTokenSignedResponseAlg"
                                [(ngModel)]="idTokenSignedResponseAlg" name="idTokenSignedResponseAlg">
                            <option *ngFor="let algorithm of idTokenAlgorithms" [value]="algorithm">{{ algorithm }}</option>
                        </select>
                        <small class="form-text text-muted">RS256 works with every client library. A tenant that signs
                            with another algorithm also offers that one.</small>
                    </div>
                    <div class="mb-3 form-check">
                        <input type="checkbox" class="form-check-input" id="isPublic" [(ngModel)]="isPublic"
                               name="isPublic">
                        <label class="form-check-label" for="isPublic">Public Client</label>
                    </div>
                    <div class="mb-3 form-check">
                        <input type="checkbox" class="form-check-input" id="requirePkce" [(ngModel)]="requirePkce"
                               name="requirePkce">
                        <label class="form-check-label" for="requirePkce">Require PKCE</label>
                    </div>
                    <div class="mb-3 form-check">
                        <input type="checkbox" class="form-check-input" id="allowPasswordGrant"
                               [(ngModel)]="allowPasswordGrant" name="allowPasswordGrant">
                        <label class="form-check-label" for="allowPasswordGrant">Allow Password Grant</label>
                    </div>
                    <div class="mb-3 form-check">
                        <input type="checkbox" class="form-check-input" id="allowRefreshToken"
                               [(ngModel)]="allowRefreshToken" name="allowRefreshToken">
                        <label class="form-check-label" for="allowRefreshToken">Allow Refresh Token</label>
                    </div>
                </form>
            </app-dialog-tab>

            <app-dialog-footer>
                <div *ngIf="errorMessage" class="alert alert-danger w-100 mb-0" role="alert">
                    {{ errorMessage }}
                </div>
                <button type="button" class="btn btn-primary" (click)="onSubmit()" [disabled]="saving">Create</button>
                <button type="button" class="btn btn-secondary" (click)="activeModal.dismiss()">Cancel</button>
            </app-dialog-footer>
        </app-standard-dialog>
    `
})
export class CreateClientComponent implements OnInit {
    tenantId?: string = undefined;
    /** The tenant's signing algorithm (initData) */
    tenantSigningAlgorithm?: string = undefined;

    name: string = '';
    alias: string = '';
    redirectUris: string = '';
    allowedScopes: string = '';
    allowedResources: string = '';
    grantTypes: string = 'authorization_code';
    responseTypes: string = 'code';
    isPublic: boolean = false;
    requirePkce: boolean = false;
    allowPasswordGrant: boolean = false;
    allowRefreshToken: boolean = true;
    idTokenSignedResponseAlg: string = 'RS256';

    saving = false;
    errorMessage: string = '';

    constructor(
        public activeModal: NgbActiveModal,
        private clientService: ClientService
    ) {
    }

    ngOnInit() {
    }

    /** Algorithms the tenant has signing keys for: RS256 and its own signing algorithm */
    get idTokenAlgorithms(): string[] {
        const tenantAlgorithm = this.tenantSigningAlgorithm ?? 'RS256';
        return tenantAlgorithm === 'RS256' ? ['RS256'] : ['RS256', tenantAlgorithm];
    }

    async onSubmit() {
        if (this.saving) {
            return;
        }
        try {
            this.errorMessage = '';

            if (!this.tenantId) {
                this.errorMessage = 'Error: Tenant ID is missing. Please try again.';
                return;
            }

            if (!this.name.trim()) {
                this.errorMessage = 'Client name is required.';
                return;
            }

            const parsedUris = this.redirectUris
                .split(',')
                .map(uri => uri.trim())
                .filter(uri => uri.length > 0);

            const parsedResources = this.allowedResources
                .split(',')
                .map(uri => uri.trim())
                .filter(uri => uri.length > 0);

            const body: CreateClientRequest = {
                tenantId: this.tenantId,
                name: this.name.trim(),
                alias: this.alias.trim(),
                redirectUris: parsedUris,
                allowedScopes: this.allowedScopes.trim() || undefined,
                allowedResources: parsedResources.length ? parsedResources : undefined,
                grantTypes: this.grantTypes || undefined,
                responseTypes: this.responseTypes || undefined,
                isPublic: this.isPublic,
                requirePkce: this.requirePkce,
                allowPasswordGrant: this.allowPasswordGrant,
                allowRefreshToken: this.allowRefreshToken,
                idTokenSignedResponseAlg: this.idTokenSignedResponseAlg,
            };

            this.saving = true;
            const response = await this.clientService.createClient(this.tenantId, body);
            this.activeModal.close({client: response.client, clientSecret: response.clientSecret});
        } catch (error: any) {
            console.error('Error creating client:', error);
            this.errorMessage = serverMessage(error, 'Could not create the client.');
        } finally {
            this.saving = false;
        }
    }
}
