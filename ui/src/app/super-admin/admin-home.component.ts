import {Component, OnInit, ChangeDetectionStrategy} from '@angular/core';
import {makeLaunchPad} from '../component/tile/models';
import {Actions, PermissionService, Subjects} from '../_services/permission.service';
import {AuthDefaultService} from '../_services/auth.default.service';

@Component({
    selector: 'admin-home',
    template: `
        <app-launchpad [groups]="groups"></app-launchpad>
    `,
    changeDetection: ChangeDetectionStrategy.Eager,
    standalone: false
})
export class AdminHomeComponent implements OnInit {
    groups: any = [
        {
            name: 'Tenants',
            tiles: [
                {
                    title: 'Manage All Tenants',
                    subtitle: 'TN01',
                    icon: 'fa-bars',
                    link: ['/admin/TN01'],
                    canActivate: (ps: PermissionService) =>
                        ps.isAuthorized(Actions.Manage, Subjects.TENANT, 'all'),
                },
                {
                    title: 'Display Tenant',
                    subtitle: 'TN02',
                    icon: 'fa-bars',
                    link: ['/admin/TN02'],
                    canActivate: (ps: PermissionService) =>
                        ps.isAuthorized(Actions.Manage, Subjects.TENANT),
                },
                {
                    title: 'Manage Role Assignments',
                    subtitle: 'TNRL01',
                    icon: 'fa-magic',
                    link: ['/admin/TNRL01'],
                    canActivate: (ps: PermissionService) =>
                        ps.isAuthorized(Actions.Manage, Subjects.TENANT, 'all'),
                },
            ],
        },
        {
            name: 'Users',
            tiles: [
                {
                    title: 'Manage Users',
                    subtitle: 'UR01',
                    icon: 'fa-users',
                    link: ['/admin/UR01'],
                    canActivate: (ps: PermissionService) =>
                        ps.isAuthorized(Actions.Manage, Subjects.USER, 'all'),
                },
                {
                    title: 'Display User',
                    subtitle: 'UR02',
                    icon: 'fa-users',
                    link: ['/admin/UR02'],
                    canActivate: (ps: PermissionService) =>
                        ps.isAuthorized(Actions.Manage, Subjects.USER, 'all'),
                },
            ],
        },
        {
            name: 'Roles',
            tiles: [
                {
                    title: 'Manage Roles',
                    subtitle: 'RL01',
                    icon: 'fa-shield',
                    link: ['/admin/RL01'],
                    canActivate: (ps: PermissionService) =>
                        ps.isAuthorized(Actions.Manage, Subjects.ROLE, 'all'),
                },
                {
                    title: 'Display Role',
                    subtitle: 'RL02',
                    icon: 'fa-id-badge',
                    link: ['/admin/RL02'],
                    canActivate: (ps: PermissionService) =>
                        ps.isAuthorized(Actions.Manage, Subjects.ROLE, 'all'),
                },
            ],
        },
        {
            name: 'Apps',
            tiles: [
                {
                    title: 'Manage Apps',
                    subtitle: 'AP01',
                    icon: 'fa-th-large',
                    link: ['/admin/AP01'],
                    canActivate: (ps: PermissionService) =>
                        ps.isAuthorized(Actions.Manage, Subjects.APPS, 'all'),
                },
            ],
        },
        {
            name: 'Clients',
            tiles: [
                {
                    title: 'Manage Clients',
                    subtitle: 'CL01',
                    icon: 'fa-key',
                    link: ['/admin/CL01'],
                    canActivate: (ps: PermissionService) =>
                        ps.isAuthorized(Actions.Manage, Subjects.TENANT, 'all'),
                },
                {
                    title: 'Display Client',
                    subtitle: 'CL02',
                    icon: 'fa-key',
                    link: ['/admin/CL02'],
                    canActivate: (ps: PermissionService) =>
                        ps.isAuthorized(Actions.Manage, Subjects.TENANT, 'all'),
                },
            ],
        },
        {
            name: 'Keys',
            tiles: [
                {
                    title: 'Manage Signing Keys',
                    subtitle: 'KY01',
                    icon: 'fa-key',
                    link: ['/admin/KY01'],
                    canActivate: (ps: PermissionService) =>
                        ps.isAuthorized(Actions.Manage, Subjects.TENANT, 'all'),
                },
            ],
        },
        {
            name: 'Groups',
            tiles: [
                {
                    title: 'Manage Groups',
                    subtitle: 'GP01',
                    icon: 'fa-group',
                    link: ['/admin/GP01'],
                    canActivate: (ps: PermissionService) =>
                        ps.isAuthorized(Actions.Manage, Subjects.GROUP, 'all'),
                },
                {
                    title: 'Display Group',
                    subtitle: 'GP02',
                    icon: 'fa-group',
                    link: ['/admin/GP02'],
                    canActivate: (ps: PermissionService) =>
                        ps.isAuthorized(Actions.Manage, Subjects.GROUP, 'all'),
                },
            ],
        },
    ];

    constructor(private ps: PermissionService, private authDefaultService: AuthDefaultService) {
        this.groups = makeLaunchPad(this.groups, this.ps);
    }

    ngOnInit(): void {
        this.authDefaultService.resetTitle();
    }
}
