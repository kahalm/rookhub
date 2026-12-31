import { TestBed } from '@angular/core/testing';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideHttpClient } from '@angular/common/http';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { TranslateService, provideTranslateService } from '@ngx-translate/core';
import { MatDialogRef } from '@angular/material/dialog';
import { AnalysisHistoryDialogComponent } from './analysis-history-dialog.component';

const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
const entry = (id: number, extra: object = {}) => ({
  id, startFen: START, moves: ['e2e4', 'e7e5'], ply: 2, title: null, preview: '1.e4 e5', moveCount: 2, nodeCount: 2,
  starCount: 0, tree: null, current: 1, createdAt: '2026-09-29T18:00:00Z', updatedAt: '2026-09-29T18:05:00Z', ...extra,
});

describe('AnalysisHistoryDialogComponent', () => {
  function make() {
    const ref = jasmine.createSpyObj<MatDialogRef<AnalysisHistoryDialogComponent>>('MatDialogRef', ['close']);
    TestBed.configureTestingModule({
      imports: [AnalysisHistoryDialogComponent],
      providers: [provideHttpClient(), provideHttpClientTesting(), provideNoopAnimations(),
        provideTranslateService({ fallbackLang: 'en' }), { provide: MatDialogRef, useValue: ref }],
    });
    const fixture = TestBed.createComponent(AnalysisHistoryDialogComponent);
    fixture.detectChanges();
    return { fixture, c: fixture.componentInstance, http: TestBed.inject(HttpTestingController), ref };
  }

  it('lists the entries with title or origin, preview, star count and moves in variations; a click chooses one', () => {
    const { fixture, c, http, ref } = make();
    http.expectOne('/api/analysis-history').flush([
      entry(1, { title: 'Carlsen – Nakamura', starCount: 2, nodeCount: 5 }),
      entry(2, { startFen: '8/8/8/8/8/8/k7/K7 w - - 0 1', moves: [], preview: '', moveCount: 0 }),
    ]);
    fixture.detectChanges();
    const text = fixture.nativeElement.textContent as string;
    expect(text).toContain('Carlsen – Nakamura');
    expect(text).toContain('★ 2');
    expect(text).toContain('1.e4 e5');
    expect(text).toContain('analysis.history.fromPosition');
    expect(text).toContain('analysis.history.variationMoves');
    (fixture.nativeElement.querySelector('.pick') as HTMLButtonElement).click();
    expect(ref.close).toHaveBeenCalledWith(jasmine.objectContaining({ id: 1 }));
    expect(c.fromStart(entry(1) as any)).toBeTrue();
  });

  it('Zeitpunkt, Halbzüge und Variantenzüge stehen als eigene Angaben in der letzten Zeile, nicht im Kopf', () => {
    const { fixture, http } = make();
    http.expectOne('/api/analysis-history').flush([entry(1, { nodeCount: 5 })]);
    fixture.detectChanges();
    const pick = fixture.nativeElement.querySelector('.pick') as HTMLElement;
    expect(pick.querySelector('.head')!.children.length).toBe(1);
    const meta = Array.from(pick.querySelectorAll('.rh-dots > span')).map(s => s.textContent!.trim());
    expect(meta.length).toBe(3);
    expect(meta[0]).toContain('9/29/26');
    expect(meta.slice(1)).toEqual(['analysis.history.moves', 'analysis.history.variationMoves']);
    expect(pick.lastElementChild!.classList).toContain('rh-dots');
  });

  // UI-Sweep 2026-11-10 (d10-rk-sanpipe-dialoge-ebook-zugliste): die Vorschau-Zugfolge läuft durch die SanPipe.
  it('shows the preview in the piece letters of the UI language (de: Sf3, Lb5)', () => {
    const { fixture, http } = make();
    TestBed.inject(TranslateService).use('de');
    http.expectOne('/api/analysis-history').flush([entry(1, { preview: '1.e4 e5 2.Nf3 Nc6 3.Bb5' })]);
    fixture.detectChanges();
    const preview = (fixture.nativeElement.querySelector('.preview') as HTMLElement).textContent!;
    expect(preview).toContain('2.Sf3 Sc6 3.Lb5');
    expect(preview).not.toContain('Nf3');
  });

  it('deletes an entry', () => {
    const { fixture, c, http } = make();
    http.expectOne('/api/analysis-history').flush([entry(1), entry(2)]);
    c.remove(c.entries()[0]);
    const del = http.expectOne('/api/analysis-history/1');
    expect(del.request.method).toBe('DELETE');
    del.flush(null);
    fixture.detectChanges();
    expect(c.entries().map(e => e.id)).toEqual([2]);
  });

  // d7-rk-letzte-analysen-leertext-kontrast: Leersatz in voller Textfarbe statt Prozent von currentColor.
  // d8-rk-verlauf-leerzustand-luftig: ohne das Seitenpolster der globalen .empty-state, linksbündig direkt unter dem Titel.
  it('Leersatz in on-surface, ohne Seitenpolster, linksbündig', () => {
    const { fixture, http } = make();
    http.expectOne('/api/analysis-history').flush([]);
    fixture.detectChanges();
    document.body.appendChild(fixture.nativeElement);
    const p = fixture.nativeElement.querySelector('.empty-state') as HTMLElement;
    const probe = document.createElement('span');
    probe.style.color = 'var(--mat-sys-on-surface)';
    document.body.appendChild(probe);
    expect(getComputedStyle(p).color).toBe(getComputedStyle(probe).color);
    const cs = getComputedStyle(p);
    expect(cs.marginTop).toBe('0px');
    expect(cs.marginBottom).toBe('0px');
    expect(cs.paddingTop).toBe('8px');
    expect(cs.paddingBottom).toBe('4px');
    expect(cs.paddingLeft).toBe('0px');
    expect(cs.textAlign).toBe('left');
    probe.remove();
    fixture.nativeElement.remove();
  });
});

// d7-rk-verlauf-leertext-angemeldet: den Verlauf sehen nur Angemeldete — kein „sobald du angemeldet …“.
describe('analysis.history.empty ohne Anmelde-Einschub', () => {
  for (const [lang, word] of [['de', 'angemeldet'], ['en', 'logged in'], ['hr', 'prijavljen'], ['hu', 'bejelentkezve']]) {
    it(lang, async () => {
      const d = await (await fetch(`/i18n/${lang}.json`).then(r => r.ok ? r : fetch(`/base/i18n/${lang}.json`))).json();
      expect(d.analysis.history.empty).not.toContain(word);
    });
  }
});
