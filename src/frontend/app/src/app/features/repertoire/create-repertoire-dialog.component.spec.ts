import { TestBed } from '@angular/core/testing';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { provideTranslateService } from '@ngx-translate/core';
import { MatDialogRef, MAT_DIALOG_DATA } from '@angular/material/dialog';
import { CreateRepertoireDialogComponent } from './create-repertoire-dialog.component';
import { Repertoire } from '../../core/models';

describe('CreateRepertoireDialogComponent', () => {
  function build(data: Repertoire | null): CreateRepertoireDialogComponent {
    TestBed.configureTestingModule({
      providers: [
        { provide: MatDialogRef, useValue: { close: () => {} } },
        { provide: MAT_DIALOG_DATA, useValue: data },
      ],
    });
    return TestBed.runInInjectionContext(() => new CreateRepertoireDialogComponent(
      TestBed.inject(MatDialogRef),
      TestBed.inject(MAT_DIALOG_DATA),
    ));
  }

  it('neue Repertoires sind standardmäßig für die Extension aktiviert', () => {
    const c = build(null);
    expect(c.editMode).toBeFalse();
    expect(c.useForExtension).toBeTrue();
  });

  it('übernimmt useForExtension aus den Bearbeiten-Daten', () => {
    const rep = { id: 1, name: 'R', description: null, isPublic: false, kind: 1,
      fileCount: 0, useForExtension: false, createdAt: '', updatedAt: '' } as Repertoire;
    const c = build(rep);
    expect(c.editMode).toBeTrue();
    expect(c.useForExtension).toBeFalse();
  });

  it('Sperren lässt Ergänzungen zu; wer schon ganz gesperrt hat, bleibt es', () => {
    const rep = { id: 1, name: 'R', description: null, isPublic: false, kind: 1, fileCount: 0, useForExtension: true, createdAt: '', updatedAt: '' } as Repertoire;
    const c = build(rep);
    c.lock(true);
    expect([c.ownEditsLocked, c.ownLinesAllowed]).toEqual([true, true]);
    TestBed.resetTestingModule();
    expect(build({ ...rep, ownEditsLocked: true }).ownLinesAllowed).toBeFalse();
    TestBed.resetTestingModule();
    expect(build({ ...rep, ownEditsLocked: true, ownLinesAllowed: true }).ownLinesAllowed).toBeTrue();
  });

  it('Farbe: Vorgabe Automatisch, beim Bearbeiten die gesetzte; Hinweis nur bei anders erkannten Kapiteln', () => {
    expect(build(null).color).toBe('auto');
    TestBed.resetTestingModule();
    const c = build({ id: 1, name: 'R', description: null, isPublic: false, kind: 1, fileCount: 0, useForExtension: true,
      createdAt: '', updatedAt: '', color: 'b' } as Repertoire);
    expect(c.color).toBe('b');
    expect(c.otherChapters()).toBe(0);   // noch keine Auskunft
    c.detected.set({ white: 3, black: 5 });
    expect(c.otherChapters()).toBe(3);
    c.color = 'w';
    expect(c.otherChapters()).toBe(5);
    c.color = 'auto';
    expect(c.otherChapters()).toBe(0);
    const close = spyOn(c.dialogRef, 'close');
    c.save();
    expect(close.calls.mostRecent().args[0]).toEqual(jasmine.objectContaining({ color: 'auto' }));
  });

  it('drei unabhängige Schalter: neu alle an, beim Bearbeiten wie gespeichert', () => {
    const uses = (data: Repertoire | null) => {
      TestBed.resetTestingModule();
      const c = build(data), close = spyOn(c.dialogRef, 'close');
      c.save();
      const { useForReview, useForExtension, useForPreparation } = close.calls.mostRecent().args[0];
      return [useForReview, useForExtension, useForPreparation];
    };
    const rep = (extra: object) => ({ id: 1, name: 'R', description: null, kind: 1, useForExtension: false, ...extra }) as unknown as Repertoire;
    expect(uses(null)).toEqual([true, true, true]);
    expect(uses(rep({ useForReview: false, useForPreparation: true }))).toEqual([false, false, true]);
    expect(uses(rep({}))).withContext('ältere Antwort ohne die neuen Felder').toEqual([true, false, false]);
  });

  describe('Layout (gemeldet 2026-10-07)', () => {
    function render(): HTMLElement {
      TestBed.configureTestingModule({
        imports: [CreateRepertoireDialogComponent],
        providers: [
          provideNoopAnimations(),
          provideTranslateService({ fallbackLang: 'en' }),
          { provide: MatDialogRef, useValue: { close: () => {} } },
          { provide: MAT_DIALOG_DATA, useValue: null },
        ],
      });
      const f = TestBed.createComponent(CreateRepertoireDialogComponent);
      f.detectChanges();
      return f.nativeElement as HTMLElement;
    }

    it('der Hinweis zur Chessable-Kurs-ID nimmt Platz im Fluss ein, statt über die Checkbox zu laufen', () => {
      const el = render();
      const field = el.querySelector('mat-form-field.course-id');
      expect(field).withContext('Feld der Kurs-ID').not.toBeNull();
      // feste Unterzeile = Hinweis absolut positioniert und überlappt alles darunter
      expect(field!.querySelector('.mat-mdc-form-field-subscript-dynamic-size')).not.toBeNull();
      // und nachgemessen: der (mehrzeilige) Hinweis endet über der Checkbox „Öffentlich"
      const hint = field!.querySelector('mat-hint') as HTMLElement;
      const checkbox = el.querySelector('mat-checkbox[name="isPublic"]') as HTMLElement;
      hint.textContent = 'Numerische Kurs-ID aus der Chessable-URL (z. B. 12345). Verknüpft dieses Repertoire mit einem Chessable-Kurs.';
      (el.querySelector('.dialog-form') as HTMLElement).style.width = '300px';
      expect(hint.getBoundingClientRect().bottom).toBeLessThanOrEqual(checkbox.getBoundingClientRect().top);
    });

    it('der Inhalt ist der Scroll-Bereich und zeigt am Rand, dass noch etwas kommt', () => {
      const el = render();
      const content = el.querySelector('mat-dialog-content');
      expect(content?.classList).toContain('rh-scroll-hint');
      // der Hinweis unter den Schaltern steht IM Scroll-Bereich, nicht in der Knopfleiste
      expect(content?.querySelector('.ext-note')).not.toBeNull();
      expect(el.querySelector('mat-dialog-actions .ext-note')).toBeNull();
    });

    // d7-rk-dialog-hint-kontrast: currentColor 60 % war im Dialog doppelt abgeblasst (≈ 3,1:1) — jetzt im Ton von mat-hint.
    it('d7: der Extension-Hinweis hat denselben Ton wie mat-hint (on-surface-variant), nicht currentColor 60 %', () => {
      const el = render();
      const note = el.querySelector('.ext-note') as HTMLElement;
      const probe = document.createElement('span');
      probe.style.color = 'var(--mat-sys-on-surface-variant)';
      note.parentElement!.appendChild(probe);
      expect(getComputedStyle(note).color).toBe(getComputedStyle(probe).color);
      expect(getComputedStyle(note).color).not.toMatch(/rgba|color\(/);   // deckend, nicht gemischt
      probe.remove();
    });
    it('d12-rk-dialog-knopf-gesperrt-ohne-grund: ohne Namen steht der Grund links in der Knopfleiste, mit Namen nicht', () => {
      const el = render();
      expect(el.querySelector('mat-dialog-actions .why')?.textContent).toContain('repertoire.dialog.needName');
    });
  });
});

/** C-012: Schalter „Eigene Änderungen sperren“ nur beim Bearbeiten. */
describe('CreateRepertoireDialogComponent Sperre', () => {
  function render(data: Partial<Repertoire> | null) {
    const close = jasmine.createSpy('close');
    TestBed.configureTestingModule({
      imports: [CreateRepertoireDialogComponent],
      providers: [
        provideNoopAnimations(), provideTranslateService({ fallbackLang: 'en' }),
        { provide: MatDialogRef, useValue: { close } },
        { provide: MAT_DIALOG_DATA, useValue: data },
      ],
    });
    const f = TestBed.createComponent(CreateRepertoireDialogComponent);
    f.componentInstance.name ||= 'Neu';
    f.detectChanges();
    const el = f.nativeElement as HTMLElement;
    const save = () => (el.querySelector('mat-dialog-actions button[color="primary"]') as HTMLButtonElement).click();
    return { f, el, close, save };
  }
  const rep = (extra: object = {}): Partial<Repertoire> =>
    ({ id: 1, name: 'R', description: null, isPublic: false, kind: 0, useForExtension: false, chessableCourseId: null, ...extra });

  it('beim Anlegen weder Schalter noch Feld', () => {
    const { el, close, save } = render(null);
    expect(el.querySelector('.lock-toggle')).toBeNull();
    save();
    expect('ownEditsLocked' in close.calls.mostRecent().args[0]).toBeFalse();
  });

  it('beim Bearbeiten: Schalter übernimmt und liefert den Zustand, ohne Chessable-Hinweis', () => {
    const { f, el, close, save } = render(rep({ ownEditsLocked: true }));
    expect(el.textContent).toContain('repertoire.lock.toggle');
    expect(el.textContent).not.toContain('repertoire.lock.chessableHint');
    save();
    expect(close.calls.mostRecent().args[0].ownEditsLocked).toBeTrue();
    (el.querySelector('.lock-toggle button') as HTMLButtonElement).click();
    f.detectChanges();
    save();
    expect(close.calls.mostRecent().args[0].ownEditsLocked).toBeFalse();
  });

  it('Häkchen und Schalter stehen an einer Kante', () => {
    const { el } = render(rep());
    const left = (sel: string) => el.querySelector(sel)!.getBoundingClientRect().left;
    expect(Math.abs(left('.mdc-checkbox__background') - left('.mdc-switch'))).toBeLessThanOrEqual(1);
  });

  it('Farbhinweis: ein Kapitel in der Einzahl, mehrere in der Mehrzahl', () => {
    for (const [color, key] of [['w', 'colorOtherBlack'], ['b', 'colorOtherWhite']] as const) {
      for (const n of [1, 2]) {
        TestBed.resetTestingModule();
        const { f, el } = render(rep({ color }));
        f.componentInstance.detected.set({ white: n, black: n });
        f.changeDetectorRef.markForCheck();
        f.detectChanges();
        expect(el.querySelector('.color-other')!.textContent!.trim()).toBe(`repertoire.dialog.${key}${n === 1 ? 'One' : ''}`);
      }
    }
  });

  it('Chessable-Repertoire: Hinweis unter dem Schalter', () => {
    const { el } = render(rep({ chessableCourseId: '5' }));
    expect(el.textContent).toContain('repertoire.lock.chessableHint');
  });

  it('Enter im Namensfeld legt an, ohne Namen nicht', async () => {
    const { f, el, close } = render(null);
    await f.whenStable();   // ngModel im Formular meldet sich erst danach an
    const input = el.querySelector('input[name="name"]') as HTMLInputElement;
    const enter = (value: string) => {
      input.value = value;
      input.dispatchEvent(new Event('input'));
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    };
    enter('  ');
    expect(close).not.toHaveBeenCalled();
    enter('Muster');
    expect(close.calls.mostRecent().args[0].name).toBe('Muster');
  });
});
