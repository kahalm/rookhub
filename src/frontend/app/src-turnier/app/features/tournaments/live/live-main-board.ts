import { Signal, computed, inject, linkedSignal, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router } from '@angular/router';
import { LiveGame } from './live-boards.models';
import { ENGINE_PARAM, LiveBoardEnginesService } from './live-board-engines.service';

/** „Großes Brett“ (1.120.0): an/aus und das zuletzt gewählte Hauptbrett, je Gerät. */
export const LIVE_MAIN_KEY = 'rookhub_live_main';
interface LiveMainPrefs { on: boolean; id: string | null; }

export function readLiveMain(): LiveMainPrefs {
  try {
    const raw = JSON.parse(localStorage.getItem(LIVE_MAIN_KEY) ?? 'null') as Partial<LiveMainPrefs> | null;
    return { on: raw?.on === true, id: typeof raw?.id === 'string' ? raw.id : null };
  } catch { return { on: false, id: null }; }
}

function writeLiveMain(p: LiveMainPrefs): void {
  try { localStorage.setItem(LIVE_MAIN_KEY, JSON.stringify(p)); } catch { /* gesperrter Speicher: gilt bis zum Neuladen */ }
}

/**
 * Ansicht „ein Brett groß, die anderen klein darunter“ (1.120.0, Wunsch 2026-12-07) für jede Live-Seite: hält die Wahl (je Gerät
 * und als `?main=<Partie>` in der Adresse) und reiht das Hauptbrett nach vorn. Ein `?engine=<Marke>` (Engine-Link, 1.133.0) gibt sie an
 * {@link LiveBoardEnginesService.applyShare} weiter; geschrieben wird er vom großen Brett selbst (`LiveBoardCardComponent`).
 *
 * Hauptbrett: das gewählte, wenn es auf der Seite ist, sonst das des verfolgten Spielers, sonst die erste laufende Partie. Es
 * bleibt stehen, auch wenn seine Partie endet — erst eine andere Wahl oder eine andere Runde wechselt es.
 *
 * Im Injektionskontext erzeugen. `active` = false (eingebetteter Abschnitt im Kalender): immer Übersicht, Adresse unberührt.
 */
export class LiveMainBoard<T extends { game: LiveGame | null }> {
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly engines = inject(LiveBoardEnginesService);
  private readonly prefs = signal(readLiveMain());

  readonly on = computed(() => this.active() && this.prefs().on);

  readonly id = linkedSignal<{ on: boolean; wanted: string | null; boards: readonly T[] }, string | null>({
    source: () => ({ on: this.on(), wanted: this.prefs().id, boards: this.list() }),
    computation: ({ on, wanted, boards }, prev) => {
      if (!on) return null;
      const has = (id: string | null | undefined) => !!id && boards.some(b => b.game?.id === id);
      if (has(wanted)) return wanted;
      if (has(prev?.value)) return prev!.value;
      const shown = boards.filter(b => b.game);
      return (shown.find(b => this.followed(b.game!)) ?? shown.find(b => !b.game!.finished) ?? shown[0])?.game?.id ?? null;
    },
  });

  /** Die Bretter der Seite, das Hauptbrett zuerst. */
  readonly boards = computed<readonly T[]>(() => {
    const id = this.id();
    const main = id ? this.list().find(b => b.game?.id === id) : undefined;
    return main ? [main, ...this.list().filter(b => b !== main)] : this.list();
  });

  constructor(private readonly list: Signal<readonly T[]>, private readonly followed: (g: LiveGame) => boolean,
    private readonly active: () => boolean = () => true) {
    this.route.queryParamMap.pipe(takeUntilDestroyed()).subscribe(q => {
      const id = q.get('main');
      if (id) this.prefs.set({ on: true, id });   // geteilter Link: gilt hier, ohne die Gerätevorliebe zu ändern
      // Engine-Link (1.133.0): die Engine des Teilenden für seine Partie — ebenfalls nur hier, nichts wird gemerkt.
      const engine = q.get(ENGINE_PARAM);
      if (engine && this.active()) this.engines.applyShare(engine);
    });
  }

  /** Knopf „Großes Brett“ / „Übersicht“. Beim Einschalten entscheidet die Seite (verfolgter Spieler, sonst erste laufende Partie). */
  toggle(): void { this.set({ on: !this.on(), id: null }); }

  /** Kleines Brett angeklickt. */
  pick(id: string): void { this.set({ on: true, id }); }

  private set(p: LiveMainPrefs): void {
    this.prefs.set(p);
    writeLiveMain(p);
    void this.router.navigate([], { relativeTo: this.route, queryParams: { main: this.id() }, queryParamsHandling: 'merge', replaceUrl: true });
  }
}
