import {Injectable, Injector} from '@angular/core';
import {NgbModal} from '@ng-bootstrap/ng-bootstrap';

export enum ModalReturnStatus {
    OK = "Ok",
    USER_CLOSED = "UserClosed",
}

export class ModalResult<T> {
    data: T | undefined;
    status: ModalReturnStatus = ModalReturnStatus.OK;

    constructor(data: T | undefined, status: ModalReturnStatus) {
        this.data = data;
        this.status = status;
    }

    is_ok() {
        return this.status == ModalReturnStatus.OK;
    }
}

export class ModalConfig {
    initData: any = {};
}

export interface AfterModalInit {
    onModalInit(): void;
}

@Injectable({
    providedIn: 'root',
})
export class ModalService {
    constructor(
        private modalService: NgbModal,
        // The injector of the module that provides this instance (ComponentModule's
        // providers are repeated in each module that imports it). Dialogs are created in
        // it, so a dialog opened from the lazy-loaded super-admin module gets that module's
        // providers, such as its MessageService, instead of the root ones.
        private injector: Injector,
    ) {
    }

    initialize(initData: any, componentRef: any) {
        console.log('ModalService.initialize called with:', initData);
        for (let key in initData) {
            console.log(`Setting ${key} =`, initData[key]);
            componentRef[key] = initData[key];
        }
    }

    async open<R>(
        content: any,
        options?: ModalConfig,
    ): Promise<ModalResult<R>> {
        const modal = this.modalService.open(content, {
            backdrop: 'static',
            size: 'lg',
            injector: this.injector,
        });
        // initialize fields
        this.initialize(options?.initData, modal.componentInstance);
        // on modal init function
        const instance: AfterModalInit = modal.componentInstance;
        if (instance.onModalInit) {
            instance.onModalInit();
        }
        // result
        const result: R = await modal.result;
        if (
            result === 'Cross click' ||
            result == ModalReturnStatus.USER_CLOSED
        ) {
            return new ModalResult(result, ModalReturnStatus.USER_CLOSED);
        }
        return new ModalResult(result, ModalReturnStatus.OK);
    }
}
