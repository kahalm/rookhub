import { ComponentFixture, TestBed, discardPeriodicTasks, fakeAsync, flushMicrotasks, tick } from '@angular/core/testing';
import { HttpErrorResponse } from '@angular/common/http';
import { Router } from '@angular/router';
import { HandoffService } from '@rh/core/handoff.service';
import { PLAYER_CARD_API } from './player-card-api';
import { Deviations, TRAINING_LINES_ALL, TRAINING_LINES_KEY, TRAINING_LINES_TAKE_KEY, TrainingLines } from './training-lines';
import { TrainingLinesComponent } from './training-lines.component';
import { ConfirmService } from '@rh/shared/confirm-dialog/confirm-dialog.component';
import { TranslateService } from '@ngx-translate/core';
import { of } from 'rxjs';

const DATA: TrainingLines = {
  repertoires: [{ id: 7, name: 'Sizilianisch (Weiß)', colors: ['w'] }, { id: 9, name: 'Französisch', colors: ['w', 'b'] }],
  repertoire: 7, color: 'w', colors: ['w', 'b'], games: 12, total: 4, more: 1,
  lines: [
    { key: 'lA', end: 'x', start: null, chapter: 'Najdorf', repertoireId: 7, repertoireName: 'Sizilianisch (Weiß)', moves: ['e4', 'c5', 'Nf3', 'd6'], probability: 0.5, reached: 6, lastYear: 2025,
      neverReached: false, matched: 2, missing: 0, prefixProbability: 0.5, prefixReached: 6, source: 'own', ownMoves: 2, lichessMoves: 0, lichessFrom: null, pending: false },
    { key: 'lB', end: 'y', start: null, chapter: '', repertoireId: 7, repertoireName: 'Sizilianisch (Weiß)', moves: ['e4', 'e5', 'Nf3', 'Nc6', 'Bb5'], probability: 0.0004, reached: 1, lastYear: 2019,
      neverReached: false, matched: 2, missing: 0, prefixProbability: 0.0004, prefixReached: 1, source: 'own', ownMoves: 2, lichessMoves: 0, lichessFrom: null, pending: false },
    { key: 'lD', end: 'w', start: null, chapter: 'Drache', repertoireId: 7, repertoireName: 'Sizilianisch (Weiß)', moves: ['e4', 'c5', 'Nf3', 'd6', 'd4', 'cxd4', 'Nxd4', 'g6'], probability: 0, reached: 0,
      lastYear: null, neverReached: false, matched: 3, missing: 1, prefixProbability: 0.12, prefixReached: 4, source: 'none', ownMoves: 2, lichessMoves: 0, lichessFrom: null, pending: false },
    { key: 'lC', end: 'z', start: null, chapter: '', repertoireId: 9, repertoireName: 'Französisch', moves: ['e4', 'c6', 'd4', 'd5'], probability: 0, reached: 0, lastYear: null,
      neverReached: true, matched: 0, missing: 2, prefixProbability: 0, prefixReached: 12, source: 'none', ownMoves: 2, lichessMoves: 0, lichessFrom: null, pending: false },
  ],
};

const DEVS: Deviations = {
  repertoires: DATA.repertoires, repertoire: 7, color: 'w', colors: ['w', 'b'], games: 12, elo: 2100, total: 23, more: 21, positions: {},
  deviations: [
    { path: ['e4', 'c5', 'Nf3', 'd6', 'd4', 'cxd4', 'Nxd4', 'Nf6', 'Nc3'], fen: 'x', san: 'Nc6', games: 7, reached: 9, lastYear: 2024, repertoire: ['a6'] },
    { path: ['e4'], fen: 'y', san: 'e6', games: 1, reached: 12, lastYear: null, repertoire: ['c5'] },
  ],
};

describe('TrainingLinesComponent', () => {
  let fixture: ComponentFixture<TrainingLinesComponent>;
  let trainingLines: jasmine.Spy;
  let trainerParams: jasmine.Spy | undefined;
  let router: jasmine.SpyObj<Router>;
  let handoff: { rookHubUrl: string | null; jumpToRookHub: jasmine.Spy };
  let trainingRepertoire: jasmine.Spy;
  let deviations: jasmine.Spy;
  let confirmAsk: jasmine.Spy;
  let lang: string | undefined;
  let partialScope: { loaded: number; total: number; since: string | null } | null = null;
  const el = () => fixture.nativeElement as HTMLElement;
  const buttons = (text: string) => Array.from(el().querySelectorAll<HTMLButtonElement>('button')).filter(b => b.textContent?.includes(text));

  function build(withPrepParams = false): void {
    trainingLines = jasmine.createSpy('trainingLines').and.resolveTo(DATA);
    trainingRepertoire = jasmine.createSpy('trainingRepertoire').and.resolveTo({ id: 501, name: 'Prep: Huber, Franz 2026', lines: 4, replaced: false });
    confirmAsk = jasmine.createSpy('ask').and.returnValue(of(true));
    deviations = jasmine.createSpy('deviations').and.resolveTo(DEVS);
    trainerParams = withPrepParams ? jasmine.createSpy('trainerParams').and.returnValue({ opponent: 'prep:42', all: 'true' }) : undefined;
    router = jasmine.createSpyObj<Router>('Router', ['navigate']);
    router.navigate.and.resolveTo(true);
    handoff = { rookHubUrl: null, jumpToRookHub: jasmine.createSpy('jumpToRookHub').and.resolveTo() };
    const api = { card: jasmine.createSpy(), profile: jasmine.createSpy(), recent: jasmine.createSpy(), tree: jasmine.createSpy(),
      pgn: jasmine.createSpy(), trainingLines, trainingRepertoire, deviations, ...(trainerParams ? { trainerParams } : {}),
      partialScope: () => partialScope };
    const translate = { getCurrentLang: () => lang,
      instant: (k: string, p: Record<string, unknown>) => k === 'prep.trainingRepertoire.button' ? `Show me lines to train (${p['side']})`
        : k === 'prep.trainingRepertoire.asWhite' ? 'me with White'
        : k === 'prep.trainingRepertoire.confirm' ? `Create ${p['name']}?` : k };
    TestBed.configureTestingModule({ imports: [TrainingLinesComponent], providers: [
      { provide: PLAYER_CARD_API, useValue: api }, { provide: Router, useValue: router }, { provide: HandoffService, useValue: handoff },
      { provide: ConfirmService, useValue: { ask: confirmAsk } }, { provide: TranslateService, useValue: translate },
    ] });
    fixture = TestBed.createComponent(TrainingLinesComponent);
    fixture.componentRef.setInput('key', withPrepParams ? '42' : '1606921');
    fixture.componentRef.setInput('name', 'Huber, Franz');
    fixture.componentRef.setInput('filter', { source: 'both', speeds: ['blitz'], years: 3, withUnsure: false });
    fixture.detectChanges();
  }

  async function openSection(): Promise<void> {
    el().querySelector<HTMLButtonElement>('button.tl-toggle')!.click();
    await fixture.whenStable();
    fixture.detectChanges();
  }

  beforeEach(() => {
    lang = undefined;
    partialScope = null;
    localStorage.removeItem(TRAINING_LINES_TAKE_KEY);
    localStorage.removeItem(TRAINING_LINES_KEY);
    localStorage.removeItem('rookhub_rep_train_chaptercolor_9');
  });
  // Durchklicken 31.12.2026: bei offenem Eröffnungsbaum ging der Abschnitt unterhalb des Fensters auf, der Klick wirkte folgenlos.
  it('Öffnen holt den Abschnitt ins Bild, wenn er sonst unter dem Rand läge', async () => {
    build();
    el().style.cssText = 'position: fixed; top: 0; left: 0; width: 600px';   // unabhängig davon, was andere Specs auf der Seite haben
    const scroll = spyOn(Element.prototype, 'scrollIntoView');
    await openSection();
    expect(scroll).withContext('schon sichtbar').not.toHaveBeenCalled();
    await openSection();   // zu
    const above = document.createElement('div');
    above.style.height = '3000px';
    el().prepend(above);
    await openSection();
    expect(scroll).toHaveBeenCalledTimes(1);
    expect((scroll.calls.mostRecent().object as HTMLElement).className).toBe('tl');
  });

  // Durchklicken 31.12.2026: „Trainieren“ und dann „Zurück“ zeigte die Karte mit zugeklapptem Abschnitt.
  it('nach dem Training mit „Zurück“ wieder offen, mit derselben Auswahl — einmal und nur bei diesem Gegner', async () => {
    build();
    await openSection();
    const c = fixture.componentInstance;
    await c.train(c.data()!, c.data()!.lines[0]);
    const again = (key: string) => {
      const f = TestBed.createComponent(TrainingLinesComponent);
      f.componentRef.setInput('key', key);
      f.detectChanges();
      return f;
    };
    fixture.destroy();
    trainingLines.calls.reset();
    const back = again('1606921');
    expect(back.componentInstance.open()).toBeTrue();
    expect(trainingLines).toHaveBeenCalledTimes(1);
    expect(trainingLines.calls.mostRecent().args[1]).toEqual(jasmine.objectContaining({ repertoire: 7, color: 'w' }));
    expect(again('1606921').componentInstance.open()).withContext('nur einmal').toBeFalse();
    await back.componentInstance.train(c.data()!, c.data()!.lines[0]);
    expect(again('999').componentInstance.open()).withContext('anderer Gegner').toBeFalse();
  });

  it('Zahlen in den Texten mit Tausenderpunkt', () => {
    build();
    expect(fixture.componentInstance.t('playerCard.lines.basisWhite', { n: 3115, who: 'Huber' })).toContain('3.115');
  });

  it('Filter der Karte geändert, während der Abschnitt offen ist: neu geladen, bis dahin kein Anlegen', async () => {
    build();
    await openSection();
    expect(trainingLines).toHaveBeenCalledTimes(1);
    const create = () => el().querySelector<HTMLButtonElement>('.tl-create')!;
    expect(create().disabled).toBeFalse();

    fixture.componentRef.setInput('filter', { source: 'both', speeds: ['blitz'], years: 3, withUnsure: false });   // derselbe Inhalt
    fixture.detectChanges();
    expect(trainingLines).toHaveBeenCalledTimes(1);

    const filter = { source: 'liga', speeds: [], years: 3, withUnsure: false };
    fixture.componentRef.setInput('filter', filter);
    fixture.detectChanges();
    expect(trainingLines).toHaveBeenCalledTimes(2);
    expect(trainingLines.calls.mostRecent().args[1]).toEqual(jasmine.objectContaining({ repertoire: 7, color: 'w', filter }));
    fixture.detectChanges();
    expect(create().disabled).toBeTrue();
    await fixture.whenStable();
    fixture.detectChanges();
    expect(create().disabled).toBeFalse();
  });

  it('Filter geändert, während der Abschnitt zu ist: geladen wird erst beim Aufklappen', async () => {
    build();
    fixture.componentRef.setInput('filter', { source: 'liga', speeds: [], years: null, withUnsure: false });
    fixture.detectChanges();
    expect(trainingLines).not.toHaveBeenCalled();
    await openSection();
    expect(trainingLines).toHaveBeenCalledTimes(1);
  });

  afterEach(() => {
    localStorage.removeItem(TRAINING_LINES_TAKE_KEY);
    localStorage.removeItem(TRAINING_LINES_KEY);
    localStorage.removeItem('rookhub_rep_train_chaptercolor_9');
  });

  it('e1-rk-prep-card-german: mit englischer Oberfläche englische Züge, Prozent ohne Leerzeichen, Texte aus der Sprachdatei', async () => {
    lang = 'en';
    build();
    // die Attrappe kennt nur wenige Schlüssel — die übrigen fallen auf Deutsch zurück; hier zählt, dass t() fragt
    expect(el().querySelector('button.tl-toggle')!.textContent).toContain('Trainingslinien gegen Huber');
    await openSection();
    const items = Array.from(el().querySelectorAll('.tl-list li'));
    expect(items[0].textContent).toContain('1.e4 c5 2.Nf3 d6');
    expect(items[0].textContent).toContain('50%');
    expect(items[1].textContent).toContain('3.Bb5');
    expect(items[1].textContent).toContain('<0.1%');
    expect(items[2].textContent).toContain('4.Nxd4');
  });

  it('1.050.0: rechnet die Karte nur mit den jüngsten Partien, steht es vor „Trainings-Repertoire anlegen"', async () => {
    partialScope = { loaded: 3000, total: 8530, since: '2015.10.11' };
    build();
    await openSection();
    const note = el().querySelector('.tl-scope-partial')!;
    expect(note.textContent).toContain('3.000 von 8.530');
    expect(note.textContent).toContain('11.10.2015');
    expect(note.nextElementSibling?.classList).toContain('tl-actions');
  });

  it('lädt erst beim Aufklappen; Linien wahrscheinlichste zuerst, deutsch notiert, „nie erreicht" hinten, „weitere"', async () => {
    build();
    expect(trainingLines).not.toHaveBeenCalled();
    expect(el().querySelector('button.tl-toggle')!.textContent).toContain('Trainingslinien gegen Huber');
    await openSection();
    expect(el().querySelector('.tl-scope-partial')).toBeNull();                 // alle Partien geladen: kein Hinweis
    expect(trainingLines).toHaveBeenCalledOnceWith('1606921', jasmine.objectContaining({
      repertoire: null, color: null, filter: { source: 'both', speeds: ['blitz'], years: 3, withUnsure: false } }));
    const items = Array.from(el().querySelectorAll('.tl-list li'));
    expect(items.length).toBe(4);
    expect(items[0].textContent).toContain('1.e4 c5 2.Sf3 d6');
    expect(items[0].textContent).toContain('Najdorf');
    expect(items[0].textContent).toContain('50\u00a0%');
    expect(items[0].textContent).toContain('6 Partien, zuletzt 2025');
    expect(items[1].textContent).toContain('3.Lb5');
    expect(items[1].textContent).toContain('<0,1\u00a0%');
    expect(items[1].textContent).toContain('1 Partie, zuletzt 2019');
    // aufgefüllt: nur der Anfang getroffen — „bis Zug … dabei" mit der Wahrscheinlichkeit des Anfangs
    expect(items[2].textContent).toContain('bis 3…cxd4 dabei');
    expect(items[2].textContent).toContain('Anfang 12\u00a0%, 4 Partien');
    expect(items[3].classList).toContain('never');
    expect(items[3].textContent).toContain('nie erreicht');
    expect(el().textContent).toContain('gezählt: 12 Partien von Huber mit Schwarz');
    expect(el().textContent).toContain('1 weitere Linie');
    // beide Farben im Repertoire: Umschalter aus Sicht des Gegners (2026-10-10), „Gegner hat Weiß" zuerst
    const seg = Array.from(el().querySelectorAll('.tl-color button')).map(b => b.textContent!.trim());
    expect(seg).toEqual(['Gegner hat Weiß → ich spiele Schwarz', 'Gegner hat Schwarz → ich spiele Weiß']);
    expect(el().querySelector('.tl-color button[aria-pressed="true"]')!.textContent).toContain('Gegner hat Schwarz → ich spiele Weiß');
    expect(el().querySelector('.tl-color')!.getAttribute('aria-label')).toBe('Wer spielt welche Farbe');
    // die Farbe steht auch auf dem Anlegen-Knopf
    expect(el().querySelector('button.tl-create')!.textContent).toContain('Trainings-Repertoire anlegen (ich mit Weiß)');
    expect(el().querySelector('.tl-other')).toBeNull();
  });

  it('0.885.0: Chessable-Link je Linie (neuer Tab, noopener) mit Stufe und Datum, ausgelassene Alternativen genannt', async () => {
    build();
    const data: TrainingLines = { ...DATA, skippedAlternatives: 3, lines: [
      { ...DATA.lines[0], chessableLastTrained: '2026-11-05', chessableLevel: 7, chessableUrl: 'https://www.chessable.com/variation/123/' },
      { ...DATA.lines[1], chessableUrl: 'https://www.chessable.com/variation/124/' },
      ...DATA.lines.slice(2)] };
    trainingLines.and.resolveTo(data);
    await openSection();
    const links = Array.from(el().querySelectorAll<HTMLAnchorElement>('a.tl-chessable'));
    expect(links.length).toBe(2);
    expect(links[0].href).toBe('https://www.chessable.com/variation/123/');
    expect(links[0].target).toBe('_blank');
    expect(links[0].rel).toBe('noopener');
    expect(links[0].textContent).toContain('Chessable · Stufe 7');
    expect(links[0].title).toContain('zuletzt trainiert');
    expect(links[0].title).toContain('Stufe 7');
    expect(links[1].textContent!.trim()).toBe('Chessable');
    expect(links[1].title).toContain('noch nicht trainiert');
    expect(el().querySelector('.tl-skipped')!.textContent).toContain('3 ungelernte Chessable-Alternativen ausgelassen.');
  });

  it('2026-11-26: Zugumstellung markiert, Linien gegen seinen ersten Zug als ausgelassen genannt', async () => {
    build();
    const data: TrainingLines = { ...DATA, excludedFirstMove: 444, lines: [
      { ...DATA.lines[0], transposedFrom: 5, bridgeMoves: 2 }, ...DATA.lines.slice(1)] };
    trainingLines.and.resolveTo(data);
    await openSection();
    const tags = el().querySelectorAll('.tl-transposed');
    expect(tags.length).toBe(1);
    expect(tags[0].textContent).toContain('über Zugumstellung');
    expect(el().querySelector('.tl-excluded')!.textContent).toContain('444 Linien ausgelassen');
  });

  describe('Linienzahl wählen (Wunsch 2026-11-25)', () => {
    const take = () => el().querySelector<HTMLSelectElement>('select.tl-take')!;

    it('hält den Platz für den gezeichneten Pfeil frei (die Zahl lag darunter)', async () => {
      build();
      el().style.setProperty('--select-arrow-space', '36px');
      await openSection();
      expect(getComputedStyle(take()).paddingRight).toBe('36px');
    });

    it('Vorgabe 50, Stufen 10 … 250 und „Alle"; die Abfrage schickt take', async () => {
      build();
      await openSection();
      expect(trainingLines.calls.first().args[1].take).toBe(50);
      expect(Array.from(take().options).map(o => o.textContent!.trim())).toEqual(['10', '25', '50', '100', '250', 'Alle']);
      expect(take().value).toBe('50');
      expect(take().closest('label')!.textContent).toContain('Linien');
    });

    it('wählen lädt mit derselben Auswahl neu und merkt es sich je Gerät', async () => {
      build();
      await openSection();
      take().value = '10';
      take().dispatchEvent(new Event('change'));
      await fixture.whenStable();
      expect(trainingLines.calls.mostRecent().args[1]).toEqual(jasmine.objectContaining({ repertoire: 7, color: 'w', take: 10 }));
      expect(localStorage.getItem(TRAINING_LINES_TAKE_KEY)).toBe('10');
      take().value = String(TRAINING_LINES_ALL);
      take().dispatchEvent(new Event('change'));
      await fixture.whenStable();
      expect(trainingLines.calls.mostRecent().args[1].take).toBe(TRAINING_LINES_ALL);
    });

    it('gemerkte Zahl gilt beim nächsten Gegner; kaputter Wert → Vorgabe', async () => {
      localStorage.setItem(TRAINING_LINES_TAKE_KEY, '250');
      build();
      await openSection();
      expect(trainingLines.calls.first().args[1].take).toBe(250);
      expect(take().value).toBe('250');
      TestBed.resetTestingModule();
      localStorage.setItem(TRAINING_LINES_TAKE_KEY, '7');
      build();
      await openSection();
      expect(trainingLines.calls.first().args[1].take).toBe(50);
    });

    it('„… und n weitere": Knopf zur nächsten Stufe; reicht die für alle, heißt er „Alle n zeigen"', async () => {
      build();
      trainingLines.and.resolveTo({ ...DATA, more: 300 });
      await openSection();
      const more = () => el().querySelector<HTMLButtonElement>('button.tl-more-btn');
      expect(el().querySelector('.tl-more')!.textContent).toContain('… und 300 weitere Linien.');
      expect(more()!.textContent).toContain('100 Linien zeigen');
      more()!.click();
      await fixture.whenStable();
      fixture.detectChanges();
      expect(trainingLines.calls.mostRecent().args[1].take).toBe(100);
      expect(take().value).toBe('100');
      trainingLines.and.resolveTo({ ...DATA, more: 1 });
      take().value = '100';
      take().dispatchEvent(new Event('change'));
      await fixture.whenStable();
      fixture.detectChanges();
      expect(more()!.textContent).toContain('Alle 5 zeigen');
      // bei „Alle" kein Knopf mehr
      take().value = String(TRAINING_LINES_ALL);
      take().dispatchEvent(new Event('change'));
      await fixture.whenStable();
      fixture.detectChanges();
      expect(more()).toBeNull();
    });

    it('das Trainings-Repertoire bekommt dieselbe Zahl (Hinweis nennt sie)', async () => {
      localStorage.setItem(TRAINING_LINES_TAKE_KEY, '25');
      build();
      trainingLines.and.resolveTo({ ...DATA, total: 300 });
      await openSection();
      const btn = el().querySelector<HTMLButtonElement>('button.tl-create')!;
      expect(btn.title).toContain('(bis zu 25)');
      btn.click();
      await fixture.whenStable();
      expect(trainingRepertoire.calls.mostRecent().args[1]).toEqual(jasmine.objectContaining({ take: 25 }));
    });
  });

  it('ohne freigegebenes Repertoire: sagt, wo man es einschaltet', async () => {
    build();
    trainingLines.and.resolveTo({ ...DATA, repertoires: [], repertoire: null, color: null, colors: [], lines: [], total: 0, more: 0, games: 0 });
    await openSection();
    expect(el().textContent).toContain('Für RepCheck und Vorbereitung verwenden');
    expect(el().querySelector('.tl-list')).toBeNull();
  });

  describe('Farbe aus der Begegnung (opponentColor, 2026-10-10)', () => {
    function buildWith(opp: 'w' | 's' | null): void {
      build();
      fixture.componentRef.setInput('opponentColor', opp);
      fixture.detectChanges();
    }

    it('Gegner hat Weiß → Vorgabe ich mit Schwarz', async () => {
      buildWith('w');
      trainingLines.and.resolveTo({ ...DATA, color: 'b' });
      await openSection();
      expect(trainingLines.calls.first().args[1]).toEqual(jasmine.objectContaining({ repertoire: null, color: 'b' }));
      expect(el().querySelector('.tl-color button[aria-pressed="true"]')!.textContent).toContain('Gegner hat Weiß → ich spiele Schwarz');
      expect(el().querySelector('button.tl-create')!.textContent).toContain('(ich mit Schwarz)');
      expect(el().textContent).toContain('Du mit Schwarz – gezählt: 12 Partien von Huber mit Weiß');
    });

    it('Gegner hat Schwarz → Vorgabe ich mit Weiß', async () => {
      buildWith('s');
      await openSection();
      expect(trainingLines.calls.first().args[1]).toEqual(jasmine.objectContaining({ color: 'w' }));
    });

    it('die Begegnung schlägt eine gemerkte Farbe (die wird nicht mehr gelesen); das gemerkte Repertoire bleibt', async () => {
      localStorage.setItem(TRAINING_LINES_KEY, JSON.stringify({ repertoire: 9, color: 'w' }));
      buildWith('w');
      trainingLines.and.resolveTo({ ...DATA, repertoire: 9, color: 'b' });
      await openSection();
      expect(trainingLines.calls.first().args[1]).toEqual(jasmine.objectContaining({ repertoire: 9, color: 'b' }));
    });

    it('ohne Zusammenhang: eine früher gemerkte Farbe wird ignoriert, der Server wählt', async () => {
      localStorage.setItem(TRAINING_LINES_KEY, JSON.stringify({ repertoire: null, color: 'b' }));
      buildWith(null);
      await openSection();
      expect(trainingLines.calls.first().args[1]).toEqual(jasmine.objectContaining({ repertoire: null, color: null }));
    });

    it('für meine Farbe gibt es keine markierten Linien: sagt es, statt still die andere zu zeigen', async () => {
      buildWith('w');
      trainingLines.and.resolveTo({ ...DATA, color: 'w', colors: ['w'] });
      await openSection();
      expect(el().querySelector('.tl-other')!.textContent)
        .toContain('Für Schwarz hast du keine markierten Linien – gezeigt werden deine Linien mit Weiß.');
    });

    it('selbst umgeschaltet (beide Farben da): kein Hinweis', async () => {
      buildWith('w');
      trainingLines.and.resolveTo({ ...DATA, color: 'w' });
      await openSection();
      expect(el().querySelector('.tl-other')).toBeNull();
    });
  });

  it('Repertoire wechseln: schickt dessen eigene Kapitelfarben mit und merkt sich NUR das Repertoire', async () => {
    build();
    await openSection();
    localStorage.setItem('rookhub_rep_train_chaptercolor_9', JSON.stringify({ Hauptlinie: 'b' }));
    trainingLines.and.resolveTo({ ...DATA, repertoire: 9 });
    const select = el().querySelector('select')!;
    select.value = '9';
    select.dispatchEvent(new Event('change'));
    await fixture.whenStable();
    expect(trainingLines.calls.mostRecent().args[1]).toEqual(jasmine.objectContaining({
      repertoire: 9, color: 'w', chapterColors: { Hauptlinie: 'b' } }));
    // die Farbe nicht (2026-10-10): die des letzten Gegners wäre beim nächsten still falsch
    expect(JSON.parse(localStorage.getItem(TRAINING_LINES_KEY)!)).toEqual({ repertoire: 9 });
  });

  it('das gemerkte Repertoire gibt es nicht mehr (404): einmal ohne Vorgabe', async () => {
    localStorage.setItem(TRAINING_LINES_KEY, JSON.stringify({ repertoire: 99, color: 'b' }));
    build();
    trainingLines.and.callFake((_k: string, q: { repertoire: number | null }) =>
      q.repertoire === 99 ? Promise.reject(new HttpErrorResponse({ status: 404 })) : Promise.resolve(DATA));
    await openSection();
    await fixture.whenStable();
    fixture.detectChanges();
    expect(trainingLines.calls.count()).toBe(2);
    expect(trainingLines.calls.mostRecent().args[1].repertoire).toBeNull();
    expect(el().querySelectorAll('.tl-list li').length).toBe(4);
    expect(el().querySelector('.err')).toBeNull();
  });

  it('Fehler: sagt es', async () => {
    build();
    trainingLines.and.rejectWith(new HttpErrorResponse({ status: 500 }));
    await openSection();
    await fixture.whenStable();
    fixture.detectChanges();
    expect(el().querySelector('.err')?.textContent).toContain('konnten nicht geladen werden');
  });

  it('in RookHub: „Trainieren" öffnet den Trainer mit ?line=, „Alle" mit der Reihenfolge des Gegners', async () => {
    build(true);
    await openSection();
    buttons('Trainieren').find(b => b.classList.contains('tl-train'))!.click();
    await fixture.whenStable();
    expect(router.navigate).toHaveBeenCalledWith(['/repertoires/7/train'], { queryParams: {
      opponent: 'prep:42', all: 'true', color: 'w', source: 'both', speeds: 'blitz', years: '3', name: 'Huber', line: 'lA', chapter: 'Najdorf' } });
    buttons('Alle in dieser Reihenfolge')[0].click();
    await fixture.whenStable();
    expect(router.navigate.calls.mostRecent().args[1]).toEqual({ queryParams: {
      opponent: 'prep:42', all: 'true', color: 'w', source: 'both', speeds: 'blitz', years: '3', name: 'Huber' } });
    expect(handoff.jumpToRookHub).not.toHaveBeenCalled();
  });

  it('in LeagueHub: per Einmal-Code hinüber nach RookHub, Gegner = league:<FIDE>', async () => {
    build();
    handoff.rookHubUrl = 'https://rookhub.example';
    await openSection();
    buttons('Trainieren').find(b => b.classList.contains('tl-train'))!.click();
    await fixture.whenStable();
    const path = handoff.jumpToRookHub.calls.mostRecent().args[0] as string;
    expect(path.startsWith('repertoires/7/train?')).toBeTrue();
    const q = new URLSearchParams(path.split('?')[1]);
    expect(q.get('opponent')).toBe('league:1606921');
    expect(q.get('line')).toBe('lA');
    expect(q.get('color')).toBe('w');
    expect(router.navigate).not.toHaveBeenCalled();
  });

  describe('„Abweichungen trainieren" (0.892.0)', () => {
    async function openWithDeviations(prep = true): Promise<void> {
      build(prep);
      await openSection();
      await fixture.whenStable();
      fixture.detectChanges();
    }

    it('Knopf mit Zahl für dieselbe Auswahl; Liste „5…Sc6 statt 5…a6 — 7× gespielt"', async () => {
      await openWithDeviations();
      expect(deviations).toHaveBeenCalledWith('42', jasmine.objectContaining({ repertoire: 7, color: 'w' }));
      expect(buttons('Abweichungen trainieren (23)').length).toBe(1);
      const items = Array.from(el().querySelectorAll('.tl-dev-list li')).map(li => li.textContent!.trim());
      expect(items).toEqual(['5…Sc6 statt 5…a6 – 7× gespielt', '1…e6 statt 1…c5 – 1× gespielt']);
    });

    it('öffnet den Abweichungs-Trainer der Haupt-App mit Gegner, Farbe, Auswahl, Name und Filter', async () => {
      await openWithDeviations();
      buttons('Abweichungen trainieren')[0].click();
      await fixture.whenStable();
      expect(router.navigate).toHaveBeenCalledWith(['/repertoires/deviations'], { queryParams: {
        deviations: 'prep:42', all: 'true', color: 'w', repertoire: '7', name: 'Huber', source: 'both', speeds: 'blitz', years: '3' } });
    });

    it('LeagueHub: per Einmal-Code hinüber', async () => {
      build();
      handoff.rookHubUrl = 'https://rookhub.example';
      await openSection();
      await fixture.whenStable();
      fixture.detectChanges();
      buttons('Abweichungen trainieren')[0].click();
      await fixture.whenStable();
      const path = handoff.jumpToRookHub.calls.mostRecent().args[0] as string;
      expect(path.startsWith('repertoires/deviations?')).toBeTrue();
      expect(new URLSearchParams(path.split('?')[1]).get('deviations')).toBe('league:1606921');
    });

    it('ohne Abweichungen kein Knopf', async () => {
      build();
      deviations.and.resolveTo({ ...DEVS, total: 0, deviations: [] });
      await openSection();
      await fixture.whenStable();
      fixture.detectChanges();
      expect(buttons('Abweichungen trainieren').length).toBe(0);
    });

    it('Fehler beim Laden: still, kein Knopf (die Trainingslinien bleiben)', async () => {
      build();
      deviations.and.rejectWith(new HttpErrorResponse({ status: 500 }));
      await openSection();
      await fixture.whenStable();
      fixture.detectChanges();
      expect(buttons('Abweichungen trainieren').length).toBe(0);
      expect(el().querySelectorAll('.tl-list li').length).toBe(4);
    });
  });

  it('am Handy (390 px) läuft nichts quer über', async () => {
    build();
    (fixture.nativeElement as HTMLElement).style.display = 'block';
    (fixture.nativeElement as HTMLElement).style.width = '358px';
    await openSection();
    const host = fixture.nativeElement as HTMLElement;
    expect(host.scrollWidth).toBeLessThanOrEqual(host.clientWidth);
  });

  describe('„Show me lines to train" (Trainings-Repertoire)', () => {
    const createBtn = () => el().querySelector<HTMLButtonElement>('button.tl-create')!;

    const exists = () => new HttpErrorResponse({ status: 409, error: { reason: 'exists', id: 77, name: 'Prep: Huber, Franz 2026' } });

    it('noch kein „Prep: …": KEINE Rückfrage, legt an (replace false) und springt per Absprung hin (LeagueHub, deutsch)', async () => {
      build();
      handoff.rookHubUrl = 'https://rookhub.example';
      await openSection();
      expect(createBtn().textContent).toContain('Trainings-Repertoire anlegen');
      createBtn().click();
      await fixture.whenStable();
      expect(confirmAsk).not.toHaveBeenCalled();
      expect(trainingRepertoire).toHaveBeenCalledOnceWith('1606921', jasmine.objectContaining({
        repertoire: 7, color: 'w', filter: { source: 'both', speeds: ['blitz'], years: 3, withUnsure: false } }), false);
      expect(handoff.jumpToRookHub).toHaveBeenCalledWith('repertoires/501?trainColor=w');
    });

    it('es gibt schon eins (409 exists): Rückfrage mit Namen und „Ersetzen"/„Abbrechen"; Ersetzen schickt replace', async () => {
      build();
      trainingRepertoire.and.callFake((_k: string, _q: unknown, replace: boolean) =>
        replace ? Promise.resolve({ id: 77, name: 'Prep: Huber, Franz 2026', lines: 4, replaced: true }) : Promise.reject(exists()));
      await openSection();
      createBtn().click();
      await fixture.whenStable();
      const [message, , labels] = confirmAsk.calls.mostRecent().args;
      expect(message).toContain('Es gibt schon ein Repertoire „Prep: Huber, Franz 2026“');
      expect(message).toContain('Trainingsstand je Linie bleibt erhalten');
      expect(message).toContain('neu gereihten Linien (ich mit Weiß) ersetzen');
      expect(labels).toEqual({ confirm: 'Ersetzen', cancel: 'Abbrechen' });
      expect(trainingRepertoire.calls.allArgs().map(a => a[2])).toEqual([false, true]);
      expect(router.navigate).toHaveBeenCalledWith(['/repertoires', '77'], { queryParams: { trainColor: 'w' } });
    });

    it('Abbrechen schreibt nichts (kein zweiter Aufruf), keine Fehlermeldung', async () => {
      build();
      trainingRepertoire.and.rejectWith(exists());
      confirmAsk.and.returnValue(of(false));
      await openSection();
      createBtn().click();
      await fixture.whenStable();
      fixture.detectChanges();
      expect(trainingRepertoire).toHaveBeenCalledTimes(1);
      expect(router.navigate).not.toHaveBeenCalled();
      expect(el().querySelector('.err')).toBeNull();
    });

    it('in RookHub in der Sprache der Oberfläche; anderer Fehler: sagt es', async () => {
      lang = 'en';
      build(true);
      await openSection();
      expect(createBtn().textContent).toContain('Show me lines to train (me with White)');
      trainingRepertoire.and.rejectWith(new HttpErrorResponse({ status: 400 }));
      createBtn().click();
      await fixture.whenStable();
      fixture.detectChanges();
      expect(el().querySelector('.err')).not.toBeNull();
      expect(router.navigate).not.toHaveBeenCalled();
    });

    it('Quelle heißt wie das Ziel (400 sameRepertoire): sagt genau das', async () => {
      build();
      trainingRepertoire.and.rejectWith(new HttpErrorResponse({ status: 400, error: { reason: 'sameRepertoire' } }));
      await openSection();
      createBtn().click();
      await fixture.whenStable();
      fixture.detectChanges();
      expect(el().querySelector('.err')?.textContent).toContain('würde sich selbst überschreiben');
      expect(el().querySelector('.err')?.textContent).toContain('Prep: Huber, Franz');
      expect(router.navigate).not.toHaveBeenCalled();
    });
  });

  describe('Vorgabe: alle markierten Repertoires (2026-10-07)', () => {
    const ALL: TrainingLines = { ...DATA, repertoire: null };

    it('„Alle markierten" ist vorgewählt, Linien tragen ihr Repertoire, „Alle trainieren" nur bei Einzelwahl (sonst Hinweis)', async () => {
      build();
      trainingLines.and.resolveTo(ALL);
      await openSection();
      const select = el().querySelector<HTMLSelectElement>('select.tl-rep')!;
      expect(select.options[0].textContent).toContain('Alle markierten');
      expect(select.options[0].selected).toBeTrue();
      expect(select.options.length).toBe(3);
      const items = Array.from(el().querySelectorAll('.tl-list li'));
      expect(items[0].querySelector('.tl-chapter')?.textContent).toContain('Sizilianisch (Weiß) · Najdorf');
      expect(items[3].querySelector('.tl-chapter')?.textContent).toContain('Französisch');
      expect(el().querySelector('button.tl-all')).toBeNull();
      expect(el().querySelector('.tl-all-hint')?.textContent).toContain('Trainings-Repertoire anlegen');
      expect(el().querySelector('button.tl-create')).not.toBeNull();

      // Einzelwahl: der Knopf ist da, der Hinweis weg
      trainingLines.and.resolveTo(DATA);
      select.value = '7';
      select.dispatchEvent(new Event('change'));
      await fixture.whenStable();
      fixture.detectChanges();
      expect(el().querySelector('button.tl-all')).not.toBeNull();
      expect(el().querySelector('.tl-all-hint')).toBeNull();
    });

    it('Farbumschalter „Gegner hat Weiß → ich spiele Schwarz" fragt alle markierten mit MEINER Farbe Schwarz', async () => {
      build();
      trainingLines.and.resolveTo(ALL);
      await openSection();
      expect(buttons('Gegner hat Schwarz → ich spiele Weiß').length).toBe(1);
      buttons('Gegner hat Weiß → ich spiele Schwarz')[0].click();
      await fixture.whenStable();
      expect(trainingLines.calls.mostRecent().args[1]).toEqual(jasmine.objectContaining({ repertoire: null, color: 'b' }));
    });

    it('„Trainieren" öffnet den Trainer des Quell-Repertoires der Linie', async () => {
      build();
      trainingLines.and.resolveTo(ALL);
      await openSection();
      buttons('Trainieren').filter(b => b.classList.contains('tl-train'))[3].click();
      await fixture.whenStable();
      expect(router.navigate.calls.mostRecent().args[0]).toEqual(['/repertoires/9/train']);
    });

    it('eigene Kapitelfarben je Repertoire gehen beim ersten Laden nachträglich mit (einmal)', async () => {
      localStorage.setItem('rookhub_rep_train_chaptercolor_9', JSON.stringify({ Hauptlinie: 'b' }));
      build();
      trainingLines.and.resolveTo(ALL);
      await openSection();
      await fixture.whenStable();
      expect(trainingLines.calls.count()).toBe(2);
      expect(trainingLines.calls.mostRecent().args[1].chapterColors).toEqual({ '9': { Hauptlinie: 'b' } });
    });

    it('Anlegen aus allen markierten: repertoire null, Kapitelfarben je Repertoire', async () => {
      localStorage.setItem('rookhub_rep_train_chaptercolor_9', JSON.stringify({ Hauptlinie: 'b' }));
      build();
      trainingLines.and.resolveTo(ALL);
      await openSection();
      await fixture.whenStable();
      fixture.detectChanges();
      el().querySelector<HTMLButtonElement>('button.tl-create')!.click();
      await fixture.whenStable();
      expect(trainingRepertoire).toHaveBeenCalledOnceWith('1606921', jasmine.objectContaining({
        repertoire: null, color: 'w', chapterColors: { '9': { Hauptlinie: 'b' } } }), false);
    });
  });

  describe('Schätzung mit Lichess-Partien (2026-10-07)', () => {
    const EST: TrainingLines = {
      ...DATA, repertoire: null, games: 3, ownGames: 3, lichessBand: '2000–2300', explorerIncomplete: true,
      lines: [
        { ...DATA.lines[0], key: 'm1', moves: ['e4', 'c6', 'd4', 'd5', 'e5'], source: 'mixed', ownMoves: 1, lichessMoves: 1, lichessFrom: 3,
          probability: 0.62, reached: 0 },
        { ...DATA.lines[1], key: 'm2', source: 'lichess', ownMoves: 0, lichessMoves: 2, lichessFrom: 1, probability: 0.2 },
        { ...DATA.lines[2], key: 'm3', source: 'none', pending: true },
        { ...DATA.lines[1], key: 'm4', moves: ['e4', 'e5', 'Nf3', 'Nc6'], source: 'deviates', ownMoves: 0, lichessMoves: 2, lichessFrom: 1,
          probability: 0.36, deviationPly: 1, deviationSan: 'c5', deviationGames: 1 },
      ],
    };

    it('Kopfzeile sagt, dass Lücken geschätzt sind; je Linie „geschätzt" bzw. „ab 2…d5 geschätzt"; unvollständig angezeigt', async () => {
      build();
      trainingLines.and.resolveTo(EST);
      await openSection();
      expect(el().querySelector('.tl-estimate')?.textContent).toContain('Von Huber nur 3 passende Partien – Lücken mit Lichess-Partien der Stufe 2000–2300 geschätzt.');
      expect(el().querySelector('.tl-incomplete')?.textContent).toContain('unvollständig');
      const items = Array.from(el().querySelectorAll('.tl-list li'));
      expect(items[0].querySelector('.tl-tag')?.textContent).toContain('ab 2…d5 geschätzt (Lichess 2000–2300)');
      expect(items[0].textContent).toContain('62\u00a0%');
      expect(items[1].querySelector('.tl-tag')?.textContent?.trim()).toBe('geschätzt');
      expect(items[2].querySelector('.tl-tag-warn')?.textContent).toContain('Schätzung unvollständig');
      expect(items[2].textContent).toContain('bis 3…cxd4 dabei');            // ohne Quelle: Auffüllregel wie bisher
      // widerspricht ihm: „weicht ab: er spielt hier 1…c5 (1 Partie)" mit der Schätzung ab dort
      expect(items[3].querySelector('.tl-deviates')?.textContent).toContain('weicht ab: er spielt hier 1…c5 (1 Partie)');
      expect(items[3].textContent).toContain('≈ 36\u00a0%');
    });

    it('der Server rechnet im Hintergrund: Fortschritt anzeigen und alle 3 s nachfragen, bis explorerRunning false', fakeAsync(() => {
      build();
      trainingLines.and.returnValues(
        Promise.resolve({ ...EST, explorerIncomplete: true, explorerRunning: true, explorerPending: 300 }),
        Promise.resolve({ ...EST, explorerIncomplete: true, explorerRunning: true, explorerPending: 120 }),
        Promise.resolve({ ...EST, explorerIncomplete: false, explorerRunning: false, explorerPending: 0 }));
      el().querySelector<HTMLButtonElement>('button.tl-toggle')!.click();
      flushMicrotasks();
      fixture.detectChanges();
      expect(el().querySelector('.tl-running')?.textContent).toContain('Schätzung läuft – noch 300 von 300 Stellungen.');
      expect(el().querySelector('button.tl-continue')).toBeNull();     // kein Klicken nötig
      tick(3000); flushMicrotasks(); fixture.detectChanges();
      expect(trainingLines).toHaveBeenCalledTimes(2);
      expect(el().querySelector('.tl-running')?.textContent).toContain('noch 120 von 300');
      expect(el().querySelector<HTMLProgressElement>('progress.tl-progress')!.value).toBe(180);
      tick(3000); flushMicrotasks(); fixture.detectChanges();
      expect(trainingLines).toHaveBeenCalledTimes(3);
      expect(el().querySelector('.tl-running')).toBeNull();
      tick(10_000); flushMicrotasks();
      expect(trainingLines).toHaveBeenCalledTimes(3);                 // fertig: kein weiteres Nachfragen
    }));

    it('unvollständig OHNE Hintergrund-Lauf: „… Stellungen offen" + „Weiter rechnen" (Rückfall), kein Nachfragen von selbst', fakeAsync(() => {
      build();
      trainingLines.and.resolveTo({ ...EST, explorerRunning: false, explorerPending: 120 });
      el().querySelector<HTMLButtonElement>('button.tl-toggle')!.click();
      flushMicrotasks();
      fixture.detectChanges();
      expect(el().querySelector('.tl-incomplete')?.textContent).toContain('Schätzung unvollständig – 120 Stellungen offen.');
      tick(10_000); flushMicrotasks();
      expect(trainingLines).toHaveBeenCalledTimes(1);
      el().querySelector<HTMLButtonElement>('button.tl-continue')!.click();
      flushMicrotasks();
      expect(trainingLines).toHaveBeenCalledTimes(2);
      el().querySelector<HTMLButtonElement>('button.tl-continue')!.click();   // beliebig oft
      flushMicrotasks();
      expect(trainingLines).toHaveBeenCalledTimes(3);
      expect(trainingLines.calls.mostRecent().args[1]).toEqual(jasmine.objectContaining({ repertoire: null, color: 'w' }));
    }));

    it('vollständig: kein automatisches Nachladen', fakeAsync(() => {
      build();
      trainingLines.and.resolveTo({ ...EST, explorerIncomplete: false, explorerPending: 0 });
      el().querySelector<HTMLButtonElement>('button.tl-toggle')!.click();
      flushMicrotasks();
      tick(10_000); flushMicrotasks();
      expect(trainingLines).toHaveBeenCalledTimes(1);
    }));

    it('ganz ohne passende Partien: „ein typischer Spieler seiner Stärke"', async () => {
      build();
      trainingLines.and.resolveTo({ ...EST, games: 0, ownGames: 0, explorerIncomplete: false });
      await openSection();
      expect(el().querySelector('.tl-estimate')?.textContent).toContain('keine passenden Partien');
      expect(el().querySelector('.tl-incomplete')).toBeNull();
    });

    it('ohne Schätzung keine Kopfzeile', async () => {
      build();
      await openSection();
      expect(el().querySelector('.tl-estimate')).toBeNull();
    });
  });
});
