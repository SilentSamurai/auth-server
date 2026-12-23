import {CUSTOM_ELEMENTS_SCHEMA, NgModule} from '@angular/core';
import {CommonModule} from '@angular/common';
import {FormsModule, ReactiveFormsModule} from '@angular/forms';
import {HomeComponent} from './home.component';
import {SecureNavBarComponent} from './nav-bar.component';
import {NgbCollapseModule, NgbDropdownModule} from '@ng-bootstrap/ng-bootstrap';
import {TN02Component} from './tenants/TN02.component';
import {AddMemberComponent} from './tenants/dialogs/add-member.component';
import {AddRoleComponent} from './tenants/dialogs/add-role.component';
import {ComponentModule} from '../component/component.module';
import {SecureRoutingModule} from './secure-routing.module';
import {ConfirmDialogModule} from 'primeng/confirmdialog';
import {RL02Component} from './roles/RL02.component';
import {TNRL01Component} from './tenants/TNRL01.component';
import {AbilityModule} from '@casl/angular';
import {CreateSubscriptionComponent} from "./tenants/dialogs/create-subscription.component";
import {CL02Component} from './clients/CL02.component';
import {CreateClientComponent} from './clients/dialogs/create-client.component';
import {EditClientComponent} from './clients/dialogs/edit-client.component';
import {SecretDisplayComponent} from './clients/dialogs/secret-display.component';
import {UpdateTenantComponent} from './tenants/dialogs/update-tenant.component';
import {CreateAppComponent} from './apps/dialogs/create-app.component';
import {UpdateAppComponent} from './apps/dialogs/update-app.component';
import {TestWebhookComponent} from './apps/dialogs/test-webhook.component';
import {CreatePolicyModalComponent} from './roles/create-policy-modal.component';
import {UpdateRoleModalComponent} from './roles/update-role-modal.component';
import {GP02Component} from './group/GP02.component';
import {CreateGroupComponent} from './group/dialogs/create-group.component';
import {UpdateGroupComponent} from './group/dialogs/update-group.component';

@NgModule({
    schemas: [CUSTOM_ELEMENTS_SCHEMA],
    declarations: [
        HomeComponent,
        SecureNavBarComponent,
        TN02Component,
        TNRL01Component,
        AddMemberComponent,
        AddRoleComponent,
        RL02Component,
        CreateSubscriptionComponent,
        CL02Component,
        CreateClientComponent,
        EditClientComponent,
        SecretDisplayComponent,
        UpdateTenantComponent,
        CreateAppComponent,
        UpdateAppComponent,
        TestWebhookComponent,
        CreatePolicyModalComponent,
        UpdateRoleModalComponent,
        GP02Component,
        CreateGroupComponent,
        UpdateGroupComponent,
    ],
    imports: [
        SecureRoutingModule,
        CommonModule,
        FormsModule,
        NgbCollapseModule,
        NgbDropdownModule,
        ComponentModule,
        ConfirmDialogModule,
        ReactiveFormsModule,
        AbilityModule,
    ],
    // No MessageService or primeng ConfirmationService here: this module is lazy-loaded and would
    // get instances of its own, while its toasts and confirmations are shown by the app shell
    // (app.component.html), which listens to the root ones.
})
export class SecureModule {
}
