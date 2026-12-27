import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import {Injectable} from '@angular/core';
import {firstValueFrom} from 'rxjs';

/** What the server says about the app a client_id belongs to. */
export interface ClientInfo {
    /** The client's alias: unique, and it starts with the domain of its tenant */
    client_id: string;
    /** Chosen by the tenant, so another client may have the same name: show client_id with it */
    name: string;
    /** Whether the user can log in to this UI with it. Otherwise only the app itself can start a login. */
    login_here: boolean;
    app_url?: string;
}

/**
 * Looks up the app of a client_id taken from the address. Its name always comes from the server.
 */
@Injectable({providedIn: 'root'})
export class ClientInfoService {
    constructor(private http: HttpClient) {
    }

    /** null if the server doesn't know the client. If the server can't tell, the client_id has to do. */
    async find(clientId: string): Promise<ClientInfo | null> {
        try {
            return await firstValueFrom(
                this.http.get<ClientInfo>('/api/oauth/client-info', {params: {client_id: clientId}}),
            );
        } catch (error) {
            if (error instanceof HttpErrorResponse && error.status === 400) {
                return null;
            }
            return {client_id: clientId, name: clientId, login_here: true};
        }
    }
}
