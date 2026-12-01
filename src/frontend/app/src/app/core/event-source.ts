import { InjectionToken } from '@angular/core';

/** Baut die EventSource (Tests ersetzen sie durch `testing/fake-event-source`). Chrome 111 (Boox) kann EventSource seit Jahren.
 *  Geteilt von den Live-Brettern der Turnierseite und den Analyseräumen („Gemeinsam analysieren“). */
export const EVENT_SOURCE_FACTORY = new InjectionToken<(url: string) => EventSource>('EVENT_SOURCE_FACTORY', {
  providedIn: 'root',
  factory: () => (url: string) => new EventSource(url),
});
