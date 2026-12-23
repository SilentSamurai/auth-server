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
    initData?: any = {};
    // false: Escape doesn't close the dialog, for content that can't be shown again
    keyboard?: boolean;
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
        for (let key in initData) {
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
            keyboard: options?.keyboard ?? true,
        });
        // initialize fields
        this.initialize(options?.initData, modal.componentInstance);
        // on modal init function
        const instance: AfterModalInit = modal.componentInstance;
        if (instance.onModalInit) {
            instance.onModalInit();
        }
        // result
        let result: any;
        try {
            result = await modal.result;
        } catch (dismissReason) {
            // dismiss() and the Escape key reject the promise: the user closed the dialog
            return new ModalResult<R>(undefined, ModalReturnStatus.USER_CLOSED);
        }
        if (
            result === 'Cross click' ||
            result == ModalReturnStatus.USER_CLOSED
        ) {
            return new ModalResult<R>(result, ModalReturnStatus.USER_CLOSED);
        }
        return new ModalResult<R>(result, ModalReturnStatus.OK);
    }
}
