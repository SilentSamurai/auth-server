import {Injectable} from '@angular/core';
import {ActivatedRouteSnapshot, Router, RouterStateSnapshot, UrlTree} from '@angular/router';
import {SessionService} from '../_services/session.service';
import {SessionRenewalService} from '../_helpers/session-renewal.service';

@Injectable({
    providedIn: 'root',
})
export class AdminGuard {
    constructor(
        private sessionService: SessionService,
        private sessionRenewal: SessionRenewalService,
        private router: Router,
    ) {
    }

    async canActivate(
        route: ActivatedRouteSnapshot,
        state: RouterStateSnapshot,
    ): Promise<boolean | UrlTree> {
        if (!await this.sessionRenewal.ready(state.url)) {
            return false;
        }
        return this.sessionService.isSuperAdmin() || this.router.createUrlTree(['/error', '403']);
    }
}
