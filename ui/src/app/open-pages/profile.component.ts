import {Component, OnInit, ChangeDetectionStrategy} from '@angular/core';
import {NgbActiveModal} from '@ng-bootstrap/ng-bootstrap';
import {SessionService} from '../_services/session.service';

@Component({
    selector: 'app-profile',
    template: `
        <app-standard-dialog title="Profile" subtitle="{{ currentUser?.name }}">
            <app-dialog-tab>
                @if (currentUser) {
                    <div>
                        <ul class="list-group">
                            <li class="list-group-item">
                                Email
                                <div><strong>{{ currentUser.email }}</strong></div>
                            </li>
                            <li class="list-group-item">
                                Name
                                <div><strong>{{ currentUser.name }}</strong></div>
                            </li>
                            <li class="list-group-item">
                                Tenant Id
                                <div><strong>{{ currentUser.tenant.id }}</strong></div>
                            </li>
                            <li class="list-group-item">
                                Tenant Name
                                <div><strong>{{ currentUser.tenant.name }}</strong></div>
                            </li>
                            <li class="list-group-item">
                                Tenant Domain
                                <div><strong>{{ currentUser.tenant.domain }}</strong></div>
                            </li>
                            <li class="list-group-item">
                                Roles
                                <div>
                                    <ul>
                                        @for (role of currentUser.roles; track role) {
                                            <li>
                                                <strong><code>{{ currentUser.tenant.name }}::{{ role }}</code></strong>
                                            </li>
                                        }
                                    </ul>
                                </div>
                            </li>
                        </ul>
                    </div>
                } @else {
                    Please login.
                }
            </app-dialog-tab>

            <app-dialog-footer>
                <button class="btn btn-primary" (click)="activeModal.close()">Close</button>
            </app-dialog-footer>
        </app-standard-dialog>
    `,
    styles: [``],
    changeDetection: ChangeDetectionStrategy.Eager,
    standalone: false
})
export class ProfileComponent implements OnInit {
    currentUser: any;

    constructor(public activeModal: NgbActiveModal, private tokenStorageService: SessionService) {
    }

    ngOnInit(): void {
        this.currentUser = this.tokenStorageService.getUser();
    }
}
