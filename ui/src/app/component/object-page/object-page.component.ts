import {
  AfterViewInit,
  booleanAttribute,
  Component,
  ContentChildren,
  ElementRef,
  Input,
  OnChanges,
  OnDestroy,
  OnInit,
  QueryList,
  SimpleChanges,
  ViewChild,
  ChangeDetectionStrategy
} from '@angular/core';
import {ActivatedRoute, Router} from '@angular/router';
import {firstValueFrom, skip, Subscription} from 'rxjs';
import {ObjectPageTabComponent} from './object-page-tab.component';

@Component({
    selector: 'app-object-page',
    template: `
        <app-loader [loading]="loading">
            <div class="container-fluid mb-5 px-0 main-container">
                <div class="card shadow-sm" style="border-radius: 0">
                    <div class="container mt-3 mt-md-4">
                        <div class="row">
                            <div class="col mb-3 mb-md-4">
                                <div
                                    class="d-flex flex-column flex-md-row align-items-md-center justify-content-between"
                                >
                                    <div class="text-break">
                                        <div class="h3 text-primary">
                                            <ng-content
                                                select="app-op-title"
                                            ></ng-content>
                                        </div>
                                        <div class="h6 text-secondary">
                                            <ng-content
                                                select="app-op-subtitle"
                                            ></ng-content>
                                        </div>
                                    </div>

                                    <div class="d-flex justify-content-md-end">
                                        <ng-content
                                            select="app-op-actions"
                                        ></ng-content>
                                    </div>
                                </div>
                            </div>
                        </div>
                        <div class="row">
                            <div class="col">
                                <ng-content select="app-op-header"></ng-content>
                            </div>
                        </div>

                        <div class="row">
                            <div class="col">
                                <ul
                                    #tabBar
                                    ngbNav
                                    [activeId]="currentTab"
                                    class="flex-wrap flex-md-nowrap overflow-x-auto overflow-y-hidden"
                                >
                                    @for (tab of tabs; track tab) {
                                        <li [ngbNavItem]="tab" [domId]="navId(tab)">
                                            <button
                                                ngbNavLink
                                                class="text-uppercase"
                                                [class.nav-tab-btn]="currentTab === tab"
                                                (click)="onNavButtonClick(tab)"
                                            >
                                                <strong>{{ tab.name }}</strong>
                                            </button>
                                        </li>
                                    }
                                </ul>
                            </div>
                        </div>
                    </div>
                </div>

                <div class="container flex-fill content-area" [class.fill-screen]="startsAtTab">
                    @if (singlePage) {
                        @for (tab of tabs; track tab) {
                            <div id="{{ tab.name.toUpperCase() }}">
                                <ng-container [ngTemplateOutlet]="tab.template">
                                </ng-container>
                            </div>
                        }
                    }
                    @if (!singlePage && currentTab) {
                        <div
                            role="tabpanel"
                            class="d-flex flex-column"
                            [id]="navId(currentTab) + '-panel'"
                            [attr.aria-labelledby]="navId(currentTab)"
                        >
                            <ng-container [ngTemplateOutlet]="currentTab.template">
                            </ng-container>
                        </div>
                    }
                </div>
            </div>
        </app-loader>
    `,
    styles: [
        `
            :host {
                display: flex;
                flex-direction: column;
                height: 100vh;
            }

            .main-container {
                display: flex;
                flex-direction: column;
                flex: 1 1 auto;
                overflow: hidden;
            }

            .content-area {
                display: flex;
                flex-direction: column;
                flex: 1 1 auto;
                overflow: auto;
            }

            .nav-tabs {
                scrollbar-width: thin;
                -ms-overflow-style: none;
            }

            .nav-tabs::-webkit-scrollbar {
                display: none;
            }

            .nav-tab-btn {
                border: none;
                background: none;
                position: relative;
                white-space: nowrap;
            }

            .nav-tab-btn:after {
                content: '';
                position: absolute;
                bottom: 0;
                left: 0;
                right: 0;
                height: 0.25rem;
                background: transparent;
                transition: background-color 0.2s;
            }

            .nav-tab-btn[aria-selected='true']:after,
            .nav-tab-btn:hover:after {
                background: var(--bs-primary);
            }

            /* Inside the tab: the bar cuts off what is around it */
            .nav-link:focus-visible {
                outline: 2px solid var(--bs-primary);
                outline-offset: -2px;
                box-shadow: none;
            }

            .card-body {
                padding: 1.5rem;
            }

            @media (max-width: 767.98px) {
                /* The whole page scrolls on a phone: no empty screen below a short page */
                :host {
                    height: auto;
                }

                /* So a page with a short list can start at its tabs too */
                .content-area.fill-screen {
                    min-height: calc(100vh - 5rem);
                    min-height: calc(100dvh - 5rem);
                }

                .nav-link {
                    padding-left: 0.5rem;
                    padding-right: 0.5rem;
                    font-size: 0.875rem;
                }
            }
        `,
    ],
    providers: [],
    changeDetection: ChangeDetectionStrategy.Eager,
    standalone: false
})
export class ObjectPageComponent implements OnInit, OnChanges, AfterViewInit, OnDestroy {

    @Input({transform: booleanAttribute}) loading = false;
    @Input({transform: booleanAttribute}) singlePage = false;

    @ContentChildren(ObjectPageTabComponent, {descendants: true})
    tabs!: QueryList<ObjectPageTabComponent>;

    @ViewChild('tabBar') tabBar?: ElementRef<HTMLElement>;

    currentTab: ObjectPageTabComponent | undefined;

    /** Opened for one of its tabs, such as from the Members tile of the home page */
    startsAtTab = false;

    private fragmentChanges?: Subscription;

    constructor(
        private router: Router,
        private actRoute: ActivatedRoute,
    ) {
    }

    async ngOnInit() {
        this.startsAtTab = !!this.actRoute.snapshot.fragment;
    }

    ngOnChanges(changes: SimpleChanges): void {
        // The details above the tabs fill a phone's screen: start at the tab the user asked for
        const loaded = changes['loading'] && !this.loading;
        if (loaded && this.startsAtTab && window.matchMedia('(max-width: 767.98px)').matches) {
            setTimeout(() => this.tabBar?.nativeElement.scrollIntoView());
        }
    }

    async ngAfterViewInit(): Promise<void> {
        // The browser's Back and Forward change the fragment: show the tab it names
        this.fragmentChanges = this.actRoute.fragment.pipe(skip(1)).subscribe((fragment) => {
            if (!this.singlePage) {
                this.currentTab = this.findTab(fragment) ?? this.tabs.get(0);
            }
        });

        const fragment = await firstValueFrom(this.actRoute.fragment);
        if (fragment) {
            this.onNavButtonClick(this.findTab(fragment) ?? this.tabs.get(0));
        } else {
            this.currentTab = this.tabs.get(0);
        }
    }

    ngOnDestroy(): void {
        this.fragmentChanges?.unsubscribe();
    }

    private findTab(fragment: string | null): ObjectPageTabComponent | undefined {
        return this.tabs.find((item) => item.name.toUpperCase() === fragment?.toUpperCase());
    }

    navId(tab: ObjectPageTabComponent): string {
        return `${tab.name.toUpperCase().replace(/\s+/g, '_')}_SECTION_NAV`;
    }

    onNavButtonClick(tab: ObjectPageTabComponent | undefined) {
        if (tab) {
            if (this.singlePage) {
                this.doScroll(tab.name.toUpperCase());
            } else {
                this.currentTab = tab;
            }
            this.updateFragment(tab.name.toUpperCase());
        }
    }

    updateFragment(fragment: string): void {
        this.router.navigate([], {fragment});
    }

    doScroll(elementId: string): void {
        const element = document.getElementById(elementId);
        if (!element) {
            console.warn(`Element with ID "${elementId}" not found.`);
            return;
        }
        element.scrollIntoView({behavior: 'smooth', block: 'start'});
    }
}
