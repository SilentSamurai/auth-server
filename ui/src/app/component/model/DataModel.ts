import {Observable, Subscription} from 'rxjs';
import {IQueryConfig, Query} from "./Query";
import {DataModelStatus, IDataModel} from "./IDataModel";
import {DataSource, DataSourceEvents, ReturnedData} from "./DataSource";

// Helper function to create a stable string representation of the query for caching
function getQueryCacheKey(query: IQueryConfig): string {
    // Ensure consistent property order for reliable caching
    const keyObject = {
        pageNo: query.pageNo ?? 0,
        pageSize: query.pageSize ?? 10, // Use default or actual
        filters: query.filters
            ? [...query.filters].sort((a, b) => a.field.localeCompare(b.field))
            : [],
        orderBy: query.orderBy ?? [], // the sequence matters: it is the sort priority
        expand: query.expand ? [...query.expand].sort() : [],
    };
    return JSON.stringify(keyObject);
}

interface CachedValue<T> {
    data: T[];
    count: number;
    totalCount: number | null;
    isLastPage: boolean;
}

export class DataModel<T> implements IDataModel<T> {
    totalCount: number | null = null; // Total count might vary based on filters
    protected status: DataModelStatus = {
        loading: false,
        isLastPageReached: false,
    };
    protected queryCache = new Map<string, CachedValue<T>>();
    protected maxCacheSize = 10;
    private subscription: Subscription;
    private lastRequest = 0;

    public constructor(protected _dataSource: DataSource<T>) {
        this.subscription = this._dataSource.updates().subscribe((x) => {
            if (x.type == 'data-updated') {
                this.reset();
            }
        });
    }

    dataSourceEvents(): Observable<DataSourceEvents> {
        return this.dataSource().updates();
    }

    dataSource(): DataSource<T> {
        return this._dataSource;
    }

    getStatus(): DataModelStatus {
        return this.status;
    }

    hasPage(pageNo: number, pageSize: number): boolean {
        if (pageNo === 0) {
            return true; // Always assume page 0 exists
        }
        if (this.totalCount == null || isNaN(this.totalCount)) {
            return false;
        }
        const pageCount = Math.ceil(this.totalCount / pageSize);
        return pageNo < pageCount;
    }

    totalRowCount(): number {
        if (this.totalCount == null || isNaN(this.totalCount)) {
            return 0;
        }
        return this.totalCount;
    }

    // execute(): Observable<DataPushEvent<T>> {
    //     this.debounceTrigger$.next();
    //     return this.debouncedExecution$;
    // }

    async execute(query: Query): Promise<ReturnedData<T>> {
        return await this.apply(query);
    }

    reset(): void {
        this.totalCount = null;
        this.queryCache.clear(); // Clear the query cache
        this.status.isLastPageReached = false;
        this.status.loading = false;
        this.status.error = undefined;
    }

    destroy() {
        this.subscription.unsubscribe();
    }

    // Check if the result for a specific query is cached
    private isCached(queryKey: string): boolean {
        return this.queryCache.has(queryKey);
    }

    // Cache the result for a specific query
    private cacheQueryResult(queryKey: string, data: CachedValue<T>) {
        if (this.queryCache.size >= this.maxCacheSize) {
            // Evict the oldest entry (Map preserves insertion order)
            const oldestKey = this.queryCache.keys().next().value;
            if (oldestKey !== undefined) {
                this.queryCache.delete(oldestKey);
            }
        }
        this.queryCache.set(queryKey, data);
    }

    private async apply(query: Query): Promise<ReturnedData<T>> {
        const queryKey = getQueryCacheKey(query);
        const page = query.pageNo ?? 0;
        const pageSize = query.pageSize ?? 10;
        const request = ++this.lastRequest;

        if (this.isCached(queryKey)) {
            // The total belongs to the query too: another filter has another total
            const cachedResult = this.queryCache.get(queryKey)!;
            this.totalCount = cachedResult.totalCount;
            this.status.isLastPageReached = cachedResult.isLastPage;
            this.status.loading = false;
            return this.toReturnedData(cachedResult);
        }

        this.status.loading = true;

        try {
            // Fetch the actual data
            const rd = await this._dataSource.fetchData(query);
            const data = rd.data;
            // Use totalCount from response if available, otherwise fall back to separate count query
            const totalCount = rd.totalCount ?? await this._dataSource.totalCount(query);

            const result: CachedValue<T> = {
                data: data,
                count: data.length,
                totalCount: totalCount ?? null,
                isLastPage: data.length < pageSize || (page + 1) * pageSize >= (totalCount ?? 0),
            };

            // A newer request was made in the meantime: this answer is out of date
            if (request === this.lastRequest) {
                this.totalCount = result.totalCount;
                this.cacheQueryResult(queryKey, result);
                this.status.isLastPageReached = result.isLastPage;
            }

            return this.toReturnedData(result);
        } catch (error: any) {
            console.error('Error executing query:', error);
            this.status.error = error.message || 'fetch error';
            throw error;
        } finally {
            if (request === this.lastRequest) {
                this.status.loading = false;
            }
        }
    }

    private toReturnedData(result: CachedValue<T>): ReturnedData<T> {
        return {data: result.data, count: result.count, totalCount: result.totalCount ?? undefined};
    }
}
