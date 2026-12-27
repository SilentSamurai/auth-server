import {Component, OnInit, ChangeDetectionStrategy} from '@angular/core';
import {Router} from '@angular/router';
import {AuthDefaultService} from '../_services/auth.default.service';
import {SessionService} from '../_services/session.service';
import {ModalService} from '../component/dialogs/modal.service';
import {ProfileComponent} from '../open-pages/profile.component';

@Component({
    selector: 'admin-nav-bar',
    template: `
        <nav
            class="navbar navbar-expand-lg navbar-dark"
            style="background-color: steelblue;"
        >
            <div class="container-fluid">
                <a
                    class="navbar-brand d-flex align-items-center"
                    routerLink="/admin"
                    (click)="isCollapsed = true"
                >
                    <img
                        alt="Logo"
                        class="rounded-circle me-2"
                        height="30"
                        src="/assets/logo.svg"
                        width="30"
                    />
                    <span class="text-white">{{ getTitle() }}</span>
                </a>

                <button
                    class="navbar-toggler"
                    type="button"
                    (click)="isCollapsed = !isCollapsed"
                    aria-label="Toggle navigation"
                >
                    <span class="navbar-toggler-icon"></span>
                </button>

                <div
                    [ngbCollapse]="isCollapsed"
                    class="collapse navbar-collapse"
                >
                    <!-- The bar stays when the page changes: close the menu, or it covers the page on a phone -->
                    <ul class="navbar-nav me-auto" (click)="isCollapsed = true">
                        <li class="nav-item">
                            <a class="nav-link text-white" routerLink="/admin/TN01"
                               routerLinkActive="active">Tenants</a>
                        </li>
                        <li class="nav-item">
                            <a class="nav-link text-white" routerLink="/admin/UR01" routerLinkActive="active">Users</a>
                        </li>
                        <li class="nav-item">
                            <a class="nav-link text-white" routerLink="/admin/RL01" routerLinkActive="active">Roles</a>
                        </li>
                        <li class="nav-item">
                            <a class="nav-link text-white" routerLink="/admin/GP01" routerLinkActive="active">Groups</a>
                        </li>
                        <li class="nav-item">
                            <a class="nav-link text-white" routerLink="/admin/AP01" routerLinkActive="active">Apps</a>
                        </li>
                        <li class="nav-item">
                            <a class="nav-link text-white" routerLink="/admin/CL01"
                               routerLinkActive="active">Clients</a>
                        </li>
                        <li class="nav-item">
                            <a class="nav-link text-white" routerLink="/admin/KY01" routerLinkActive="active">Keys</a>
                        </li>
                    </ul>

                    <ul class="navbar-nav ms-auto">
                        <li class="nav-item dropdown" ngbDropdown>
                            <button
                                type="button"
                                class="nav-link dropdown-toggle text-white"
                                id="adminDropdownUser"
                                ngbDropdownToggle
                            >
                                <span class="me-2">{{ email }}</span>
                            </button>
                            <div
                                class="dropdown-menu dropdown-menu-end"
                                ngbDropdownMenu
                            >
                                <button
                                    class="dropdown-item"
                                    (click)="openProfileModal()"
                                >Profile</button>
                                <div class="dropdown-divider"></div>
                                <a
                                    class="dropdown-item"
                                    routerLink="/home"
                                >User Section</a>
                                <a
                                    class="dropdown-item"
                                    href="https://silentsamurai.github.io/auth-server"
                                >API Docs</a>
                                <div class="dropdown-divider"></div>
                                <button
                                    class="dropdown-item"
                                    (click)="logout()"
                                >Sign Out</button>
                            </div>
                        </li>
                    </ul>
                </div>
            </div>
        </nav>
    `,
    styles: [
        `
            /* Above the sticky bar of the home page */
            .dropdown-menu {
                z-index: 1030;
            }

            /* A long page title is cut on a phone, so the menu button stays next to it */
            @media (max-width: 991.98px) {
                .navbar-brand {
                    max-width: calc(100% - 4rem);
                    margin-right: 0.5rem;
                    font-size: 1.125rem;
                }

                .navbar-brand span {
                    overflow: hidden;
                    text-overflow: ellipsis;
                }
            }

            .navbar-toggler:focus {
                box-shadow: 0 0 0 2px rgba(255, 255, 255, 0.5);
            }
        `,
    ],
    changeDetection: ChangeDetectionStrategy.Eager,
    standalone: false
})
export class AdminNavBarComponent implements OnInit {
    isLoggedIn = false;
    email?: string;
    public isCollapsed = true;

    constructor(
        private router: Router,
        private modalService: ModalService,
        private authDefaultService: AuthDefaultService,
        private sessionService: SessionService,
    ) {
    }

    async ngOnInit(): Promise<void> {
        this.isLoggedIn = !!this.sessionService.getToken();

        if (this.sessionService.isLoggedIn()) {
            const user = this.sessionService.getUser()!;
            this.email = user.email;
        }
    }

    logout(): void {
        this.authDefaultService.signOut('/admin');
    }

    openProfileModal() {
        this.modalService.open(ProfileComponent);
    }

    getTitle() {
        return this.authDefaultService.title;
    }
}
