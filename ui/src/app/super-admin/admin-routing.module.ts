import {NgModule} from '@angular/core';
import {RouterModule, Routes} from '@angular/router';
import {AdminLayoutComponent} from './admin-layout.component';
import {AdminHomeComponent} from './admin-home.component';
import {TN01AComponent} from './tenants/TN01A.component';
import {TN02ASelectionComponent} from './tenants/TN02A-selection.component';
import {TN02AComponent} from './tenants/TN02A.component';
import {TNRL01ASelectionComponent} from './tenants/TNRL01A-selection.component';
import {TNRL01AComponent} from './tenants/TNRL01A.component';
import {RL01AComponent} from './roles/RL01A.component';
import {RL02ASelectionComponent} from './roles/RL02A-selection.component';
import {RL02AComponent} from './roles/RL02A.component';
import {GP01AComponent} from './group/GP01A.component';
import {GP02ASelectionComponent} from './group/GP02A-selection.component';
import {GP02AComponent} from './group/GP02A.component';
import {UR01AComponent} from './users/UR01A.component';
import {UR02ASelectionComponent} from './users/UR02A-selection.component';
import {UR02AComponent} from './users/UR02A.component';
import {AP01AComponent} from './apps/AP01A.component';
import {CL01AComponent} from './clients/CL01A.component';
import {CL02ASelectionComponent} from './clients/CL02A-selection.component';
import {CL02AComponent} from './clients/CL02A.component';
import {KY01AComponent} from './keys/KY01A.component';

const adminRoutes: Routes = [
    {
        path: '',
        component: AdminLayoutComponent,
        children: [
            {path: '', component: AdminHomeComponent, title: 'Administration | My Identity'},
            {path: 'TN01', component: TN01AComponent, title: 'Manage Tenants | My Identity'},
            {path: 'TN02', component: TN02ASelectionComponent, title: 'Select Tenant | My Identity'},
            {path: 'TN02/:tenantId', component: TN02AComponent, title: 'Tenant | My Identity'},
            {path: 'TNRL01', component: TNRL01ASelectionComponent, title: 'Select Member | My Identity'},
            {path: 'TNRL01/:tenantId/:userId', component: TNRL01AComponent, title: 'Roles of Member | My Identity'},
            {path: 'RL01', component: RL01AComponent, title: 'Manage Roles | My Identity'},
            {path: 'RL02', component: RL02ASelectionComponent, title: 'Select Role | My Identity'},
            {path: 'RL02/:tenantId/:roleId', component: RL02AComponent, title: 'Role | My Identity'},
            {path: 'GP01', component: GP01AComponent, title: 'Manage Groups | My Identity'},
            {path: 'GP02', component: GP02ASelectionComponent, title: 'Select Group | My Identity'},
            {path: 'GP02/:groupId', component: GP02AComponent, title: 'Group | My Identity'},
            {path: 'UR01', component: UR01AComponent, title: 'Manage Users | My Identity'},
            {path: 'UR02', component: UR02ASelectionComponent, title: 'Select User | My Identity'},
            {path: 'UR02/:userId', component: UR02AComponent, title: 'User | My Identity'},
            {path: 'AP01', component: AP01AComponent, title: 'Manage Apps | My Identity'},
            {path: 'CL01', component: CL01AComponent, title: 'Manage Clients | My Identity'},
            {path: 'CL02', component: CL02ASelectionComponent, title: 'Select Client | My Identity'},
            {path: 'CL02/:clientId', component: CL02AComponent, title: 'Client | My Identity'},
            {path: 'KY01', component: KY01AComponent, title: 'Signing Keys | My Identity'},
        ],
    },
];

@NgModule({
    imports: [RouterModule.forChild(adminRoutes)],
    exports: [RouterModule],
})
export class AdminRoutingModule {
}
