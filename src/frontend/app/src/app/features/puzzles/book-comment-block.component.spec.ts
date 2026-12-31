import { TestBed } from '@angular/core/testing';
import { TranslateService, provideTranslateService } from '@ngx-translate/core';
import { BookCommentBlockComponent } from './book-comment-block.component';
import { CommentSegment } from './comment-variation.util';

describe('BookCommentBlockComponent (Zerlegung Z18)', () => {
  function make(inputs: Record<string, unknown>) {
    TestBed.configureTestingModule({
      imports: [BookCommentBlockComponent],
      providers: [provideTranslateService({ fallbackLang: 'en' })],
    });
    const fixture = TestBed.createComponent(BookCommentBlockComponent);
    for (const [k, v] of Object.entries(inputs)) fixture.componentRef.setInput(k, v);
    fixture.detectChanges();
    return { fixture, el: fixture.nativeElement as HTMLElement, c: fixture.componentInstance };
  }
  const seg: CommentSegment = { move: 'Nf3', fen: 'x', from: 'g1', to: 'f3' } as CommentSegment;

  it('rendert Absätze mit Zug-Chip; der Chip meldet die Variante', () => {
    const { el, c } = make({ hasLines: true, blocks: [[{ text: 'Gut ist ' }, seg]] });
    const picked: CommentSegment[] = [];
    c.movePicked.subscribe(s => picked.push(s));
    (el.querySelector('.cmt-move') as HTMLButtonElement).click();
    expect(picked).toEqual([seg]);
    expect(el.querySelector('.ctx-comment-expand')).toBeNull();
  });

  it('Zugschild in der Notation der Oberfläche (d15)', () => {
    const { fixture, el } = make({ hasLines: true, blocks: [[seg]] });
    TestBed.inject(TranslateService).use('de');
    fixture.changeDetectorRef.markForCheck();
    fixture.detectChanges();
    expect(el.querySelector('.cmt-move')!.textContent!.trim()).toBe('Sf3');
  });

  it('langer Kommentar: gekürzt mit „Ganz lesen“; nur Offline-Hinweis ohne Zeilen', () => {
    const { el, c } = make({ hasLines: true, blocks: [[{ text: 'lang' }]], long: true });
    let opened = 0;
    c.dialogOpened.subscribe(() => opened++);
    expect(el.querySelector('.ctx-comment')?.classList).toContain('ctx-comment-long');
    (el.querySelector('.ctx-comment-expand') as HTMLButtonElement).click();
    expect(opened).toBe(1);
    TestBed.resetTestingModule();
    const only = make({ hasLines: false, offlineLangStale: true });
    expect(only.el.querySelector('.ctx-comment')).toBeNull();
    expect(only.el.querySelector('.ctx-offline-lang')).not.toBeNull();
  });

  it('langer Kommentar scrollt statt abzuschneiden — untere Züge bleiben anklickbar (0.881.2)', () => {
    const many = Array.from({ length: 30 }, (_, i) => [{ text: `Zeile ${i} ` }, { ...seg, move: `M${i}` } as CommentSegment]);
    const { el, c } = make({ hasLines: true, blocks: many, long: true });
    document.body.appendChild(el);
    try {
      const text = el.querySelector('.ctx-comment-text') as HTMLElement;
      expect(getComputedStyle(text).overflowY).toBe('auto');
      expect(text.scrollHeight).toBeGreaterThan(text.clientHeight);
      const last = el.querySelectorAll('.cmt-move')[29] as HTMLButtonElement;
      last.scrollIntoView();
      const r = last.getBoundingClientRect();
      const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      expect(hit).toBe(last);
      const picked: string[] = [];
      c.movePicked.subscribe(s => picked.push(s.move!));
      last.click();
      expect(picked).toEqual(['M29']);
    } finally { el.remove(); }
  });

  // Zweispaltig (Wunsch 2026-12-01): ohne feste ~5-Zeilen-Kürzung — die Höhe kommt aus --rh-comment-max (Brett-Höhe).
  it('fit: keine feste Kürzung, Höhe aus --rh-comment-max; Klick in den Text öffnet nur, wenn er nicht passt', () => {
    const many = Array.from({ length: 30 }, (_, i) => [{ text: `Zeile ${i} ` }]);
    const { el, c } = make({ hasLines: true, blocks: many, long: false, fit: true });
    document.body.appendChild(el);
    try {
      const text = el.querySelector('.ctx-comment-text') as HTMLElement;
      expect(el.querySelector('.ctx-comment')?.classList).toContain('ctx-comment-fit');
      expect(getComputedStyle(text).maxHeight).toBe('none');
      expect(el.querySelector('.ctx-comment-expand')).toBeNull();
      let clicks = 0;
      c.bodyClicked.subscribe(() => clicks++);
      text.click();
      expect(clicks).withContext('passt ganz hinein → kein Fenster').toBe(0);
      el.style.setProperty('--rh-comment-max', '100px');
      expect(getComputedStyle(text).maxHeight).toBe('100px');
      expect(getComputedStyle(text).overflowY).toBe('auto');
    } finally { el.remove(); }
  });

  it('gekürzter Kommentar zeigt den Weiterscroll-Schatten (ein- und zweispaltig), ein kurzer nicht (d13, d14)', () => {
    for (const inputs of [{ long: true }, { long: true, fit: true }]) {
      const { el } = make({ hasLines: true, blocks: [[{ text: 'lang' }]], ...inputs });
      const s = getComputedStyle(el.querySelector('.ctx-comment-text')!);
      expect(s.backgroundImage).toContain('radial-gradient');
      expect(s.backgroundAttachment).toBe('local, scroll');
      expect(s.maskImage).toBe('none');
      TestBed.resetTestingModule();
    }
    for (const inputs of [{}, { long: false, fit: true }]) {   // zweispaltig blieb sonst eine helle Haarlinie unter dem Text
      const { el } = make({ hasLines: true, blocks: [[{ text: 'kurz' }]], ...inputs });
      expect(getComputedStyle(el.querySelector('.ctx-comment-text')!).backgroundImage).toBe('none');
      TestBed.resetTestingModule();
    }
  });
});
