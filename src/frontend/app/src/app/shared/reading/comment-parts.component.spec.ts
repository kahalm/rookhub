import { TestBed } from '@angular/core/testing';
import { provideTranslateService } from '@ngx-translate/core';
import { CommentPartsComponent } from './comment-parts.component';
import { setSanNotation } from '../chess/san-notation';
import { useRealTranslations } from '../../testing/real-translations';

describe('CommentPartsComponent', () => {
  it('der eigene Kommentar steht in einem Feld für sich, seine Züge bleiben Knöpfe', () => {
    TestBed.configureTestingModule({ imports: [CommentPartsComponent], providers: [provideTranslateService()] });
    const f = TestBed.createComponent(CommentPartsComponent), el = f.nativeElement as HTMLElement, picked: unknown[] = [];
    const move = { move: '1…c5' };
    f.componentInstance.pick.subscribe(p => picked.push(p));
    f.componentRef.setInput('parts', [{ text: 'Kurs' }]);
    f.detectChanges();
    expect(el.querySelector('.rh-own-comment')).toBeNull();
    f.componentRef.setInput('parts', [{ text: 'Kurs' }, { own: true, text: '\n' }, { text: 'Auch ' }, move]);
    f.detectChanges();
    const own = el.querySelector('.rh-own-comment')!;
    expect(own.textContent).toContain('Auch 1…c5');
    expect(own.textContent).not.toContain('Kurs');
    own.querySelector<HTMLButtonElement>('.cmt-move')!.click();
    expect(picked).toEqual([move]);
  });

  it('d15-rk-kommentar-zugschild-englisch: Zugschilder in der gewählten Zugschreibweise, Figurensymbole mit vorgelesenem Text', async () => {
    TestBed.configureTestingModule({ imports: [CommentPartsComponent], providers: [provideTranslateService()] });
    await useRealTranslations('de');
    const f = TestBed.createComponent(CommentPartsComponent), picked: unknown[] = [];
    const move = { move: '3.Nf3' };
    f.componentInstance.pick.subscribe(p => picked.push(p));
    f.componentRef.setInput('parts', [{ text: 'Besser ist ' }, move]);
    f.detectChanges();
    const button = (f.nativeElement as HTMLElement).querySelector<HTMLButtonElement>('.cmt-move')!;
    expect(button.textContent).toBe('3.Sf3');
    expect(button.getAttribute('aria-label')).toBeNull();
    button.click();
    expect(picked).toEqual([move]);
    setSanNotation('figurine');
    try {
      f.componentRef.setInput('parts', [{ text: 'Besser ist ' }, { ...move }]);
      f.detectChanges();
      const figurine = (f.nativeElement as HTMLElement).querySelector('.cmt-move')!;
      expect(figurine.textContent).not.toContain('S');
      expect(figurine.getAttribute('aria-label')).toBe('3.Sf3');
    } finally { setSanNotation('language'); }
  });
});
