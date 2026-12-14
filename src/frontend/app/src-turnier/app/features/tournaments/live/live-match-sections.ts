import { Signal, computed, linkedSignal } from '@angular/core';
import { mediaSignal } from '@rh/shared/layout/wide-media';
import { LiveGame } from './live-boards.models';

/** Handy und niedrige Fenster (Boox bei 200 %) — dieselbe Grenze wie der kompakte Vorlauf in `live-boards.component.scss`. */
export const LIVE_NARROW_QUERY = '(max-width: 599.98px), (max-width: 768px) and (max-height: 720px)';
/** Abschnitt der übertragenen Partien, die zu keiner Begegnung gehören. */
export const OTHER_SECTION = 'other';

interface SectionBoard { game: LiveGame; group?: string; removeKind?: string; }
export interface LiveMatchSection<M, B> { key: string; match: M | null; boards: B[]; open: boolean; }

/** Gruppe eines Bretts: an der Nummer der Begegnung, nicht am Platz in der Liste — so übersteht die Wahl jede Aktualisierung. */
export function matchGroup(matchNumber: number): string { return 'm' + matchNumber; }

/**
 * „Alle Begegnungen“ am Handy und in niedrigen Fenstern: je Begegnung ein Aufklapper statt 36 Bretter untereinander
 * (d13-t-live-runde-seite-zu-lang). Offen ist die erste Begegnung mit Brettern; was der Zuschauer auf- oder zuklappt, gilt bis zur
 * nächsten Runde, auch über neue Züge, Ergebnisse und Wiederverbinden hinweg. Am PC und in „Großes Brett“ aus (ein Raster).
 *
 * Im Injektionskontext erzeugen.
 */
export class LiveMatchSections<M extends { match: { matchNumber: number } }, B extends SectionBoard> {
  private readonly narrow = mediaSignal(LIVE_NARROW_QUERY);
  private readonly chosen = linkedSignal<number | null, ReadonlyMap<string, boolean>>({ source: () => this.round(), computation: () => new Map() });

  readonly on = computed(() => this.narrow() && this.matches().length > 1 && !this.mainOn());

  /** Anfangs offen: die erste Begegnung mit Brettern — sie bleibt es, auch wenn die Bretter einer früheren erst später eintreffen. */
  private readonly first = linkedSignal<{ round: number | null; keys: string[] }, string | null>({
    source: () => ({ round: this.round(), keys: this.matches().map(m => matchGroup(m.match.matchNumber)).filter(k => this.boards().some(b => b.group === k)) }),
    computation: ({ round, keys }, prev) => prev?.value && prev.source.round === round && keys.includes(prev.value) ? prev.value : keys[0] ?? null,
  });

  readonly list = computed<LiveMatchSection<M, B>[]>(() => {
    if (!this.on()) return [];
    const boards = this.boards();
    const out = this.matches().map(match => {
      const key = matchGroup(match.match.matchNumber);
      return { key, match: match as M | null, boards: boards.filter(b => b.group === key), open: false };
    });
    const others = boards.filter(b => !b.group && !b.removeKind);
    if (others.length) out.push({ key: OTHER_SECTION, match: null, boards: others, open: false });
    const first = this.first();
    for (const s of out) s.open = s.boards.length > 0 && (this.chosen().get(s.key) ?? s.key === first);
    return out;
  });

  /** Selbst hinzugefügte Bretter — immer offen hinter den Abschnitten. */
  readonly extra = computed<B[]>(() => this.on() ? this.boards().filter(b => !b.group && !!b.removeKind) : []);

  constructor(private readonly round: Signal<number | null>, private readonly matches: Signal<readonly M[]>,
    private readonly boards: Signal<readonly B[]>, private readonly mainOn: () => boolean) {}

  toggle(key: string): void {
    const open = this.list().find(s => s.key === key)?.open ?? false;
    this.chosen.update(m => new Map(m).set(key, !open));
  }

  /** Abschnitt dieser Partie aufklappen (Klick auf eine Benachrichtigung). `true` = er war zu, das Brett kommt erst mit dem nächsten Bild. */
  reveal(gameId: string): boolean {
    const s = this.list().find(x => !x.open && x.boards.some(b => b.game.id === gameId));
    if (s) this.toggle(s.key);
    return !!s;
  }
}
