import {AfterViewInit, Directive, ElementRef, EventEmitter, NgZone, OnDestroy, Output,} from '@angular/core';

/** On a phone the next rows are asked for this far before the end, so there is no stop at the end */
const PAGE_THRESHOLD = 400;

/**
 * Attach to a scrollable container. Emits `reachedEnd` when the user
 * scrolls to within 10px of the bottom.
 *
 * On a phone the container has no height limit and scrolls with the page (or the dialog) it is in,
 * see styles.scss. There it emits when the container's end comes near the bottom of the screen.
 */
@Directive({
    selector: '[appInfiniteScroll]',
    standalone: false
})
export class InfiniteScrollDirective implements AfterViewInit, OnDestroy {
    @Output() reachedEnd = new EventEmitter<void>();

    private listener: (() => void) | null = null;
    private pageListener: (() => void) | null = null;

    constructor(
        private el: ElementRef<HTMLElement>,
        private zone: NgZone,
    ) {
    }

    ngAfterViewInit(): void {
        const container = this.el.nativeElement;

        // Run outside Angular zone to avoid triggering change detection on every scroll
        this.zone.runOutsideAngular(() => {
            this.listener = () => {
                const threshold = 10;
                const reachedEnd =
                    container.offsetHeight + container.scrollTop >=
                    container.scrollHeight - threshold;

                if (reachedEnd) {
                    this.zone.run(() => this.reachedEnd.emit());
                }
            };
            container.addEventListener('scroll', this.listener, {passive: true});

            this.pageListener = () => {
                const scrollsWithPage = getComputedStyle(container).maxHeight === 'none';
                if (scrollsWithPage && container.getBoundingClientRect().bottom <= window.innerHeight + PAGE_THRESHOLD) {
                    this.zone.run(() => this.reachedEnd.emit());
                }
            };
            // Scroll events don't bubble: capture also gets the ones of a dialog around the list
            document.addEventListener('scroll', this.pageListener, {passive: true, capture: true});
        });
    }

    ngOnDestroy(): void {
        if (this.listener) {
            this.el.nativeElement.removeEventListener('scroll', this.listener);
        }
        if (this.pageListener) {
            document.removeEventListener('scroll', this.pageListener, {capture: true});
        }
    }
}
