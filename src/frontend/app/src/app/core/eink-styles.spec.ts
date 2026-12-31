import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { provideTranslateService } from '@ngx-translate/core';
import { BoardLookFieldsComponent } from '../shared/board-look/board-look-fields.component';
import { setEinkActive } from './eink';
import { FlashcardBoardComponent } from '../features/courses/flashcards/flashcard-board.component';
import { BoardMarksComponent } from '../features/puzzles/board-marks.component';
import { contrast, mountWithComponentStyles, parseColor, textContrast } from '../testing/contrast';

/**
 * Globale E-Ink-Regeln (`src/_eink.scss`, am Ende von styles.scss geladen) — gemessen an berechneten Stilen mit der
 * Klasse `eink` an <html>, und als Regeltext in den geladenen Stylesheets.
 */
describe('_eink.scss (E-Ink-Modus)', () => {
  let wasDark: boolean;
  const cleanup: (() => void)[] = [];
  beforeEach(() => { wasDark = document.documentElement.classList.contains('dark-theme'); });
  afterEach(() => {
    while (cleanup.length) cleanup.pop()!();
    setEinkActive(false);
    document.documentElement.classList.toggle('dark-theme', wasDark);
  });

  function mount(html: string): HTMLElement {
    const host = document.createElement('div');
    host.innerHTML = html;
    document.body.appendChild(host);
    cleanup.push(() => host.remove());
    return host;
  }

  function einkRuleText(): string {
    const out: string[] = [];
    for (const sheet of Array.from(document.styleSheets)) {
      let rules: CSSRuleList;
      try { rules = sheet.cssRules; } catch { continue; }
      for (const r of Array.from(rules)) if (r.cssText.includes('.eink')) out.push(r.cssText);
    }
    return out.join('\n');
  }

  it('d5-rk-analyse-pfeile-nur-farbe: Linienmarke schwarz umrandet mit schwarzer Ziffer, Pfeil-Nummern schwarz', () => {
    const host = mount('<span class="line-mark" style="background: rgb(255, 152, 0); color: #fff">1</span>');
    setEinkActive(true);
    const mark = host.querySelector('.line-mark') as HTMLElement;
    expect(getComputedStyle(mark).backgroundColor).toBe('rgb(255, 255, 255)');
    expect(getComputedStyle(mark).color).toBe('rgb(0, 0, 0)');
    expect(getComputedStyle(mark).boxShadow).toContain('rgb(0, 0, 0)');
    expect(einkRuleText()).toMatch(/\.cg-custom-svgs circle\[stroke="white"\] \{ fill: rgb\(0, 0, 0\) !important; fill-opacity: 1 !important; \}/);
  });

  it('Zugwahl am Analysebrett: schwarzer Rahmen statt Schatten', () => {
    const el = mount('<div class="next-choice" style="box-shadow: 0 0 8px red"></div>').firstElementChild as HTMLElement;
    setEinkActive(true);
    expect(getComputedStyle(el).boxShadow).toBe('none');
    expect(getComputedStyle(el).borderTopWidth).toBe('2px');
    expect(getComputedStyle(el).borderTopColor).toBe('rgb(0, 0, 0)');
  });

  it('Regeltext: Animationen, Übergänge und Smooth-Scroll für alle Elemente aus', () => {
    const css = einkRuleText();
    let all: CSSStyleRule | undefined;
    for (const sheet of Array.from(document.styleSheets)) {
      let rules: CSSRuleList;
      try { rules = sheet.cssRules; } catch { continue; }
      for (const r of Array.from(rules)) {
        if (r instanceof CSSStyleRule && /^html\.eink \*,/.test(r.selectorText)) all = r;
      }
    }
    expect(all).withContext('Regel für alle Elemente').toBeDefined();
    expect(all!.style.getPropertyValue('animation-name')).toBe('none');
    expect(all!.style.getPropertyPriority('animation-name')).toBe('important');
    expect(all!.style.getPropertyValue('transition-property')).toBe('none');
    expect(all!.style.getPropertyPriority('transition-property')).toBe('important');
    expect(all!.style.getPropertyValue('scroll-behavior')).toBe('auto');
    expect(css).toContain('.mat-ripple-element');
  });

  it('wirkt: Übergang und Animation eines Elements sind aus, nur im Modus', () => {
    const el = mount('<div style="transition: opacity 300ms; animation: rh-badge-pop 220ms"></div>').firstElementChild as HTMLElement;
    expect(getComputedStyle(el).transitionDuration).toBe('0.3s');
    setEinkActive(true);
    expect(getComputedStyle(el).transitionProperty).toBe('none');
    expect(getComputedStyle(el).animationName).toBe('none');
  });

  it('erzwungen hell: Seite weiß, Text schwarz, Sekundärtext ≥ 7:1, Rahmen-Token schwarz', () => {
    document.documentElement.classList.add('dark-theme');   // selbst wenn die Klasse noch hinge
    setEinkActive(true);
    const body = getComputedStyle(document.body);
    expect(parseColor(body.backgroundColor)).toEqual(parseColor('rgb(255, 255, 255)'));
    expect(parseColor(body.color)).toEqual(parseColor('rgb(0, 0, 0)'));
    const probe = mount('<span style="color: var(--mat-sys-on-surface-variant); border: 1px solid var(--mat-sys-outline)">x</span>')
      .firstElementChild as HTMLElement;
    const cs = getComputedStyle(probe);
    expect(contrast(parseColor(cs.color), parseColor('rgb(255, 255, 255)'))).toBeGreaterThanOrEqual(7);
    expect(parseColor(cs.borderTopColor)).toEqual(parseColor('rgb(0, 0, 0)'));
  });

  it('Brett: helle Felder weiß, dunkle grau; letzter Zug und Auswahl als Rahmen statt Fläche; Pfeile volle Deckkraft', () => {
    const host = mount(`<div class="board-theme-blue"><div class="cg-wrap orientation-white"><cg-container><cg-board>
      <square class="last-move" style="position:absolute;width:40px;height:40px"></square>
      <square class="selected" style="position:absolute;width:40px;height:40px"></square>
      </cg-board><svg class="cg-shapes"></svg></cg-container></div></div>`);
    setEinkActive(true);
    const board = getComputedStyle(host.querySelector('cg-board')!);
    expect(parseColor(board.backgroundColor)).toEqual(parseColor('rgb(255, 255, 255)'));
    expect(board.backgroundImage).toContain('a3a3a3');
    // Keine Feldkanten im Kachelmuster: sie wurden am Kachelrand halbiert (ungleich dicke Linien).
    expect(board.backgroundImage).not.toContain('stroke');
    const last = getComputedStyle(host.querySelector('square.last-move')!);
    expect(last.backgroundColor).toBe('rgba(0, 0, 0, 0)');
    expect(last.boxShadow).toContain('inset');
    expect(getComputedStyle(host.querySelector('square.selected')!).boxShadow).toContain('inset');
    expect(getComputedStyle(host.querySelector('.cg-shapes')!).opacity).toBe('1');
  });

  it('E-Book-Leser: Diagrammzonen ohne Rahmen, auch die aktive nicht (seit 0.802.1)', () => {
    const host = mount(`<div class="pv-page" style="position:relative">
      <button class="pv-zone" style="border:2px dashed rgb(103, 80, 164)"></button>
      <button class="pv-zone pv-zone--active"></button></div>`);
    setEinkActive(true);
    const zones = host.querySelectorAll('.pv-zone');
    expect(getComputedStyle(zones[0]).borderTopColor).toBe('rgba(0, 0, 0, 0)');
    expect(getComputedStyle(zones[1]).borderTopColor).toBe('rgba(0, 0, 0, 0)');
  });

  /** Komponentenregel nachstellen (gekapselte Regeln haben die Spezifität einer Klasse + Attribut). */
  function componentStyle(css: string): void {
    const st = document.createElement('style');
    st.textContent = css;
    document.head.appendChild(st);
    cleanup.push(() => st.remove());
  }

  it('d3-rk-gate-banner-schliessen-blass: Snackbar-Aktion schwarz, fett, unterstrichen statt blassem Hellblau', () => {
    componentStyle('.mat-mdc-snack-bar-action[x] { color: rgb(170, 199, 255); }');
    const host = mount(`<div class="mat-mdc-snack-bar-container"><div class="mdc-snackbar__surface">
      <div class="mat-mdc-snack-bar-label">Hinweis</div>
      <div class="mdc-snackbar__actions"><button x class="mat-mdc-button mat-mdc-snack-bar-action">Schließen</button></div>
      </div></div>`);
    const action = host.querySelector('button')!;
    expect(getComputedStyle(action).color).toBe('rgb(170, 199, 255)');
    setEinkActive(true);
    const cs = getComputedStyle(action);
    expect(cs.color).toBe('rgb(0, 0, 0)');
    expect(cs.fontWeight).toBe('700');
    expect(cs.textDecorationLine).toBe('underline');
    expect(getComputedStyle(document.documentElement).getPropertyValue('--mat-snack-bar-button-color').trim()).toBe('#000');
  });

  it('d3-rk-eink-wahlkachel-haarlinie: Wahlkacheln mit dickem schwarzem Rahmen auf Weiß, auch beim Überfahren', () => {
    componentStyle('button[x] { border: 1px solid rgba(0, 0, 0, 0.18); background: rgba(0, 0, 0, 0.04); }');
    // d15: dieselbe Kachel in den Dialogen „Als Baum herunterladen“, Partie analysieren, „Dein Ergebnis“, Brett-Einstellungen
    const host = mount(`<button x class="sm-choice">a</button><button x class="cg-option">b</button><button x class="cs-chip">c</button>
      <app-tree-scope-dialog><button x class="option">d</button></app-tree-scope-dialog>
      <app-analyze-choice-dialog><button x class="option">e</button></app-analyze-choice-dialog>`);
    setEinkActive(true);
    const tiles = Array.from(host.querySelectorAll('button'));
    expect(tiles.length).toBe(5);
    for (const tile of tiles) {
      const cs = getComputedStyle(tile);
      expect(cs.borderTopWidth).withContext(tile.className).toBe('2px');
      expect(cs.borderTopColor).withContext(tile.className).toBe('rgb(0, 0, 0)');
      expect(cs.backgroundColor).withContext(tile.className).toBe('rgb(255, 255, 255)');
    }
  });

  it('d3-rk-eink-sekundaertext-hellgrau: Zugrecht unter dem Puzzle-Brett in #333 statt doppelt abgeblasst', () => {
    componentStyle(`.board-hint[x] { color: color-mix(in srgb, currentColor 60%, transparent); }
      .board-hint-tomove[x] { color: color-mix(in srgb, currentColor 85%, transparent); }`);
    const host = mount('<div x class="board-hint"><span x class="board-hint-tomove">Weiß am Zug</span></div>');
    setEinkActive(true);
    const tomove = getComputedStyle(host.querySelector('.board-hint-tomove')!);
    expect(parseColor(tomove.color)).toEqual(parseColor('rgb(51, 51, 51)'));
    expect(contrast(parseColor(tomove.color), parseColor('rgb(255, 255, 255)'))).toBeGreaterThanOrEqual(7);
  });

  it('d4-rk-segment-innenrahmen-abgeschnitten: End-Segmente einer Umschaltergruppe übernehmen deren Rundung', () => {
    const group = mount('<div class="mat-button-toggle-group" style="border-radius: 20px; overflow: hidden; display: flex">'
      + '<div class="mat-button-toggle">A</div><div class="mat-button-toggle">B</div>'
      + '<div class="mat-button-toggle mat-button-toggle-checked">C</div></div>').firstElementChild as HTMLElement;
    const [first, mid, last] = Array.from(group.children) as HTMLElement[];
    expect(getComputedStyle(last).borderTopRightRadius).toBe('0px');   // ohne Modus: eckig wie bisher
    setEinkActive(true);
    expect(getComputedStyle(first).borderTopLeftRadius).toBe('20px');
    expect(getComputedStyle(first).borderBottomLeftRadius).toBe('20px');
    expect(getComputedStyle(first).borderTopRightRadius).toBe('0px');
    expect(getComputedStyle(mid).borderTopLeftRadius).toBe('0px');
    expect(getComputedStyle(last).borderTopRightRadius).toBe('20px');
    expect(getComputedStyle(last).borderBottomRightRadius).toBe('20px');
    expect(getComputedStyle(last).boxShadow).toContain('inset');
  });

  it('d4-rk-progress-bulb-light-red: „mit Tipp“-Farbe im Modus dunkelgrau (Bedeutung trägt das Symbol)', () => {
    setEinkActive(true);
    expect(getComputedStyle(document.documentElement).getPropertyValue('--rh-hint').trim()).toBe('#4d4d4d');
    expect(getComputedStyle(document.documentElement).getPropertyValue('--rh-gold-mid').trim()).toBe('#000');
  });

  it('d5-rk-eink-fokus-doppelrahmen: im Formularfeld ist der Feldrahmen der eine Fokusrahmen (3 px schwarz), kein Innenrahmen', () => {
    const css = einkRuleText();
    expect(css).toMatch(/html\.eink \.mat-mdc-form-field :is\(input, textarea, select, \.mat-mdc-select\):focus-visible \{ outline: none !important; \}/);
    setEinkActive(true);
    const root = getComputedStyle(document.documentElement);
    expect(root.getPropertyValue('--mat-form-field-outlined-focus-outline-width').trim()).toBe('3px');
    expect(root.getPropertyValue('--mat-form-field-outlined-focus-outline-color').trim()).toBe('#000');
    expect(root.getPropertyValue('--mat-form-field-outlined-focus-label-text-color').trim()).toBe('#000');
  });

  it('d5-rk-eink-fokus-doppelrahmen: fokussiertes Eingabefeld im Formularfeld ohne Umriss, Knopf daneben behält ihn', () => {
    const host = mount('<div class="mat-mdc-form-field"><input id="eink-ff-in"><button id="eink-ff-btn">x</button></div>'
      + '<input id="eink-plain-in">');
    setEinkActive(true);
    const inField = host.querySelector('#eink-ff-in') as HTMLInputElement;
    inField.focus();   // Textfelder sind bei Fokus immer :focus-visible
    expect(inField.matches(':focus-visible')).toBeTrue();
    expect(getComputedStyle(inField).outlineStyle).toBe('none');
    const plain = host.querySelector('#eink-plain-in') as HTMLInputElement;
    plain.focus();
    expect(getComputedStyle(plain).outlineWidth).toBe('3px');
  });

  it('d5-rk-edit-umschalter-schwarz-gefuellt: gewähltes Werkbank-Segment weiß mit Innenrahmen statt schwarz gefüllt', () => {
    componentStyle('.seg[x] button[aria-pressed="true"][x] { background: rgb(20, 20, 20); color: rgb(250, 250, 250); }');
    const host = mount('<app-sheet-workbench><div x class="seg"><button x aria-pressed="false">Ersetzen</button>'
      + '<button x aria-pressed="true">Davor einfügen</button></div></app-sheet-workbench>');
    const on = host.querySelectorAll('button')[1];
    expect(getComputedStyle(on).backgroundColor).toBe('rgb(20, 20, 20)');
    setEinkActive(true);
    const cs = getComputedStyle(on);
    expect(cs.backgroundColor).toBe('rgb(255, 255, 255)');
    expect(cs.color).toBe('rgb(0, 0, 0)');
    expect(cs.boxShadow).toContain('inset');
  });

  it('d5-rk-guess-anon-liste-ohne-innenabstand: die rahmenlose Listenkarte von /guess bleibt ohne Kartenrahmen', () => {
    const host = mount('<app-guess-list><div class="lists single"><div class="mat-mdc-card start-card">Liste</div></div>'
      + '<div class="mat-mdc-card other">Karte</div></app-guess-list>');
    setEinkActive(true);
    expect(getComputedStyle(host.querySelector('.start-card')!).borderTopStyle).toBe('none');
    // Jede andere Karte behält den 2-px-Rahmen.
    expect(getComputedStyle(host.querySelector('.other')!).borderTopWidth).toBe('2px');
  });

  it('d5-rk-eink-tipp-farbe: Tipp-Knopf weiß mit schwarzem Rahmen, Glühbirne in --rh-hint statt Bernstein', () => {
    componentStyle(`.board-hint-tip[x] { border: 1px solid rgb(224, 169, 58); background: rgb(251, 241, 222); }
      .board-hint-tip[x]:active { background: rgb(247, 228, 191); }
      .board-hint-tip[x] mat-icon[x] { color: rgb(200, 136, 31); }`);
    const host = mount('<button x class="board-hint-tip"><mat-icon x>lightbulb</mat-icon> Tipp (1/3)</button>');
    const btn = host.querySelector('button')!;
    expect(getComputedStyle(btn).backgroundColor).toBe('rgb(251, 241, 222)');
    setEinkActive(true);
    const cs = getComputedStyle(btn);
    expect(cs.backgroundColor).toBe('rgb(255, 255, 255)');
    expect(cs.borderTopWidth).toBe('2px');
    expect(cs.borderTopColor).toBe('rgb(0, 0, 0)');
    expect(cs.color).toBe('rgb(0, 0, 0)');
    expect(getComputedStyle(host.querySelector('mat-icon')!).color).toBe('rgb(77, 77, 77)');
    expect(einkRuleText()).toContain('.board-hint-tip:active');
  });

  @Component({ standalone: true, imports: [FlashcardBoardComponent],
    template: '<app-flashcard-board fen="8/8/8/8/8/8/8/4K2k w - - 0 1" />' })
  class BoardHost {}

  it('d3-rk-eink-flashcards-brett-farbig: SVG-Brett (Lernkarte/Aufgabenblatt) weiß/grau statt Holzfarben, mit Rahmen', () => {
    // Über einen Wirt: TestBed rendert die Komponente sonst in ein <div>, die Regeln hängen am Element app-flashcard-board.
    const fixture = TestBed.configureTestingModule({ imports: [BoardHost] }).createComponent(BoardHost);
    document.body.appendChild(fixture.nativeElement);
    cleanup.push(() => { fixture.nativeElement.remove(); TestBed.resetTestingModule(); });
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    const light = el.querySelector('rect.fb-l') as SVGRectElement;
    const dark = el.querySelector('rect.fb-d') as SVGRectElement;
    expect(el.querySelectorAll('rect.fb-l').length).toBe(32);
    expect(el.querySelectorAll('rect.fb-d').length).toBe(32);
    expect(getComputedStyle(dark).fill).toBe('rgb(181, 136, 99)');   // ohne Modus: Holz (#b58863)
    setEinkActive(true);
    expect(getComputedStyle(light).fill).toBe('rgb(255, 255, 255)');
    expect(getComputedStyle(dark).fill).toBe('rgb(163, 163, 163)');
    expect(getComputedStyle(el.querySelector('svg')!).outlineWidth).toBe('2px');
  });

  it('d15-rk-eink-brettvorschau-braun: Brett-Vorschau der Einstellungen weiß/grau mit Rahmen, nur im Modus', () => {
    @Component({ standalone: true, imports: [BoardLookFieldsComponent], template: '<app-board-look-fields boardTheme="brown" pieceSet="cburnett" />' })
    class LookHost {}
    const fixture = TestBed.configureTestingModule({
      imports: [LookHost], providers: [provideNoopAnimations(), provideTranslateService({ fallbackLang: 'en' })],
    }).createComponent(LookHost);
    document.body.appendChild(fixture.nativeElement);
    cleanup.push(() => { fixture.nativeElement.remove(); TestBed.resetTestingModule(); });
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    const bg = (sel: string) => getComputedStyle(el.querySelector(sel)!).backgroundColor;
    expect(el.querySelectorAll('.blf-l').length).toBe(4);
    expect(bg('.blf-l')).not.toBe('rgb(255, 255, 255)');
    setEinkActive(true);
    expect([bg('.blf-l'), bg('.blf-d')]).toEqual(['rgb(255, 255, 255)', 'rgb(163, 163, 163)']);
    expect(getComputedStyle(el.querySelector('.blf-preview')!).boxShadow).toBe('rgb(0, 0, 0) 0px 0px 0px 2px');
  });

  it('Zusammenfassung, verschmolzener Text: Zug mit Zugzeichen in Textfarbe, Zug am Brett mit Rahmen statt Akzentfläche', () => {
    const host = mount('<article class="summary-text"><p><button class="gt-mv gt-game gt-good" style="color: rgb(27, 94, 32)">Sc3!!</button>'
      + '<button class="gt-mv gt-game gt-bad" style="color: rgb(186, 26, 26)">Se2??</button>'
      + '<button class="gt-mv gt-game gt-on" style="background: rgb(0, 92, 187); color: #fff">Dg4</button></p></article>');
    setEinkActive(true);
    const [good, bad, on] = Array.from(host.querySelectorAll('button')).map(b => getComputedStyle(b));
    expect(good.color).toBe('rgb(0, 0, 0)');
    expect(bad.color).toBe('rgb(0, 0, 0)');
    expect(on.backgroundColor).toBe('rgb(255, 255, 255)');
    expect(on.color).toBe('rgb(0, 0, 0)');
    expect(on.outlineStyle).toBe('solid');
    expect(on.outlineWidth).toBe('2px');
  });

  @Component({ standalone: true, imports: [MatProgressSpinnerModule], template: '<mat-spinner diameter="40" />' })
  class SpinnerHost {}

  it('Ladekreis dreht nicht: die drehenden Bögen sind weg, ein stehender gepunkteter Ring bleibt', () => {
    const fixture = TestBed.configureTestingModule({ imports: [SpinnerHost] }).createComponent(SpinnerHost);
    document.body.appendChild(fixture.nativeElement);
    cleanup.push(() => { fixture.nativeElement.remove(); TestBed.resetTestingModule(); });
    fixture.detectChanges();
    setEinkActive(true);
    const spinner = (fixture.nativeElement as HTMLElement).querySelector('.mat-mdc-progress-spinner') as HTMLElement;
    const arcs = spinner.querySelector('.mdc-circular-progress__indeterminate-container') as HTMLElement;
    expect(getComputedStyle(arcs).display).toBe('none');
    expect(getComputedStyle(spinner, '::after').borderTopStyle).toBe('dotted');
  });
  it('d12-rk-eink-changelog-dunkel-boox: Changelog-Fenster weiß mit schwarzem Text und Rahmen', () => {
    document.documentElement.classList.add('dark-theme');
    const host = mount('<div class="changelog-content rh-scroll-hint" style="background-color: rgb(30, 30, 30); color: rgb(204, 204, 204)">x</div>');
    setEinkActive(true);
    const cs = getComputedStyle(host.firstElementChild as HTMLElement);
    expect(cs.backgroundColor).toBe('rgb(255, 255, 255)');
    expect(cs.backgroundImage).withContext('d14: Weiterscroll-Schatten').toContain('radial-gradient');
    expect(cs.color).toBe('rgb(0, 0, 0)');
    expect(cs.borderTopStyle).toBe('solid');
    expect(cs.borderTopColor).toBe('rgb(0, 0, 0)');
  });

  it('d12-rk-eink-gesperrte-knoepfe-hellgrau-boox: gesperrter Rahmenknopf mit dunkler Schrift (≥ 7:1) und gestricheltem Rahmen', () => {
    const host = mount('<button class="mat-mdc-button-base mat-mdc-outlined-button" disabled style="color: rgb(158, 158, 158)">PGN</button>');
    setEinkActive(true);
    const cs = getComputedStyle(host.querySelector('button')!);
    expect(contrast(parseColor(cs.color)!, parseColor('rgb(255, 255, 255)')!)).toBeGreaterThanOrEqual(7);
    expect(cs.borderTopStyle).toBe('dashed');
  });

  it('d15-rk-eink-gesperrte-symbolknoepfe / -gesperrter-gefuellter-knopf: gesperrt = gestrichelter Umriss nach innen, Maße gleich', () => {
    for (const cls of ['mat-mdc-icon-button', 'mat-mdc-unelevated-button', 'mat-mdc-raised-button']) {
      const host = mount(`<button class="mat-mdc-button-base ${cls}" disabled>x</button>
        <button class="mat-mdc-button-base ${cls}" aria-disabled="true">x</button><button class="mat-mdc-button-base ${cls}">x</button>`);
      setEinkActive(true);
      const [off, aria, on] = Array.from(host.querySelectorAll('button'));
      for (const b of [off, aria]) {
        const cs = getComputedStyle(b);
        expect(cs.outlineStyle).withContext(cls).toBe('dashed');
        expect(cs.outlineWidth).withContext(cls).toBe('2px');
        expect(parseFloat(cs.outlineOffset)).withContext(cls).toBeLessThan(0);
        expect(contrast(parseColor(cs.color), parseColor('rgb(255, 255, 255)'))).toBeGreaterThanOrEqual(7);
        expect(b.offsetWidth).withContext(cls).toBe(on.offsetWidth);
        if (cls !== 'mat-mdc-icon-button') expect(cs.backgroundColor).withContext(cls).toBe('rgb(255, 255, 255)');
      }
      expect(getComputedStyle(on).outlineStyle).withContext(cls).not.toBe('dashed');
    }
  });

  it('d15-rk-eink-rueckblick-pfeil-gesperrt: gesperrter Pfeil der Bühne deckend und gestrichelt, nur im Modus', () => {
    componentStyle('.step[x]:disabled, .edge[x]:disabled { opacity: 0.35; }');
    const host = mount('<app-slide-deck><button x class="step" disabled>v</button><button x class="edge" disabled>w</button></app-slide-deck>');
    const buttons = Array.from(host.querySelectorAll('button'));
    for (const b of buttons) expect(getComputedStyle(b).opacity).toBe('0.35');
    setEinkActive(true);
    for (const b of buttons) {
      expect(getComputedStyle(b).opacity).toBe('1');
      expect(getComputedStyle(b).outlineStyle).toBe('dashed');
    }
  });

  it('d15-rk-eink-brettrahmen-*: der Rahmen liegt am gezeichneten Brett, nicht an der größeren Hülle, und wird nicht beschnitten', () => {
    componentStyle('.cg-wrap[x] { overflow: hidden; }');
    const host = mount('<div x class="cg-wrap" style="width:339px;height:339px"><cg-container style="width:336px;height:336px"></cg-container></div>');
    setEinkActive(true);
    const wrap = getComputedStyle(host.querySelector('.cg-wrap')!);
    const board = () => getComputedStyle(host.querySelector('cg-container')!).boxShadow;
    expect(wrap.boxShadow).toBe('none');
    expect(wrap.overflow).toBe('visible');
    expect(board()).toBe('rgb(0, 0, 0) 0px 0px 0px 2px');
    host.style.setProperty('--rh-ui-zoom', '1.5');   // cg-container ist dann um 1/1,5 verkleinert
    expect(board()).toBe('rgb(0, 0, 0) 0px 0px 0px 3px');
  });

  it('d15-rk-eink-dialog-fokus-doppelrahmen: fokussierter Dialogbehälter ohne Umriss, ein Feld darin behält ihn', () => {
    const host = mount('<label><input type="checkbox">x</label><div class="mat-mdc-dialog-container" tabindex="-1"><input></div>');
    setEinkActive(true);
    // Ein Klick auf eine Beschriftung zählt für Chrome als Mausfokus; danach zeigte focus() den Behälter nicht mehr als
    // :focus-visible (so im Volllauf nach anderen Specs). Darum wird focusVisible unten ausdrücklich verlangt.
    host.querySelector('label')!.click();
    const input = host.querySelector<HTMLInputElement>('.mat-mdc-dialog-container input')!;
    input.focus();   // Textfelder sind bei Fokus immer :focus-visible
    expect(getComputedStyle(input).outlineWidth).toBe('3px');
    const box = host.querySelector('.mat-mdc-dialog-container') as HTMLElement;
    box.focus({ focusVisible: true } as FocusOptions);
    expect(box.matches(':focus-visible')).toBeTrue();
    expect(getComputedStyle(box).outlineStyle).toBe('none');
  });

  it('d15-rk-eink-explorer-chips-innenrahmen: gewählter Explorer-Chip weiß, Polster größer als der Innenrahmen', () => {
    componentStyle('.chip[x] { padding: 2px 8px; } .chip.on[x] { background: rgb(23, 56, 107); color: rgb(255, 255, 255); }');
    const host = mount('<app-opening-explorer><button x class="chip on" aria-pressed="true">2000</button></app-opening-explorer>');
    setEinkActive(true);
    const cs = getComputedStyle(host.querySelector('button')!);
    expect(cs.backgroundColor).toBe('rgb(255, 255, 255)');
    expect(cs.color).toBe('rgb(0, 0, 0)');
    expect(cs.boxShadow).toContain('inset');
    expect(parseFloat(cs.paddingTop)).toBeGreaterThan(3);
  });

  it('d15-rk-eink-zug-pillen-haarlinie / -markierdialog-gesperrt-blass: 2-px-Rahmen, gesperrt gestrichelt in #333', () => {
    componentStyle('button[x] { border: 1px solid rgb(200, 200, 200); } button[x]:disabled { opacity: 0.4; }');
    const host = mount(`<app-move-compare-dialog><button x class="mv">e4</button><button x class="mv" disabled>d4</button></app-move-compare-dialog>
      <app-position-games><button x class="pg-chip">Lichess</button></app-position-games>
      <button x class="mn-add">+</button><button x class="mn-add" disabled>+</button>`);
    setEinkActive(true);
    for (const b of Array.from(host.querySelectorAll('button'))) {
      const cs = getComputedStyle(b);
      expect(cs.borderTopWidth).toBe('2px');
      expect(cs.opacity).toBe('1');
      expect(cs.borderTopStyle).toBe(b.disabled ? 'dashed' : 'solid');
      expect(cs.borderTopColor).toBe(b.disabled ? 'rgb(51, 51, 51)' : 'rgb(0, 0, 0)');
      if (b.disabled) expect(cs.color).toBe('rgb(51, 51, 51)');
    }
  });

  it('d15-rk-eink-plaene-kaesten-ohne-rahmen / -jahresrueckblick-einstieg-rahmen: eigene Kästen mit Rahmen, nur im Modus', () => {
    const host = mount(`<app-plan-orphans><div class="orphan box">a</div></app-plan-orphans><app-plan-spot-card class="box">b</app-plan-spot-card>
      <app-plan-pin-tray><div class="tray box">c</div></app-plan-pin-tray><app-plan-setups-view><article class="box">d</article></app-plan-setups-view>
      <app-plan-piece-view><div class="note box">e</div></app-plan-piece-view><app-year-review-entry><a class="entry box">f</a></app-year-review-entry>`);
    const boxes = Array.from(host.querySelectorAll('.box'));
    expect(boxes.length).toBe(6);
    for (const b of boxes) expect(getComputedStyle(b).borderTopStyle).toBe('none');
    setEinkActive(true);
    for (const b of boxes) {
      expect(getComputedStyle(b).borderTopWidth).withContext(b.className).toBe('2px');
      expect(getComputedStyle(b).borderTopColor).withContext(b.className).toBe('rgb(0, 0, 0)');
    }
  });

  it('d15-rk-eink-lernkarte-rahmen: Lernkarte 2 px schwarz ohne Schatten, Nebentexte deckend ≥ 7:1', () => {
    componentStyle(`.fc-flip-face[x] { border: 1px solid rgb(220, 220, 220); box-shadow: 0 2px 10px rgb(200, 200, 200); }
      .fc-chapter[x] { opacity: 0.6; } .fc-turnhint[x] { opacity: 0.55; }`);
    const host = mount(`<div class="fc-page"><div class="fc-study"><div x class="fc-flip-face"><span x class="fc-chapter">Kapitel</span>
      <div x class="fc-turnhint">Karte umdrehen</div></div></div></div>`);
    setEinkActive(true);
    const face = getComputedStyle(host.querySelector('.fc-flip-face')!);
    expect(face.borderTopWidth).toBe('2px');
    expect(face.borderTopColor).toBe('rgb(0, 0, 0)');
    expect(face.boxShadow).toBe('none');
    for (const sel of ['.fc-chapter', '.fc-turnhint']) expect(textContrast(host.querySelector(sel)!)).withContext(sel).toBeGreaterThanOrEqual(7);
  });

  it('d15-rk-eink-fortschrittsbalken-bahn: bestimmte Leiste auf weißer Bahn mit schwarzem Umriss, unbestimmte wie bisher', () => {
    const host = mount(`<mat-progress-bar class="mdc-linear-progress"></mat-progress-bar>
      <mat-progress-bar class="mdc-linear-progress mdc-linear-progress--indeterminate"></mat-progress-bar>
      <div class="eb-cover"><mat-progress-bar class="eb-progress"></mat-progress-bar></div>`);
    setEinkActive(true);
    const [bar, busy, cover] = Array.from(host.querySelectorAll('mat-progress-bar')).map(b => getComputedStyle(b));
    expect(bar.getPropertyValue('--mat-progress-bar-track-color').trim()).toBe('#fff');
    // Einzeln geprüft: die Kurzform `outline` liefert Chrome 159 in anderer Reihenfolge („1px solid rgb(0, 0, 0)“).
    expect(bar.outlineStyle).toBe('solid');
    expect(bar.outlineWidth).toBe('1px');
    expect(bar.outlineColor).toBe('rgb(0, 0, 0)');
    expect(busy.getPropertyValue('--mat-progress-bar-track-color').trim()).toBe('#d9d9d9');
    expect(busy.outlineStyle).toBe('none');
    expect(cover.outlineOffset).toBe('-1px');
  });

  it('d15-rk-eink-brett-auswahl-raender: zweizeilige Brett-Auswahl ohne Rundung an der Zeilennaht, Trennlinie schwarz', () => {
    // Die Haarlinie aus worksheet-detail.component.scss, wie Angular sie kapselt: gleiche Spezifität, später geladen
    componentStyle('.wd-density[x] mat-button-toggle[x]:not(.mat-button-toggle-checked) { box-shadow: 0 -1px 0 rgb(200, 200, 200); }');
    const host = mount('<div x class="wd-density wd-board-theme"><div class="mat-button-toggle-group"><mat-button-toggle x class="mat-button-toggle mat-button-toggle-checked">A</mat-button-toggle>'
      + '<mat-button-toggle x class="mat-button-toggle">B</mat-button-toggle></div></div>');
    setEinkActive(true);
    expect(getComputedStyle(host.querySelectorAll('.mat-button-toggle')[1]).boxShadow).toBe('rgb(0, 0, 0) 0px -1px 0px 0px');
    expect(getComputedStyle(host.querySelector('.mat-button-toggle-checked')!).boxShadow).toContain('inset');
    // Das Testfenster ist 1400 px breit, die schmale Regel also nur als Text prüfbar.
    const narrow = einkRuleText().split('\n@media').find(r => r.includes('.wd-board-theme')) ?? '';
    expect(narrow).toMatch(/max-width: 899\.98px/);
    expect(narrow).toMatch(/:first-child \{ border-end-start-radius: 0px; \}/);
    expect(narrow).toMatch(/:last-child \{ border-start-end-radius: 0px; \}/);
  });

  it('d12-rk-eink-schach-schein-boox: Schach als scharfer Doppelrahmen, kein Verlauf', () => {
    const host = mount('<cg-board><square class="check"></square></cg-board>');
    setEinkActive(true);
    const cs = getComputedStyle(host.querySelector('square')!);
    expect(cs.backgroundImage).toBe('none');
    expect(cs.boxShadow).toContain('inset');
    expect(cs.boxShadow.match(/inset/g)!.length).toBe(3);
  });

  it('d13-rk-eink-brett-auflagen-blau: aktuelle Figur gestrichelt, vorgemerkter Zug gepunktet — schwarz, volle Deckkraft', () => {
    cleanup.push(mountWithComponentStyles(BoardMarksComponent,
      '<div class="current-piece-overlay"></div><div class="viz-premove-overlay"></div>'));
    setEinkActive(true);
    const current = getComputedStyle(document.querySelector('.current-piece-overlay')!);
    expect(current.borderTopStyle).toBe('dashed');
    expect(current.borderTopWidth).toBe('3px');
    expect(current.borderTopColor).toBe('rgb(0, 0, 0)');
    expect(current.opacity).toBe('1');
    const premove = getComputedStyle(document.querySelector('.viz-premove-overlay')!);
    expect(premove.borderTopStyle).toBe('dotted');
    expect(premove.borderTopColor).toBe('rgb(0, 0, 0)');
    expect(premove.backgroundColor).toBe('rgba(0, 0, 0, 0)');
    expect(premove.opacity).toBe('1');
  });
});
