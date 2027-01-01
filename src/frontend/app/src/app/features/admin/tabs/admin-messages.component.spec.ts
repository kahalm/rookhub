import { ChangeDetectorRef, DestroyRef } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { ActivatedRoute, convertToParamMap } from '@angular/router';
import { provideTranslateService } from '@ngx-translate/core';
import { Subject, of, throwError } from 'rxjs';
import { AdminService } from '../../../core/admin.service';
import { AuthService } from '../../../core/auth.service';
import { MessageService } from '../../../core/message.service';
import { mountWithComponentStyles, setDarkTheme, textContrast } from '../../../testing/contrast';
import { AdminMessagesComponent } from './admin-messages.component';

/** Instanziierung im Injection-Context (die Komponente nutzt `inject(DestroyRef)` als Feld). */
function make(svc: Record<string, unknown> = {}, snackbar: any = { show: () => {}, warn: () => {} }) {
  const messageService = {
    getThreads: jasmine.createSpy('getThreads').and.returnValue(of([])),
    getAdminThread: jasmine.createSpy('getAdminThread').and.returnValue(of([])),
    ...svc,
  } as any;
  const adminService = {} as any;
  const translate = { instant: (k: string) => k } as any;
  const auth = { currentUser: { userId: 7 } } as any;
  const route = { queryParamMap: of({ get: (_: string) => null }) } as any;
  return TestBed.runInInjectionContext(() =>
    new AdminMessagesComponent(messageService, adminService, snackbar, translate, auth, route));
}

describe('AdminMessagesComponent', () => {
  beforeEach(() => TestBed.configureTestingModule({
    providers: [
      { provide: DestroyRef, useValue: { onDestroy: () => () => {} } },
      { provide: ChangeDetectorRef, useValue: { markForCheck: () => {} } },
    ],
  }));

  it('selectedThread returns the summary of the open thread', () => {
    const c = make();
    c.threads = [{ userId: 1, username: 'a' }, { userId: 2, username: 'b' }] as any;
    c.selectedThreadUserId = 2;
    expect(c.selectedThread?.username).toBe('b');
  });

  it('myId reflects the logged-in admin id', () => {
    expect(make().myId).toBe(7);
  });

  it('startConversation opens an existing thread instead of starting a new one', () => {
    const c = make();
    c.threads = [{ userId: 5, username: 'existing' }] as any;
    c.startConversation({ id: 5, username: 'existing' } as any);
    expect(c.selectedThreadUserId).toBe(5);
    expect((c as any).messageService.getAdminThread).toHaveBeenCalledWith(5);
  });

  // F5-017: Uebernehmen/Freigeben scheiterten still — nichts passierte, keine Meldung.
  it('claimThread and releaseThread report a failure instead of swallowing it', () => {
    const snackbar = { show: () => {}, warn: jasmine.createSpy('warn') };
    const fail = () => throwError(() => ({ status: 500 }));
    const c = make({ claimThread: jasmine.createSpy('claim').and.callFake(fail),
                     releaseThread: jasmine.createSpy('release').and.callFake(fail) }, snackbar);
    c.claimThread(3);
    c.releaseThread(3);
    expect(snackbar.warn).toHaveBeenCalledTimes(2);
    expect(snackbar.warn).toHaveBeenCalledWith('admin.messages.assignFailed');
  });

  // F5-017: ein Ladefehler der Thread-Liste darf nicht wie „keine Threads" aussehen.
  it('loadThreads sets the error flag on failure and clears it on the next success', () => {
    const getThreads = jasmine.createSpy('getThreads').and.returnValues(throwError(() => ({ status: 500 })), of([]));
    const c = make({ getThreads });
    c.loadThreads();
    expect(c.threadsLoading).toBeFalse();
    expect(c.threadsLoadError).toBeTrue();
    c.loadThreads();
    expect(c.threadsLoadError).toBeFalse();
  });

  // W5 F5-004: Thread A langsam, dann Thread B — A's Verlauf darf nicht unter B's Kopf landen
  // (die Antwort des Admins ginge sonst an B).
  it('openThread: die spaete Antwort des vorher geoeffneten Threads landet nicht im neuen', () => {
    const a$ = new Subject<any[]>();
    const b$ = new Subject<any[]>();
    const getAdminThread = jasmine.createSpy('getAdminThread').and.callFake((id: number) => id === 1 ? a$ : b$);
    const c = make({ getAdminThread });
    c.openThread(1, 'a');
    c.openThread(2, 'b');
    expect(a$.observed).toBeFalse();
    b$.next([{ id: 20, fromAdmin: true, body: 'an b' }]);
    a$.next([{ id: 10, fromAdmin: true, body: 'an a' }]);
    expect(c.selectedThreadUserId).toBe(2);
    expect(c.threadMessages.map(m => m.id)).toEqual([20]);
    expect(c.threadLoading).toBeFalse();
  });

  it('Thread gewechselt und das Laden scheitert: kein fremder Verlauf, Fehler sichtbar, Entwurf bleibt bei seinem Empfänger', () => {
    const getAdminThread = jasmine.createSpy('getAdminThread').and.callFake((id: number) =>
      id === 1 ? of([{ id: 10, fromAdmin: true, body: 'an a' }]) : throwError(() => ({ status: 500 })));
    const c = make({ getAdminThread });
    c.openThread(1, 'a');
    c.adminDraft = 'Antwort an a';
    c.openThread(2, 'b');
    expect(c.threadMessages).toEqual([]);
    expect(c.threadLoadError).toBeTrue();
    expect(c.adminDraft).toBe('');
    c.startConversation({ id: 9, username: 'neu' } as any);
    expect(c.threadLoadError).toBeFalse();
    c.openThread(1, 'a');
    expect(c.threadLoadError).toBeFalse();
    expect(c.adminDraft).toBe('Antwort an a');
  });

  it('gesendete Nachricht erscheint nur in dem Thread, an den sie ging', () => {
    const sent$ = new Subject<any>();
    const c = make({ sendToUser: jasmine.createSpy('sendToUser').and.returnValue(sent$) });
    c.openThread(1, 'a');
    c.adminDraft = 'Antwort an a';
    c.sendAdminMessage();
    c.openThread(2, 'b');
    c.adminDraft = 'Entwurf an b';
    sent$.next({ id: 11, fromAdmin: true, body: 'Antwort an a' });
    expect(c.threadMessages).toEqual([]);
    expect(c.adminDraft).toBe('Entwurf an b');
    expect(c.adminSending).toBeFalse();
    c.openThread(1, 'a');
    expect(c.adminDraft).toBe('');
  });

  it('closeThread und neue Konversation brechen das Laden ab und raeumen den Ladezustand', () => {
    const a$ = new Subject<any[]>();
    const c = make({ getAdminThread: jasmine.createSpy('getAdminThread').and.returnValue(a$) });
    c.openThread(1, 'a');
    c.closeThread();
    expect(c.threadLoading).toBeFalse();
    c.startConversation({ id: 9, username: 'neu' } as any);
    a$.next([{ id: 10, fromAdmin: true, body: 'an a' }]);
    expect(c.selectedThreadUserId).toBe(9);
    expect(c.threadMessages).toEqual([]);
    expect(c.threadLoading).toBeFalse();
  });
});

describe('AdminMessagesComponent: Senden ohne Text (d16)', () => {
  it('„Senden“ bleibt aktiv und nennt den Grund unter dem Feld; Tippen und Threadwechsel räumen ihn weg', async () => {
    const svc = { getThreads: () => of([]), getAdminThread: () => of([]), sendToUser: jasmine.createSpy('sendToUser').and.returnValue(new Subject()) };
    TestBed.configureTestingModule({
      imports: [AdminMessagesComponent],
      providers: [provideNoopAnimations(), provideTranslateService({ fallbackLang: 'en' }),
        { provide: MessageService, useValue: svc }, { provide: AdminService, useValue: {} },
        { provide: AuthService, useValue: { currentUser: { userId: 7 } } },
        { provide: ActivatedRoute, useValue: { queryParamMap: of(convertToParamMap({})) } }],
    });
    const fixture = TestBed.createComponent(AdminMessagesComponent);
    const c = fixture.componentInstance, el = fixture.nativeElement as HTMLElement;
    const refresh = async () => { fixture.changeDetectorRef.markForCheck(); fixture.detectChanges(); await fixture.whenStable(); fixture.detectChanges(); };
    await refresh();
    c.openThread(1, 'a');
    await refresh();
    const send = el.querySelector<HTMLButtonElement>('.msg-reply button')!, box = el.querySelector<HTMLTextAreaElement>('.msg-reply textarea')!;
    const hint = () => el.querySelector('.empty-draft');
    expect(send.disabled).toBeFalse();
    expect(hint()).toBeNull();
    send.click();
    await refresh();
    expect(svc.sendToUser).not.toHaveBeenCalled();
    expect(hint()!.textContent).toBe('messages.emptyDraft');
    expect(hint()!.getAttribute('role')).toBe('status');
    box.value = 'Hallo';
    box.dispatchEvent(new Event('input'));
    await refresh();
    expect(hint()).toBeNull();
    c.adminDraft = ' ';
    c.sendAdminMessage();
    expect(c.emptyHint).toBeTrue();
    c.openThread(2, 'b');
    expect(c.emptyHint).toBeFalse();
    c.sendAdminMessage();
    c.closeThread();
    expect(c.emptyHint).toBeFalse();
  });
});

describe('AdminMessagesComponent Kontrast (d15)', () => {
  it('Datum und Übernahme-Vermerk der Konversationskarten mindestens 4,5:1, auch in der gewählten Karte', () => {
    const card = (active: string) => `<button class="msg-thread-row ${active}"><div class="msg-thread-foot"><div class="msg-thread-date">1.1.</div>
      <span class="msg-claim">a</span><span class="msg-claim unclaimed">b</span><span class="msg-claim mine">c</span></div></button>`;
    const cleanup = mountWithComponentStyles(AdminMessagesComponent, card('') + card('active'), 'var(--mat-sys-surface)');
    const was = setDarkTheme(false);
    try {
      for (const dark of [false, true]) {
        setDarkTheme(dark);
        const parts = [...document.querySelectorAll('.msg-thread-row .msg-thread-date, .msg-thread-row .msg-claim')];
        expect(parts.length).toBe(8);
        for (const p of parts) {
          expect(textContrast(p)).withContext(`${dark ? 'dunkel' : 'hell'} ${p.closest('.msg-thread-row')!.className} ${p.className}`)
            .toBeGreaterThanOrEqual(4.5);
        }
      }
    } finally {
      setDarkTheme(was);
      cleanup();
    }
  });
});
