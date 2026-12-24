import {Component, OnInit} from '@angular/core';
import {NgbActiveModal} from '@ng-bootstrap/ng-bootstrap';
import {ClientService, CreateClientRequest} from '../../../_services/client.service';
import {HttpClient, HttpHeaders} from '@angular/common/http';
import {lastValueFrom} from 'rxjs';
import {errorMessage} from '../../error-message';

@Component({
    selector: 'app-create-client-admin',
    template: `
        <app-standard-dialog title="Create Client" subtitle="Register a new OAuth client">
            <app-dialog-tab name="Client Details">
                <form (ngSubmit)="onSubmit()">
                    <div class="mb-3">
                        <label for="tenantSelect" class="form-label">Owner Tenant</label>
                        <select class="form-select" id="tenantSelect" [(ngModel)]="tenantId" name="tenantSelect"
                                (ngModelChange)="idTokenSignedResponseAlg = 'RS256'"
                                required>
                            <option [ngValue]="undefined" disabled>Select a tenant</option>
                            <option *ngFor="let t of tenants" [ngValue]="t.id">{{ t.name }} ({{ t.domain }})</option>
                        </select>
                    </div>
                    <div class="mb-3">
                        <label for="name" class="form-label">Name</label>
                        <input type="text" class="form-control" id="name" [(ngModel)]="name" name="name" required>
                    </div>
                    <div class="mb-3">
                        <label for="alias" class="form-label">Alias</label>
                        <input type="text" class="form-control" id="alias" [(ngModel)]="alias" name="alias" required
                               placeholder="e.g. my-api">
                        <small class="form-text text-muted">Lowercase alphanumeric with hyphens. Combined with tenant domain
                            as the full alias.</small>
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
                <button type="button" class="btn btn-primary" (click)="onSubmit()" [disabled]="!tenantId || submitting">
                    Create
                </button>
                <button type="button" class="btn btn-secondary" (click)="activeModal.dismiss()">Cancel</button>
            </app-dialog-footer>
        </app-standard-dialog>
    `
})
export class CreateClientAdminComponent implements OnInit {
    tenantId?: string = undefined;
    tenants: any[] = [];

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

    submitting = false;
    /** Why the last attempt was refused; shown in the dialog, which stays open */
    errorMessage = '';

    constructor(
        public activeModal: NgbActiveModal,
        private clientService: ClientService,
        private http: HttpClient,
    ) {
    }

    async ngOnInit() {
        await this.loadTenants();
    }

    /** Algorithms the tenant has signing keys for: RS256 and its own signing algorithm */
    get idTokenAlgorithms(): string[] {
        const tenantAlgorithm = this.tenants.find((tenant) => tenant.id === this.tenantId)?.signingAlgorithm ?? 'RS256';
        return tenantAlgorithm === 'RS256' ? ['RS256'] : ['RS256', tenantAlgorithm];
    }

    async onSubmit() {
        if (!this.tenantId || this.submitting) {
            return;
        }
        this.errorMessage = '';
        if (!this.name.trim()) {
            this.errorMessage = 'Client name is required.';
            return;
        }

        this.submitting = true;
        try {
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

            const response = await this.clientService.createClient(this.tenantId, body);
            this.activeModal.close({client: response.client, clientSecret: response.clientSecret});
        } catch (e) {
            this.errorMessage = errorMessage(e, 'The client could not be created.');
        } finally {
            this.submitting = false;
        }
    }

    private async loadTenants() {
        try {
            const result = await lastValueFrom(
                this.http.post<{ data: any[] }>('/api/search/Tenants', {
                    pageNo: 0,
                    pageSize: 1000,
                    where: [],
                    orderBy: [{field: 'name', order: 'asc'}],
                    expand: [],
                }, {headers: new HttpHeaders({'Content-Type': 'application/json'})})
            );
            this.tenants = result.data || [];
        } catch (e) {
            console.error('Failed to load tenants', e);
        }
    }
}
