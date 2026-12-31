import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { signal } from '@angular/core';
import { PresentFrame } from './present-frame';

/** Verbindung zu dem, was das Publikum sieht: ein zweites Fenster hier oder ein Bildschirm über den Server. */
export interface PresentLink {
  readonly kind: 'window' | 'screen';
  /** Klemmt gerade die Leitung? */
  readonly trouble: () => boolean;
  send(frame: PresentFrame): void;
  close(): void;
}

export const windowChannel = (id: string) => 'rookhub-present-' + id;
/** Nachrichten im Kanal: das Fenster meldet `hello`/`bye`, die Steuerung schickt `ping`, `frame` und `end`. */
export type WindowMessage = { type: 'hello' | 'bye' | 'ping' | 'end' } | { type: 'frame'; frame: PresentFrame };

export class WindowLink implements PresentLink {
  /** So lange darf ein neues Fenster laden bzw. ein neu geladenes schweigen. */
  static readonly OpenMs = 20_000;
  static readonly GoneMs = 3_000;
  readonly kind = 'window';
  readonly trouble = signal(false).asReadonly();
  private readonly channel: BroadcastChannel;
  private last: PresentFrame | null = null;
  private timer?: ReturnType<typeof setTimeout>;

  constructor(id: string, private readonly gone: () => void, wait = WindowLink.GoneMs) {
    this.channel = new BroadcastChannel(windowChannel(id));
    this.channel.onmessage = (e: MessageEvent<WindowMessage>) => {
      if (e.data?.type === 'hello') { clearTimeout(this.timer); if (this.last) this.send(this.last); }
      if (e.data?.type === 'bye') this.expect(WindowLink.GoneMs);
    };
    this.channel.postMessage({ type: 'ping' });
    this.expect(wait);
  }

  send(frame: PresentFrame): void { this.last = frame; this.channel.postMessage({ type: 'frame', frame }); }

  close(): void {
    clearTimeout(this.timer);
    this.channel.postMessage({ type: 'end' });
    this.channel.close();
  }

  private expect(ms: number): void {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.gone(), ms);
  }
}

export class ScreenLink implements PresentLink {
  /** Abstand zweier Bilder und Pause nach einem Fehler. */
  static readonly GapMs = 250;
  static readonly RetryMs = 2_000;
  readonly kind = 'screen';
  private readonly failing = signal(false);
  readonly trouble = this.failing.asReadonly();
  private next: PresentFrame | null = null;
  private busy = false;
  private closed = false;

  constructor(private readonly key: string, private readonly http: HttpClient, private readonly gone: () => void) {}

  private get options() { return { headers: { 'X-Presentation-Key': this.key } }; }

  /** Es zählt nur das neueste Bild: was unterwegs überholt wird, geht nie hinaus. */
  send(frame: PresentFrame): void { this.next = frame; this.flush(); }

  close(): void {
    this.closed = true;
    this.http.delete('/api/presentations', this.options).subscribe({ error: () => undefined });
  }

  private flush(): void {
    const frame = this.next;
    if (this.closed || this.busy || !frame) return;
    this.busy = true;
    this.next = null;
    this.http.put('/api/presentations/frame', frame, this.options).subscribe({
      next: () => { this.failing.set(false); this.again(ScreenLink.GapMs); },
      error: (e: HttpErrorResponse) => {
        if (this.closed) return;
        if (e.status === 404) { this.closed = true; this.gone(); return; }
        this.failing.set(true);
        this.next ??= frame;
        this.again(ScreenLink.RetryMs);
      },
    });
  }

  private again(ms: number): void { setTimeout(() => { this.busy = false; this.flush(); }, ms); }
}
