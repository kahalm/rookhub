import { TestBed } from '@angular/core/testing';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { TranslateService, provideTranslateService } from '@ngx-translate/core';
import { loadTranslations } from '../../../testing/real-translations';
import { CalcAnnotateCardComponent } from './calc-annotate-card.component';

describe('CalcAnnotateCardComponent', () => {
  async function render() {
    await TestBed.configureTestingModule({
      imports: [CalcAnnotateCardComponent],
      providers: [provideNoopAnimations(), provideTranslateService({ fallbackLang: 'en' })],
    }).compileComponents();
    // Wie der Stub der Seiten-Specs: die Übersetzung liefert den Schlüssel zurück.
    spyOn(TestBed.inject(TranslateService), 'instant').and.callFake(((k: string) => k) as never);
    const fixture = TestBed.createComponent(CalcAnnotateCardComponent);
    fixture.componentRef.setInput('san', 'Nxe5');
    fixture.componentRef.setInput('glyph', '!');
    fixture.detectChanges();
    return { fixture, c: fixture.componentInstance, el: fixture.nativeElement as HTMLElement };
  }

  // Aus calculation.component.spec.ts mitgezogen (Zerlegung Z20).
  it('erklärt jedes Symbol im Mouseover — Bedeutung plus Bedienhinweis', async () => {
    const { c } = await render();
    expect(c.evalTooltip('+−')).toBe('calc.eval.whiteWinning (calc.symbolToggleHint)');
    expect(c.evalTooltip('−+')).toBe('calc.eval.blackWinning (calc.symbolToggleHint)');
    expect(c.glyphTooltip('??')).toBe('calc.glyph.blunder (calc.symbolToggleHint)');
  });

  it('lässt keines der angebotenen Symbole ohne Erklärung', async () => {
    const { c } = await render();
    for (const g of c.glyphs) expect(c.glyphTooltip(g)).toContain('calc.glyph.');
    for (const e of c.evals()) expect(c.evalTooltip(e)).toContain('calc.eval.');
  });

  it('zeigt den Zug, markiert das gesetzte Symbol und meldet Klicks', async () => {
    const { c, el } = await render();
    expect(el.querySelector('.calc-annotate-target')!.textContent!.trim()).toBe('Nxe5');
    const on = Array.from(el.querySelectorAll('.calc-sym--on')).map(b => b.textContent!.trim());
    expect(on).toEqual(['!']);
    const picked: string[] = [];
    c.glyphPicked.subscribe(g => picked.push(g));
    c.cleared.subscribe(() => picked.push('clear'));
    (el.querySelectorAll('.calc-symbols')[0].querySelector('.calc-sym') as HTMLButtonElement).click();
    (el.querySelector('.calc-sym--clear') as HTMLButtonElement).click();
    expect(picked).toEqual([c.glyphs[0], 'clear']);
  });

  it('heißt wie die Karte im Analyseraum, nicht wie die Engine-Bewertung', async () => {
    const { el } = await render();
    expect(el.textContent).toContain('calc.annotate');
    for (const lang of ['de', 'hr', 'hu']) {
      const all = await loadTranslations(lang) as any;
      expect(all.calc.annotate).withContext(lang).toBe(all.analysisRoom.notes.title);
    }
  });

  it('commentOnly (Ausgangsstellung): nur das Kommentarfeld, keine Symbole (K28)', async () => {
    const { fixture, el } = await render();
    expect(el.querySelectorAll('.calc-symbols').length).toBe(2);
    fixture.componentRef.setInput('commentOnly', true);
    fixture.detectChanges();
    expect(el.querySelectorAll('.calc-sym').length).toBe(0);
    expect(el.querySelector('.calc-comment-row textarea')).not.toBeNull();
    expect(el.querySelector('.calc-annotate-head')!.textContent).toContain('calc.comment');
  });

  it('Kommentar: zweiseitiger Entwurf, Enter speichert', async () => {
    const { fixture, c, el } = await render();
    await fixture.whenStable();
    const input = el.querySelector('.calc-comment-row textarea') as HTMLTextAreaElement;
    input.value = 'gewinnt einen Bauern';
    input.dispatchEvent(new Event('input'));
    expect(c.comment()).toBe('gewinnt einen Bauern');
    let saved = 0;
    c.commentSaved.subscribe(() => saved++);
    const enter = new KeyboardEvent('keydown', { key: 'Enter', cancelable: true });
    input.dispatchEvent(enter);
    expect(saved).toBe(1);
    expect(enter.defaultPrevented).withContext('kein Zeilenumbruch').toBeTrue();
    expect(input.maxLength).toBe(500);
    fixture.componentRef.setInput('commentMaxLength', 4000);
    fixture.detectChanges();
    expect(input.maxLength).toBe(4000);
  });
});

describe('CalcAnnotateCardComponent Tippziele (d12-rk-live-bewertung-tippziele-klein)', () => {
  it('am Touch-Gerät Symbolknöpfe und Kommentarfeld mindestens 44 px', () => {
    const css = ((CalcAnnotateCardComponent as any).ɵcmp.styles as string[]).join('\n').replace(/\s+/g, '')
      .replace(/\[_ngcontent-%COMP%\]/g, '');
    const at = css.indexOf('@media(pointer:coarse)');
    expect(at).toBeGreaterThan(-1);
    const block = css.slice(at);
    expect(block).toContain('.calc-sym{min-width:44px;min-height:44px;}');
    expect(block).toMatch(/\.calc-comment-rowtextarea\{min-height:44px;/);
  });
});
