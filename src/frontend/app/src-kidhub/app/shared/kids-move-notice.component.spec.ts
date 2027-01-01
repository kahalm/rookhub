import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideTranslateService } from '@ngx-translate/core';
import { useRealTranslations } from '@rh/testing/real-translations';
import { KidsMoveNotice, KidsMoveService } from '../core/kids-move.service';
import { KidsMoveNoticeComponent } from './kids-move-notice.component';

describe('KidsMoveNoticeComponent', () => {
  const notice = signal<KidsMoveNotice | null>(null);
  const retry = jasmine.createSpy('retry');
  const reply = jasmine.createSpy('reply');
  function render() {
    notice.set(null);
    retry.calls.reset();
    TestBed.configureTestingModule({
      imports: [KidsMoveNoticeComponent],
      providers: [provideTranslateService({ fallbackLang: 'en' }),
        { provide: KidsMoveService, useValue: { notice, retry, reply, name: signal('Maximiliane-Magdalena'), dismiss: () => notice.set(null) } }],
    });
    const f = TestBed.createComponent(KidsMoveNoticeComponent);
    f.detectChanges();
    return { f, el: f.nativeElement as HTMLElement };
  }

  it('sagt jede Meldung in allen vier Sprachen, passt in 360 px, Knoepfe mindestens 44 px', async () => {
    const { f, el } = render();
    document.body.appendChild(el);
    el.style.width = '360px';
    try {
      expect(el.querySelector('[role=status]')).withContext('Statusbereich steht schon vorher').not.toBeNull();
      for (const lang of ['de', 'en', 'hr', 'hu']) {
        await useRealTranslations(lang);
        for (const kind of ['done', 'account', 'unsynced', 'tooBig', 'failed', 'waiting', 'whose', 'again'] as const) {
          notice.set(kind);
          f.detectChanges();
          const note = el.querySelector<HTMLElement>('.note')!;
          expect(note.textContent).withContext(lang).not.toContain('kids.');
          expect(note.scrollWidth).withContext(`${lang} ${kind}`).toBeLessThanOrEqual(note.clientWidth);
          const buttons = { failed: 1, unsynced: 1, whose: 2, again: 2 }[kind as string] ?? 0;
          expect(el.querySelectorAll('.again').length).withContext(kind).toBe(buttons);
          expect(note.textContent!.includes('Maximiliane-Magdalena')).withContext(kind).toBe(kind === 'whose');
          el.querySelectorAll('button').forEach(btn => expect(btn.getBoundingClientRect().height).toBeGreaterThanOrEqual(44));
        }
      }
    } finally { el.remove(); }
  });

  it('Ja und Nein antworten', () => {
    const { f, el } = render();
    notice.set('whose');
    f.detectChanges();
    el.querySelectorAll<HTMLButtonElement>('.again').forEach(b => b.click());
    expect(reply.calls.allArgs()).toEqual([[true], [false]]);
  });

  it('nicht mitten im Spiel; „Nochmal" und Schliessen', () => {
    const { f, el } = render();
    notice.set('failed');
    f.componentRef.setInput('playing', true);
    f.detectChanges();
    expect(el.querySelector('.note')).toBeNull();
    f.componentRef.setInput('playing', false);
    f.detectChanges();
    el.querySelector<HTMLButtonElement>('.again')!.click();
    expect(retry).toHaveBeenCalledTimes(1);
    el.querySelector<HTMLButtonElement>('.close')!.click();
    f.detectChanges();
    expect(el.querySelector('.note')).toBeNull();
  });
});
