/**
 * Adresse einer einzelnen Buch-Aufgabe: `/puzzles/book/42` oder — Aufgabe aus einer eigenen Partie, die über einen
 * Teilen-Link kommt — `/puzzles/book/42-<token>`. Der Token steht nur in der Adresse; die Seite merkt ihn sich hier, solange
 * sie offen ist, und schickt ihn bei jedem Aufruf zu dieser Aufgabe mit (`?share=`).
 */
const tokens = new Map<number, string>();

/** Letzten Teil der Adresse lesen und den Token merken; unlesbar → `NaN` (der Server antwortet mit 404). */
export function openBookRef(ref: string): number {
  const m = /^(\d+)(?:-([A-Za-z0-9_-]{1,64}))?$/.exec(ref);
  if (!m) return NaN;
  const id = Number(m[1]);
  if (m[2]) tokens.set(id, m[2]);
  return id;
}

export function bookShareToken(id: number): string | null { return tokens.get(id) ?? null; }

/** Server-Adresse zu einer Aufgabe, mit Token, falls sie über einen Teilen-Link offen ist (auch für die Offline-Queue). */
export function bookPuzzleUrl(id: number, action = ''): string {
  const token = bookShareToken(id);
  return `/api/book-puzzles/${id}${action}${token ? `?share=${token}` : ''}`;
}

/** Link zum Weitergeben; `single=1` = beim Empfänger bleibt es bei dieser einen Aufgabe. */
export function bookShareUrl(origin: string, id: number, token: string | null = bookShareToken(id)): string {
  return `${origin}/puzzles/book/${id}${token ? `-${token}` : ''}?single=1`;
}

/** Nur für Tests. */
export function forgetBookShareTokens(): void { tokens.clear(); }
