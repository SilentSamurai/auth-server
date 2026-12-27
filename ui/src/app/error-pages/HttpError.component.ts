import {Component, OnInit, ChangeDetectionStrategy} from '@angular/core';
import {ActivatedRoute} from '@angular/router';
import {SessionService} from '../_services/session.service';

const OTHER_ERROR = {title: 'Something went wrong', text: 'Please try again later.'};

const ERRORS: Record<string, { title: string, text: string }> = {
    '403': {
        title: 'You don’t have access to this page',
        text: 'Your account does not have the permission it needs. Ask your administrator for it, or use another account.',
    },
    '404': {
        title: 'Page not found',
        text: 'There is no page at this address. It may have moved, or the address has a typing error.',
    },
};

@Component({
    selector: 'app-error-page',
    template: `
        <main class="container py-5 text-center">
            <h1 class="h3">{{ error.title }}</h1>
            <p>{{ error.text }}</p>
            <div class="d-flex justify-content-center gap-2">
                @if (isLoggedIn) {
                    <a class="btn btn-primary" routerLink="/home">Go to the home page</a>
                }
                <a class="btn" [class]="isLoggedIn ? 'btn-outline-primary' : 'btn-primary'" routerLink="/login">
                    {{ isLoggedIn ? 'Use another account' : 'Log in' }}
                </a>
            </div>
        </main>
    `,
    styles: [''],
    changeDetection: ChangeDetectionStrategy.Eager,
    standalone: false
})
export class HttpErrorComponent implements OnInit {
    error = OTHER_ERROR;
    isLoggedIn = false;

    constructor(private actRoute: ActivatedRoute, private sessionService: SessionService) {
    }

    ngOnInit(): void {
        // The address says which error, never what to show about it
        this.error = ERRORS[this.actRoute.snapshot.params['msg']] ?? OTHER_ERROR;
        this.isLoggedIn = this.sessionService.isLoggedIn();
    }
}
