import { expect, Locator, Page } from '@playwright/test';
import { Chess } from 'chess.js';
import { Api, upload } from './api';
import { Side, squareAt } from './board-view';

/** Eine Linie eines Test-Repertoires: Kapitel (Kopf Black), Name (Kopf White) und die Züge mit Leerzeichen getrennt. */
export interface Line { chapter: string; name: string; moves: string; }

/** Lernstand einer Linie, wie ihn GET …/training/lines liefert. */
export interface LineState {
  lineKey: string; level: number; reps: number; lapses: number; dueAt: string; lastReviewedAt: string | null; inPool: boolean; paused: boolean;
}

export function pgnOf(lines: readonly Line[]): string {
  return lines.map(l => {
    const chess = new Chess();
    for (const san of l.moves.split(' ')) chess.move(san);
    chess.setHeader('Event', 'E2E');
    chess.setHeader('White', l.name);
    chess.setHeader('Black', l.chapter);
    return chess.pgn();
  }).join('\n\n') + '\n';
}

/** Repertoire samt PGN über die API anlegen. */
export async function createRepertoire(api: Api, name: string, lines: readonly Line[]): Promise<number> {
  const rep = await api.post<{ id: number }>('/api/repertoires', { name, description: '', isPublic: false, kind: 'Opening' });
  await api.post('/api/repertoires/' + rep.id + '/files', upload('file', pgnOf(lines), 'e2e.pgn'));
  return rep.id;
}

export function lineStates(api: Api, repertoireId: number): Promise<LineState[]> {
  return api.get<LineState[]>('/api/repertoires/' + repertoireId + '/training/lines');
}

/** Stunden bis zum Termin, von jetzt an. */
export const hoursUntil = (iso: string): number => (new Date(iso).getTime() - Date.now()) / 3_600_000;

export function fenAfter(moves: string): string {
  const chess = new Chess();
  for (const san of moves.split(' ').filter(Boolean)) chess.move(san);
  return chess.fen();
}

/**
 * Der Stellungsindex entsteht im Hintergrund: wartet, bis der Gesamtbaum an dieser Stellung kein gewähltes Repertoire
 * mehr als „fehlt noch“ meldet.
 */
export async function waitForIndex(api: Api, moves: string, color: 'w' | 'b'): Promise<void> {
  await expect.poll(async () => {
    const tree = await api.post<{ repertoires: { name: string; selected: boolean; pending: boolean }[] }>(
      '/api/repertoires/merged-tree', { fen: fenAfter(moves), color });
    return tree.repertoires.filter(r => r.selected && r.pending).map(r => r.name);
  }, { message: 'Stellungsindex nicht fertig', timeout: 60_000 }).toEqual([]);
}

/** Alle Figuren auf dem Brett als „Feld Farbe Art“, sortiert. */
function piecesOn(wrap: Locator): Promise<string[]> {
  return wrap.evaluate(el => Array.from(el.querySelectorAll('cg-board piece:not(.ghost):not(.fading)'))
    .map(p => ({ key: (p as HTMLElement & { cgKey?: string }).cgKey, cls: p.classList }))
    .filter(p => p.key && p.key !== 'a0')
    .map(p => p.key + ' ' + (p.cls.contains('white') ? 'white' : 'black') + ' '
      + ['pawn', 'knight', 'bishop', 'rook', 'queen', 'king'].find(r => p.cls.contains(r))).sort());
}

const ROLE = { p: 'pawn', n: 'knight', b: 'bishop', r: 'rook', q: 'queen', k: 'king' } as const;

function piecesOf(fen: string): string[] {
  return new Chess(fen).board().flat().filter(p => p !== null)
    .map(p => p.square + ' ' + (p.color === 'w' ? 'white' : 'black') + ' ' + ROLE[p.type]).sort();
}

/** Wartet, bis auf dem Brett genau die Stellung nach diesen Zügen (ab der Grundstellung) steht. */
export async function expectPosition(wrap: Locator, moves: string): Promise<void> {
  await expect.poll(() => piecesOn(wrap), { message: 'Stellung nach: ' + (moves || 'Grundstellung'), timeout: 15_000 })
    .toEqual(piecesOf(fenAfter(moves)));
}

async function clickSquare(wrap: Locator, square: string, side: Side): Promise<void> {
  const box = await wrap.locator('cg-board').boundingBox();
  if (!box) throw new Error('Brett nicht sichtbar');
  const at = squareAt(square, side);
  await wrap.page().mouse.click(box.x + at.x * box.width, box.y + at.y * box.height);
}

/**
 * Spielt `san` in der Stellung nach `before`: wartet auf die Stellung, wählt die Figur und zieht erst, wenn das Brett
 * ihre Zielfelder zeigt (das tut es nur, wenn der Nutzer wirklich am Zug ist).
 */
export async function playMove(wrap: Locator, before: string, san: string, side: Side): Promise<void> {
  await expectPosition(wrap, before);
  const move = new Chess(fenAfter(before)).move(san);
  const targets = wrap.locator('cg-board square.move-dest');
  await expect(async () => {
    if (await targets.count() === 0) await clickSquare(wrap, move.from, side);
    await expect(targets.first()).toBeAttached({ timeout: 500 });
  }).toPass({ timeout: 15_000 });
  await clickSquare(wrap, move.to, side);
}

/** Spielt alle Züge der eigenen Seite einer Linie; die Gegenzüge macht die Seite selbst. `from` = erster Halbzug. */
export async function playLine(wrap: Locator, moves: string, side: Side, from = 0): Promise<void> {
  const sans = moves.split(' ');
  for (let i = from; i < sans.length; i++) {
    if ((i % 2 === 0) === (side === 'white')) await playMove(wrap, sans.slice(0, i).join(' '), sans[i], side);
  }
}

export const board = (page: Page): Locator => page.locator('.cg-wrap').first();
