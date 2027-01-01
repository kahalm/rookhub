import { ComponentFixture, TestBed, fakeAsync, tick } from '@angular/core/testing';
import { NoopAnimationsModule } from '@angular/platform-browser/animations';
import { Router } from '@angular/router';
import { provideTranslateService } from '@ngx-translate/core';
import { Subject, of, throwError } from 'rxjs';
import { PositionComment, PositionCommentPlace, PositionCommentsResult, RepertoireScope, RepertoireService } from '../../../core/repertoire.service';
import { PENDING_POLL_MS } from '../position-repertoires.component';
import { lineKeyFromSans } from '../repertoire-line-key.util';
import { PositionCommentsComponent } from './position-comments.component';
import { COMMENTS_DELAY_MS, PositionNotesService } from './position-notes.service';

const SCOPE: RepertoireScope = { color: 'w', include: [], exclude: [] };
const K = 'repertoire.mergedTree.comments.';

const place = (over: Partial<PositionCommentPlace> = {}): PositionCommentPlace =>
  ({ repertoireId: 1, repertoireName: 'Testrepertoire', shared: false, chapter: 'Kapitel', lineName: 'Linie', gameIndex: 0, ply: 1, lineCount: 1, kind: 'chapter', ...over });

function comment(text: string, over: Partial<PositionComment> = {}): PositionComment {
  return { text, kind: 'chapter', places: [place()], ...over };
}
const result = (comments: PositionComment[], over: Partial<PositionCommentsResult> = {}): PositionCommentsResult =>
  ({ comments, truncated: false, pendingRepertoires: 0, ...over });

describe('PositionCommentsComponent', () => {
  let fixture: ComponentFixture<PositionCommentsComponent>;
  let answers: Subject<PositionCommentsResult>[];
  let api: jasmine.SpyObj<RepertoireService>;
  let router: jasmine.SpyObj<Router>;
  const el = () => fixture.nativeElement as HTMLElement;
  const texts = () => [...el().querySelectorAll('.text')].map(t => t.textContent);
  const answer = (r: PositionCommentsResult, i = answers.length - 1) => { answers[i].next(r); fixture.detectChanges(); };

  const PLACES_KEY = 'rh.repertoire.treeCommentPlaces';
  beforeEach(() => localStorage.setItem(PLACES_KEY, '1'));   // die meisten Fälle prüfen die Fundstellen
  afterEach(() => localStorage.removeItem(PLACES_KEY));

  function create(embedded: boolean, lazy = false): void {
    answers = [];
    api = jasmine.createSpyObj<RepertoireService>('RepertoireService', ['positionComments', 'getPgnText']);
    router = jasmine.createSpyObj<Router>('Router', ['navigate']);
    api.positionComments.and.callFake(() => { const s = new Subject<PositionCommentsResult>(); answers.push(s); return s; });
    TestBed.configureTestingModule({
      imports: [PositionCommentsComponent, NoopAnimationsModule],
      providers: [provideTranslateService(), PositionNotesService, { provide: RepertoireService, useValue: api }, { provide: Router, useValue: router }],
    });
    fixture = TestBed.createComponent(PositionCommentsComponent);
    el().style.width = '300px';
    fixture.componentRef.setInput('fen', 'A');
    fixture.componentRef.setInput('scope', SCOPE);
    fixture.componentRef.setInput('embedded', embedded);
    fixture.componentRef.setInput('lazy', lazy);
    fixture.detectChanges();
  }

  it('der eigene Kommentar trägt das Zeichen, der des Kurses nicht', () => {
    create(true);
    answer(result([comment('Kurs'), comment('Meins', { places: [place({ own: true })] })]));
    expect([...el().querySelectorAll('.text')].map(t => !!t.querySelector('.own'))).toEqual([false, true]);
  });

  it('fragt neben dem Brett erst, wenn die Stellung kurz steht; schon Gelesenes kommt sofort', fakeAsync(() => {
    create(false);
    tick(COMMENTS_DELAY_MS - 1);
    fixture.componentRef.setInput('fen', 'B'); fixture.detectChanges();
    tick(COMMENTS_DELAY_MS - 1);
    expect(api.positionComments).withContext('durchgeklickt').not.toHaveBeenCalled();
    tick(1);
    expect(api.positionComments).toHaveBeenCalledOnceWith('B', SCOPE);
    answer(result([comment('Eins')])); answers[0].complete(); fixture.detectChanges();
    expect(texts()).toEqual(['Eins']);
    expect(el().querySelector('.origin')!.textContent).toContain('Testrepertoire · Kapitel');
    fixture.componentRef.setInput('fen', 'C'); fixture.detectChanges();
    expect(texts()).toEqual([]);
    fixture.componentRef.setInput('fen', 'B'); fixture.detectChanges(); tick(0); fixture.detectChanges();
    expect(texts()).toEqual(['Eins']);
    expect(api.positionComments).toHaveBeenCalledTimes(1);
  }));

  it('mit `lazy` fragt er erst auf Knopfdruck, und nur für diese Stellung', () => {
    create(false, true);
    expect(api.positionComments).not.toHaveBeenCalled();
    expect(el().querySelector('.panel')).toBeNull();
    el().querySelector<HTMLButtonElement>('.ask')!.click(); fixture.detectChanges();
    expect(api.positionComments).toHaveBeenCalledOnceWith('A', SCOPE);
    fixture.componentRef.setInput('fen', 'B'); fixture.detectChanges();
    expect(el().querySelector('.ask')).not.toBeNull();
    expect(api.positionComments).toHaveBeenCalledTimes(1);
  });

  it('ein Satz um die Züge herum zeigt die Züge davor und danach, gleicher Text mit anderem Zug steht für sich', () => {
    create(true);
    answer(result([
      comment(', und das zählt, wenn Schwarz', { moveBefore: '4.Nc3', moveAfter: '4...d5' }),
      comment('ist ruhiger.', { moveBefore: '4.g3', moveAfter: null }),
      comment('Stärker ist', { moveAfter: '4.g3' }), comment('Stärker ist', { moveAfter: '4.h3' }),
    ]));
    el().querySelector<HTMLButtonElement>('.all')!.click();
    fixture.detectChanges();
    expect(texts()).toEqual(['4.Nc3, und das zählt, wenn Schwarz 4...d5', '4.g3 ist ruhiger.', 'Stärker ist 4.g3', 'Stärker ist 4.h3']);
    expect(el().querySelectorAll('.text .move').length).toBe(5);
  });

  it('eine späte Antwort einer verlassenen Stellung zählt nicht', () => {
    create(true);
    fixture.componentRef.setInput('fen', 'B');
    fixture.detectChanges();
    answer(result([comment('Alt')]), 0);
    expect(texts()).toEqual([]);
    answer(result([comment('Neu')]), 1);
    expect(texts()).toEqual(['Neu']);
  });

  it('Text bleibt Text', () => {
    create(true);
    answer(result([comment('<b>fett</b><img src=x>')]));
    expect(texts()).toEqual(['<b>fett</b><img src=x>']);
    expect(el().querySelector('.text b, .text img')).toBeNull();
  });

  it('eine einzige Linie steht gleich da und öffnet sich, bei mehreren das Gemeinsame', () => {
    localStorage.removeItem(PLACES_KEY);
    create(true);
    const one = { lineCount: 1 }, at = (id: number, chapter: string, lineCount = 1) => place({ repertoireId: id, repertoireName: 'R' + id, chapter, lineCount });
    answer(result([
      comment('Eine', { places: [place({ ...one, lineName: 'Die Linie' })] }),
      comment('Kapitel', { places: [at(1, 'K1'), at(1, 'K1', 13)] }),
      comment('Repertoire', { places: [at(1, 'K1'), at(1, 'K2')] }),
    ]));
    const rows = [...el().querySelectorAll<HTMLElement>('.comment')];
    expect(rows[0].querySelector('.origin .line')!.textContent).toBe('Die Linie');
    expect(rows[0].querySelector('.origin')!.hasAttribute('aria-expanded')).toBeFalse();
    expect(rows.slice(1).map(r => r.querySelector('.common')!.textContent)).toEqual(['R1 · K1', 'R1']);
    const origin = (...places: PositionCommentPlace[]) => fixture.componentInstance.origin(comment('x', { places }));
    expect(origin(at(1, 'K1'), at(1, 'K1', 13)).lines).toBe(14);
    expect(origin(at(1, 'K1'), at(2, 'K1'))).toEqual(jasmine.objectContaining({ common: '', repertoires: 2 }));
    api.getPgnText.and.returnValue(new Subject<string>());
    rows[0].querySelector<HTMLButtonElement>('.origin')!.click();
    expect(fixture.componentInstance.opening()).not.toBeNull();
  });

  it('schmal bricht die einzige Fundstelle um statt zu kürzen, breit bleibt sie eine Zeile (d16)', () => {
    create(true);
    answer(result([comment('Eins', { places: [place({ kind: 'variation', lineName: 'Eine lange erfundene Linie mit vielen Zügen und Namen',
      repertoireName: 'Ein erfundenes Repertoire', chapter: 'Ein ebenso langer Kapitelname zum Umbrechen' })] })]));
    const q = (sel: string) => el().querySelector<HTMLElement>('.origin.only ' + sel)!;
    el().style.width = '366px';
    for (const sel of ['.line', '.common']) expect(q(sel).scrollWidth).withContext(sel).toBeLessThanOrEqual(q(sel).clientWidth);
    expect(q('.common').getBoundingClientRect().top).toBeGreaterThanOrEqual(q('.line').getBoundingClientRect().bottom - 1);
    el().style.width = '600px';
    expect(q('.common').getBoundingClientRect().top).toBeLessThan(q('.line').getBoundingClientRect().bottom);
  });

  it('der Ladekreis der einzigen Fundstelle ändert ihre Höhe nicht und verdeckt keinen Text (d16)', () => {
    create(true);
    answer(result(['Kurz', 'Eine lange erfundene Linie mit vielen Zügen und noch mehr Namen'].map(lineName =>
      comment(lineName, { places: [place({ lineName, repertoireName: 'Ein erfundenes Repertoire', chapter: 'Ein ebenso langer Kapitelname zum Umbrechen' })] }))));
    api.getPgnText.and.returnValue(new Subject<string>());
    for (const width of [300, 366, 600]) for (const button of [...el().querySelectorAll<HTMLButtonElement>('.origin.only')]) {
      const where = `${width} px: ${button.textContent}`;
      el().style.width = `${width}px`;
      fixture.componentInstance.opening.set(null);
      fixture.detectChanges();
      const before = button.offsetHeight;
      button.click();
      fixture.detectChanges();
      const spinner = button.querySelector('mat-spinner')!.getBoundingClientRect();
      expect(button.offsetHeight).withContext(where).toBe(before);
      if (width < 480) for (const sel of ['.line', '.common'])
        expect(button.querySelector(sel)!.getBoundingClientRect().right).withContext(where).toBeLessThanOrEqual(spinner.left);
    }
  });

  it('mehrere Fundstellen sind eingeklappt, ein Klick öffnet sie bei allen Kommentaren und merkt es sich', () => {
    localStorage.removeItem(PLACES_KEY);
    create(true);
    answer(result([comment('Eins', { places: [place({ lineCount: 1 }), place({ lineCount: 13 })] }), comment('Zwei', { places: [place({ lineCount: 2 })] })]));
    expect(el().querySelector('.place')).toBeNull();
    el().querySelector<HTMLButtonElement>('.origin')!.click();
    fixture.detectChanges();
    expect(el().querySelectorAll('.place').length).toBe(3);
    expect(localStorage.getItem(PLACES_KEY)).toBe('1');
  });

  it('„mehr“ nur bei Texten über vier Zeilen oder vielen Fundstellen', async () => {
    create(true);
    const places = [1, 2, 3, 4].map(n => place({ repertoireId: n, repertoireName: 'R' + n, chapter: '', kind: 'variation' }));
    answer(result([comment('Kurz'), comment('Ein langer Satz. '.repeat(40)), comment('Überall', { places })]));
    await fixture.whenStable();
    fixture.detectChanges();
    const rows = [...el().querySelectorAll<HTMLElement>('.comment')];
    expect(rows.map(r => !!r.querySelector('.more'))).toEqual([false, true, true]);
    expect(rows[2].querySelectorAll('li').length).toBe(3);
    expect(rows[2].querySelectorAll('.mark').length).toBe(3);
    rows[1].querySelector<HTMLButtonElement>('.more')!.click();
    rows[2].querySelector<HTMLButtonElement>('.more')!.click();
    fixture.detectChanges();
    expect(rows[1].querySelector('.short')).toBeNull();
    expect(rows[1].querySelector('.more')!.textContent).toContain(K + 'less');
    expect(rows[2].querySelectorAll('li').length).toBe(4);
  });

  it('nennt die Linie, zählt die übrigen und öffnet sie an der Stelle', () => {
    create(true);
    const pgn = new Subject<string>();
    api.getPgnText.and.returnValue(pgn);
    answer(result([comment('Text', { places: [place({ gameIndex: 1, lineName: 'Zweite', ply: 2, lineCount: 5 }), place({ chapter: 'Anderes', lineName: '' })] })]));
    const buttons = [...el().querySelectorAll<HTMLButtonElement>('.place')];
    expect(buttons[0].querySelector('.line')!.textContent).toBe('Zweite');
    expect(buttons[0].querySelector('.others')!.textContent).toBe(K + 'otherLines');
    expect(buttons[1].querySelector('.line')!.textContent).toBe('positionInReps.unnamedLine');
    expect(buttons[1].querySelector('.others')).toBeNull();
    buttons[0].click();
    fixture.detectChanges();
    expect(buttons[0].disabled).toBeTrue();
    pgn.next('[Event "x"]\n[White "Erste"]\n[Black "Kapitel"]\n\n1. d4 d5 *\n\n[Event "x"]\n[White "Zweite"]\n[Black "Kapitel"]\n\n1. e4 e5 2. f4 *\n');
    fixture.detectChanges();
    expect(router.navigate).toHaveBeenCalledOnceWith(['/repertoires', 1], { queryParams: { line: lineKeyFromSans(['e4', 'e5', 'f4']), ply: 2 } });
    expect(buttons[0].disabled).toBeFalse();
  });

  it('nach einem Ladefehler öffnet sie nur das Repertoire, nach einem Zug nichts mehr', () => {
    create(true);
    const pgn = new Subject<string>();
    api.getPgnText.and.returnValue(pgn);
    answer(result([comment('Text')]));
    el().querySelector<HTMLButtonElement>('.origin')!.click();
    fixture.componentRef.setInput('fen', 'B');
    fixture.detectChanges();
    pgn.error({ status: 500 });
    expect(router.navigate).not.toHaveBeenCalled();
    answer(result([comment('Text')]));
    api.getPgnText.and.returnValue(throwError(() => ({ status: 500 })));
    el().querySelector<HTMLButtonElement>('.origin')!.click();
    expect(router.navigate).toHaveBeenCalledOnceWith(['/repertoires', 1], {});
  });

  it('zeigt zuerst drei, auf Knopfdruck alle', () => {
    create(true);
    answer(result(['1', '2', '3', '4', '5'].map(t => comment(t))));
    expect(texts().length).toBe(3);
    el().querySelector<HTMLButtonElement>('.all')!.click();
    fixture.detectChanges();
    expect(texts().length).toBe(5);
    expect(el().querySelector('.all')).toBeNull();
  });

  it('keine Kommentare, unvollständig, Fehler mit Wiederholen', () => {
    create(true);
    answer(result([], { truncated: true }));
    expect(el().querySelector('.none')).not.toBeNull();
    expect(el().querySelector('.truncated')).not.toBeNull();
    fixture.componentRef.setInput('fen', 'B');
    fixture.detectChanges();
    answers[1].error({ status: 500 });
    fixture.detectChanges();
    expect(el().querySelector('.none')).toBeNull();
    el().querySelector<HTMLButtonElement>('app-load-error .retry')!.click();
    fixture.detectChanges();
    answer(result([comment('Da')]));
    expect(texts()).toEqual(['Da']);
    expect(el().querySelector('app-load-error')).toBeNull();
  });

  it('fragt nach, solange Repertoires fehlen, und behält dabei, was dasteht', fakeAsync(() => {
    create(true);
    answer(result([comment('Eins')], { pendingRepertoires: 1 }));
    expect(el().querySelector('.pending')!.textContent).toContain(K + 'pendingOne');
    tick(PENDING_POLL_MS);
    fixture.detectChanges();
    expect(texts()).toEqual(['Eins']);
    answers[1].error({ status: 500 });
    fixture.detectChanges();
    expect(texts()).toEqual(['Eins']);
    tick(PENDING_POLL_MS);
    answer(result([comment('Eins'), comment('Zwei')]));
    expect(texts()).toEqual(['Eins', 'Zwei']);
    expect(el().querySelector('.pending')).toBeNull();
    tick(PENDING_POLL_MS * 2);
    expect(api.positionComments).toHaveBeenCalledTimes(3);
  }));

  it('„?“ aus dem PGN steht nicht an der Fundstelle, die Linie wird mit dem Rohwert gesucht', () => {
    create(true);
    const p = place({ chapter: '?', lineName: '?' });
    answer(result([comment('Eins', { places: [p] })]));
    // Eine einzige Fundstelle steht direkt unter dem Kommentar (.origin.only), nicht in der aufklappbaren Liste.
    expect(el().querySelector('.origin.only .line')!.textContent).toBe('positionInReps.unnamedLine');
    expect(el().querySelector('.origin.only .common')!.textContent).toBe('Testrepertoire');
    const resolve = spyOn(fixture.componentInstance['lineKeys'], 'resolve').and.returnValue(of('k'));
    el().querySelector<HTMLButtonElement>('.origin.only')!.click();
    expect(resolve.calls.mostRecent().args[1]).toBe(p);
  });
});
