import {BaseDataSource, ReturnedData} from '../component/model/DataSource';
import {Query} from '../component/model/Query';
import {StaticSource} from '../component/model/StaticSource';
import {serverMessage} from './server-message';

/**
 * A list the server returns in one piece. Unlike StaticSource, it asks the server each time the table starts over, so
 * the table's Refresh button shows what is on the server, and a failed request shows an error in this table only.
 */
export class ServerListSource<T> extends BaseDataSource<T> {
    private readonly rows = new StaticSource<T>(['id']);

    /**
     * @param load asks the server for the whole list
     * @param failure what the table says when that fails and the server gave no reason
     */
    constructor(private load: () => Promise<T[]>, private failure: string) {
        super(['id']);
    }

    async queryData(query: Query): Promise<ReturnedData<T>> {
        if (!query.pageNo) {
            try {
                this.rows.setData(await this.load());
            } catch (e) {
                throw new Error(serverMessage(e, this.failure));
            }
        }
        return this.rows.queryData(query);
    }

    queryCount(query: Query): Promise<number> {
        return this.rows.queryCount(query);
    }
}
