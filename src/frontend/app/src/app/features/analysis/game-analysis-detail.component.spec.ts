import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideRouter } from '@angular/router';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { TranslateService, provideTranslateService } from '@ngx-translate/core';
import { ActivatedRoute, convertToParamMap } from '@angular/router';
import { By } from '@angular/platform-browser';
import { MoveNavComponent } from '../../shared/move-nav/move-nav.component';
import { useRealTranslations } from '../../testing/real-translations';
import { inFrame } from '../../testing/phone-frame';
import { GameAnalysisDetailComponent, toMoveRows } from './game-analysis-detail.component';

const POSITIONS = [
  { ply: 0, moveNumber: 1, white: true,  san: 'e4',  uci: 'e2e4', fen: 'start-fen', evalText: '+0.30', depth: 30, analyzed: true },
  { ply: 1, moveNumber: 1, white: false, san: 'e5',  uci: 'e7e5', fen: 'fen-after-e4', evalText: '-0.20', depth: 30, analyzed: true },
  { ply: 2, moveNumber: 2, white: true,  san: 'Nf3', uci: 'g1f3', fen: 'fen-after-e5', evalText: null, depth: 0, analyzed: false },
];

describe('GameAnalysisDetailComponent', () => {
  let http: HttpTestingController;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [GameAnalysisDetailComponent],
      providers: [
        provideHttpClient(), provideHttpClientTesting(), provideRouter([]),
        provideNoopAnimations(), provideTranslateService({ fallbackLang: 'en' }),
        { provide: ActivatedRoute, useValue: { snapshot: { paramMap: convertToParamMap({ id: '5' }) } } },
      ],
    }).compileComponents();
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => http.verify());

  function load() {
    const fixture = TestBed.createComponent(GameAnalysisDetailComponent);
    fixture.detectChanges();
    http.expectOne('/api/game-analyses/5').flush({
      id: 5, title: 'A – B', white: 'A', black: 'B', result: '1-0', event: null,
      targetDepth: 30, multiPv: 5, engineId: 'eei_x', status: 'running',
      plyCount: 3, analyzedPlies: 2, lastError: null,
      createdAt: '2026-09-05T10:00:00Z', finishedAt: null, positions: POSITIONS,
    });
    return fixture;
  }

  it('startet in der Ausgangsstellung und blaettert vor und zurueck', () => {
    const c = load().componentInstance;
    expect(c.index).toBe(-1);
    expect(c.currentFen).toBe('start-fen');    // Stellung VOR dem ersten Zug

    c.go(1);
    expect(c.index).toBe(0);
    expect(c.currentFen).toBe('fen-after-e4'); // nach 1.e4
    expect(c.lastMove).toEqual(['e2', 'e4']);

    c.go(-1);
    expect(c.index).toBe(-1);
    // Vor dem ersten Zug gibt es keinen letzten Zug zum Hervorheben.
    expect(c.lastMove).toBeUndefined();
  });

  // v1-rk-san-english-in-de-ui: auf Deutsch „Sf3" statt „Nf3" — in der Zugliste und unter dem Brett.
  it('zeigt die Züge in den Figurenbuchstaben der Oberflächensprache', () => {
    const t = TestBed.inject(TranslateService);
    t.setTranslation('de', {});
    t.use('de');
    const fixture = load();
    fixture.detectChanges();
    const sans = Array.from((fixture.nativeElement as HTMLElement).querySelectorAll('.move .san')).map(x => x.textContent!.trim());
    expect(sans).toEqual(['e4', 'e5', 'Sf3']);
    fixture.componentInstance.select(2);
    expect(fixture.componentInstance.label).toBe('2. Sf3');
  });

  // v1-rk-plural-1-varianten + v1-rk-analysis-pgn-placeholder-title
  it('Titel ohne PGN-Platzhalter und Einzahl bei einer Linie', () => {
    const t = TestBed.inject(TranslateService);
    t.setTranslation('de', { gameAnalysis: {
      depthLines: 'Tiefe {{depth}} · {{lines}} Linien', depthLinesOne: 'Tiefe {{depth}} · 1 Linie',
      untitled: 'Ohne Titel', noName: 'ohne Name',
    } });
    t.use('de');
    const fixture = TestBed.createComponent(GameAnalysisDetailComponent);
    fixture.detectChanges();
    http.expectOne('/api/game-analyses/5').flush({
      id: 5, title: '? – ?', white: '?', black: '?', result: '1-0', event: null,
      targetDepth: 20, multiPv: 1, engineId: 'eei_x', status: 'done',
      plyCount: 3, analyzedPlies: 3, lastError: null,
      createdAt: '2026-09-05T10:00:00Z', finishedAt: null, positions: POSITIONS,
    });
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelector('h1')!.textContent!.trim()).toBe('Ohne Titel');
    expect(el.querySelector('.header p')!.textContent).toContain('Tiefe 20 · 1 Linie');
  });

  it('laeuft nicht ueber die Partiegrenzen hinaus', () => {
    const c = load().componentInstance;
    c.go(-1); c.go(-1);
    expect(c.index).toBe(-1);

    for (let i = 0; i < 10; i++) c.go(1);
    expect(c.index).toBe(POSITIONS.length - 1);
    // Am Ende bleibt die Schlussstellung stehen (kein undefined-FEN).
    expect(c.currentFen).toBe('fen-after-e5');
  });

  it('zeigt am Ende die SCHLUSSSTELLUNG, nicht die davor', () => {
    // Gespeichert ist je Zeile nur die Stellung VOR dem Zug. Ohne Nachspielen des letzten Zuges
    // zeigte das Brett beim letzten Halbzug dieselbe Stellung wie einen Zug zuvor — die
    // Schlussstellung liess sich gar nicht ansehen.
    const start = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
    const afterE4 = 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq e3 0 1';
    const fixture = TestBed.createComponent(GameAnalysisDetailComponent);
    fixture.detectChanges();
    http.expectOne('/api/game-analyses/5').flush({
      id: 5, title: 'A – B', white: 'A', black: 'B', result: '*', event: null,
      targetDepth: 30, multiPv: 5, engineId: 'eei_x', status: 'done',
      plyCount: 2, analyzedPlies: 2, lastError: null,
      createdAt: '2026-09-05T10:00:00Z', finishedAt: null,
      positions: [
        { ply: 0, moveNumber: 1, white: true, san: 'e4', uci: 'e2e4', fen: start, evalText: '+0.30', depth: 30, analyzed: true },
        { ply: 1, moveNumber: 1, white: false, san: 'e5', uci: 'e7e5', fen: afterE4, evalText: '-0.20', depth: 30, analyzed: true },
      ],
    });
    const c = fixture.componentInstance;

    c.go(1);
    expect(c.currentFen).toBe(afterE4);
    c.go(1);
    expect(c.index).toBe(1);
    expect(c.currentFen).not.toBe(afterE4);
    expect(c.currentFen).toContain('4p3');   // nach 1.e4 e5
  });

  it('zeigt den Fortschritt, solange noch gerechnet wird', () => {
    const c = load().componentInstance;
    expect(c.percent).toBe(67);   // 2 von 3
    expect(c.positions.filter(p => !p.analyzed).length).toBe(1);
  });

  it('blaettert nicht, wenn die Pfeiltaste einem Eingabefeld oder offenen Menue gehoert', () => {
    const c = load().componentInstance;
    const press = (target: EventTarget, init: KeyboardEventInit = {}) => {
      const e = new KeyboardEvent('keydown', { key: 'ArrowRight', cancelable: true, ...init });
      Object.defineProperty(e, 'target', { value: target });
      c.onKey(e);
    };
    const overlay = document.createElement('div');
    overlay.className = 'cdk-overlay-container';
    const item = document.createElement('button');
    overlay.appendChild(item);
    document.body.appendChild(overlay);
    try {
      press(item);
      press(document.createElement('input'));
      press(document.body, { altKey: true });
      expect(c.index).toBe(-1);
    } finally {
      overlay.remove();
    }
    press(document.body);
    expect(c.index).toBe(0);
  });

  it('gemeinsame Zugleiste und Tippzonen: Anfang, zurück, vor, Ende; auch per Taste (d16-rk-partieanalyse-eigene-zugleiste)', () => {
    const fixture = load();
    fixture.detectChanges();
    const c = fixture.componentInstance;
    const nav: MoveNavComponent = fixture.debugElement.query(By.directive(MoveNavComponent)).componentInstance;
    expect([nav.atStart(), nav.atEnd()]).toEqual([true, false]);
    expect(c.shortcuts()).toEqual(['next', 'last']);
    nav.last.emit();
    expect(c.index).toBe(2);
    expect(c.shortcuts()).toEqual(['first', 'previous']);
    nav.previous.emit();
    expect(c.index).toBe(1);
    nav.first.emit();
    expect(c.index).toBe(-1);
    c.onKey(new KeyboardEvent('keydown', { key: 'End' }));
    expect(c.index).toBe(2);
    c.onKey(new KeyboardEvent('keydown', { key: 'Home' }));
    expect(c.index).toBe(-1);
    (fixture.nativeElement as HTMLElement).querySelector<HTMLElement>('.board-wrap .board-tap-next')!.click();
    expect(c.index).toBe(0);
  });

  it('Zugleiste passt bei 320 px in eine Zeile, auch mit Fingerknöpfen und dem längsten Text', async () => {
    const fixture = load();
    await useRealTranslations('de');
    fixture.componentRef.changeDetectorRef.markForCheck();
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('.pos-label').textContent).toBe('Ausgangsstellung');
    inFrame(fixture.nativeElement, 320, root => {
      const nav = root.querySelector('.nav')!, tops = [...nav.querySelectorAll('button')].map(b => b.getBoundingClientRect().top);
      expect(tops.length).toBe(4);
      expect(new Set(tops).size).toBe(1);
      // Kästen der Knöpfe, nicht scrollWidth: die unsichtbare 48-px-Tippfläche ragt je 2 px über einen 44-px-Knopf.
      const box = nav.getBoundingClientRect(), rects = [...nav.querySelectorAll('button')].map(b => b.getBoundingClientRect());
      expect(rects[0].left).toBeGreaterThanOrEqual(box.left);
      expect(rects[3].right).toBeLessThanOrEqual(box.right);
      const label = nav.querySelector('.pos-label')!;
      expect(label.scrollWidth).toBeLessThanOrEqual(label.clientWidth);
    }, 844, true);
  });

  it('Kopf: Zurück-Pfeil vor dem Titel, feste Route (d16-rk-analyse-zurueck-rechts-im-kopf)', () => {
    const fixture = load();
    fixture.detectChanges();
    const first = (fixture.nativeElement as HTMLElement).querySelector('.header')!.firstElementChild!;
    expect(first.getAttribute('href')).toBe('/analysis/games');
    expect(first.getAttribute('aria-label')).toBe('gameAnalysis.back');
    expect(first.nextElementSibling!.querySelector('h1')).not.toBeNull();
  });

  // ── Konvergenz (Knotenanalyse) ──

  function loadNodes(): ComponentFixtureLike {
    const fixture = TestBed.createComponent(GameAnalysisDetailComponent);
    fixture.detectChanges();
    http.expectOne('/api/game-analyses/5').flush({
      id: 5, title: 'A – B (50k nodes)', white: 'A', black: 'B', result: '1-0', event: null,
      targetDepth: 30, targetNodes: 50000, multiPv: 3, engineId: 'eei_lc0', status: 'done',
      plyCount: 3, analyzedPlies: 3, lastError: null,
      createdAt: '2026-09-05T10:00:00Z', finishedAt: null, positions: POSITIONS,
    });
    return fixture;
  }
  type ComponentFixtureLike = ReturnType<typeof TestBed.createComponent<GameAnalysisDetailComponent>>;

  it('holt die Konvergenz NUR bei einer Knotenanalyse (die Tiefenanalyse oben fragt sie nie)', () => {
    load();
    http.expectNone('/api/game-analyses/5/convergence');   // load() ist eine Tiefenanalyse
  });

  it('zeigt die Konvergenz-Tabelle: Zeile je Stufe, Abstand in cp und Prozentpunkten', () => {
    const fixture = loadNodes();
    http.expectOne('/api/game-analyses/5/convergence').flush({
      targetNodes: 50000, positions: 12,
      rows: [
        { threshold: 10000, positions: 12, sameMovePercent: 58.3, medianCp: 18, p90Cp: 140, medianWinPct: 1.4, p90WinPct: 9.8,
          moveChanges: 0, mateMismatch: 1, meanNodes: 9120 },
        { threshold: 50000, positions: 12, sameMovePercent: 100, medianCp: 0, p90Cp: 0, medianWinPct: 0, p90WinPct: 0,
          moveChanges: 2, mateMismatch: 0, meanNodes: 49800 },
      ],
    });
    fixture.detectChanges();

    const rows = (fixture.nativeElement as HTMLElement).querySelectorAll('.conv-table tbody tr');
    expect(rows.length).toBe(2);
    const first = rows[0].textContent!.replace(/\s+/g, ' ');
    expect(first).toContain('58');         // gleicher Zug in %
    expect(first).toContain('140');        // 90 %-Abstand in cp
    expect(fixture.componentInstance.mateMismatches).toBe(1);
  });

  it('sagt es, wenn es noch keine Zwischenstaende gibt', () => {
    const fixture = loadNodes();
    http.expectOne('/api/game-analyses/5/convergence').flush({ targetNodes: 50000, positions: 0, rows: [] });
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelector('.conv-table')).toBeNull();
    expect(el.querySelector('.conv')).not.toBeNull();
  });

  it('bleibt ohne Tabelle, wenn der Abruf der Konvergenz scheitert (die Partie steht trotzdem da)', () => {
    const fixture = loadNodes();
    http.expectOne('/api/game-analyses/5/convergence').flush('x', { status: 500, statusText: 'err' });
    fixture.detectChanges();
    expect(fixture.componentInstance.convergence).toBeNull();
    expect(fixture.componentInstance.positions.length).toBe(3);
  });

  // b1-rk-analyse-zugliste-halbzuege: die Zugliste war ein auto-fill-Raster aus Halbzügen — Weiß und Schwarz standen in
  // wechselnden Spalten, lange Bewertungen stießen an die nächste Zugnummer. Jetzt eine Zeile je Vollzug.
  it('zeigt die Zugliste als Vollzug-Zeilen: Nr. | Weiß | Schwarz', () => {
    const fixture = load();
    fixture.detectChanges();
    const box = (fixture.nativeElement as HTMLElement).querySelector('.moves')!;
    const cells = Array.from(box.children).map(c => c.classList.contains('no') ? c.textContent!.trim()
      : c.classList.contains('gap') ? '_' : c.querySelector('.san')!.textContent!.trim());
    expect(cells).toEqual(['1.', 'e4', 'e5', '2.', 'Nf3', '_']);
    expect(getComputedStyle(box).gridTemplateColumns.split(' ').length).toBe(3);
  });

  it('toMoveRows: Schwarz am Zug zuerst lässt die erste Weiß-Zelle leer', () => {
    const rows = toMoveRows([
      { ...POSITIONS[1], ply: 0, moveNumber: 5 } as any,
      { ...POSITIONS[0], ply: 1, moveNumber: 6 } as any,
      { ...POSITIONS[1], ply: 2, moveNumber: 6 } as any,
    ]);
    expect(rows.map(r => [r.no, r.white?.ply ?? null, r.black?.ply ?? null])).toEqual([[5, null, 0], [6, 1, 2]]);
  });

  // b1-rk-analyse-zugliste-scrollkasten + b1-rk-analyse-unterseiten-brett-1920. Karma läuft 1 400 px breit → die
  // Media-Regeln als CSS-Text.
  describe('Layout-Regeln', () => {
    const css = (((GameAnalysisDetailComponent as unknown as { ɵcmp: { styles?: string[] } }).ɵcmp.styles) ?? [])
      .join('\n').replace(/%NS%/g, '').replace(/\s/g, '');
    function block(query: string): string {
      const at = css.indexOf(query);
      expect(at).withContext(query).toBeGreaterThan(-1);
      return css.slice(at, css.indexOf('}}', at) + 2);
    }

    it('einspaltig (< 769 px) läuft die Zugliste mit der Seite', () => {
      expect(block('@media(max-width:768.98px)')).toMatch(/\.moves(\[[^\]]*\])?\{max-height:none;overflow:visible/);
    });

    it('neben dem Brett blendet die Liste unten aus, solange mehr kommt', () => {
      expect(css).toMatch(/\.moves\.more(\[[^\]]*\])?\{[^}]*mask-image:linear-gradient\(tobottom,#000calc\(100%-24px\),transparent\)/);
    });

    it('ab 1200 px wächst das Brett bis 760 px bzw. Fensterhöhe, die Liste so hoch wie das Brett', () => {
      const b = block('@media(min-width:1200px)');
      expect(b).toMatch(/\.board-col(\[[^\]]*\])?\{max-width:min\(760px,(calc\()?100vh-240px\)?\)/);
      expect(b).toMatch(/\.moves(\[[^\]]*\])?\{max-height:calc\(100vh-260px\)/);
    });

    it('d5-rk-analysis-detail-laptop-leerraum: ab 1200 px füllt die Zugliste den Rest der Zeile, Ultrawide bleibt bei 640 px', () => {
      expect(block('@media(min-width:1200px)')).toMatch(/\.moves-col(\[[^\]]*\])?\{flex:11420px;max-width:none;?\}/);
      expect(block('@media(min-width:2400px)')).toMatch(/\.moves-col(\[[^\]]*\])?\{max-width:640px;?\}/);
    });

    it('d5-rk-analysis-detail-laptop-leerraum: bei 1366 px endet die Zugliste höchstens 24 px vor dem Seitenrand', () => {
      // Rohtext (mit Leerzeichen): Grundregeln + Inhalt des 1200-px-Blocks, ohne die übrigen Media-Blöcke.
      const raw = (((GameAnalysisDetailComponent as unknown as { ɵcmp: { styles?: string[] } }).ɵcmp.styles) ?? []).join('\n')
        .replace(/\[_ngcontent-%COMP%\]/g, '').replace(/\[_nghost-%COMP%\]/g, '');
      const media: string[] = [];
      for (let i = raw.indexOf('@media'); i >= 0; i = raw.indexOf('@media', i + 1)) {
        let depth = 0;
        for (let j = raw.indexOf('{', i); j < raw.length; j++) {
          if (raw[j] === '{') depth++;
          if (raw[j] === '}' && --depth === 0) { media.push(raw.slice(i, j + 1)); break; }
        }
      }
      const wide = media.find(m => /^@media \(min-width: 1200px\)/.test(m))!;
      const base = media.reduce((acc, m) => acc.replace(m, ''), raw);
      const style = document.createElement('style');
      style.textContent = base + wide.slice(wide.indexOf('{') + 1, -1);
      const host = document.createElement('div');
      host.style.width = '1366px';
      host.innerHTML = '<div class="gad-container" style="max-width:1240px"><div class="body">'
        + '<div class="board-col" style="max-width:528px;flex-basis:528px;height:100px"></div>'
        + '<div class="moves-col" style="height:100px"></div></div></div>';
      document.head.appendChild(style);
      document.body.appendChild(host);
      const box = (host.querySelector('.gad-container') as HTMLElement).getBoundingClientRect();
      const col = (host.querySelector('.moves-col') as HTMLElement).getBoundingClientRect();
      // Rechter Rand des Inhalts = Container minus 12 px Polster.
      expect(box.right - 12 - col.right).toBeLessThanOrEqual(24);
      expect(col.top).toBeLessThan((host.querySelector('.board-col') as HTMLElement).getBoundingClientRect().bottom);
      host.remove(); style.remove();
    });

    it('d5-rk-analyse-zugliste-karte-schmaler-als-brett: einspaltig sind Brett und Zugliste gleich breit', () => {
      expect(block('@media(max-width:768.98px)')).toMatch(/\.board-col(\[[^\]]*\])?,\.moves-col(\[[^\]]*\])?\{flex-basis:100%;max-width:520px;?\}/);
    });
  });

  it('setzt .more nur, solange unter dem sichtbaren Rand noch Züge liegen', () => {
    const fixture = load();
    fixture.detectChanges();
    const c = fixture.componentInstance;
    const box = (fixture.nativeElement as HTMLElement).querySelector('.moves') as HTMLElement;
    box.style.maxHeight = '20px';
    box.style.overflowY = 'auto';
    c.updateMovesMore();
    fixture.detectChanges();
    expect(box.classList).toContain('more');
    box.scrollTop = box.scrollHeight;
    c.updateMovesMore();
    fixture.detectChanges();
    expect(box.classList).not.toContain('more');
  });
});
