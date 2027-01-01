import { TestBed } from '@angular/core/testing';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { provideTranslateService } from '@ngx-translate/core';
import { MAT_DIALOG_DATA, MatDialogRef } from '@angular/material/dialog';
import { inFrame } from '../../testing/phone-frame';
import { applyTranslations, loadTranslations } from '../../testing/real-translations';
import { EbookTreeSaveDialogComponent, EbookTreeSaveDialogData } from './ebook-tree-save-dialog.component';

describe('EbookTreeSaveDialogComponent', () => {
  function make(data: EbookTreeSaveDialogData) {
    const close = jasmine.createSpy('close');
    TestBed.configureTestingModule({
      imports: [EbookTreeSaveDialogComponent],
      providers: [provideNoopAnimations(), provideTranslateService({ fallbackLang: 'en' }),
        { provide: MatDialogRef, useValue: { close } }, { provide: MAT_DIALOG_DATA, useValue: data }],
    });
    const f = TestBed.createComponent(EbookTreeSaveDialogComponent);
    f.detectChanges();
    return { f, c: f.componentInstance, el: f.nativeElement as HTMLElement, close };
  }
  const data: EbookTreeSaveDialogData = { name: 'Buch – 3. c3', canHere: true, colors: { all: 'w', here: 'b' }, counts: { all: 900, here: 40 } };

  it('Vorgabe „ab dieser Stellung“; die Farbe folgt dem Umfang, bis man sie selbst wählt', () => {
    const { c, close } = make(data);
    expect(c.scope()).toBe('here');
    expect(c.color()).toBe('b');
    c.setScope('all');
    expect(c.color()).toBe('w');
    c.setColor('b');
    c.setScope('here');
    c.setScope('all');
    expect(c.color()).toBe('b');
    c.submit();
    expect(close).toHaveBeenCalledWith({ name: 'Buch – 3. c3', color: 'b', scope: 'all' });
  });

  it('an der Grundstellung kein Umfang-Schalter; leerer Name speichert nicht', () => {
    const { c, el, close } = make({ ...data, canHere: false });
    expect(el.querySelector('.ets-scope')).toBeNull();
    expect(c.scope()).toBe('all');
    c.name = '  ';
    c.submit();
    expect(close).not.toHaveBeenCalled();
  });

  it('d15: bricht der Umfang am Handy um, füllen beide Segmente ihre Zeile', async () => {
    const de = await loadTranslations('de');
    const { el, f } = make(data);
    applyTranslations('de', de);
    f.detectChanges();
    const m = inFrame(el, 390, root => {
      root.style.cssText = 'display:block;width:316px';
      const right = (s: Element) => s.getBoundingClientRect().right;
      const group = root.querySelector('.ets-scope')!;
      const seg = Array.from(group.querySelectorAll('mat-button-toggle'));
      const second = seg[1].getBoundingClientRect().left - (group.getBoundingClientRect().left + group.clientLeft);
      return { second, group: right(group), segs: seg.map(right), rows: new Set(seg.map(s => s.getBoundingClientRect().top)).size };
    });
    expect(m.rows).withContext('umgebrochen').toBe(2);
    expect(Math.round(m.second)).withContext('Trennlinie unter dem Gruppenrand').toBe(-1);
    for (const r of m.segs) expect(Math.abs(m.group - r)).toBeLessThanOrEqual(2);
  });
});
