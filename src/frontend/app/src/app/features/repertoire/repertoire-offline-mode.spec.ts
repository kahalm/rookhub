import { firstValueFrom } from 'rxjs';
import { REPERTOIRE_OFFLINE_PREFIX } from '../../core/offline.service';
import { TestBed, fakeAsync, tick } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { provideTranslateService } from '@ngx-translate/core';
import { isOfflineMode, setOfflineMode } from '../../core/offline-mode';
import { RepertoireDetailComponent } from './repertoire-detail.component';
import { RepertoireListComponent } from './repertoire-list.component';
import { getRepertoireOffline, readRepertoireOfflinePgn, refreshRepertoireOfflinePgn, saveRepertoireOffline } from './repertoire-offline.util';

/** Repertoires aus der gespeicherten Kopie ansehen (#76): Schalter „Offline-Modus“ und Rückfall ohne Server. */
const PGN = '[White "Hauptlinie"]\n[Black "Kapitel A"]\n\n1. e4 {Der Königsbauer.} e5 (1... c5 2. Nf3) 2. Nf3 *\n';
const FRESH = '[White "Neu"]\n[Black "Kapitel A"]\n\n1. d4 d5 *\n';
const meta = (id: number, extra: object = {}): any => ({ id, name: `Repertoire ${id}`, description: null, kind: 'Opening', fileCount: 1,
  isPublic: false, useForExtension: false, createdAt: '', updatedAt: '', chessableCourseId: null, ...extra });
const state = { lineKey: 'k', level: 2, reps: 1, lapses: 0, dueAt: '2026-01-01T00:00:00Z', lastReviewedAt: null, inPool: true, paused: false } as any;

const entry = (id: number, extra: object = {}) =>
  ({ meta: meta(id, extra), pgn: PGN, states: [state], config: null, savedAt: '2026-12-20T10:00:00Z' });

/** Kopie mit der PGN im Eintrag (von früher bzw. ohne IndexedDB): alles ohne Warten. Den üblichen Ort prüft „PGN in IndexedDB“. */
function saveCopy(id: number, extra: object = {}, change: object = {}): void {
  localStorage.setItem(REPERTOIRE_OFFLINE_PREFIX + id, JSON.stringify({ ...entry(id, extra), ...change }));
}

describe('Repertoires offline', () => {
  let http: HttpTestingController;

  beforeEach(() => {
    localStorage.clear();
    TestBed.configureTestingModule({
      imports: [RepertoireDetailComponent, RepertoireListComponent],
      providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([]), provideNoopAnimations(),
        { provide: ActivatedRoute, useValue: { snapshot: {} } },
        provideTranslateService({ fallbackLang: 'en' })],
    });
    http = TestBed.inject(HttpTestingController);
  });
  afterEach(() => localStorage.clear());

  /** Welche Anfragen an die Repertoires gingen hinaus? */
  const asked = () => http.match(r => r.url.includes('/api/repertoires')).filter(r => !r.cancelled).map(r => r.request.url);

  function openDetail(id: number, mode = 'lines') {
    Object.assign(TestBed.inject(ActivatedRoute).snapshot, {
      paramMap: convertToParamMap({ id: String(id) }), queryParamMap: convertToParamMap({ mode }), params: { id: String(id) }, queryParams: { mode },
    });
    const fixture = TestBed.createComponent(RepertoireDetailComponent);
    const c = fixture.componentInstance;
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    return { fixture, c, el, has: (sel: string) => !!el.querySelector(sel) };
  }

  describe('Ansicht', () => {
    it('Offline-Modus: Linien, Kommentare und Varianten stehen sofort da, ohne eine Anfrage', () => {
      saveCopy(5);
      setOfflineMode(true);
      const { fixture, c, el, has } = openDetail(5);
      fixture.detectChanges();
      expect(asked()).toEqual([]);
      expect(c.viewerService.lines.map(l => l.chapter)).toEqual(['Kapitel A']);
      c.viewerService.selectLine(0);
      c.viewerService.goToMove(0);
      fixture.detectChanges();
      expect(el.textContent).toContain('Der Königsbauer.');
      expect(c.viewerService.reading.lines().length).withContext('Hauptlinie und Variante').toBe(2);
      expect(el.querySelector('.offline-banner')!.textContent).toContain('repertoire.offline.copyFrom');
      expect(el.querySelector('.offline-banner button')!.textContent).toContain('repertoire.offline.leave');
      expect([has('app-user-videos-panel'), has('app-repertoire-share-button'), has('app-repertoire-supplements'), has('.decisions-btn'), has('.plans-btn')]).toEqual([false, false, false, false, false]);
      c.setMode('tree');
      fixture.detectChanges();
      expect(c.treeService.children.map(m => m.san)).toEqual(['e4']);
      expect(asked()).toEqual([]);
    });

    it('nur Linien und Zugbaum wählbar; ?mode=edit und ?mode=holes führen auf die Linien', () => {
      saveCopy(5);
      setOfflineMode(true);
      for (const mode of ['edit', 'holes']) {
        const { fixture, c, el } = openDetail(5, mode);
        fixture.detectChanges();
        expect(c.mode).toBe('lines');
        expect(el.querySelectorAll('mat-button-toggle').length).toBe(2);
      }
    });

    it('die Linienliste zeigt den gespeicherten Trainingsstand und keine Aktion, die den Server braucht', () => {
      saveCopy(5);
      setOfflineMode(true);
      const first = openDetail(5);
      const key = first.c.viewerService.lines[0].lineKey;
      first.fixture.destroy();
      saveCopy(5, {}, { states: [{ ...state, lineKey: key }] });
      const { fixture, el, has } = openDetail(5);
      fixture.detectChanges();
      expect(el.querySelector('.sr-badge')!.textContent).toContain('S2');
      expect([has('.sr-add'), has('.line-pick-hit'), has('a[href*="flashcards"]')]).toEqual([false, false, false]);
      expect(getComputedStyle(el.querySelector('.line-main')!).paddingLeft).withContext('Abstand auch ohne Kästchen').toBe('12px');
      expect(el.querySelector('.bar-btn--quiz')!.getAttribute('href')).toBe('/repertoires/5/train');
      expect(asked()).toEqual([]);
    });

    it('Server nicht erreichbar: von selbst die Kopie, mit „Wiederholen“; der Schalter bleibt aus', () => {
      saveCopy(5);
      const { fixture, c, el } = openDetail(5);
      http.expectOne('/api/repertoires/5').flush(null, { status: 503, statusText: 'x' });
      fixture.detectChanges();
      expect([c.offline, isOfflineMode()]).toEqual([true, false]);
      expect(c.viewerService.lines.length).toBe(1);
      el.querySelector<HTMLButtonElement>('.offline-banner button')!.click();
      expect(asked()).toEqual(['/api/repertoires/5']);
    });

    it('scheitern erst die Linien, kommt ebenfalls die Kopie', () => {
      saveCopy(5);
      const { c } = openDetail(5);
      http.expectOne('/api/repertoires/5').flush({ ...meta(5), files: [], isOwner: true });
      http.expectOne('/api/repertoires/5/pgn').flush('', { status: 504, statusText: 'x' });
      expect([c.offline, c.pgnError, c.viewerService.lines.length]).toEqual([true, null, 1]);
    });

    it('gelöscht oder nicht mehr geteilt (404): Fehler statt Kopie', () => {
      saveCopy(5);
      const { c } = openDetail(5);
      http.expectOne('/api/repertoires/5').flush(null, { status: 404, statusText: 'x' });
      expect([c.offline, c.loadError !== null]).toEqual([false, true]);
    });

    it('langes Laden: nach 3 s „Im Offline-Modus öffnen“; der Knopf bricht die Anfrage ab', fakeAsync(() => {
      saveCopy(5);
      const { fixture, c, el } = openDetail(5);
      const pending = http.expectOne('/api/repertoires/5');
      tick(RepertoireDetailComponent.SLOW_LOAD_MS - 1);
      fixture.detectChanges();
      expect(el.querySelector('.load-slow')).toBeNull();
      tick(1);
      fixture.detectChanges();
      el.querySelector<HTMLButtonElement>('.load-slow button')!.click();
      fixture.detectChanges();
      expect(pending.cancelled).toBeTrue();
      expect([c.offline, isOfflineMode(), c.viewerService.lines.length]).toEqual([true, true, 1]);
      fixture.destroy();
    }));

    it('ohne Kopie: kein Angebot, und auch im Offline-Modus wird geladen', fakeAsync(() => {
      setOfflineMode(true);
      const { fixture, el } = openDetail(6);
      http.expectOne('/api/repertoires/6');
      tick(RepertoireDetailComponent.SLOW_LOAD_MS + 1);
      fixture.detectChanges();
      expect(el.querySelector('.load-slow')).toBeNull();
      fixture.destroy();
    }));

    it('mit Netz: Knopf im Kopf schaltet um, und die Kopie wird aufgefrischt', async () => {
      saveCopy(5);
      const { fixture, c, el } = openDetail(5);
      http.expectOne('/api/repertoires/5').flush({ ...meta(5), name: 'Umbenannt', files: [], isOwner: true });
      http.expectOne('/api/repertoires/5/pgn').flush(FRESH);
      fixture.detectChanges();
      // Auf die frische Fassung warten, nicht auf irgendeinen `pgnKey`: Den setzt auch ein Umzug alter Kopien, der aus einem früheren Test nachläuft.
      while (getRepertoireOffline(5)!.pgnChars !== FRESH.length) await new Promise(r => setTimeout(r));
      const copy = getRepertoireOffline(5)!;
      expect([await firstValueFrom(readRepertoireOfflinePgn(5)), copy.meta.name, copy.states.length]).toEqual([FRESH, 'Umbenannt', 1]);
      asked();
      el.querySelector<HTMLButtonElement>('.go-offline')!.click();
      while (!c.offline) await new Promise(r => setTimeout(r));
      expect(isOfflineMode()).toBeTrue();
      expect(asked()).toEqual([]);
    });

    describe('PGN in IndexedDB', () => {
      const until = async (done: () => boolean) => { while (!done()) await new Promise(r => setTimeout(r)); };

      it('Offline-Modus: die Kopie erscheint ohne Anfrage', async () => {
        await saveRepertoireOffline(entry(5));
        setOfflineMode(true);
        const { c } = openDetail(5);
        await until(() => c.offline);
        expect([c.loading, c.viewerService.lines.length]).toEqual([false, 1]);
        expect(asked()).toEqual([]);
      });

      it('hat der Browser den Text weggeräumt: vom Server laden, und ohne Server der Ladefehler', async () => {
        saveCopy(5, {}, { pgn: undefined, pgnKey: 'weg' });
        setOfflineMode(true);
        const { c } = openDetail(5);
        let sent = asked();
        await until(() => (sent = [...sent, ...asked()]).length > 0);
        expect(sent).toEqual(['/api/repertoires/5']);
        setOfflineMode(false);
        const second = openDetail(5);
        http.expectOne('/api/repertoires/5').flush(null, { status: 503, statusText: 'x' });
        await until(() => second.c.loadError !== null);
        expect([second.c.offline, second.c.loading, c.offline]).toEqual([false, false, false]);
      });
    });
  });

  it('refreshRepertoireOfflinePgn legt keine Kopie an', async () => {
    await refreshRepertoireOfflinePgn(9, FRESH, { name: 'x', description: null });
    expect(getRepertoireOffline(9)).toBeNull();
  });

  describe('Liste', () => {
    function openList() {
      const fixture = TestBed.createComponent(RepertoireListComponent);
      fixture.detectChanges();
      return { fixture, c: fixture.componentInstance, el: fixture.nativeElement as HTMLElement };
    }

    it('ohne Kopie gibt es keinen Schalter', () => {
      const { el } = openList();
      expect(el.querySelector('.offline-mode')).toBeNull();
    });

    it('Schalter während des Ladens: sofort die gespeicherten, eine späte Antwort ändert nichts mehr', () => {
      saveCopy(5);
      const { fixture, c, el } = openList();
      const pending = http.expectOne('/api/repertoires');
      expect(el.querySelector('app-loading-spinner')).not.toBeNull();
      el.querySelector<HTMLButtonElement>('.offline-mode button')!.click();
      fixture.detectChanges();
      expect(pending.cancelled).toBeTrue();
      expect([c.offlineList, isOfflineMode()]).toEqual([true, true]);
      expect(c.repertoires.map(r => r.id)).toEqual([5]);
      expect(el.querySelector('.offline-banner')!.textContent).toContain('repertoire.offline.listMode');
      expect(Array.from(el.querySelectorAll('mat-card-actions a')).map(a => a.getAttribute('href')))
        .toEqual(['/repertoires/5', '/repertoires/5/train']);
    });

    it('gemerkt: beim nächsten Öffnen ohne Anfrage; ausgeschaltet lädt sie wieder vom Server', () => {
      saveCopy(5);
      setOfflineMode(true);
      const { fixture, c, el } = openList();
      expect(asked()).toEqual([]);
      el.querySelector<HTMLButtonElement>('.offline-mode button')!.click();
      http.expectOne('/api/repertoires').flush([meta(1), meta(5)]);
      fixture.detectChanges();
      expect([c.offlineList, isOfflineMode()]).toEqual([false, false]);
      expect(c.repertoires.map(r => r.id)).toEqual([1, 5]);
    });
  });
});
