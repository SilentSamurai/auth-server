import {Component, OnInit, ChangeDetectionStrategy} from '@angular/core';
import {NgbActiveModal} from '@ng-bootstrap/ng-bootstrap';
import {MessageService} from '../../../component/toast/message.service';
import {AdminTenantService} from '../../../_services/admin-tenant.service';
import {errorMessage} from '../../error-message';

/**
 * Access-token signing algorithms the server accepts on key rotation
 * (SUPPORTED_SIGNING_ALGORITHMS in srv/src/core/signing-algorithms.ts).
 * The tenant always keeps an RS256 key as well: ID tokens are RS256 unless a
 * client registers the tenant's algorithm as id_token_signed_response_alg.
 */
export const SIGNING_ALGORITHM_OPTIONS: { value: string; label: string }[] = [
    {value: 'RS256', label: 'RS256 — RSA (default)'},
    {value: 'ES256', label: 'ES256 — ECDSA P-256'},
    {value: 'Ed25519', label: 'Ed25519 — Edwards curve'},
    {value: 'ML-DSA-44', label: 'ML-DSA-44 — post-quantum'},
    {value: 'ML-DSA-65', label: 'ML-DSA-65 — post-quantum'},
    {value: 'ML-DSA-87', label: 'ML-DSA-87 — post-quantum, largest tokens'},
];

/** Offered only to a tenant already on it: the server refuses to switch to this deprecated name (RFC 9864) */
export const DEPRECATED_EDDSA_OPTION = {value: 'EdDSA', label: 'EdDSA — old name, use Ed25519'};

@Component({
    selector: 'app-rotate-key-admin',
    template: `
        <app-standard-dialog title="Rotate Key" subtitle="{{ tenant?.name }}">
            <app-dialog-tab>
                <p>Are you sure you want to rotate the signing key for <b>{{ tenant?.name }}</b>?</p>
                <div class="mb-3">
                    <label class="form-label" for="rotate.key.algorithm">Access token signing algorithm</label>
                    <select
                        [(ngModel)]="algorithm"
                        class="form-select"
                        id="rotate.key.algorithm"
                        name="algorithm"
                    >
                        @for (option of options; track option) {
                            <option [value]="option.value">{{ option.label }}</option>
                        }
                    </select>
                    <div class="form-text">
                        The tenant keeps an RS256 key next to the chosen one: ID tokens are RS256 unless a client
                        registers the tenant's algorithm for them. Keys being replaced stay published until the
                        tokens they signed expire.
                    </div>
                    @if (algorithm !== currentAlgorithm) {
                        <div class="form-text fw-bold" id="ROTATE_KEY_ALGORITHM_CHANGE">
                            This changes the tenant's signing algorithm from {{ currentAlgorithm }} to {{ algorithm }}.
                            Later rotations keep {{ algorithm }} until another algorithm is picked.
                        </div>
                    }
                    @if (algorithm === 'ML-DSA-87') {
                        <div class="form-text text-warning" id="ROTATE_KEY_SIZE_WARNING">
                            ML-DSA-87 access tokens are about 7 KB, close to the common 8 KB request header limit
                            of proxies such as nginx.
                        </div>
                    }
                </div>
                @if (errorMessage) {
                    <div class="alert alert-danger mb-0" id="ROTATE_KEY_ERROR" role="alert">
                        {{ errorMessage }}
                    </div>
                }
            </app-dialog-tab>
            <app-dialog-footer>
                <button
                    (click)="activeModal.close('Cross click')"
                    class="btn btn-secondary"
                    id="ROTATE_KEY_CANCEL_BTN"
                    type="button"
                >
                    Cancel
                </button>
                <button
                    (click)="onRotate()"
                    [disabled]="submitting"
                    class="btn btn-primary"
                    id="ROTATE_KEY_CONFIRM_BTN"
                    type="button"
                >
                    Rotate
                </button>
            </app-dialog-footer>
        </app-standard-dialog>
    `,
    styles: [''],
    changeDetection: ChangeDetectionStrategy.Eager,
    standalone: false
})
export class RotateKeyAdminComponent implements OnInit {
    // initData
    tenant: any;
    tenantId = '';
    /** Preselected: the tenant's stored signing algorithm */
    algorithm = 'RS256';

    options = SIGNING_ALGORITHM_OPTIONS;
    submitting = false;
    /** Why the last rotation was refused; shown in the dialog, which stays open */
    errorMessage = '';

    constructor(
        private adminTenantService: AdminTenantService,
        private messageService: MessageService,
        public activeModal: NgbActiveModal,
    ) {
    }

    ngOnInit() {
        if (this.currentAlgorithm === DEPRECATED_EDDSA_OPTION.value) {
            this.options = [...SIGNING_ALGORITHM_OPTIONS, DEPRECATED_EDDSA_OPTION];
        }
    }

    /** The tenant's stored signing algorithm, before this rotation */
    get currentAlgorithm(): string {
        return this.tenant?.signingAlgorithm ?? 'RS256';
    }

    async onRotate() {
        this.submitting = true;
        this.errorMessage = '';
        try {
            await this.adminTenantService.rotateKeys(this.tenantId, this.algorithm);
            this.messageService.add({
                severity: 'success',
                summary: 'Success',
                detail: `Key rotated (${this.algorithm})`,
            });
            this.activeModal.close(this.algorithm);
        } catch (e: any) {
            // e.g. 409: a client still signs its ID tokens with the algorithm being replaced
            const detail = errorMessage(e, 'Key rotation failed');
            this.errorMessage = detail;
            this.messageService.add({severity: 'error', summary: 'Key rotation failed', detail});
        } finally {
            this.submitting = false;
        }
    }
}
