import type { Injector } from '@angular/core';
import type { Router } from '@angular/router';
import type { TranslateService } from '@ngx-translate/core';
import { joinTitleParts } from '../analysis/analysis-title.util';
import { joinRoomTitle } from '../analysis/room/room-launch';
import { RoomLauncherService, roomInjectorOrNull } from '../analysis/room/room-launcher.service';
import type { BookLastSolved } from './book-last-solved';
import type { BookSwapView } from './book-swap-view';
import { bookAnalysisTitle } from './book-title.util';
import type { BookPuzzleDto } from './puzzle.service';

/** Was die Sprünge zur Analyse vom Buch-Löser brauchen. */
export interface BookAnalysisHost {
  readonly puzzle: BookPuzzleDto | null;
  readonly orientation: 'white' | 'black';
  readonly displayBookName: string;
  readonly inWeekly: boolean;
  readonly isDaily: boolean;
  readonly weekly: { readonly chipLabel: string };
  readonly daily: { readonly dateValue: Date | null };
  readonly course: { readonly chapterName: string | null };
  readonly lastSolved: BookLastSolved;
  readonly swap: BookSwapView;
  readonly router: Router;
  readonly translate: TranslateService;
  stopCountdown(): void;
}

/** Vom Buch-Löser zur Analyse: das gezeigte Puzzle, das zuletzt gelöste, ein gemeinsamer Raum. */
export class BookAnalysisJump {
  /** Erst beim Klick holen: manche Specs bauen die Komponente per `new` bzw. mit einem Injector ohne Wurzel-Dienste. */
  private readonly injector: Injector | null = roomInjectorOrNull();

  constructor(private readonly h: BookAnalysisHost) {}

  /** Aktuelle Stellung + komplette Zugfolge des Puzzles im Analysemodus öffnen — bei vertauschten Farben die Fassung, die
   *  auf dem Brett steht. */
  current(): void {
    const { h } = this;
    if (!h.puzzle) return;
    const moves = (h.puzzle.moves || '').split(' ').filter(m => m);
    h.router.navigate(['/analysis'], {
      queryParams: {
        fen: h.puzzle.fen, moves: moves.join(','), orientation: h.orientation,
        from: this.here,   // zurück zum aktuellen Buch-/Kurs-/Wochenpost-Puzzle
        ...this.title(h.puzzle),
      },
    });
  }

  /** Zuletzt gelöstes Puzzle im Analysemodus öffnen (auch nach dem Auto-Advance verfügbar). */
  last(): void {
    const { h } = this;
    h.stopCountdown();
    const queryParams = h.lastSolved.analysisQuery(this.here);
    if (queryParams) h.router.navigate(['/analysis'], { queryParams: { ...queryParams, ...this.title(null) } });
  }

  /** „Gemeinsam analysieren“ nach dem Lösen (1.103.0): Buch-/Kurs-Puzzle + Lösung in einen Raum, Stelle = Ausgangsstellung.
   *  Name „Buch · Kapitel · Puzzle“. */
  room(): void {
    const { h } = this;
    h.stopCountdown();
    if (!h.puzzle) return;
    const q = this.title(h.puzzle);
    this.injector!.get(RoomLauncherService).open({
      title: joinRoomTitle(q['title'], q['sub']), fen: h.puzzle.fen, moves: (h.puzzle.moves || '').split(' ').filter(m => m), ply: 0,
    });
  }

  private get here(): string { return this.h.router.url.split('?')[0]; }

  private title(p: BookPuzzleDto | null): Record<string, string> {
    const { h } = this;
    const t = (k: string) => h.translate.instant(k) as string;
    const day = h.isDaily ? h.daily.dateValue : null;
    const q = bookAnalysisTitle(p, {
      weekly: h.inWeekly ? h.weekly.chipLabel : null,
      daily: day ? `${t('book.dailyChip')} ${day.toISOString().slice(0, 10)}` : null,
      book: h.displayBookName, chapter: h.course.chapterName,
    });
    return p && h.swap.showsSwapped ? { ...q, sub: joinTitleParts(q['sub'], t('woodpecker.swap.badge'))! } : q;
  }
}
