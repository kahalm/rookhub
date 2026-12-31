import { Observable, Subscription, catchError, concatMap, map, of, shareReplay, tap } from 'rxjs';
import type { RepertoireService } from '../../../core/repertoire.service';
import { OwnMoves, OwnNote, placeOf, startsWith, withOwnMoves } from '../../../shared/reading/own-moves';
import type { ReadingLine } from '../../../shared/reading/reading.util';
import type { TrainColor } from '../../../shared/repertoire/repertoire-color.util';
import { LineStore } from '../../lines/line-store';
import { NO_DECISIONS, RepertoireDecisions } from '../decisions/repertoire-decisions';
import type { RepertoireTrainingService } from '../repertoire-training.service';
import { TakeContent, choiceFor, departure } from './take-moves';

type Change = { kind: 'play' | 'remove'; path: readonly string[] } | { kind: 'note'; path: readonly string[]; note: OwnNote };

/** Was die Seite über das Repertoire der Linie weiß. */
export interface SupplementHome {
  repertoireId: number;
  color: TrainColor;
  /** Linien und Farben des Repertoires; die Entscheidungen lädt die Ablage selbst. */
  content(): Omit<TakeContent, 'decisions'>;
  /** Direkt in die hochgeladene Datei statt in die Ergänzungen (nur komplett eigene Repertoires). */
  direct?: boolean;
  /** Etwas wurde gespeichert: die Linienliste ist veraltet. */
  saved(own: OwnMoves): void;
  failed(err: unknown): void;
}

/**
 * Eigene Züge und Notizen gehen von selbst in die Ergänzungen des Repertoires, eine Änderung nach der anderen. Steht neben einem
 * eigenen Zug schon ein anderer, wird der neue nur Alternative: am Training ändert Ausprobieren nichts.
 */
export class SupplementStore extends LineStore {
  static readonly SaveDelayMs = 600;
  override readonly target: string;
  override readonly startNote = false;

  private queue: Change[] = [];
  private running = false;
  private timer?: ReturnType<typeof setTimeout>;
  private failedAt = false;
  private readonly asked = new Set<string>();
  private readonly decisions: Observable<RepertoireDecisions>;

  constructor(base: readonly ReadingLine[], own: OwnMoves, private readonly api: RepertoireService, private readonly training: RepertoireTrainingService, private readonly home: SupplementHome) {
    super(base);
    this.target = home.direct ? 'boardView.save.inRepertoire' : 'repertoire.supplements.title';
    this.own.set(own);
    this.state.set('new');
    this.decisions = training.getConfig(home.repertoireId).pipe(map(c => c.decisions ?? NO_DECISIONS), shareReplay({ bufferSize: 1, refCount: false }));
  }

  override retry(): void { this.failedAt = false; this.run(); }
  override flush(): void { clearTimeout(this.timer); this.timer = undefined; if (!this.failedAt) this.run(); }

  protected override played(path: readonly string[]): void {
    // Weitergezogen, bevor gespeichert wurde: nur die längere Zugfolge geht hinaus.
    const last = this.queue.at(-1);
    if (last?.kind === 'play' && !this.busy(last) && startsWith(path, last.path)) this.queue.pop();
    this.push({ kind: 'play', path });
  }
  protected override noted(path: readonly string[], note: OwnNote): void { this.push({ kind: 'note', path, note }); }
  protected override removed(path: readonly string[]): void { this.push({ kind: 'remove', path }); }

  private busy(change: Change): boolean { return this.running && this.queue[0] === change; }

  private push(change: Change): void {
    this.queue.push(change);
    this.failedAt = false;
    this.state.set('saving');
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.flush(), SupplementStore.SaveDelayMs);
  }

  private run(): Subscription | void {
    const change = this.queue[0];
    if (!change || this.running) return;
    this.running = true;
    this.state.set('saving');
    return this.send(change).subscribe({
      next: () => {
        this.running = false;
        this.queue.shift();
        this.home.saved(this.own());
        if (this.queue.length) { if (this.timer === undefined) this.run(); } else this.state.set('saved');
      },
      error: err => {
        this.running = false;
        this.failedAt = true;
        this.state.set('failed');
        this.home.failed(err);
      },
    });
  }

  private send(change: Change): Observable<unknown> {
    const { repertoireId, color } = this.home, body = { moves: change.path, color, supplement: true };
    switch (change.kind) {
      case 'play': return this.api.saveOwnLine(repertoireId, this.home.direct ? { ...body, direct: true } : body).pipe(concatMap(() => this.keepTraining(change.path)));
      case 'note': return this.api.setOwnLineNote(repertoireId, { ...body, note: change.note }).pipe(map(() => true));
      // Die Züge gibt es am Server schon nicht mehr (anderes Gerät): dann ist nichts zu tun.
      case 'remove': return this.api.removeOwnLine(repertoireId, body).pipe(catchError(err => { if (err?.error?.code === 'not_own_line') return of(true); throw err; }));
    }
  }

  /** Ohne diese Entscheidung fragte das Training an der Stellung plötzlich beide Züge ab. Scheitert sie, sind die Züge trotzdem gespeichert. */
  private keepTraining(path: readonly string[]): Observable<unknown> {
    return this.decisions.pipe(concatMap(decisions => {
      const fork = departure(path, this.home.color, { ...this.home.content(), decisions }).fork, key = fork && `${fork.key} ${fork.move}`;
      if (!fork || this.asked.has(key!)) return of(true);
      return this.training.patchDecisions(this.home.repertoireId, { [fork.key]: choiceFor('alternative', fork) }).pipe(tap(() => this.asked.add(key!)));
    }), catchError(() => of(false)), map(() => true));
  }
}

/** „Erst auf Knopfdruck“: Ausprobiertes bleibt hier, bis man es übernimmt. Notizen an gespeicherten Zügen gehen trotzdem gleich hinaus. */
export class AskSupplementStore extends SupplementStore {
  private stored: readonly ReadingLine[];

  constructor(...args: ConstructorParameters<typeof SupplementStore>) {
    super(...args);
    this.stored = withOwnMoves(args[0], args[1]);
    this.state.set(null);
  }

  /** Diese Zugfolge steht jetzt samt ihren Notizen im Repertoire. */
  taken(path: readonly string[]): void { this.stored = withOwnMoves(this.stored, { paths: [path], notes: new Map() }); }

  protected override played(): void { /* wartet aufs Übernehmen */ }
  protected override noted(path: readonly string[], note: OwnNote): void { if (this.isStored(path)) super.noted(path, note); }
  protected override removed(path: readonly string[]): void { if (this.isStored(path)) super.removed(path); }
  private isStored(path: readonly string[]): boolean { return !!placeOf(this.stored, path); }
}
