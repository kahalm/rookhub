import { Injectable, computed, inject, signal } from '@angular/core';
import { TranslateService } from '@ngx-translate/core';
import { apiErrorText } from '../../../core/api-error';
import { SnackbarService } from '../../../core/snackbar.service';
import { SavedPlanRule } from './plans.models';
import { RepertoirePlansService } from './plans.service';

/**
 * Die festgehaltenen Merkregeln des gewählten Kapitels (je Seite eine Instanz). Übernehmen, umformulieren, Notiz und
 * verwerfen gehen über denselben Aufruf; „lösen“ macht eine Regel wieder zum bloßen Vorschlag.
 */
@Injectable()
export class PlanSavedStore {
  private readonly api = inject(RepertoirePlansService);
  private readonly snackbar = inject(SnackbarService);
  private readonly translate = inject(TranslateService);

  private repertoireId = 0;
  private chapter = '';
  private variations = false;
  private request = 0;

  readonly items = signal<readonly SavedPlanRule[]>([]);
  /** Die Regeln des Kapitels sind da. Vorher ist nichts zu ändern: niemand sieht, was schon festgehalten ist. */
  readonly ready = signal(false);
  readonly loadError = signal<unknown>(null);
  /** Schlüssel, deren Speichern gerade läuft (Knöpfe gesperrt). */
  readonly busy = signal<ReadonlySet<string>>(new Set());
  readonly kept = computed(() => this.items().filter(i => !i.dismissed));
  readonly dismissed = computed(() => this.items().filter(i => i.dismissed));
  private readonly byKey = computed(() => new Map(this.items().map(i => [i.key, i])));

  /** Knöpfe zu dieser Regel gesperrt: Regeln noch nicht geladen oder ihr Speichern läuft. */
  locked(key: string): boolean { return !this.ready() || this.busy().has(key); }
  get(key: string): SavedPlanRule | null { return this.byKey().get(key) ?? null; }
  /** Die übernommene Regel zu einer Entscheidung, gleich mit welchen Begründungen. */
  keptFor(group: string): SavedPlanRule | null { return this.kept().find(i => i.key === group || i.key.startsWith(group + '|')) ?? null; }
  isKept(key: string): boolean { return this.get(key)?.dismissed === false; }
  isDismissed(key: string): boolean { return this.get(key)?.dismissed === true; }

  /** Regeln eines Kapitels holen; die alten verschwinden sofort, damit nie die eines anderen Kapitels stehen. */
  load(repertoireId: number, chapter: string, variations = false): void {
    const request = ++this.request;
    this.repertoireId = repertoireId;
    this.chapter = chapter;
    this.variations = variations;
    this.items.set([]);
    this.ready.set(false);
    this.loadError.set(null);
    this.busy.set(new Set());
    this.api.savedRules(repertoireId, chapter, variations).subscribe({
      next: items => {
        if (request !== this.request) return;
        this.items.set(items);
        this.ready.set(true);
      },
      error: err => { if (request === this.request) this.loadError.set(err ?? true); },
    });
  }

  reload(): void { this.load(this.repertoireId, this.chapter, this.variations); }

  keep(key: string): void { this.save(key, { dismissed: false }); }
  dismiss(key: string): void { this.save(key, { dismissed: true }); }

  /** Legt an oder ändert; nicht genannte Felder behalten ihren Wert, `null` löscht Wortlaut bzw. Notiz. `done` läuft nach Erfolg. */
  save(key: string, change: { dismissed?: boolean; text?: string | null; note?: string | null; positions?: string[] }, done?: () => void): void {
    if (this.locked(key)) return;
    const old = this.get(key);
    const { request, chapter } = this;
    this.setBusy(key, true);
    this.api.saveRule(this.repertoireId, {
      chapter, key,
      dismissed: change.dismissed ?? old?.dismissed ?? false,
      ...(change.text !== undefined ? { text: change.text ?? '' } : {}),
      ...(change.note !== undefined ? { note: change.note ?? '' } : {}),
      ...(change.positions ? { positions: change.positions } : {}),
      ...(this.variations ? { variations: true } : {}),
    }).subscribe({
      next: saved => {
        done?.();
        if (request !== this.request) { this.late(chapter); return; }
        this.setBusy(key, false);
        const items = this.items();
        this.items.set(items.some(i => i.key === key) ? items.map(i => i.key === key ? saved : i) : [...items, saved]);
      },
      error: err => {
        if (request === this.request) this.setBusy(key, false);
        this.snackbar.warn(apiErrorText(err, this.translate, 'plans.saved.saveFailed'));
      },
    });
  }

  /** Löst eine festgehaltene Regel (übernommen oder verworfen). */
  release(item: SavedPlanRule): void {
    if (this.locked(item.key)) return;
    const { request, chapter } = this;
    this.setBusy(item.key, true);
    this.api.releaseRule(this.repertoireId, item.id).subscribe({
      next: () => {
        if (request !== this.request) { this.late(chapter); return; }
        this.setBusy(item.key, false);
        this.items.set(this.items().filter(i => i.id !== item.id));
      },
      error: err => {
        if (request === this.request) this.setBusy(item.key, false);
        this.snackbar.warn(apiErrorText(err, this.translate, 'plans.saved.saveFailed'));
      },
    });
  }

  /** Antwort nach einem neuen Laden: Die eines anderen Kapitels zählt hier nicht; lädt dasselbe neu (Nebenvarianten), kann
   * seine Liste noch den Stand davor haben. */
  private late(chapter: string): void { if (chapter === this.chapter) this.reload(); }

  private setBusy(key: string, on: boolean): void {
    const next = new Set(this.busy());
    if (on) next.add(key); else next.delete(key);
    this.busy.set(next);
  }
}
