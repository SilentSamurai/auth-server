import {NgModule} from '@angular/core';
import {RouterModule, Routes} from '@angular/router';

import {HomeComponent} from './home.component';
import {TN02Component} from './tenants/TN02.component';
import {TNRL01Component} from './tenants/TNRL01.component';
import {RL02Component} from './roles/RL02.component';
import {CL02Component} from './clients/CL02.component';
import {GP02Component} from './group/GP02.component';
import {TenantAccessAuthGuard} from '../shared/tenant-auth-guard.service';

// Loaded on demand from app-routing.module.ts, which also puts UserAuthGuard in front of all of these
const routes: Routes = [
    {path: 'home', component: HomeComponent, canActivate: []},

    {
        path: 'TN02/:tenantId',
        component: TN02Component,
        canActivate: [TenantAccessAuthGuard],
    },
    {
        path: 'TNRL01/:tenantId/:userId',
        component: TNRL01Component,
        canActivate: [TenantAccessAuthGuard],
    },
    {
        path: 'RL02/:tenantId/:roleId',
        component: RL02Component,
        canActivate: [TenantAccessAuthGuard],
    },
    {
        path: 'CL02/:tenantId/:clientId',
        component: CL02Component,
        canActivate: [TenantAccessAuthGuard],
    },
    {
        path: 'GP02/:tenantId/:groupId',
        component: GP02Component,
        canActivate: [TenantAccessAuthGuard],
    },
];

@NgModule({
    imports: [RouterModule.forChild(routes)],
    exports: [RouterModule],
})
export class SecureRoutingModule {
}
