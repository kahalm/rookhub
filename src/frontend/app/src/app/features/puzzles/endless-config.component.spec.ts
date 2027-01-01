import { TestBed } from '@angular/core/testing';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { provideTranslateService } from '@ngx-translate/core';
import { EndlessConfigComponent } from './endless-config.component';
import { EndlessConfig } from './endless-storage.service';
import { EndlessFasttrackState } from './endless-fasttrack-state';
import { ThemePreset } from './puzzle-theme-presets';
import { coarseRuleFor } from '../../testing/coarse-pointer-rules';

/** Start-Bildschirm des Endlos-Modus (Zerlegung Z19); die Themen-Fälle stammen aus endless-puzzle.component.spec.ts. */
describe('EndlessConfigComponent', () => {
  function create(config: Partial<EndlessConfig> = {}, render = false) {
    TestBed.configureTestingModule({
      imports: [EndlessConfigComponent],
      providers: [provideNoopAnimations(), provideTranslateService({ fallbackLang: 'en' })],
    });
    const fixture = TestBed.createComponent(EndlessConfigComponent);
    const cfg: EndlessConfig = { startElo: 700, themes: '', stockfishDepth: 16, ...config };
    const fasttrack = new EndlessFasttrackState();
    fasttrack.compute(cfg, []);
    fixture.componentRef.setInput('config', cfg);
    fixture.componentRef.setInput('themes', cfg.themes);
    fixture.componentRef.setInput('fasttrack', fasttrack);
    fixture.componentRef.setInput('allThemes', ['advancedPawn', 'backRankMate', 'endgame', 'fork', 'pin']);
    if (render) fixture.detectChanges();
    const c = fixture.componentInstance as any;
    let saves = 0;
    c.configSave.subscribe(() => saves++);
    return { fixture, c, cfg, fasttrack, saves: () => saves, el: fixture.nativeElement as HTMLElement };
  }

  describe('Themen-Multiselect', () => {
    it('selectedThemes liest die leerzeichengetrennten Themen aus der Config', () => {
      const { c } = create({ themes: 'fork pin' });
      expect(c.selectedThemes).toEqual(['fork', 'pin']);
    });

    it('addThemeValue hängt ein Thema an und schreibt es als String zurück (keine Duplikate)', () => {
      const { c, cfg, saves } = create({ themes: 'fork' });
      c.addThemeValue('pin');
      expect(cfg.themes).toBe('fork pin');
      c.addThemeValue('pin');   // Duplikat ignoriert
      expect(cfg.themes).toBe('fork pin');
      expect(saves()).toBe(1);  // gespeichert wird nur die echte Änderung
    });

    it('removeTheme entfernt das Thema aus dem String', () => {
      const { c, cfg } = create({ themes: 'fork pin endgame' });
      c.removeTheme('pin');
      expect(cfg.themes).toBe('fork endgame');
    });

    it('filteredThemes blendet bereits gewählte aus und filtert nach dem Suchtext', () => {
      const { c } = create({ themes: 'fork' });   // fork ist gewählt → raus aus Vorschlägen
      c.themeInput = 'ba';                        // Suchtext
      expect(c.filteredThemes).toEqual(['backRankMate']);
    });

    it('onThemeInputTokenEnd übernimmt frei getippte Themen und leert das Eingabefeld', () => {
      const { c, cfg } = create();
      const clear = jasmine.createSpy('clear');
      c.onThemeInputTokenEnd({ value: 'zwischenzug', chipInput: { clear } });
      expect(cfg.themes).toBe('zwischenzug');
      expect(clear).toHaveBeenCalled();
      expect(c.themeInput).toBe('');
    });

    it('applyThemePreset setzt das Bündel und deaktiviert „schwächste Themen"', () => {
      const { c, cfg } = create({ worstTags: true });
      const preset = c.themePresets.find((p: ThemePreset) => p.labelKey === 'endless.themePreset.basicTactics')!;
      c.applyThemePreset(preset);
      expect(cfg.worstTags).toBe(false);
      expect(c.selectedThemes).toEqual(preset.themes);
      expect(c.isThemePresetActive(preset)).toBe(true);
    });

    it('isThemePresetActive ist false, sobald die Themen abweichen oder worstTags aktiv ist', () => {
      const { c, cfg } = create();
      const preset = c.themePresets[0];
      c.applyThemePreset(preset);
      expect(c.isThemePresetActive(preset)).toBe(true);
      c.addThemeValue('fork');               // Auswahl weicht ab
      expect(c.isThemePresetActive(preset)).toBe(false);
      c.applyThemePreset(preset);
      cfg.worstTags = true;
      expect(c.isThemePresetActive(preset)).toBe(false);
    });

    it('ein aktiver Preset wird beim zweiten Klick abgewählt; „schwächste Themen“ aus und Klick = Preset setzen', () => {
      const { c, cfg } = create();
      const preset = c.themePresets[0];
      c.applyThemePreset(preset);
      c.applyThemePreset(preset);
      expect(cfg.themes).toBe('');
      cfg.themes = preset.themes.join(' '); cfg.worstTags = true;
      c.applyThemePreset(preset);            // worstTags wird ZUERST abgeschaltet → Preset gilt als aktiv → abwählen
      expect(cfg.worstTags).toBe(false);
      expect(cfg.themes).toBe('');
    });
  });

  it('chainPreview: Marken sortiert, dedupliziert und auf den 30er-Block geklemmt', () => {
    const { fixture, c } = create({ startElo: 700 });
    fixture.componentRef.setInput('isFirstRun', true);   // erster Lauf → Anker 15/30
    const first = c.chainPreview;
    expect(first.map((p: any) => p.puzzle)).toEqual([1, 16, 30]);   // vorher: 1, 16, 31, 30
    // Puzzle-Nummern streng aufsteigend, letzte = Blockende
    expect(first[first.length - 1].puzzle).toBe(30);
    for (let i = 1; i < first.length; i++) expect(first[i].puzzle).toBeGreaterThan(first[i - 1].puzzle);
  });

  it('OnPush: asynchron nachgeladene Themen („schwächste Themen“) erscheinen über den themes-Input', () => {
    const { fixture, cfg, el } = create({}, true);
    expect(el.querySelectorAll('mat-chip-row').length).toBe(0);
    cfg.themes = 'fork pin';                         // so setzt der Container die geladenen Themen
    fixture.componentRef.setInput('themes', cfg.themes);
    fixture.detectChanges();
    expect(el.querySelectorAll('mat-chip-row').length).toBe(2);
  });

  it('Knöpfe melden sich als Outputs (Start, Hilfe, Einstellungen, Feineinstellungen)', () => {
    const { fixture, c, el } = create({}, true);
    const got: string[] = [];
    c.start.subscribe(() => got.push('start'));
    c.help.subscribe(() => got.push('help'));
    c.settings.subscribe(() => got.push('settings'));
    c.showAdvanced.subscribe((v: boolean) => got.push('adv:' + v));
    (el.querySelector('.start-btn-top') as HTMLButtonElement).click();
    (el.querySelector('.help-btn') as HTMLButtonElement).click();
    (el.querySelector('.settings-gear') as HTMLButtonElement).click();
    (el.querySelector('.adv-toggle') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(got).toEqual(['start', 'help', 'settings', 'adv:true']);
    expect(el.querySelector('.adv-fields')).not.toBeNull();
  });

  describe('Auf Zeit (1.049.0)', () => {
    it('Schalter aus: keine Zeitwahl, Start-Rating = klassische Start-Elo', () => {
      const { el } = create({ timed: false, timeLimitSeconds: 180, timedStartElo: 600 }, true);
      expect(el.querySelector('.timed-choice')).toBeNull();
      expect(el.querySelector('.timed-rules')).toBeNull();
    });

    it('Schalter an: Vorschläge 3/5 min + „Eigene Zeit“, Bestwert zur gewählten Zeit', () => {
      const { fixture, el } = create({ timed: true, timeLimitSeconds: 300, timedStartElo: 600, timeIncrementSeconds: 0 });
      fixture.componentRef.setInput('timedBests', [
        { timeLimitSeconds: 180, bestSolved: 12, bestMaxRating: 1300, runs: 2 },
        { timeLimitSeconds: 300, bestSolved: 25, bestMaxRating: 1600, runs: 1 },
      ]);
      fixture.detectChanges();
      const toggles = Array.from(el.querySelectorAll('.timed-choice .mat-button-toggle'));
      expect(toggles.length).toBe(3);
      expect(el.querySelector('.timed-best')!.textContent).toContain('endless.timed.best');
      expect((fixture.componentInstance as any).currentTimedBest.bestSolved).toBe(25);
      expect(el.querySelector('.timed-minutes')).toBeNull();   // Vorschlag gewählt → kein Freifeld
    });

    it('setTimed / onTimeChoice schreiben in die Config und speichern', () => {
      const { c, cfg, saves } = create({ timed: false, timeLimitSeconds: 180 });
      c.setTimed(true);
      expect(cfg.timed).toBeTrue();
      c.onTimeChoice('300');
      expect(cfg.timeLimitSeconds).toBe(300);
      expect(c.timeChoice).toBe('300');
      c.onTimeChoice('custom');
      expect(c.timeChoice).toBe('custom');
      expect(saves()).toBe(2);
    });

    it('freie Zeit in ganzen Minuten, auf 1–30 min geklemmt', () => {
      const { c, cfg } = create({ timed: true, timeLimitSeconds: 180 });
      c.customMinutes = 7;
      expect(cfg.timeLimitSeconds).toBe(420);
      expect(c.timeChoice).toBe('custom');
      c.customMinutes = 90;
      expect(cfg.timeLimitSeconds).toBe(1800);
      c.customMinutes = 0;      // ungültig → unverändert
      expect(cfg.timeLimitSeconds).toBe(1800);
    });

    it('Vorschau der linearen Kette ab der Start-Elo auf Zeit', () => {
      const { c } = create({ timed: true, timedStartElo: 800 });
      expect(c.timedPreview).toEqual([
        { puzzle: 1, rating: 800 }, { puzzle: 10, rating: 1160 }, { puzzle: 20, rating: 1560 }, { puzzle: 30, rating: 1960 },
      ]);
    });

    it('Gutschrift-Auswahl nur bei „Auf Zeit“', () => {
      const off = create({ timed: false, timeLimitSeconds: 180 }, true);
      expect(off.el.querySelector('.timed-increment')).toBeNull();
    });

    it('Gutschrift je gelöstem Puzzle: Vorschläge Aus/+2/+5/+10 s + „Eigene“, Vorgabe 5 s', () => {
      const { c, el, cfg, saves } = create({ timed: true, timeLimitSeconds: 180 }, true);
      const toggles = Array.from(el.querySelectorAll('.timed-increment .mat-button-toggle'));
      expect(toggles.length).toBe(5);
      expect(c.increment).toBe(5);              // Feld fehlt in der Konfiguration → Vorgabe
      expect(c.incrementChoice).toBe('5');
      expect(el.querySelector('.timed-rules')!.textContent).toContain('endless.timed.incrementHint');
      c.onIncrementChoice('10');
      expect(cfg.timeIncrementSeconds).toBe(10);
      c.onIncrementChoice('0');
      expect(cfg.timeIncrementSeconds).toBe(0);
      c.onIncrementChoice('custom');
      expect(c.incrementChoice).toBe('custom');
      c.customIncrement = 7;
      expect(cfg.timeIncrementSeconds).toBe(7);
      c.customIncrement = 500;                  // auf 0–60 s geklemmt
      expect(cfg.timeIncrementSeconds).toBe(60);
      c.customIncrement = -3;
      expect(cfg.timeIncrementSeconds).toBe(0);
      expect(saves()).toBe(5);
    });

    it('Bestwert gilt je (Zeit, Gutschrift)', () => {
      const { fixture, c } = create({ timed: true, timeLimitSeconds: 180, timeIncrementSeconds: 5 });
      fixture.componentRef.setInput('timedBests', [
        { timeLimitSeconds: 180, bestSolved: 12, bestMaxRating: 1300, runs: 2 },
        { timeLimitSeconds: 180, timeIncrementSeconds: 5, bestSolved: 30, bestMaxRating: 1700, runs: 1 },
      ]);
      expect(c.currentTimedBest.bestSolved).toBe(30);
      c.onIncrementChoice('0');
      expect(c.currentTimedBest.bestSolved).toBe(12);   // Altbestand ohne Feld = 0 s
      c.onIncrementChoice('2');
      expect(c.currentTimedBest).toBeNull();
    });

    it('offener Lauf auf Zeit mit Gutschrift: Restzeit zählt +N s je gelöstem Puzzle', () => {
      const { c } = create();
      expect(c.resumeTimeLeft({ level: 4, solved: 3, lives: 2, maxRatingReached: 900, timeLimitSeconds: 180, sessionSeconds: 65,
        timeIncrementSeconds: 5 })).toBe('2:10');
    });

    it('offener Lauf auf Zeit nennt die Restzeit', () => {
      const { c } = create();
      expect(c.resumeTimeLeft({ level: 1, solved: 1, lives: 2, maxRatingReached: 900, timeLimitSeconds: 180, sessionSeconds: 65 })).toBe('1:55');
      expect(c.resumeTimeLeft({ level: 1, solved: 1, lives: 2, maxRatingReached: 900 })).toBeNull();
    });
  });

  describe('Design-Check d12', () => {
    it('unbeendeter Lauf: Angaben als .rh-dots-Teile statt eines Satzes mit festen „·“', () => {
      const { fixture, el } = create();
      fixture.componentRef.setInput('activeGameState', { level: 0, solved: 3, lives: 3, maxRatingReached: 700 });
      fixture.detectChanges();
      const parts = el.querySelector('.resume-info .rh-dots.resume-parts') as HTMLElement;
      expect(parts).not.toBeNull();
      expect(parts.children.length).toBe(4);
      expect(parts.textContent).not.toContain('·');
      expect(parts.textContent).toContain('endless.config.runBest');
      // d16: ohne gelöstes Puzzle gibt es kein höchstes Rating
      fixture.componentRef.setInput('activeGameState', { level: 0, solved: 0, lives: 3, maxRatingReached: 700 });
      fixture.detectChanges();
      expect(parts.children.length).toBe(3);
      expect(parts.textContent).not.toContain('endless.config.runBest');
    });

    it('d16: das Symbol steht mittig zur ersten Zeile des unbeendeten Laufs', () => {
      const { fixture, el } = create();
      fixture.componentRef.setInput('activeGameState', { level: 0, solved: 3, lives: 3, maxRatingReached: 700 });
      fixture.detectChanges();
      document.body.appendChild(el);
      try {
        const mid = (n: Element) => { const r = n.getBoundingClientRect(); return r.top + r.height / 2; };
        expect(Math.abs(mid(el.querySelector('.resume-info mat-icon')!) - mid(el.querySelector('.resume-parts > *')!))).toBeLessThanOrEqual(1);
      } finally { el.remove(); }
    });

    it('Zeitwahl und Gutschrift ohne Auswahl-Häkchen (Gruppe passt am Handy in eine Zeile)', () => {
      const { el } = create({ timed: true, timeLimitSeconds: 180 }, true);
      expect(el.querySelector('.timed-increment .mat-pseudo-checkbox')).toBeNull();
      expect(el.querySelector('.timed-choice .mat-pseudo-checkbox')).toBeNull();
    });
  });

  describe('Lauf teilen (1.087.0)', () => {
    it('Knopf „Lauf teilen“ meldet sich über den Output', () => {
      const { c, el } = create({}, true);
      let shared = 0;
      c.share.subscribe(() => shared++);
      const btn = el.querySelector('.adv-row .share-run') as HTMLButtonElement;
      expect(btn.textContent).toContain('endless.share.button');
      btn.click();
      expect(shared).toBe(1);
    });

    it('Hinweis „aus geteiltem Link“ nur, wenn die Seite über einen solchen Link kam', () => {
      const { fixture, el } = create({}, true);
      expect(el.querySelector('.shared-settings-note')).toBeNull();
      fixture.componentRef.setInput('sharedSettings', true);
      fixture.detectChanges();
      expect(el.querySelector('.shared-settings-note')!.textContent).toContain('endless.share.received');
    });
  });

  describe('Art der Gutschrift (1.092.0)', () => {
    it('Umschalter „Fester Bonus | Bronstein-Delay“ nur mit Gutschrift; Wahl landet in der Konfiguration', () => {
      const { c, cfg, el, fixture, saves } = create({ timed: true, timeLimitSeconds: 180, timeIncrementSeconds: 5 }, true);
      expect(el.querySelector('.timed-increment-mode')).not.toBeNull();
      expect(c.incrementMode).toBe('bonus');
      c.onIncrementMode('delay');
      expect(cfg.timeIncrementMode).toBe('delay');
      expect(saves()).toBe(1);
      fixture.componentRef.setInput('config', { ...cfg });
      fixture.detectChanges();
      expect(el.querySelector('.timed-rules')!.textContent).toContain('endless.timed.delayHint');
      fixture.componentRef.setInput('config', { ...cfg, timeIncrementSeconds: 0 });
      fixture.detectChanges();
      expect(el.querySelector('.timed-increment-mode')).toBeNull();
    });

    it('Restzeit eines offenen Bronstein-Laufs aus der gutgeschriebenen Zeit', () => {
      const { c } = create();
      expect(c.resumeTimeLeft({ level: 4, solved: 4, lives: 3, maxRatingReached: 900, timeLimitSeconds: 180, sessionSeconds: 100,
        timeIncrementSeconds: 5, timeIncrementMode: 'delay', timeCreditSeconds: 9 })).toBe('1:29');
    });
  });

  describe('Design-Runde d13', () => {
    afterEach(() => TestBed.resetTestingModule());

    it('Schwellen-Erklärung hält ≥ 12 px Abstand zur schwebenden Beschriftung darunter, Farbe on-surface-variant', async () => {
      const { c, fixture, el, fasttrack } = create({}, true);
      fasttrack.phase1Step = 50;
      fasttrack.avgFirst = 1200;
      c.showAdvanced.set(true);
      fixture.changeDetectorRef.markForCheck();
      fixture.detectChanges();
      await fixture.whenStable();
      fixture.detectChanges();
      const text = el.querySelector('.level-preview > .threshold-explain') as HTMLElement;
      const label = el.querySelector('.threshold-fields .mdc-floating-label') as HTMLElement;
      expect(label.getBoundingClientRect().top - text.getBoundingClientRect().bottom).toBeGreaterThanOrEqual(12);
      const probe = document.createElement('span');
      probe.style.color = 'var(--mat-sys-on-surface-variant)';
      text.parentElement!.appendChild(probe);
      expect(getComputedStyle(text).color).toBe(getComputedStyle(probe).color);
    });

    it('„Optional“ steht im Hinweis des Themenfelds, nicht in der Beschriftung (5.6)', async () => {
      for (const lang of ['de', 'en']) {
        const t = await (await fetch(`/i18n/${lang}.json`)).json();
        expect(t.endless.config.themes).withContext(lang).not.toContain('(');
        expect(t.endless.config.themesHint).withContext(lang).toMatch(/^Optional/);
      }
    });
  });

  describe('Design-Runde d14', () => {
    afterEach(() => TestBed.resetTestingModule());
    const right = (e: Element) => e.getBoundingClientRect().right;

    it('Zeit, Gutschrift und Art: die Segmente füllen den Rahmen, ≥ 44 px hoch, Gutschrift einzeilig', () => {
      for (const width of [390, 500]) {
        const { fixture, el } = create({ timed: true, timeLimitSeconds: 180, timeIncrementSeconds: 5 });
        el.style.width = `${width}px`;
        fixture.detectChanges();
        for (const sel of ['.timed-choice', '.timed-increment', '.timed-increment-mode']) {
          const group = el.querySelector(sel)!;
          const segs = Array.from(group.querySelectorAll('.mat-button-toggle'));
          expect(right(group) - right(segs[segs.length - 1])).withContext(`${sel} ${width}`).toBeLessThanOrEqual(2);
          segs.forEach(s => expect(s.getBoundingClientRect().height).withContext(sel).toBeGreaterThanOrEqual(44));
        }
        const texts = ['Aus', '+2 s', '+5 s', '+10 s', 'Eigene'];   // statt der langen rohen Schlüssel
        el.querySelectorAll('.timed-increment .mat-button-toggle-label-content').forEach((l, i) => l.textContent = texts[i]);
        const tops = new Set(Array.from(el.querySelectorAll('.timed-increment .mat-button-toggle')).map(s => Math.round(s.getBoundingClientRect().top)));
        expect(tops.size).toBe(1);
        TestBed.resetTestingModule();
      }
    });

    it('Lebenhinweis bleibt auch zweizeilig mittig', () => {
      const { fixture, el } = create();
      el.style.width = '200px';
      fixture.detectChanges();
      const label = el.querySelector('.config-lives-label') as HTMLElement;
      label.textContent = '3 Leben – drei Fehler, dann ist der Lauf vorbei';
      const mid = (e: Element) => { const r = e.getBoundingClientRect(); return (r.left + r.right) / 2; };
      expect(getComputedStyle(label).textAlign).toBe('center');
      expect(Math.abs(mid(label) - mid(el.querySelector('.config-lives')!))).toBeLessThanOrEqual(1);
    });

    it('Schwellenfelder so breit wie die übrigen Felder', () => {
      const { c, fixture, el, fasttrack } = create();
      fasttrack.phase1Step = 50;
      c.showAdvanced.set(true);
      el.style.width = '500px';
      fixture.detectChanges();
      const fields = el.querySelectorAll('.threshold-field-wrap mat-form-field');
      expect(fields.length).toBe(2);
      expect(Math.abs(right(fields[1]) - right(el.querySelector('.adv-fields mat-form-field')!))).toBeLessThanOrEqual(1);
    });

    it('Auf Zeit: EIN Regelsatz, „drei Fehler“ steht nur einmal in der Karte', async () => {
      const t = (await (await fetch('/i18n/de.json')).json()).endless.timed;
      expect(t.rules.match(/[.!?](\s|$)/g).length).toBe(1);
      expect((t.rules + t.incrementHint + t.delayHint + t.livesHint).match(/drei Fehler/g).length).toBe(1);
    });
  });

  describe('Design-Runde d15', () => {
    afterEach(() => TestBed.resetTestingModule());

    it('Schnellauswahl: grober Zeiger bekommt ≥ 36 px Höhe, 44 px Trefferfläche, ohne Überlappung', () => {
      create({}, true);
      const chip = coarseRuleFor('.theme-preset-chip')!;
      expect(chip).toBeDefined();
      const minH = parseFloat(chip.style.minHeight);
      expect(minH).toBeGreaterThanOrEqual(36);
      expect(parseFloat(chip.style.minWidth)).toBeGreaterThanOrEqual(44);
      const grow = -parseFloat(coarseRuleFor('.theme-preset-chip', '::after')!.style.top) - 1;   // abzüglich 1 px Rahmen
      expect(minH + 2 * grow).toBeGreaterThanOrEqual(44);
      expect(parseFloat(coarseRuleFor('.theme-presets-chips')!.style.gap)).toBeGreaterThanOrEqual(2 * grow);
    });

    it('„Verlauf“: Symbol so groß und mit demselben Abstand wie bei „Lauf teilen“', () => {
      const { fixture, el } = create();
      fixture.componentRef.setInput('sessionCount', 3);
      fixture.componentRef.setInput('isLoggedIn', true);
      fixture.detectChanges();
      const icon = (sel: string) => { const s = getComputedStyle(el.querySelector(sel + ' mat-icon')!); return [s.width, s.marginRight]; };
      expect(icon('.history-link')).toEqual(icon('.share-run'));
    });

    it('der Fortsetzen-Kasten hat Abstand zum Untertitel', () => {
      const { fixture, el } = create();
      fixture.componentRef.setInput('activeGameState', { level: 0, solved: 0, lives: 3, maxRatingReached: 700 });
      fixture.detectChanges();
      expect(getComputedStyle(el.querySelector('.resume-banner')!).marginTop).toBe('12px');
    });

    it('Handy-Regel der Themenzeile steht hinter der Grundregel und gewinnt', () => {
      const css = ((EndlessConfigComponent as any).ɵcmp.styles as string[]).join('\n').replace(/\s+/g, ' ');
      const media = css.search(/@media \(max-width: ?768px\)/);
      expect(media).toBeGreaterThan(css.search(/\.themes-row[^{]*\{ ?display: ?flex/));
      expect(css.slice(media)).toMatch(/\.themes-row[^{]*\{ ?flex-direction: ?column; ?align-items: ?stretch/);
    });

    it('erster Lauf: ein Satz statt der Schwellenfelder, danach die Felder', () => {
      for (const first of [true, false]) {
        const { c, fixture, el, fasttrack } = create();
        fasttrack.phase1Step = 50;
        c.showAdvanced.set(true);
        fixture.componentRef.setInput('isFirstRun', first);
        fixture.detectChanges();
        expect(el.querySelector('.threshold-fields') === null).toBe(first);
        expect(el.querySelector('.first-run-explain') !== null).toBe(first);
        expect(el.querySelector('.fasttrack-preview')).not.toBeNull();
        TestBed.resetTestingModule();
      }
    });

    it('die Vorschau zeigt keine Wertung über dem Puzzle-Bestand', () => {
      const { c, fixture, fasttrack } = create();
      fasttrack.phase1Step = 50;
      fixture.componentRef.setInput('isFirstRun', true);
      fixture.componentRef.setInput('puzzleRange', { min: 400, max: 900 });
      expect(Math.max(...c.chainPreview.map((p: { rating: number }) => p.rating))).toBe(900);
    });
  });
});
