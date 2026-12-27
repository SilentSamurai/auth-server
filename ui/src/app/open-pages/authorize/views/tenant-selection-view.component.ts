import {Component, EventEmitter, Input, Output, ChangeDetectionStrategy} from '@angular/core';

import {TenantInfo} from '../authorize.types';

/**
 * Tenant-selection view for the Unified OAuth Authorization UI.
 *
 * This is a stateless presentation component. It receives the list of
 * candidate tenants (produced by `POST /api/oauth/login`, or by
 * `GET /api/oauth/session-tenants` for an existing session, when the caller is
 * ambiguous across multiple subscriber tenants) and emits the user's choice
 * back to the parent `UnifiedAuthorizeComponent`. The parent owns all state
 * — including `pendingCredentials` / `pendingTenants` and the CSRF token —
 * and is the only component allowed to issue HTTP calls or redirects.
 *
 * This separation enforces:
 *   - Requirement 3.1, 3.3: tenant list is rendered; user picks exactly one
 *     tenant; selection is disabled while the re-login request is in flight.
 *   - Property 9 ("Submit-button mutual exclusion"): the selection control
 *     is disabled and the spinner is visible for exactly the duration of
 *     the in-flight HTTP call.
 *
 * Note on the output name: the `select` identifier collides with the native
 * DOM `select` event (fired on text-selection inside inputs). To avoid any
 * ambiguity in template bindings (`(tenantSelect)="..."` vs `(select)="..."`)
 * the output is named `tenantSelect`. This follows the task guidance to
 * rename when `select` conflicts with native DOM events.
 */
@Component({
    selector: 'app-tenant-selection-view',
    template: `
        <div [attr.data-view]="'tenant-selection'">
            @if (errorMessage) {
                <div class="alert alert-danger mt-3" role="alert">
                    {{ errorMessage }}
                </div>
            }

            <div class="card-header">
                <h1 class="h4 mb-0">Select Tenant</h1>
            </div>
            <div class="card-body">
                <p class="text-muted mb-4">
                    You have access to this application through multiple tenants. Please select
                    which tenant you want to use:
                </p>
                <div class="list-group">
                    @for (tenant of tenants; track trackByTenantId($index, tenant)) {
                        <button
                            type="button"
                            class="list-group-item list-group-item-action"
                            [attr.data-tenant-id]="tenant.id"
                            [disabled]="inflight"
                            (click)="onSelect(tenant)">
                            <div class="d-flex justify-content-between align-items-center">
                                <div>
                                    <div class="h5 mb-1">{{ tenant.name }}</div>
                                    <small class="text-muted">{{ tenant.domain }}</small>
                                </div>
                                @if (inflight) {
                                    <span
                                        class="spinner-border spinner-border-sm"
                                        role="status"
                                        aria-hidden="true"
                                    [attr.data-spinner]="''"></span>
                                }
                                @if (!inflight) {
                                    <i class="fa fa-chevron-right" aria-hidden="true"></i>
                                }
                            </div>
                        </button>
                    }
                </div>
            </div>
        </div>
    `,
    styles: [`
        .list-group-item {
            cursor: pointer;
            transition: all 0.2s;
        }

        .list-group-item:hover:not(:disabled) {
            background-color: #f8f9fa;
        }

        .list-group-item:disabled {
            cursor: not-allowed;
            opacity: 0.6;
        }

        :host-context([data-bs-theme="dark"]) .list-group-item {
            background-color: var(--bs-dark, #212529);
            border-color: var(--bs-border-color, #495057);
            color: var(--bs-body-color, #f8f9fa);
        }

        :host-context([data-bs-theme="dark"]) .list-group-item:hover:not(:disabled) {
            background-color: var(--bs-gray-800, #343a40);
        }

        :host-context([data-bs-theme="dark"]) .text-muted {
            color: var(--bs-secondary-text-emphasis, #adb5bd) !important;
        }
    `],
    changeDetection: ChangeDetectionStrategy.Eager,
    standalone: false
})
export class TenantSelectionViewComponent {
    /** Candidate tenants to pick from. */
    @Input() tenants: TenantInfo[] = [];

    /**
     * True while the parent is performing the re-login HTTP call for the
     * currently-chosen tenant. While true, all selection buttons are
     * disabled and an in-button spinner is shown (Property 9).
     */
    @Input() inflight = false;

    /**
     * Error text to display above the tenant list. `null` hides the alert.
     * Driven by the parent from login failures during tenant re-login.
     */
    @Input() errorMessage: string | null = null;

    /**
     * Emits the tenant the user picked. The parent is responsible for
     * setting `subscriber_tenant_hint` on the retry login POST and for
     * clearing `pendingCredentials` / `pendingTenants` after success
     * (Requirement 3.7).
     *
     * Named `tenantSelect` to avoid colliding with the native DOM `select`
     * event in template bindings.
     */
    @Output() tenantSelect = new EventEmitter<TenantInfo>();

    onSelect(tenant: TenantInfo): void {
        if (this.inflight) {
            // Defensive guard: buttons are already `disabled`, but a
            // programmatic click (e.g. keyboard during state transition)
            // could still reach here. Drop the event rather than emit a
            // duplicate selection while a request is in flight.
            return;
        }
        this.tenantSelect.emit(tenant);
    }

    trackByTenantId(_index: number, tenant: TenantInfo): string {
        return tenant.id;
    }
}
