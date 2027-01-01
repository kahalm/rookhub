import { TestBed } from '@angular/core/testing';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { MAT_DIALOG_DATA, MatDialogRef } from '@angular/material/dialog';
import { provideTranslateService } from '@ngx-translate/core';
import { ExplorerSettingsDialogComponent, ExplorerSettingsDialogData } from './explorer-settings-dialog.component';
import { ExplorerSettings, ExplorerSources } from './repertoire-explorer.service';
import { RATING_OPEN } from './explorer-rating-range';
import { inFrame } from '../../testing/phone-frame';

const WITH_LOCAL: ExplorerSources = {
  online: true, local: true, localRatings: [1600, 1800, 2000, 2200, 2500], localSpeeds: ['blitz', 'rapid', 'classical', 'correspondence'],
};
const LICHESS: ExplorerSettings = {
  source: 'online', database: 'lichess', ratings: [1800, 2000], speeds: ['blitz', 'rapid'], thresholdPercent: 1,
};

describe('ExplorerSettingsDialogComponent', () => {
  let close: jasmine.Spy;

  function make(data: ExplorerSettingsDialogData) {
    close = jasmine.createSpy('close');
    TestBed.configureTestingModule({
      imports: [ExplorerSettingsDialogComponent],
      providers: [
        provideNoopAnimations(), provideTranslateService({ fallbackLang: 'en' }),
        { provide: MAT_DIALOG_DATA, useValue: data },
        { provide: MatDialogRef, useValue: { close } },
      ],
    });
    const fixture = TestBed.createComponent(ExplorerSettingsDialogComponent);
    fixture.detectChanges();
    return fixture;
  }

  it('zeigt die gespeicherten Stufen als von–bis und speichert den Bereich als Stufen', () => {
    const fixture = make({ settings: LICHESS, sources: null });
    const c = fixture.componentInstance;
    expect(c.from()).toBe(1800);
    expect(c.to()).toBe(2200);

    c.setFrom(1400);
    c.to.set(RATING_OPEN);
    c.setThreshold('2.5');
    c.save();

    expect(close).toHaveBeenCalledWith({
      source: 'online', database: 'lichess', ratings: [1400, 1600, 1800, 2000, 2200, 2500], speeds: ['blitz', 'rapid'],
      thresholdPercent: 2.5,
    });
  });

  it('„bis“ bietet nur Grenzen über „von“ an und rückt nach, wenn „von“ darüber springt', () => {
    const c = make({ settings: LICHESS, sources: null }).componentInstance;
    expect(c.toOptions()).toEqual([2000, 2200, 2500, RATING_OPEN]);
    c.setFrom(2200);
    expect(c.to()).toBe(2500);
    expect(c.result().ratings).toEqual([2200]);
  });

  it('lokale Quelle: nur die Stufen/Tempi mit Partien, Auswahl wird darauf geschnitten', () => {
    const c = make({ settings: { ...LICHESS, ratings: [1000, 1200], speeds: ['bullet'] }, sources: WITH_LOCAL }).componentInstance;
    c.setSource('local');
    expect(c.ratings()).toEqual([1600, 1800, 2000, 2200, 2500]);
    // nichts übrig → die Vorgabe innerhalb der lokalen Grenzen
    expect(c.result().ratings).toEqual([1600, 1800, 2000]);
    expect(c.result().speeds).toEqual(['blitz', 'rapid', 'classical']);
    expect(c.result().source).toBe('local');
  });

  it('ohne Tempo lässt sich Lichess nicht speichern — der Grund steht in der Knopfleiste', () => {
    const fixture = make({ settings: LICHESS, sources: null });
    const c = fixture.componentInstance;
    c.setSpeeds([]);
    fixture.detectChanges();
    const el: HTMLElement = fixture.nativeElement;
    expect(c.canSave()).toBeFalse();
    expect(el.querySelector('mat-dialog-actions > .why')!.textContent).toContain('repertoire.holes.settings.noSpeed');
    expect((el.querySelector('button.save') as HTMLButtonElement).disabled).toBeTrue();
    c.save();
    expect(close).not.toHaveBeenCalled();
  });

  it('Meisterpartien: kein Elo/Tempo, stattdessen der Hinweis auf die feste Grenze; Satz zur Geltung immer da', () => {
    const fixture = make({ settings: { ...LICHESS, database: 'masters' }, sources: WITH_LOCAL });
    const el: HTMLElement = fixture.nativeElement;
    expect(el.querySelector('.elo')).toBeNull();
    expect(el.querySelector('mat-chip-listbox')).toBeNull();
    expect(el.querySelector('.hint.masters')!.textContent).toContain('repertoire.holes.settings.mastersHint');
    expect(el.querySelector('.hint.scope')!.textContent).toContain('repertoire.holes.settings.scope');
    // Quelle nur mit lokalem Explorer
    expect(el.querySelector('mat-button-toggle-group.source')).not.toBeNull();

    fixture.componentInstance.database.set('lichess');
    fixture.detectChanges();
    expect(el.querySelectorAll('.elo mat-form-field').length).toBe(2);
    expect(el.querySelectorAll('mat-chip-option').length).toBe(6);
  });

  it('das ? zur lokalen Quelle hängt an der Beschriftung „Quelle“, nicht als eigenes Element der Zeile', () => {
    const fixture = make({ settings: { ...LICHESS, source: 'local' }, sources: WITH_LOCAL });
    const row = (fixture.nativeElement as HTMLElement).querySelector('.row:has(.source)')!;
    const hint = row.querySelector('app-help-hint')!;
    expect(hint.closest('.row-label')).not.toBeNull();
    expect(getComputedStyle(row.querySelector('.row-label')!).whiteSpace).toContain('nowrap');
    expect(row.querySelector(':scope > app-help-hint')).toBeNull();

    fixture.componentInstance.setSource('online');
    fixture.detectChanges();
    expect(row.querySelector('app-help-hint')).toBeNull();
  });

  it('d16: am Handy stehen beide Umschalter unter ihrer Beschriftung, an derselben Kante', () => {
    const el: HTMLElement = make({ settings: LICHESS, sources: WITH_LOCAL }).nativeElement;
    inFrame(el, 390, root => {
      root.style.display = 'block';
      const rows = Array.from(root.querySelectorAll('.row:has(mat-button-toggle-group)'));
      expect(rows.length).toBe(2);
      const box = (r: Element, sel: string) => r.querySelector(sel)!.getBoundingClientRect();
      for (const r of rows) expect(box(r, 'mat-button-toggle-group').top).toBeGreaterThanOrEqual(box(r, '.row-label').bottom);
      const [a, b] = rows.map(r => box(r, 'mat-button-toggle-group').left);
      expect(Math.abs(a - b)).toBeLessThanOrEqual(1);
    });
  });

  it('ohne lokalen Explorer keine Quellenwahl', () => {
    const el: HTMLElement = make({ settings: LICHESS, sources: null }).nativeElement;
    expect(el.querySelector('mat-button-toggle-group.source')).toBeNull();
  });
});
