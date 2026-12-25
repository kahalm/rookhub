import { Provider } from '@angular/core';
import { OFFLINE_SEND_LOCK, OfflineSendLock } from '../core/offline-queue.service';

/** Sendesperre der Offline-Warteschlange ohne Web Locks: die Freigabe kommt sofort, `fakeAsync` kennt deren Promise nicht. */
export const SYNC_SEND_LOCK: Provider = {
  provide: OFFLINE_SEND_LOCK, useValue: ((run) => run(() => undefined)) satisfies OfflineSendLock,
};
