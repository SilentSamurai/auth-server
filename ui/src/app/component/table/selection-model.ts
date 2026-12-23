/**
 * The selected rows of a table, by key. Rows stay selected when they are not on screen:
 * filtered out, not loaded yet, or given by the page before the table loaded anything.
 */
export class SelectionModel<T = any> {
    private selected = new Map<string, T>();

    constructor(
        private keyFn: (row: T) => string,
        private multi: boolean = true,
    ) {
    }

    toggle(row: T): void {
        const key = this.keyFn(row);
        const wasSelected = this.selected.has(key);
        if (!this.multi) {
            this.selected.clear();
        }
        if (this.multi && wasSelected) {
            this.selected.delete(key);
        } else {
            this.selected.set(key, row);
        }
    }

    isSelected(row: T): boolean {
        return this.selected.has(this.keyFn(row));
    }

    areAllSelected(rows: T[]): boolean {
        return rows.length > 0 && rows.every(row => this.isSelected(row));
    }

    /** Selects the given rows, or deselects them when all of them are selected */
    toggleAll(rows: T[]): void {
        const deselect = this.areAllSelected(rows);
        for (const row of rows) {
            if (deselect) {
                this.selected.delete(this.keyFn(row));
            } else {
                this.selected.set(this.keyFn(row), row);
            }
        }
    }

    getSelectedRows(): T[] {
        return [...this.selected.values()];
    }

    setMulti(multi: boolean): void {
        this.multi = multi;
    }
}
