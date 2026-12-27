import {Component, Input, OnInit, ChangeDetectionStrategy} from '@angular/core';
import {SessionService} from '../../_services/session.service';
import {ActivatedRoute, Router} from '@angular/router';
import {AuthService} from '../../_services/auth.service';
import {AuthDefaultService} from '../../_services/auth.default.service';
import {Tile} from './models';
import {PermissionService} from '../../_services/permission.service';

@Component({
    selector: 'app-tile-group',
    template: `
        <div class="row row-cols-auto my-2">
            @for (tile of tiles; track tile; let i = $index) {
                @if (tile.isAllowed()) {
                    <div class="col py-1" [class.wide]="tile.size === 'lg'">
                        @if (tile.isCallbackThere) {
                            <button
                                type="button"
                                (click)="tile.invokeCallback()"
                                class="tile-link"
                            >
                                <app-tile [tile]="tile"></app-tile>
                            </button>
                        }
                        @if (!tile.isCallbackThere) {
                            <a
                                [routerLink]="tile.link"
                                class="tile-link"
                            >
                                <app-tile [tile]="tile"></app-tile>
                            </a>
                        }
                    </div>
                }
            }
        </div>
    `,
    styles: [
        `
            .tile-link {
                display: block;
                max-width: 100%;
                padding: 0;
                border: 0;
                border-radius: 8px;
                background: none;
                font: inherit;
                text-align: start;
                text-decoration: none;
            }

            .tile-link:focus-visible {
                outline: 3px solid var(--bs-primary);
                outline-offset: 2px;
            }

            /* Two tiles next to each other on a phone */
            @media (max-width: 767.98px) {
                .col {
                    flex: 0 0 50%;
                    width: 50%;
                    padding: 0.375rem !important;
                }

                .col.wide {
                    flex-basis: 100%;
                    width: 100%;
                }

                .tile-link {
                    width: 100%;
                    height: 100%;
                }
            }
        `,
    ],
    changeDetection: ChangeDetectionStrategy.Eager,
    standalone: false
})
export class TileGroupsComponent implements OnInit {
    @Input()
    tiles: Tile[] = [];

    constructor(
        private router: Router,
        private route: ActivatedRoute,
        private authService: AuthService,
        private authDefaultService: AuthDefaultService,
        private tokenStorage: SessionService,
        protected permissionService: PermissionService,
    ) {
    }

    ngOnInit(): void {
    }
}
