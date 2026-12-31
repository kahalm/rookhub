import { TestBed } from '@angular/core/testing';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { provideTranslateService } from '@ngx-translate/core';
import { RoomNotesCardComponent } from './room-notes-card.component';
import { RoomComment } from './analysis-room.models';
import { inFrame } from '../../../testing/phone-frame';

const mine: RoomComment = { id: 'c1', path: ['e2e4'], text: 'meins', by: 'me', name: 'Ich', at: '2026-12-01T10:00:00Z' };
const theirs: RoomComment = { id: 'c2', path: ['e2e4'], text: 'fremd', by: 'ben', name: 'Ben', at: '2026-12-01T10:01:00Z', edited: '2026-12-01T10:02:00Z' };

describe('RoomNotesCardComponent', () => {
  function make(inputs: Record<string, unknown>) {
    TestBed.configureTestingModule({
      imports: [RoomNotesCardComponent],
      providers: [provideNoopAnimations(), provideTranslateService({ fallbackLang: 'en' })],
    });
    const fixture = TestBed.createComponent(RoomNotesCardComponent);
    for (const [k, v] of Object.entries(inputs)) fixture.componentRef.setInput(k, v);
    fixture.detectChanges();
    return { fixture, c: fixture.componentInstance, el: fixture.nativeElement as HTMLElement };
  }

  it('Kommentar ohne Namen: neutrale Angabe statt des Namens', () => {
    const { el } = make({ label: '1.e4', glyph: '', comments: [{ ...mine, name: '' }], canEdit: false, mayEdit: () => false });
    expect(el.querySelector('.author')!.textContent).toBe('analysisRoom.deletedAccount');
  });

  it('Bearbeiter: Symbol umschalten (nochmal = löschen), Kommentar schicken, nur eigene ändern', () => {
    const { fixture, c, el } = make({
      label: '1.e4', glyph: '!', comments: [mine, theirs], canEdit: true, mayEdit: (x: RoomComment) => x.by === 'me',
    });
    const glyphs: string[] = [];
    c.glyphPicked.subscribe(g => glyphs.push(g));
    const buttons = [...el.querySelectorAll<HTMLButtonElement>('button.glyph')];
    expect(buttons.map(b => b.textContent!.trim())).toEqual(['!!', '!', '!?', '?!', '?', '??']);
    buttons[1].click();   // „!“ ist an → löschen
    buttons[0].click();
    expect(glyphs).toEqual(['', '!!']);

    const items = [...el.querySelectorAll('li.comment')];
    expect(items.length).toBe(2);
    expect(items[0].querySelectorAll('button').length).toBe(2);      // eigener: ändern + löschen
    expect(items[1].querySelectorAll('button').length).toBe(0);      // fremder: nichts
    expect(items[1].textContent).toContain('Ben');

    const added: string[] = [];
    c.add.subscribe(t => added.push(t));
    c.draft = '  Neue Idee ';
    c.submit();
    expect(added).toEqual(['Neue Idee']);
    expect(c.draft).toBe('');

    const removed: string[] = [];
    c.remove.subscribe(id => removed.push(id));
    (items[0].querySelectorAll('button')[1] as HTMLButtonElement).click();
    expect(removed).toEqual(['c1']);

    const edits: { id: string; text: string }[] = [];
    c.edit.subscribe(e => edits.push(e));
    c.startEdit(mine);
    fixture.detectChanges();
    c.editText = 'geändert';
    c.saveEdit(mine);
    expect(edits).toEqual([{ id: 'c1', text: 'geändert' }]);
  });

  it('Zuschauer: keine Symbole, kein Eingabefeld, nur lesen', () => {
    const { el } = make({ label: '1.e4', comments: [theirs], canEdit: false });
    expect(el.querySelector('button.glyph')).toBeNull();
    expect(el.querySelector('input')).toBeNull();
    expect(el.textContent).toContain('fremd');
  });

  it('Formen löschen: eigene immer, alle nur mit Leitung', () => {
    const a = make({ canEdit: true, hasMyShapes: true, hasShapes: true, mayModerate: false });
    expect(a.el.querySelectorAll('.shape-actions button').length).toBe(1);
    TestBed.resetTestingModule();
    const b = make({ canEdit: true, hasMyShapes: false, hasShapes: true, mayModerate: true });
    const cleared: string[] = [];
    b.c.clearAll.subscribe(() => cleared.push('all'));
    (b.el.querySelector('.shape-actions button') as HTMLButtonElement).click();
    expect(cleared).toEqual(['all']);
  });

  it('an der Ausgangsstellung kein Zug-Symbol', () => {
    const { el } = make({ isRoot: true, canEdit: true });
    expect(el.querySelector('button.glyph')).toBeNull();
    expect(el.querySelector('input')).not.toBeNull();
  });

  it('Zeichenhinweis (rechte Maustaste) nur mit Maus, nicht am Touch-Gerät', () => {
    const { el } = make({ canEdit: true });
    const shown = (finger: boolean) => inFrame(el, 390, root => getComputedStyle(root.querySelector('.draw-hint')!).display, 844, finger);
    expect(shown(false)).toBe('block');
    expect(shown(true)).toBe('none');
  });
});
