import {Component, ChangeDetectionStrategy} from '@angular/core';
import {ThemeService} from './theme.service';

@Component({
    selector: 'app-theme-toggle',
    template: `
        <button class="btn btn-link" (click)="toggleTheme()" aria-label="Toggle theme">
            <i
                class="fa"
                [class.fa-moon-o]="!(themeService.darkMode$ | async)"
                [class.fa-sun-o]="themeService.darkMode$ | async"
            ></i>
        </button>
    `,
    styles: [
        `
            .btn-link {
                color: var(--theme-toggle-color, var(--bs-body-color));
                text-decoration: none;
                padding: 0.5rem;
            }

            .btn-link:hover {
                color: var(--bs-primary);
            }
        `,
    ],
    changeDetection: ChangeDetectionStrategy.Eager,
    standalone: false
})
export class ThemeToggleComponent {
    constructor(public themeService: ThemeService) {
    }

    toggleTheme() {
        this.themeService.toggleTheme();
    }
}
