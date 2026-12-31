import { TestBed } from '@angular/core/testing';
import { provideTranslateService } from '@ngx-translate/core';
import { CommentPartsComponent } from './comment-parts.component';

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
});
