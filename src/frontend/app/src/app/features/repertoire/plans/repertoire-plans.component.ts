import { NgTemplateOutlet } from '@angular/common';
import { ChangeDetectionStrategy, Component, DestroyRef, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { MatButtonModule } from '@angular/material/button';
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatSelectModule } from '@angular/material/select';
import { MatSliderModule } from '@angular/material/slider';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { localStore, readRaw, writeRaw } from '../../../core/local-json-store';
import { HelpHintComponent } from '../../../shared/help-hint/help-hint.component';
import { IconLabelDirective } from '../../../shared/icon-label/icon-label.directive';
import { LoadErrorComponent } from '../../../shared/load-error/load-error.component';
import { LoadingSpinnerComponent } from '../../../shared/loading-spinner/loading-spinner.component';
import { SanPipe } from '../../../shared/chess/san.pipe';
import { CountPipe } from '../../../shared/format/count';
import { PLAN_LEVEL_MAX, PLAN_LEVEL_MIN, PlanChapter, PlanChapterInfo, PlanChapters, PlanOrphan } from './plans.models';
import { RepertoirePlansService } from './plans.service';
import { sequence } from './plans.util';
import { PlanPieceViewComponent } from './plan-piece-view.component';
import { PlanPinTrayComponent } from './plan-pin-tray.component';
import { PlanOrphansComponent } from './plan-orphans.component';
import { PlanOwnDrafts } from './plan-own-drafts.store';
import { PlanPins } from './plan-pins.store';
import { PlanReasonsStore } from './plan-reasons.store';
import { PlanSavedStore } from './plan-saved.store';
import { PlanCompareViewComponent } from './plan-compare-view.component';
import { PlanSetupsViewComponent } from './plan-setups-view.component';
import { PlanRulesViewComponent } from './plan-rules-view.component';

export type PlanView = 'pieces' | 'rules' | 'setups' | 'compare';
const VIEWS: readonly PlanView[] = ['pieces', 'rules', 'setups', 'compare'];
/** Reglerstellung „mehr / weniger Vorschläge“ — Vorliebe des Geräts. */
export const PLANS_LEVEL_KEY = 'rh.repertoire.plansLevel';

function storedLevel(): number {
  const n = Number(readRaw(localStore(), PLANS_LEVEL_KEY) ?? '0');
  return Number.isInteger(n) && n >= PLAN_LEVEL_MIN && n <= PLAN_LEVEL_MAX ? n : 0;
}

/**
 * Seite „Pläne“ eines Repertoires (`/repertoires/:id/plans`, Issue #72): ein Kapitel wählen, die Stellungen nebeneinander
 * sehen. Kapitel, Ansicht, Nebenvarianten und die verglichenen Züge stehen in der Adresse
 * (`?chapter=…&view=…&vars=1&moves=e5,e6`), damit ein Link dieselbe Stelle öffnet.
 */
@Component({
  selector: 'app-repertoire-plans',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    NgTemplateOutlet, RouterLink, MatButtonModule, MatButtonToggleModule, MatFormFieldModule, MatIconModule, MatProgressBarModule, MatSelectModule,
    MatCheckboxModule, MatSliderModule, PlanRulesViewComponent, PlanSetupsViewComponent, PlanCompareViewComponent, PlanPinTrayComponent,
    TranslatePipe, HelpHintComponent, IconLabelDirective, LoadErrorComponent, LoadingSpinnerComponent, SanPipe, CountPipe,
    PlanPieceViewComponent, PlanOrphansComponent,
  ],
  providers: [PlanPins, PlanOwnDrafts, PlanSavedStore, PlanReasonsStore],
  templateUrl: './repertoire-plans.component.html',
  styleUrl: './repertoire-plans.component.scss',
})
export class RepertoirePlansComponent {
  private readonly api = inject(RepertoirePlansService);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly destroyRef = inject(DestroyRef);
  private readonly translate = inject(TranslateService);
  private readonly pins = inject(PlanPins);
  protected readonly saved = inject(PlanSavedStore);
  private readonly reasons = inject(PlanReasonsStore);

  readonly id = Number(this.route.snapshot.paramMap.get('id'));
  readonly views = VIEWS;

  readonly chapters = signal<PlanChapters | null>(null);
  readonly chaptersError = signal<unknown>(null);
  readonly chapter = signal<PlanChapter | null>(null);
  readonly chapterLoading = signal(false);
  readonly chapterError = signal<unknown>(null);
  readonly selected = signal<string | null>(null);
  readonly view = signal<PlanView>('pieces');
  /** Nebenvarianten zählen als eigene Linien mit. */
  readonly variations = signal(false);
  /** Zählen sie im GEZEIGTEN Kapitel mit? Wechselt erst mit dessen Antwort. */
  readonly shownVariations = signal(false);
  /** Verglichene Züge aus der Adresse (englische SAN). */
  readonly moves = signal<readonly string[]>([], { equal: (a, b) => a.join() === b.join() });
  readonly variationCount = computed(() => this.chapter()?.lines.filter(l => l.variation).length ?? 0);
  readonly level = signal(storedLevel());
  readonly levelMin = PLAN_LEVEL_MIN;
  readonly levelMax = PLAN_LEVEL_MAX;
  /** Wort zur Reglerstellung (Zeile unter dem Regler und Vorleser). */
  readonly levelText = (value: number): string => this.translate.instant('plans.level.value.' + (value - PLAN_LEVEL_MIN));

  /** Der Regler steht nur in den Ansichten, in denen er wirkt. */
  readonly hasLevel = computed(() => this.view() === 'pieces' || this.view() === 'rules');
  readonly hasTools = computed(() => this.hasLevel() || this.chapter()?.hasVariations === true);
  /** Aufklappknopf im niedrigen Fenster; sonst steht die Leiste immer da. */
  readonly toolsOpen = signal(false);

  /** Der gemeinsame Anfang aller Linien als Zugfolge („alle nach 1.d4 Sf6 …“). */
  readonly common = computed(() => {
    const c = this.chapter();
    return c && c.commonPlies > 0 ? sequence(c, 0, 0, c.commonPlies - 1).map(p => p.text + p.san).join(' ') : '';
  });

  private request = 0;

  constructor() {
    this.route.queryParamMap.pipe(takeUntilDestroyed()).subscribe(q => {
      const view = q.get('view') as PlanView | null;
      this.view.set(view && VIEWS.includes(view) ? view : 'pieces');
      this.moves.set((q.get('moves') ?? '').split(',').filter(m => m));
      const variations = q.get('vars') === '1';
      const changed = variations !== this.variations();
      this.variations.set(variations);
      const chapter = q.get('chapter');
      if (this.chapters() && chapter !== null && chapter !== this.selected()) this.open(chapter);
      else if (changed && this.selected() !== null) this.open(this.selected()!);
    });
    this.loadChapters();
  }

  loadChapters(): void {
    this.chaptersError.set(null);
    this.api.chapters(this.id).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: list => {
        this.chapters.set(list);
        const wanted = this.route.snapshot.queryParamMap.get('chapter');
        const first = list.chapters.find(c => c.name === wanted) ?? list.chapters[0];
        if (first) this.open(first.name);
      },
      error: err => this.chaptersError.set(err ?? true),
    });
  }

  /** Kapitel laden; nur die jüngste Antwort zählt (schnelles Umschalten). Ein anderes Kapitel verschwindet sofort, sonst
   * landete eine Regel aus dem alten Inhalt im neuen Kapitel; dasselbe bleibt gesperrt stehen, bis es neu gerechnet ist. */
  open(name: string): void {
    const request = ++this.request;
    const variations = this.variations();
    this.selected.set(name);
    if (this.chapter()?.chapter !== name) this.chapter.set(null);
    this.pins.clear();
    this.saved.load(this.id, name, variations);
    this.reasons.load(this.id, name, variations);
    this.chapterLoading.set(true);
    this.chapterError.set(null);
    this.api.chapter(this.id, name, variations).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: chapter => {
        if (request !== this.request) return;
        this.chapter.set(chapter);
        this.shownVariations.set(variations);
        this.chapterLoading.set(false);
      },
      error: err => {
        if (request !== this.request) return;
        this.chapter.set(null);
        this.chapterLoading.set(false);
        this.chapterError.set(err ?? true);
      },
    });
  }

  choose(name: string): void {
    void this.router.navigate([], { relativeTo: this.route, queryParams: { chapter: name, moves: null }, queryParamsHandling: 'merge', replaceUrl: true });
    this.open(name);
  }

  setView(view: PlanView): void {
    void this.router.navigate([], { relativeTo: this.route, queryParams: { view }, queryParamsHandling: 'merge', replaceUrl: true });
  }

  setVariations(on: boolean): void {
    void this.router.navigate([], { relativeTo: this.route, queryParams: { vars: on ? 1 : null }, queryParamsHandling: 'merge', replaceUrl: true });
  }

  /** Züge wählen heißt zugleich: die Vergleichsansicht zeigen. */
  setMoves(moves: readonly string[]): void {
    void this.router.navigate([], {
      relativeTo: this.route, queryParams: { view: 'compare', moves: moves.join(',') || null }, queryParamsHandling: 'merge', replaceUrl: true,
    });
  }

  setLevel(level: number): void {
    this.level.set(level);
    writeRaw(localStore(), PLANS_LEVEL_KEY, String(level));
  }

  /** Regeln eines verschwundenen Kapitels sind übernommen oder gelöscht: Hinweis und Liste neu. */
  orphansChanged(orphans: PlanOrphan[]): void {
    this.chapters.update(list => list && { ...list, orphans });
    this.saved.reload();
  }

  retryChapter(): void {
    const name = this.selected();
    if (name !== null) this.open(name);
  }

  /** PGN-Platzhalter („?“, leer) nie zeigen (DESIGN 6). */
  chapterLabel(c: PlanChapterInfo | { name: string }): string | null {
    return c.name && c.name !== '?' ? c.name : null;
  }
}
