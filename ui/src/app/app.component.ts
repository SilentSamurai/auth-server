import {Component, OnInit} from '@angular/core';
import {ThemeService} from './component/theme/theme.service';

@Component({
    selector: 'app-root',
    templateUrl: './app.component.html',
    styleUrls: ['./app.component.scss'],
    standalone: false
})
export class AppComponent implements OnInit {
    constructor(private themeService: ThemeService) {
    }

    ngOnInit(): void {
    }
}
