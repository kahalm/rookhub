import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideRouter } from '@angular/router';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { TranslateService, provideTranslateService } from '@ngx-translate/core';
import { SharedReconstructionComponent, buildRows, toTable } from './shared-reconstruction.component';
import { inFrame } from '../../testing/phone-frame';
import { PartKind, SharedReconstruction, SharedReconstructionPart } from './reconstruct.service';

const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
/** Stellung nach 1.e4 e5 2.Nf3 Nc6 3.Bb5. */
const MIDDLE = 'r1bqkbnr/pppp1ppp/2n5/1B2p3/4P3/5N2/PPPP1PPP/RNBQK2R b KQkq - 3 3';

function part(over: Partial<SharedReconstructionPart>): SharedReconstructionPart {
  return {
    kind: PartKind.Moves, moves: 'e4 e5', fen: null, continuesPrevious: false, certain: true,
    blackToMove: false, note: null, startFen: START, endFen: START, plyCount: 2, startPly: 0, ...over,
  };
}

/**
 * Die Zeilen der geteilten Partie. Geprüft wird das, was den Betrachter betrifft: die Züge stehen
 * mit der richtigen Nummer da, die LÜCKEN stehen sichtbar dazwischen, und ein Bruchstück ohne
 * bekannte Vorstellung fängt trotzdem auf dem richtigen Brett an.
 */
describe('buildRows', () => {
  it('nummeriert die Züge, solange die Kette ab der Grundstellung durchgeht', () => {
    const rows = buildRows([part({ moves: 'e4 e5 Nf3', startPly: 0 })]);

    expect(rows.map(r => r.san)).toEqual(['e4', 'e5', 'Nf3']);
    expect(rows.map(r => r.moveNo)).toEqual([1, 1, 2]);
    expect(rows.map(r => r.black)).toEqual([false, true, false]);
    expect(rows[0].fen).toContain(' b ');              // nach 1.e4 ist Schwarz am Zug
  });

  it('setzt zwischen zwei Teile ohne Anschluss eine Lücke', () => {
    const rows = buildRows([
      part({ moves: 'e4 e5', startPly: 0 }),
      part({ kind: PartKind.Position, fen: MIDDLE, moves: null, startPly: null, endFen: MIDDLE }),
    ]);

    expect(rows.map(r => r.type)).toEqual(['move', 'move', 'gap', 'position']);
    expect(rows[3].fen).toBe(MIDDLE);
  });

  it('lässt die Lücke weg, wo ein Teil ausdrücklich anschließt', () => {
    const rows = buildRows([
      part({ moves: 'e4 e5', startPly: 0 }),
      part({ moves: 'Nf3', continuesPrevious: true, startPly: 2, startFen: START }),
    ]);

    expect(rows.every(r => r.type === 'move')).toBeTrue();
  });

  it('beginnt ein Bruchstück ohne Anker bei der Seite, die es nennt — ohne Zugnummern', () => {
    const rows = buildRows([part({ moves: 'Rxf7 Kxf7', startFen: null, startPly: null, blackToMove: true })]);

    expect(rows.map(r => r.moveNo)).toEqual([null, null]);
    expect(rows[0].black).toBeTrue();
  });

  it('behält einen unmöglichen Zug in der Liste, aber ohne Stellung dahinter', () => {
    const rows = buildRows([part({ moves: 'e4 Qh9 e5', startPly: 0 })]);

    expect(rows.map(r => r.san)).toEqual(['e4', 'Qh9', 'e5']);
    expect(rows[0].fen).toBeDefined();
    expect(rows[1].fen).toBeUndefined();
    expect(rows[2].fen).toBeUndefined();
  });

  it('reicht die Unsicherheit eines Teils an seine Zeilen durch', () => {
    const rows = buildRows([part({ moves: 'e4 e5', certain: false, note: 'aus der Erinnerung' })]);

    expect(rows.every(r => !r.certain)).toBeTrue();
    expect(rows[0].note).toBe('aus der Erinnerung');
    expect(rows[1].note).toBeNull();                   // die Notiz steht nur an der ersten Zeile
  });
});

describe('toTable', () => {
  it('Bruchstück ab Schwarz beginnt mit leerer weißer Spalte; ohne Zugnummern bleiben Teile getrennt', () => {
    const table = toTable(buildRows([
      part({ moves: 'e4', startPly: 0, note: 'sicher' }),
      part({ moves: 'e5 Nf3', startPly: 1, continuesPrevious: true, startFen: 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1', note: 'geraten' }),
      part({ moves: 'Rxf7 Kxf7', startFen: null, startPly: null, blackToMove: true }),
    ]));
    expect(table.map(t => t.row?.type ?? [t.moveNo, t.white?.san, t.black?.san])).toEqual([
      [1, 'e4', 'e5'], [2, 'Nf3', undefined], 'gap', [null, undefined, 'Rxf7'], [null, 'Kxf7', undefined]]);
    expect(table[0].notes).toEqual(['sicher', 'geraten']);
  });
});

describe('SharedReconstructionComponent', () => {
  const shared = (parts: SharedReconstructionPart[]): SharedReconstruction => ({
    title: 'Runde 3', white: 'Ich', black: 'Der andere', event: null, playedOn: null, result: '1-0',
    note: null, knownPlies: 2, gaps: 1, prefixSan: 'e4 e5', updatedAt: '2026-09-20T10:00:00Z', parts,
  });

  async function setup() {
    await TestBed.configureTestingModule({
      imports: [SharedReconstructionComponent],
      providers: [
        provideHttpClient(), provideHttpClientTesting(), provideRouter([]),
        provideNoopAnimations(), provideTranslateService({ fallbackLang: 'en' }),
      ],
    }).compileComponents();
    return { fixture: TestBed.createComponent(SharedReconstructionComponent), http: TestBed.inject(HttpTestingController) };
  }

  it('holt die Partie über das Token und blättert durch ihre Stellungen', async () => {
    const { fixture, http } = await setup();
    fixture.detectChanges();
    http.expectOne(req => req.url.startsWith('/api/reconstructions/shared/')).flush(shared([
      part({ moves: 'e4 e5', startPly: 0 }),
      part({ kind: PartKind.Position, fen: MIDDLE, moves: null, startPly: null, endFen: MIDDLE }),
    ]));
    fixture.detectChanges();

    const c = fixture.componentInstance;
    // Die Lücke steht in der Liste, ist aber nichts zum Anspringen — sie hat keine Stellung.
    expect(c.rows.length).toBe(4);
    expect(c.steps.length).toBe(3);
    expect(c.boardFen()).toContain(' b ');             // nach 1.e4
    // d15-rk-rekonstruktion-zaehler-halbzuege: hier zählen auch erinnerte Stellungen, also „Schritt“ statt „Halbzug“.
    expect((fixture.nativeElement as HTMLElement).querySelector('.ply-count')!.textContent).toBe('reconstruct.shared.stepPosition');

    c.go('end');
    expect(c.boardFen()).toBe(MIDDLE);
    c.go(-1);
    expect(c.boardFen()).not.toBe(MIDDLE);
    c.go('start');
    expect(c.stepIndex).toBe(0);

    const tap = (side: string) => (fixture.nativeElement as HTMLElement).querySelector<HTMLElement>('.board-wrap .board-tap-' + side)!.click();
    tap('next');
    expect(c.stepIndex).toBe(1);
    tap('prev');
    tap('prev');
    expect(c.stepIndex).toBe(0);
  });

  it('d15: einspaltig läuft die Zugliste mit der Seite statt im Rollkasten', async () => {
    const { fixture, http } = await setup();
    fixture.detectChanges();
    const moves = Array.from({ length: 80 }, (_, i) => i % 2 ? 'Ng1 Ng8' : 'Nf3 Nf6').join(' ');
    http.expectOne(req => req.url.startsWith('/api/reconstructions/shared/')).flush(shared([part({ moves, startPly: 0 })]));
    fixture.detectChanges();
    for (const width of [390, 820]) {
      inFrame(fixture.nativeElement, width, root => {
        const box = root.querySelector('.moves-section')!;
        expect(box.clientHeight).withContext(`${width}`).toBeGreaterThan(300);
        expect(box.scrollWidth).withContext(`${width}`).toBeLessThanOrEqual(box.clientWidth + 1);
        expect(box.scrollHeight).withContext(`${width}`).toBeLessThanOrEqual(box.clientHeight + 1);
      }, 600);
    }
  });

  // z2-rk-shared-recon-blaettern: die Brettgröße rechnet Kopf UND Blätter-Leiste ab (330 px), sonst lag die Leiste am
  // Laptop (768 px hoch) unter der Falz.
  it('rechnet für die Brettgröße Kopf und Blätter-Leiste ab', async () => {
    const { fixture } = await setup();
    fixture.detectChanges();
    const page = (fixture.nativeElement as HTMLElement).querySelector<HTMLElement>('.shared-page')!;
    const size = getComputedStyle(page).getPropertyValue('--board-size').replace(/\s+/g, ' ');
    expect(size).toContain('100svh - 330px');
  });

  it('zeigt die Züge in den Figurenbuchstaben der Oberfläche und „1 Lücke" in der Einzahl', async () => {
    const { fixture, http } = await setup();
    const translate = TestBed.inject(TranslateService);
    translate.setTranslation('de', { reconstruct: { gaps: '{{count}} Lücken', gapsOne: '{{count}} Lücke' } });
    translate.use('de');
    fixture.detectChanges();
    http.expectOne(req => req.url.startsWith('/api/reconstructions/shared/')).flush(shared([
      part({ moves: 'e4 e5 Nf3 Nc6 Bb5', startPly: 0 }),
      part({ kind: PartKind.Position, fen: MIDDLE, moves: null, startPly: null, endFen: MIDDLE }),
    ]));
    fixture.detectChanges();

    const el = fixture.nativeElement as HTMLElement;
    const lines = Array.from(el.querySelectorAll('.move-row'), r => Array.from(r.children, c => c.textContent!.trim()));
    expect(lines).withContext('eine Zeile je Vollzug, Nummer einmal').toEqual([['1.', 'e4', 'e5'], ['2.', 'Sf3', 'Sc6'], ['3.', 'Lb5']]);
    (el.querySelectorAll('.move')[3] as HTMLElement).click();
    fixture.detectChanges();
    expect(fixture.componentInstance.stepIndex).withContext('Klick auf Schwarz zeigt dessen Stellung').toBe(3);
    expect(el.querySelector('.move.current')!.textContent!.trim()).toBe('Sc6');
    expect(el.querySelector('.chip.warn')!.textContent!.trim()).toBe('1 Lücke');
    expect(el.querySelector('.gap-row')).not.toBeNull();
    const intro = el.querySelector('.header p')!;
    expect(intro.textContent).withContext('nur ein Satz, die Tasten im ⓘ').not.toContain('introKeys');
    expect(intro.querySelector('.rh-nowrap.keys-hint app-help-hint')).not.toBeNull();
    document.documentElement.classList.add('eink');
    document.body.appendChild(el);
    try { expect(getComputedStyle(el.querySelector('.chip')!).borderTopWidth).toBe('1px'); }
    finally { el.remove(); document.documentElement.classList.remove('eink'); }
  });

  it('sagt es, wenn hinter dem Link nichts (mehr) steht', async () => {
    const { fixture, http } = await setup();
    fixture.detectChanges();
    http.expectOne(req => req.url.startsWith('/api/reconstructions/shared/'))
      .flush(null, { status: 404, statusText: 'Not Found' });
    fixture.detectChanges();

    expect(fixture.componentInstance.game).toBeNull();
    expect(fixture.componentInstance.loading).toBeFalse();
  });

  it('Pfeiltasten in einem Eingabefeld oder offenen Menue blaettern nicht', async () => {
    const { fixture, http } = await setup();
    fixture.detectChanges();
    http.expectOne(req => req.url.startsWith('/api/reconstructions/shared/')).flush(shared([
      part({ moves: 'e4 e5', startPly: 0 }),
    ]));
    fixture.detectChanges();
    const c = fixture.componentInstance;
    const start = c.stepIndex;
    const press = (target: EventTarget) => {
      const e = new KeyboardEvent('keydown', { key: 'ArrowRight', cancelable: true });
      Object.defineProperty(e, 'target', { value: target });
      c.onKeyDown(e);
    };
    const overlay = document.createElement('div');
    overlay.className = 'cdk-overlay-container';
    const item = document.createElement('button');
    overlay.appendChild(item);
    document.body.appendChild(overlay);
    try {
      press(item);
      press(document.createElement('textarea'));
      expect(c.stepIndex).toBe(start);
    } finally {
      overlay.remove();
    }
    press(document.body);
    expect(c.stepIndex).toBe(start + 1);
  });

  // d12-rk-r-invalid-sackgasse: ungültiger Link → geteilter Zustand mit Weg zurück; Netzfehler → Wiederholen.
  it('ungültiger Link zeigt „gibt es nicht“ mit „Zur Startseite“, ohne Wiederholen', async () => {
    const { fixture, http } = await setup();
    fixture.detectChanges();
    http.expectOne(req => req.url.startsWith('/api/reconstructions/shared/')).flush({}, { status: 404, statusText: 'NF' });
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelector('app-share-unavailable a.to-home')?.getAttribute('href')).toBe('/');
    expect(el.querySelector('app-load-error')).toBeNull();
  });

  it('Serverfehler zeigt den Ladefehler mit Wiederholen', async () => {
    const { fixture, http } = await setup();
    fixture.detectChanges();
    http.expectOne(req => req.url.startsWith('/api/reconstructions/shared/')).flush({}, { status: 500, statusText: 'x' });
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelector('app-load-error')).not.toBeNull();
    expect(el.querySelector('app-share-unavailable')).toBeNull();
  });
});

/** UI-Sweep a1: Tablet hochkant stapelt (a1-rk-geteilt-recon-tablet), ab 2400 px Brett bis Fensterhöhe (a1-rk-geteilt-brett-ultrawide). */
describe('SharedReconstructionComponent Layout-Stufen', () => {
  const css = ((SharedReconstructionComponent as any).ɵcmp.styles as string[]).join('\n').replace(/%NS%/g, '').replace(/\s+/g, '')
    .replace(/\[_ngcontent-%COMP%\]/g, '');
  const block = (q: string) => {
    const at = css.indexOf(`@media(${q})`);
    expect(at).withContext(q).toBeGreaterThan(-1);
    return css.slice(at, css.indexOf('@media', at + 6) > -1 ? css.indexOf('@media', at + 6) : undefined);
  };
  it('stapelt Brett über Zugliste schon unter 900 px, das Brett höchstens bis zur Fensterhöhe', () => {
    const tab = block('max-width:899.98px');
    expect(tab).toContain('.body{flex-direction:column;');
    expect(tab).toMatch(/\.board-wrap\{width:min\(100%,max\(360px,(calc\()?100svh-330px\)?\)\);\}/);
    // Rand-/Polster-Regeln fürs Handy bleiben bei 768 px.
    expect(block('max-width:768px')).toContain('.shared-page:has(>.viewer){padding:0;}');
    expect(css).not.toContain('.shared-page{padding:0;}');
  });
  it('d14: Tastaturhinweis eigener Schlüssel, bei grobem Zeiger ausgeblendet', async () => {
    expect(css).toContain('@media(pointer:coarse){.keys-hint{display:none;}}');
    const t = (await (await fetch('/i18n/de.json')).json()).reconstruct;
    expect(t.shared.intro + t.gap.walkHint).not.toContain('←');
    expect(t.shared.introKeys).toContain('← →');
  });
  it('ab 2400 px wächst das Brett bis zur Fensterhöhe (höchstens 1080 px), darunter höchstens 680 px', () => {
    expect(block('min-width:2400px')).toContain('--board-size:clamp(360px,calc(100svh - 330px),1080px)'.replace(/\s/g, ''));
    expect(css.slice(0, css.indexOf('@media'))).toContain('680px)');
  });
});
