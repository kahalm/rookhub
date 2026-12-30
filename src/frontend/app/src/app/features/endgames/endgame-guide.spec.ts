import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { Chess, validateFen } from 'chess.js';
import { ENDGAME_DUELS } from './endgame-duels';
import { EndgameGuide, GuideDiagram, GuidePart, GuideUnit, duelGuide, themeGuide } from './endgame-guide';
import { EndgameGuideService, guideLang } from './endgame-guide.service';
import { ENDGAME_THEMES } from './endgame-themes';

const SQUARE = /^[a-h][1-8]$/;

describe('Endspieltrainer: Inhalt der Anleitungen', () => {
  let guides: Record<'de' | 'en', EndgameGuide>;
  beforeAll(async () => {
    const get = async (lang: string): Promise<EndgameGuide> => {
      const res = await fetch(`/assets/endgames/guide.${lang}.json`);
      expect(res.ok).withContext(lang).toBeTrue();
      return res.json();
    };
    guides = { de: await get('de'), en: await get('en') };
  });

  const units = (): [string, GuideUnit][] => Object.entries(guides).flatMap(([lang, g]) => Object.entries(g).map(([id, u]): [string, GuideUnit] => [`${lang} ${id}`, u]));
  const parts = (): [string, GuidePart, GuideUnit][] => units().flatMap(([id, u]) =>
    [[id, u, u] as [string, GuidePart, GuideUnit], ...Object.entries(u.kinds ?? {}).map(([k, p]): [string, GuidePart, GuideUnit] => [`${id}/${k}`, p, u])]);

  it('jede wählbare Übung, Etappe, Seite und Startstellung hat ihre Anleitung, keine ist übrig', () => {
    const used = new Set<string>();
    for (const theme of ENDGAME_THEMES) for (const stage of theme.stages ?? [null]) used.add(themeGuide(theme, stage));
    for (const duel of ENDGAME_DUELS) for (const side of ['strong', 'weak'] as const) for (const kind of duel.kinds[side]) {
      const id = duelGuide(duel, side, kind);
      used.add(id);
      expect(guides.en[id]?.example.side).withContext(`${id} aus Sicht des Lernenden`).toBe(side === 'strong' ? 'w' : 'b');
      // „Zufällig“ und „Schwer“ sind die Grundlagen selbst, „Trotzdem gewinnen“ ist eine eigene Einheit.
      expect(!!guides.en[id]?.kinds?.[kind]).withContext(`${id}/${kind}: Zusatz`).toBe(!['random', 'hard', 'anyway'].includes(kind));
    }
    expect(Object.keys(guides.en).sort()).toEqual([...used].sort());
  });

  it('Deutsch und Englisch sind gleich vollständig: dieselben Schritte, Stellungen, Züge und Markierungen', () => {
    const TEXTS = new Set(['title', 'text', 'goal', 'closing']);
    const shape = (o: unknown) => JSON.stringify(o, (key, v) => TEXTS.has(key) ? typeof v === 'string' && v.trim().length > 1 : v);
    expect(shape(guides.de)).toBe(shape(guides.en));
    expect(shape(guides.de)).not.toMatch(/"(title|text|goal|closing)":false/);
    const text = (o: EndgameGuide) => { const out: string[] = []; JSON.stringify(o, (key, v) => { if (TEXTS.has(key)) out.push(v); return v; }); return out; };
    const en = text(guides.en);
    expect(text(guides.de).filter((t, i) => t === en[i])).withContext('nicht übersetzt').toEqual(['Zugzwang']);
  });

  it('jede Stellung ist gültig, Pfeile und Kreise nennen Felder', () => {
    const diagrams = [...parts().flatMap(([id, p]) => p.steps.map((d): [string, GuideDiagram] => [id, d])), ...units().flatMap(([id, u]) => u.mistakes.map((d): [string, GuideDiagram] => [id, d]))];
    expect(diagrams.length).toBeGreaterThan(150);
    for (const [id, d] of diagrams) {
      if (d.fen) legal(id, d.fen); else expect(d.arrows ?? d.circles ?? d.circlesBad).withContext(`${id}: Markierung ohne Brett`).toBeUndefined();
      for (const [from, to] of d.arrows ?? []) expect(SQUARE.test(from) && SQUARE.test(to) && from !== to).withContext(`${id} ${from}-${to}`).toBeTrue();
      for (const s of [...d.circles ?? [], ...d.circlesBad ?? []]) expect(s).withContext(id).toMatch(SQUARE);
      const target = d.arrows?.at(-1)?.[1];
      if (target) expect(d.circlesBad ?? []).withContext(`${id}: Pfeil auf ein schlechtes Feld`).not.toContain(target);
    }
  });

  it('jedes Beispiel ist spielbar und endet wie angegeben', () => {
    for (const [id, p, unit] of parts()) {
      if (!p.example) continue;
      legal(id, p.example.fen);
      expect(p.example.side).withContext(id).toBe(unit.example.side);
      const chess = new Chess(p.example.fen);
      for (const m of p.example.moves) expect(chess.move(m.san).san).withContext(id).toBe(m.san);
      const end = chess.isCheckmate() ? 'mate' : chess.isStalemate() ? 'stalemate' : chess.isThreefoldRepetition() ? 'repetition' : 'open';
      expect(end).withContext(id).toBe(p.example.end);
    }
  });

  function legal(id: string, fen: string): void {
    expect(validateFen(fen).ok).withContext(`${id} ${fen}`).toBeTrue();
    const chess = new Chess(fen), [turn, other] = chess.turn() === 'w' ? ['w', 'b'] as const : ['b', 'w'] as const;
    expect(chess.isAttacked(chess.findPiece({ type: 'k', color: other })[0], turn)).withContext(`${id} ${fen}: König im Schach, Gegner am Zug`).toBeFalse();
  }

  it('lädt nur die Datei der Sprache, Englisch für alle übrigen, einmal je Besuch; ein Fehler bleibt nicht gemerkt', () => {
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting()] });
    const service = TestBed.inject(EndgameGuideService), http = TestBed.inject(HttpTestingController);
    const got: string[] = [];
    const load = (lang: string) => service.load(guideLang(lang)).subscribe({ next: g => got.push(Object.keys(g)[0]), error: () => got.push('Fehler') });
    load('de');
    http.expectOne('/assets/endgames/guide.de.json').flush(null, { status: 404, statusText: 'x' });
    load('de');
    http.expectOne('/assets/endgames/guide.de.json').flush({ de: {} });
    load('de');
    load('hu');
    http.expectOne('/assets/endgames/guide.en.json').flush({ en: {} });
    load('en');
    expect(got).toEqual(['Fehler', 'de', 'de', 'en', 'en']);
    http.verify();
  });
});
