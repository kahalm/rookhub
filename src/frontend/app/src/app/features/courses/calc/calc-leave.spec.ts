import { TestBed } from '@angular/core/testing';
import { Subject, of } from 'rxjs';
import { AuthService } from '../../../core/auth.service';
import { provideRhHttpClient } from '../../../core/http-chain';
import { visitorInterceptor } from '../../../core/visitor.interceptor';
import { CALC_LEAVE_PREFIX, CalcLeaveCopies, KEEPALIVE_LIMIT_BYTES, KeepaliveBudget } from './calc-leave';
import { CalcReviewController } from './calc-review.controller';
import { CalcReviewPatch } from './calc-review.util';
import { CalcTree, addMove, createTree, serializeTree } from './calc-tree.util';
import { CalcTreeSaver } from './calc-tree-saver';
import { CalcPosition, CalcReviewSaved, CalcTreeSaved, CalcTreeSendOptions, CalculationService } from './calculation.service';

const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
const USER = 990731;

function pos(id: number, treeJson: string | null = null, treeWriteId: string | null = null): CalcPosition {
  return { id, bookId: 1, round: '1', title: null, chapter: null, fen: START, setupMoves: '', comment: null,
    treeJson, treeWriteId, treeUpdatedAt: treeJson ? '2026-07-27T10:00:00Z' : null };
}
function treeOf(...sans: string[]): CalcTree {
  const t = createTree(START);
  for (const san of sans) addMove(t, t.rootId, { san, uci: san, fen: 'x' });
  return t;
}
const V1 = serializeTree(treeOf('e4'));
const V2 = serializeTree(treeOf('e4', 'd4'));

function clearCopies(): void {
  for (const k of Object.keys(localStorage).filter(x => x.startsWith(CALC_LEAVE_PREFIX))) localStorage.removeItem(k);
}

interface Sent { id: number; json: string | null; leaving: boolean; writeId: string; answer: Subject<CalcTreeSaved>; aborted: boolean }

/** Eine Seite: eigener Saver, Anfragen werden von Hand beantwortet. */
function page(userId = USER) {
  const sent: Sent[] = [];
  let tree = createTree(START);
  let current: number | null = null;
  const copies = new CalcLeaveCopies(userId);
  const marks: [number, boolean][] = [];
  const send = (id: number, json: string | null, o?: CalcTreeSendOptions) => {
    const s: Sent = { id, json, leaving: !!o?.leaving, writeId: o?.writeId ?? '', answer: new Subject(), aborted: false };
    sent.push(s);
    return s;
  };
  const saver = new CalcTreeSaver({
    backend: () => ({
      saveTree: (id, json, o) => send(id, json, o).answer,
      deleteTree: (id, o) => send(id, null, o).answer as never,
    }),
    currentId: () => current, tree: () => tree, markDone: (id, has) => { marks.push([id, has]); }, onSaved: () => undefined, onFailed: () => undefined,
    clock: { setTimeout: () => 1, clearTimeout: () => undefined },
    budget: new KeepaliveBudget(), copies: () => copies,
  });
  return {
    saver, sent, copies, marks,
    open: (p: CalcPosition) => { current = p.id; return saver.open(p); },
    edit: (t: CalcTree) => { tree = t; saver.markDirty(); },
    ok: (s: Sent) => { s.answer.next({ bookPuzzleId: s.id, updatedAt: '2026-07-28T10:00:00Z' }); s.answer.complete(); },
  };
}

describe('CalcTreeSaver: Seite verlassen', () => {
  beforeEach(clearCopies);
  afterEach(clearCopies);

  it('schickt den Zug aus dem Autosave-Fenster sofort als „leaving" und legt eine Kopie ab, bis er bestätigt ist', () => {
    const p = page();
    p.open(pos(7));
    p.edit(treeOf('e4'));
    p.saver.leave();
    expect(p.sent.map(s => [s.json, s.leaving])).toEqual([[V1, true]]);
    expect(p.copies.read(7)?.tree).toBe(V1);
    p.ok(p.sent[0]);
    expect(p.copies.read(7)).toBeNull();
    expect(p.saver.savedAt).not.toBeNull();
  });

  it('ohne Offenes passiert beim Verlassen nichts', () => {
    const p = page();
    p.open(pos(7, V1));
    p.saver.leave();
    expect(p.sent).toEqual([]);
    expect(p.copies.ids()).toEqual([]);
  });

  it('eine laufende normale Anfrage ohne Nachfolger geht beim Verlassen noch einmal hinaus (der Browser bricht sie ab)', () => {
    const p = page();
    p.open(pos(7));
    p.edit(treeOf('e4'));
    p.saver.flush();
    p.saver.leave();
    expect(p.sent.map(s => [s.json, s.leaving])).toEqual([[V1, false], [V1, true]]);
    expect(p.sent[0].answer.observed).withContext('alte Anfrage abgebrochen').toBeFalse();
    p.saver.leave();                                   // zweites pagehide: derselbe Stand ist schon unterwegs
    expect(p.sent.length).toBe(2);
  });

  it('ein jüngerer Stand wartet nicht auf die laufende Anfrage; kommt der ältere danach an, heilt es der nächste Besuch', () => {
    const p = page();
    p.open(pos(7));
    p.edit(treeOf('e4'));
    p.saver.flush();                                   // v1 unterwegs
    p.edit(treeOf('e4', 'd4'));
    p.saver.leave();
    expect(p.sent.map(s => [s.json, s.leaving])).toEqual([[V1, false], [V2, true]]);
    p.ok(p.sent[1]);
    expect(p.copies.read(7)?.tree).withContext('v1 könnte den Server noch später erreichen').toBe(V2);

    const next = page();
    expect(next.open(pos(7, V1, p.sent[0].writeId))).toBe(V2);   // Server steht auf dem überholten v1
    expect(next.sent.map(s => s.json)).toEqual([V2]);
    next.ok(next.sent[0]);
    expect(next.copies.read(7)).toBeNull();
  });

  it('lebt die Seite weiter, gehen spätere Änderungen normal hinaus und räumen die Kopie weg', () => {
    const p = page();
    p.open(pos(7));
    p.edit(treeOf('e4'));
    p.saver.flush();
    p.edit(treeOf('e4', 'd4'));
    p.saver.leave();
    p.edit(treeOf('e4', 'd4', 'c4'));
    p.saver.flush();
    expect(p.sent.length).withContext('wartet auf die Antwort').toBe(2);
    p.ok(p.sent[1]);
    expect(p.sent.length).toBe(3);
    expect(p.sent[2].leaving).toBeFalse();
    expect(p.saver.savedAt).withContext('noch etwas offen').toBeNull();
    p.ok(p.sent[2]);
    expect(p.copies.read(7)).toBeNull();
    expect(p.saver.savedAt).not.toBeNull();
  });

  it('Baum über der keepalive-Grenze: nur Gerätekopie + normaler Weg, der nächste Besuch reicht ihn nach', () => {
    const big = treeOf('e4');
    big.nodes[1].comment = 'x'.repeat(KEEPALIVE_LIMIT_BYTES);
    const p = page();
    p.open(pos(7));
    p.edit(big);
    p.saver.leave();
    expect(p.sent.map(s => s.leaving)).toEqual([false]);   // stirbt mit der Seite

    const next = page();
    expect(next.open(pos(7))).toBe(serializeTree(big));
    expect(next.saver.pending).toBeTrue();
    expect(next.saver.savedAt).toBeNull();
    next.ok(next.sent[0]);
    expect(next.copies.read(7)).toBeNull();
    expect(next.saver.savedAt).not.toBeNull();
  });

  it('hat ein anderes Gerät inzwischen gespeichert, gewinnt der Server und die Kopie verschwindet', () => {
    const p = page();
    p.open(pos(7));
    p.edit(treeOf('e4'));
    p.saver.leave();
    const other = serializeTree(treeOf('c4'));
    const next = page();
    expect(next.open(pos(7, other, 'fremd'))).toBe(other);
    expect(next.sent).toEqual([]);
    expect(next.copies.read(7)).toBeNull();
  });

  it('kam der Stand an, wird die Kopie beim Laden nur geräumt', () => {
    const p = page();
    p.open(pos(7));
    p.edit(treeOf('e4'));
    p.saver.leave();
    const next = page();
    expect(next.open(pos(7, V1, p.sent[0].writeId))).toBe(V1);
    expect(next.sent).toEqual([]);
    expect(next.copies.read(7)).toBeNull();
  });

  it('kam er an und wurde danach anderswo gelöscht, kommt der Baum nicht zurück — geöffnet wie nebenbei nachgereicht', () => {
    for (const how of ['open', 'recover']) {
      const p = page();
      p.open(pos(7));                                  // noch nie gespeichert
      p.edit(treeOf('e4'));
      p.saver.leave();
      const deleted = pos(7, null, 'loeschung-anderswo');
      const next = page();
      if (how === 'open') expect(next.open(deleted)).toBeNull();
      else {
        next.open(pos(8));
        next.saver.recoverOthers([7, 8], () => of(deleted));
      }
      expect(next.sent).withContext(how).toEqual([]);
      expect(next.copies.read(7)).withContext(how).toBeNull();
    }
  });

  it('kam er an und wurde anderswo auf den alten Inhalt zurückgestellt, gewinnt der Server', () => {
    const p = page();
    p.open(pos(7, V1, 'w1'));
    p.edit(treeOf('e4', 'd4'));
    p.saver.leave();
    const next = page();
    expect(next.open(pos(7, V1, 'w3'))).toBe(V1);      // derselbe Inhalt wie vor der Kopie, aber später geschrieben
    expect(next.sent).toEqual([]);
  });

  it('nach einer Löschung, zu der der Server nichts hatte, wird ein verlorener Zug trotzdem nachgereicht', () => {
    const p = page();
    p.open(pos(7));
    p.edit(treeOf('e4'));
    p.saver.flush();
    p.edit(createTree(START));
    p.saver.flush();                                   // Löschung wartet
    p.sent[0].answer.error(new Error('offline'));      // der Baum kam nie an
    p.saver.flush();
    expect(p.sent[1].json).toBeNull();
    p.ok(p.sent[1]);
    p.edit(treeOf('e4', 'd4'));
    p.saver.leave();
    expect(page().open(pos(7))).toBe(V2);
  });

  it('eine Löschung übersteht das Verlassen genauso', () => {
    const p = page();
    p.open(pos(7, V1));
    p.edit(createTree(START));
    p.saver.leave();
    expect(p.sent.map(s => [s.json, s.leaving])).toEqual([[null, true]]);
    const next = page();
    expect(next.open(pos(7, V1))).toBeNull();
    expect(next.sent.map(s => s.json)).toEqual([null]);
    expect(next.marks).withContext('Sprungliste zeigt sie nicht mehr als bearbeitet').toEqual([[7, false]]);
  });

  it('ein anderes Konto am selben Gerät sieht die Kopie nicht', () => {
    const p = page();
    p.open(pos(7));
    p.edit(treeOf('e4'));
    p.saver.leave();
    const stranger = page(USER + 1);
    expect(stranger.open(pos(7))).toBeNull();
    expect(stranger.sent).toEqual([]);
    expect(p.copies.read(7)?.tree).toBe(V1);
  });

  it('gilt im Tab ein anderes Konto, wird nichts mehr gesendet, nur die Kopie des eigenen abgelegt', () => {
    const p = page();
    p.open(pos(7));
    p.edit(treeOf('e4'));
    p.saver.stop();
    p.saver.flush();
    p.saver.leave();
    expect(p.sent).toEqual([]);
    expect(p.copies.read(7)?.tree).toBe(V1);
  });

  it('Kontowechsel mit laufender Anfrage: deren Antwort schickt den wartenden Stand nicht mehr los, seine Kopie bleibt', () => {
    const p = page();
    p.open(pos(7));
    p.edit(treeOf('e4'));
    p.saver.flush();
    p.edit(treeOf('e4', 'd4'));
    p.saver.stop();
    p.ok(p.sent[0]);
    expect(p.sent.length).toBe(1);
    expect(page().open(pos(7, V1, p.sent[0].writeId))).toBe(V2);
  });

  it('nach dem Kontowechsel werden Kopien des alten Kontos weder angezeigt noch gesendet, auch nicht aus laufenden Antworten', () => {
    const p = page();
    p.open(pos(8));
    p.edit(treeOf('e4'));
    p.saver.leave();

    const tab = page();
    tab.open(pos(7));
    const answer = new Subject<CalcPosition>();
    tab.saver.recoverOthers([7, 8], () => answer);
    tab.saver.stop();
    answer.next(pos(8));
    expect(tab.open(pos(8))).toBeNull();
    tab.saver.recoverOthers([8, 9], id => of(pos(id)));
    expect(tab.sent).toEqual([]);
    expect(tab.copies.read(8)?.tree).withContext('bleibt für das alte Konto liegen').toBe(V1);
  });

  it('reicht Kopien anderer Stellungen desselben Buchs nach, ohne sie zu öffnen', () => {
    const p = page();
    p.open(pos(7));
    p.edit(treeOf('e4'));
    p.saver.leave();
    const next = page();
    next.open(pos(8));
    const asked: number[] = [];
    next.saver.recoverOthers([8], id => { asked.push(id); return of(pos(id)); });
    expect(asked).withContext('7 gehört nicht zu diesem Buch').toEqual([]);
    next.saver.recoverOthers([7, 8], id => { asked.push(id); return of(pos(id)); });
    expect(asked).toEqual([7]);
    expect(next.sent.map(s => [s.id, s.json])).toEqual([[7, V1]]);
    next.ok(next.sent[0]);
    expect(next.copies.ids()).toEqual([]);
  });

  it('„Gespeichert" gilt nicht, solange eine Änderung offen ist', () => {
    const p = page();
    p.open(pos(7, V1));
    expect(p.saver.savedAt).not.toBeNull();
    p.edit(treeOf('e4', 'd4'));
    expect(p.saver.savedAt).toBeNull();
    p.saver.flush();
    p.sent[0].answer.error(new Error('offline'));
    expect(p.saver.savedAt).withContext('gescheitert, wartet').toBeNull();
  });
});

describe('CalcReviewController: Seite verlassen', () => {
  function make(budget = new KeepaliveBudget()) {
    const sent: { patch: CalcReviewPatch; leaving: boolean; answer: Subject<CalcReviewSaved> }[] = [];
    const ctrl = new CalcReviewController({
      items: () => [], currentId: () => 7,
      send: (_id, patch, o) => { const answer = new Subject<CalcReviewSaved>(); sent.push({ patch, leaving: !!o?.leaving, answer }); return answer; },
      onChanged: () => undefined, onSaved: () => undefined, onSaveFailed: () => undefined, budget,
    });
    return { ctrl, sent };
  }

  it('fasst Laufendes, Wartendes und die letzte Zeit zusammen und behält die Marke des laufenden Patches', () => {
    const { ctrl, sent } = make();
    ctrl.creditSeconds(7, 10, 'alt');                  // unterwegs
    ctrl.set({ grade: 3 });                            // wartet
    ctrl.leave(() => ctrl.creditSeconds(7, 5, 'neu'));
    expect(sent.length).toBe(2);
    expect(sent[0].answer.observed).toBeFalse();
    expect(sent[1].leaving).toBeTrue();
    expect(sent[1].patch).toEqual({ grade: 3, secondsDelta: 15, secondsToken: 'alt' });
    ctrl.leave(() => undefined);
    expect(sent.length).withContext('schon unterwegs').toBe(2);
  });

  it('die beim Verlassen abgeschöpfte Zeit geht genau einmal hinaus', () => {
    const { ctrl, sent } = make();
    ctrl.leave(() => ctrl.creditSeconds(7, 5, 'neu'));
    expect(sent.map(s => [s.leaving, s.patch.secondsDelta])).toEqual([[true, 5]]);
  });

  it('kein Platz mehr: normaler Weg statt einer Anfrage, die der Browser ablehnt', () => {
    const budget = new KeepaliveBudget();
    budget.reserve(KEEPALIVE_LIMIT_BYTES - 3_000);
    const { ctrl, sent } = make(budget);
    ctrl.leave(() => ctrl.set({ grade: 1 }));
    expect(sent.map(s => s.leaving)).toEqual([false]);
  });
});

describe('CalcReviewController: anderes Konto im Tab', () => {
  it('sendet nach stop() nichts mehr, auch nicht beim Verlassen oder nach einer laufenden Antwort', () => {
    const sent: Subject<CalcReviewSaved>[] = [];
    const ctrl = new CalcReviewController({
      items: () => [], currentId: () => 7, send: () => { const s = new Subject<CalcReviewSaved>(); sent.push(s); return s; },
      onChanged: () => undefined, onSaved: () => undefined, onSaveFailed: () => undefined, budget: new KeepaliveBudget(),
    });
    ctrl.set({ grade: 1 });
    ctrl.set({ grade: 2 });                            // wartet
    ctrl.stop();
    sent[0].next({ bookPuzzleId: 7, chosenSan: null, chosenUci: null, secondsSpent: 0, grade: 1 });
    ctrl.creditSeconds(7, 5, 't');
    ctrl.leave(() => ctrl.creditSeconds(7, 5, 'u'));
    expect(sent.length).toBe(1);
  });
});

describe('KeepaliveBudget', () => {
  it('zählt laufende Anfragen zusammen und gibt Platz genau einmal frei', () => {
    const b = new KeepaliveBudget();
    const free = b.reserve(40_000)!;
    expect(b.reserve(40_000)).toBeNull();
    free(); free();
    expect(b.reserve(40_000)).not.toBeNull();
    expect(b.reserve(40_000)).toBeNull();
  });
});

describe('CalculationService: Senden beim Verlassen (echte HTTP-Kette)', () => {
  it('ruft fetch noch synchron mit keepalive und denselben Kopfzeilen wie sonst (Token, Besucher-Id)', () => {
    const calls: { url: string; init: RequestInit }[] = [];
    spyOn(globalThis, 'fetch').and.callFake(((url: string, init: RequestInit) => {
      calls.push({ url, init });
      return new Promise<Response>(() => undefined);
    }) as never);
    TestBed.configureTestingModule({
      providers: [
        provideRhHttpClient([visitorInterceptor]),
        { provide: AuthService, useValue: { token: 'jwt-123', isLoggedIn: true, logout: () => undefined } },
      ],
    });
    const svc = TestBed.inject(CalculationService);
    const subs = [
      svc.saveTree(7, V1, { leaving: true }).subscribe(),
      svc.saveReview(7, { grade: 2 }, { leaving: true }).subscribe(),
      svc.deleteTree(7, { leaving: true }).subscribe(),
      svc.saveTree(7, V1).subscribe(),
    ];
    expect(calls.map(c => [c.init.method, c.init.keepalive])).toEqual([['PUT', true], ['PATCH', true], ['DELETE', true], ['PUT', false]]);
    for (const c of calls) {
      const h = new Headers(c.init.headers);
      expect(c.url).toBe('/api/calculations/positions/7');
      expect(h.get('Authorization')).toBe('Bearer jwt-123');
      expect(h.get('X-Visitor-Id')).toBeTruthy();
    }
    expect(JSON.parse(calls[0].init.body as string)).toEqual({ treeJson: V1 });
    subs.push(svc.saveTree(7, V1, { writeId: 'w1' }).subscribe(), svc.deleteTree(7, { writeId: 'w2' }).subscribe());
    expect(JSON.parse(calls[4].init.body as string)).toEqual({ treeJson: V1, treeWriteId: 'w1' });
    expect(calls[5].url).toBe('/api/calculations/positions/7?treeWriteId=w2');
    subs.forEach(s => s.unsubscribe());
  });
});
