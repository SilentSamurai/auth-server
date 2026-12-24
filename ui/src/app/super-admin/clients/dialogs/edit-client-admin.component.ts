import {Component, Input, OnInit} from '@angular/core';
import {NgbActiveModal} from '@ng-bootstrap/ng-bootstrap';
import {Client, ClientService, UpdateClientRequest} from '../../../_services/client.service';
import {errorMessage} from '../../error-message';

@Component({
    selector: 'app-edit-client-admin',
    template: `
        <app-standard-dialog title="Edit Client" subtitle="Update client configuration">
            <app-dialog-tab name="Client Details">
                <form (ngSubmit)="onSubmit()">
                    <div class="mb-3">
                        <label for="name" class="form-label">Name</label>
                        <input type="text" class="form-control" id="name" [(ngModel)]="form.name" name="name" required>
                    </div>
                    <div class="mb-3">
                        <label for="redirectUris" class="form-label">Redirect URIs</label>
                        <textarea class="form-control" id="redirectUris" [(ngModel)]="form.redirectUris"
                                  name="redirectUris"
                                  rows="3" placeholder="Comma-separated URIs"></textarea>
                    </div>
                    <div class="mb-3">
                        <label for="allowedScopes" class="form-label">Allowed Scopes</label>
                        <input type="text" class="form-control" id="allowedScopes" [(ngModel)]="form.allowedScopes"
                               name="allowedScopes">
                        <small class="form-text text-muted">Separated by spaces, for example openid profile email. A
                            sign-in that asks for none of these is refused.</small>
                    </div>
                    <div class="mb-3">
                        <label for="allowedResources" class="form-label">Allowed Resources</label>
                        <textarea class="form-control" id="allowedResources" [(ngModel)]="form.allowedResources"
                                  name="allowedResources"
                                  rows="2" placeholder="Comma-separated URIs"></textarea>
                        <small class="form-text text-muted">The APIs this client can ask for access to, for example
                            https://api.example.com. Needed only if it sends the resource parameter.</small>
                    </div>
                    <div class="mb-3">
                        <label for="idTokenSignedResponseAlg" class="form-label">ID Token Signing Algorithm</label>
                        <select class="form-select" id="idTokenSignedResponseAlg"
                                [(ngModel)]="form.idTokenSignedResponseAlg" name="idTokenSignedResponseAlg">
                            <option *ngFor="let algorithm of idTokenAlgorithms" [value]="algorithm">{{ algorithm }}</option>
                        </select>
                        <small class="form-text text-muted">RS256 works with every client library. A tenant that signs
                            with another algorithm also offers that one.</small>
                    </div>
                    <div class="mb-3 form-check">
                        <input type="checkbox" class="form-check-input" id="requirePkce" [(ngModel)]="form.requirePkce"
                               name="requirePkce">
                        <label class="form-check-label" for="requirePkce">Require PKCE</label>
                    </div>
                    <div class="mb-3 form-check">
                        <input type="checkbox" class="form-check-input" id="allowPasswordGrant"
                               [(ngModel)]="form.allowPasswordGrant" name="allowPasswordGrant">
                        <label class="form-check-label" for="allowPasswordGrant">Allow Password Grant</label>
                    </div>
                    <div class="mb-3 form-check">
                        <input type="checkbox" class="form-check-input" id="allowRefreshToken"
                               [(ngModel)]="form.allowRefreshToken" name="allowRefreshToken">
                        <label class="form-check-label" for="allowRefreshToken">Allow Refresh Token</label>
                    </div>
                </form>
            </app-dialog-tab>

            <app-dialog-footer>
                <div *ngIf="errorMessage" class="alert alert-danger w-100 mb-0" role="alert">
                    {{ errorMessage }}
                </div>
                <button type="button" class="btn btn-primary" (click)="onSubmit()" [disabled]="submitting">Update
                </button>
                <button type="button" class="btn btn-secondary" (click)="activeModal.dismiss()">Cancel</button>
            </app-dialog-footer>
        </app-standard-dialog>
    `
})
export class EditClientAdminComponent implements OnInit {
    @Input() client!: Client;

    form = {
        name: '',
        redirectUris: '',
        allowedScopes: '',
        allowedResources: '',
        requirePkce: false,
        allowPasswordGrant: false,
        allowRefreshToken: true,
        idTokenSignedResponseAlg: 'RS256',
    };
    submitting = false;
    /** Why the last attempt was refused; shown in the dialog, which stays open */
    errorMessage = '';

    constructor(
        public activeModal: NgbActiveModal,
        private clientService: ClientService,
    ) {
    }

    ngOnInit() {
        this.form = {
            name: this.client.name || '',
            redirectUris: this.client.redirectUris?.join(', ') || '',
            allowedScopes: this.client.allowedScopes || '',
            allowedResources: this.client.allowedResources?.join(', ') || '',
            requirePkce: this.client.requirePkce,
            allowPasswordGrant: this.client.allowPasswordGrant,
            allowRefreshToken: this.client.allowRefreshToken,
            idTokenSignedResponseAlg: this.client.idTokenSignedResponseAlg,
        };
    }

    /** Algorithms the tenant has signing keys for: RS256 and its own signing algorithm */
    get idTokenAlgorithms(): string[] {
        const tenantAlgorithm = this.client.tenant?.signingAlgorithm ?? 'RS256';
        return tenantAlgorithm === 'RS256' ? ['RS256'] : ['RS256', tenantAlgorithm];
    }

    async onSubmit() {
        if (this.submitting) {
            return;
        }
        this.errorMessage = '';
        if (!this.form.name.trim()) {
            this.errorMessage = 'Client name is required.';
            return;
        }

        this.submitting = true;
        try {
            const body: UpdateClientRequest = {};
            if (this.form.name.trim() !== this.client.name) body.name = this.form.name.trim();
            const parsedUris = this.form.redirectUris.split(',').map(u => u.trim()).filter(u => u.length > 0);
            const originalUris = (this.client.redirectUris || []).join(', ');
            if (this.form.redirectUris.trim() !== originalUris) body.redirectUris = parsedUris;
            if (this.form.allowedScopes.trim() !== (this.client.allowedScopes || '')) body.allowedScopes = this.form.allowedScopes.trim();
            const parsedResources = this.form.allowedResources.split(',').map(r => r.trim()).filter(r => r.length > 0);
            const originalResources = (this.client.allowedResources || []).join(', ');
            if (this.form.allowedResources.trim() !== originalResources) body.allowedResources = parsedResources;
            if (this.form.requirePkce !== this.client.requirePkce) body.requirePkce = this.form.requirePkce;
            if (this.form.allowPasswordGrant !== this.client.allowPasswordGrant) body.allowPasswordGrant = this.form.allowPasswordGrant;
            if (this.form.allowRefreshToken !== this.client.allowRefreshToken) body.allowRefreshToken = this.form.allowRefreshToken;
            if (this.form.idTokenSignedResponseAlg !== this.client.idTokenSignedResponseAlg) body.idTokenSignedResponseAlg = this.form.idTokenSignedResponseAlg;

            if (Object.keys(body).length === 0) {
                this.activeModal.close(this.client);
                return;
            }

            const updated = await this.clientService.updateClient(this.client.clientId, body);
            this.activeModal.close(updated);
        } catch (e) {
            this.errorMessage = errorMessage(e, 'The client could not be updated.');
        } finally {
            this.submitting = false;
        }
    }
}
