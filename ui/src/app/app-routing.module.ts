import {NgModule} from '@angular/core';
import {RouterModule, Routes} from '@angular/router';

import {RegisterComponent} from './open-pages/register.component';
import {LoginComponent} from './open-pages/login.component';
import {UserAuthGuard} from './shared/user-auth-guard.service';
import {HttpErrorComponent} from './error-pages/HttpError.component';
import {OAuthCallbackComponent} from "./open-pages/oauth-callback.component";
import {ForgotPasswordComponent} from './open-pages/forgot-password.component';
import {ResetPasswordComponent} from './open-pages/reset-password.component';
import {WelcomeComponent} from './open-pages/welcome.component';
import {SignUpComponent} from './open-pages/signup.component';
import {AdminGuard} from './super-admin/admin-guard.service';
import {LogoutComponent} from './open-pages/logout.component';
import {AuthorizeComponent} from './open-pages/authorize.component';

const routes: Routes = [
    {path: 'welcome', component: WelcomeComponent, title: 'Welcome | My Identity'},
    {path: 'signup', component: SignUpComponent, title: 'Sign up | My Identity'},
    {path: 'authorize', component: AuthorizeComponent, title: 'Log in | My Identity'},
    {path: 'oauth/callback', component: OAuthCallbackComponent, title: 'Signing in | My Identity'},
    {path: 'logout', component: LogoutComponent, title: 'Log out | My Identity'},
    {path: 'login', component: LoginComponent, title: 'Log in | My Identity'},
    {path: 'register', component: RegisterComponent, title: 'Register your organization | My Identity'},
    {path: 'forgot-password', component: ForgotPasswordComponent, title: 'Forgot password | My Identity'},
    {path: 'reset-password/:token', component: ResetPasswordComponent, title: 'Reset password | My Identity'},
    {
        path: 'invitation/:token',
        component: ResetPasswordComponent,
        title: 'Set up your account | My Identity',
        data: {invitation: true},
    },
    {path: 'error/:msg', component: HttpErrorComponent, title: 'Error | My Identity'},
    // Legacy route redirects — backwards-compat bookmarks (Req 10.5)
    {path: 'session-confirm', redirectTo: '/authorize?error=legacy_route', pathMatch: 'full'},
    {path: 'consent', redirectTo: '/authorize?error=legacy_route', pathMatch: 'full'},
    {path: 'tenant-selection', redirectTo: '/authorize?error=legacy_route', pathMatch: 'full'},
    {path: '', redirectTo: 'welcome', pathMatch: 'full'},
    {
        path: 'admin',
        canActivate: [AdminGuard],
        loadChildren: () => import('./super-admin/admin.module').then(m => m.AdminModule),
    },
    {
        path: '',
        canActivate: [UserAuthGuard],
        loadChildren: () => import('./secure/secure.module').then(m => m.SecureModule),
    },
    {path: '**', redirectTo: '/error/404'},
];

@NgModule({
    imports: [RouterModule.forRoot(routes)],
    exports: [RouterModule],
})
export class AppRoutingModule {
}
