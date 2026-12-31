import { Injectable, computed, inject, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { MergedTreeRepertoire, RepertoireService } from '../../../core/repertoire.service';
import { exceedsSyncLimits } from '../../../shared/pgn-viewer/pgn-parser';
import { findPositionInGames } from '../position-filter.util';
import { canonSan } from '../repertoire-tree-arrows.util';
import { RepertoireViewerService } from '../repertoire-viewer.service';
import { RepertoireShareTarget, treeShareTarget } from '../share/repertoire-share.util';

/**
 * „Teilen“ im Gesamtbaum: die Linien EINES Repertoires durch die Stellung. Dessen PGN braucht der Baum sonst nicht, es kommt
 * erst, wenn das Menü aufgeht. Dort muss es bereitliegen: Kopieren geht nur unmittelbar im Klick.
 */
@Injectable()
export class TreeShareService {
  private readonly api = inject(RepertoireService);
  private lines = new RepertoireViewerService();
  private readonly wanted = signal<number | null>(null);
  private readonly loaded = signal<number | null>(null);
  readonly loading = computed(() => this.wanted() !== this.loaded());

  /** Scheitert das Lesen, ist {@link target} leer, und der Knopf sagt es. Beim nächsten Öffnen folgt ein neuer Versuch. */
  async load(id: number): Promise<void> {
    if (this.wanted() === id) return;
    this.wanted.set(id);
    const lines = new RepertoireViewerService();
    try {
      const pgn = await firstValueFrom(this.api.getPgnText(id));
      if (exceedsSyncLimits(pgn)) await lines.loadPgnAsync(pgn); else lines.loadPgn(pgn);
    } catch {
      if (this.wanted() === id) this.clear();
      return;
    }
    if (this.wanted() !== id) return;   // inzwischen ein anderes Repertoire, oder die Linien sind geändert
    this.lines = lines;
    this.loaded.set(id);
  }

  /** Eigene Linien haben sich geändert. */
  clear(): void { this.wanted.set(null); this.loaded.set(null); }

  target(rep: MergedTreeRepertoire, sans: readonly string[], fen: string, flipped: boolean): RepertoireShareTarget | null {
    if (this.loaded() !== rep.id) return null;
    const { games, rawGames: raws } = this.lines;
    const follows = games.some(g => g.moves.length >= sans.length && sans.every((s, i) => canonSan(g.moves[i].san) === canonSan(s)));
    let path = sans;
    if (!follows) {   // die Stellung steht dort nur über eine andere Zugfolge
      const [hit] = findPositionInGames(games, fen).plyByGame;
      if (!hit) return null;
      path = games[hit[0]].moves.slice(0, hit[1]).map(m => m.san);
    }
    return treeShareTarget({ repertoireId: rep.id, repertoireName: rep.name, games, raws, sans: path, flipped, canPublish: !rep.shared });
  }
}
