import {Injectable} from '@angular/core';
import {ActivatedRouteSnapshot, RouterStateSnapshot} from '@angular/router';
import {SessionRenewalService} from '../_helpers/session-renewal.service';

@Injectable({
    providedIn: 'root',
})
export class UserAuthGuard {
    constructor(private sessionRenewal: SessionRenewalService) {
    }

    canActivate(
        route: ActivatedRouteSnapshot,
        state: RouterStateSnapshot,
    ): Promise<boolean> {
        return this.sessionRenewal.ready(state.url, state.root.queryParamMap.get('client_id'));
    }
}
