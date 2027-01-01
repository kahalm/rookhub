import { Component, Input, OnChanges, Output, EventEmitter, SimpleChanges, ChangeDetectionStrategy, input, output } from '@angular/core';
import { CommonModule } from '@angular/common';
import { MatIconModule } from '@angular/material/icon';
import { MatButtonModule } from '@angular/material/button';
import { MatTooltipModule } from '@angular/material/tooltip';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { TranslatePipe } from '@ngx-translate/core';
import type { PositionEvaluation } from '../../core/position-evaluation.service';
import type { MoveMark } from './merged-tree/move-mark.util';
import type { MoveTrend } from './move-trend.util';
import { ExplorerPosition, ExplorerPositionMove, formatPercent } from './repertoire-explorer.service';
import { compactCount, popularityDatabaseKey, popularitySourceKey } from './popularity-source.util';
import { canonSan } from './repertoire-tree-arrows.util';
import { SanPipe } from '../../shared/chess/san.pipe';
import { ResultBarComponent } from '../../shared/result-bar/result-bar.component';
import { figurineNotation } from '../../shared/chess/san-notation';
import { IconLabelDirective } from '../../shared/icon-label/icon-label.directive';

/** Ein Zug der Liste. Nur `san` und `count` sind Pflicht; der Rest kommt vom Gesamtbaum über mehrere Repertoires. */
export interface TreeMove {
  san: string;
  /** Linien hinter diesem Zug. */
  count: number;
  /** Keine Linie enthält Stellung und Folgestellung zusammen: der Zug ist nur über eine Zugumstellung bekannt. */
  transposition?: boolean;
  /** Die Folgestellung steht nur in Varianten, in keiner Hauptlinie. */
  variationOnly?: boolean;
  /** Nur aus der Zugstatistik: kein gewähltes Repertoire kennt den Zug. */
  databaseOnly?: boolean;
  /** Gesamtbaum: ein eigener Zug steht daneben, dieser ist nur Alternative — leiser, mit „Auch spielen“. */
  displaced?: boolean;
  /** Gesamtbaum: neben diesem Zug steht im selben Repertoire ein anderer eigener — spielt man ihn, ist er Alternative, oder je Repertoire verschieden? */
  role?: 'play' | 'alternative' | 'mixed' | null;
  /** Aus den eigenen Zügen („Ergänzungen“). */
  own?: boolean;
  /** Herkunft, die meisten Linien zuerst. */
  sources?: TreeMoveSource[];
}

export interface TreeMoveSource { id: number; name: string; count: number; transposition: boolean; }

export interface TreeCrumb {
  san: string;
  depth: number;
  /** Noch nicht gespeicherter Zug (Gesamtbaum): heller. */
  draft?: boolean;
  /** Zugzeichen dahinter („!?“). */
  sign?: string | null;
}

/** Woher eine Bewertung stammt, als Text zum Antippen. */
const EVAL_SOURCE: Record<PositionEvaluation['source'], string> = {
  analysis: 'repertoire.tree.evalAnalysis',
  lichess: 'repertoire.tree.evalLichess',
  browser: 'repertoire.tree.evalBrowser',
};

@Component({
  changeDetection: ChangeDetectionStrategy.Default,
  selector: 'app-repertoire-tree',
  standalone: true,
  imports: [CommonModule, MatIconModule, MatButtonModule, MatTooltipModule, MatProgressBarModule, TranslatePipe, SanPipe, IconLabelDirective, ResultBarComponent],
  template: `
    <div class="tree-container">
      @if (navigation()) {
      <div class="breadcrumbs">
        <span class="crumb" role="button" tabindex="0" (click)="goToRoot.emit()"
              (keydown.enter)="goToRoot.emit()" (keydown.space)="$event.preventDefault(); goToRoot.emit()">{{ 'repertoire.tree.start' | translate }}</span>
        @for (crumb of breadcrumbs; track crumb.depth) {
          <mat-icon class="crumb-sep">chevron_right</mat-icon>
          <span class="crumb" role="button" tabindex="0" [class.draft]="crumb.draft" (click)="goToDepth.emit(crumb.depth)"
                [attr.aria-label]="figurine() ? (crumb.san | san:'spoken') : null"
                (keydown.enter)="goToDepth.emit(crumb.depth)" (keydown.space)="$event.preventDefault(); goToDepth.emit(crumb.depth)">{{ crumb.san | san }}{{ crumb.sign }}</span>
        }
      </div>
      }

      <div class="pop-bar">@if (popularityLoading) { <mat-progress-bar mode="indeterminate" /> }</div>
      @if (popularityNote || statsButton() || (popularity && (sourceLine() || popularityText()))) {
        <div class="pop-source" [class.note]="popularityNote" [class.with-button]="statsButton()" [class.opens]="popularityOpens() && popularityText()">
          <span class="pop-text">
            @if (popularityNote) {
              {{ popularityNote | translate }}
            } @else if (popularity) {
              @if (popularityText(); as text) {
                @if (popularityOpens()) {
                  <button type="button" class="pop-open" (click)="popularityOpen.emit()">{{ text }}<mat-icon>chevron_right</mat-icon></button>
                } @else {
                  {{ text }}
                }
              } @else if (popularity.total > 0) {
                {{ 'repertoire.tree.popFrom' | translate: { source: sourceLabel | translate, db: databaseLabel | translate, count: compact(popularity.total) } }}
              } @else {
                {{ 'repertoire.tree.popNone' | translate }}
              }
              @if (statsFilter(); as filter) { <span class="pop-filter">{{ filter }}</span> }
            }
          </span>
          @if (statsButton()) {
            <button mat-icon-button type="button" class="pop-settings" (click)="statsSettings.emit()"
                    [appIconLabel]="'repertoire.holes.settings.title' | translate">
              <mat-icon>settings</mat-icon>
            </button>
          }
        </div>
      }

      @if (navigation() && backButton() && breadcrumbs.length > 0) {
        <!-- Wunsch 03.12.: aus der Baum-Stellung in die Linienliste — nur die Linien, die diese Stellung enthalten
             (Vergleich per FEN, Zugumstellungen zählen; Filter dort sichtbar und mit ✕ entfernbar). -->
        <div class="tree-actions">
          <button mat-button (click)="goUp.emit()" class="back-btn">
            <mat-icon>arrow_back</mat-icon> {{ 'common.back' | translate }}
          </button>
          @if (linesButton()) {
            <button mat-stroked-button type="button" class="filter-lines-btn" (click)="filterLines.emit()"
                    [matTooltip]="'repertoire.tree.filterLinesTip' | translate">
              <mat-icon>filter_list</mat-icon> {{ 'repertoire.tree.filterLines' | translate }}
            </button>
          }
        </div>
      }

      <!-- Zustände der Seite (Ladefehler, nichts ausgewählt …) stehen dort, wo sonst die Züge stehen. -->
      <ng-content />

      <div class="children-list rh-scroll-hint-y">
        @for (child of children; track child.san) {
          @let evaluation = evaluationOf(child);
          @let mark = markOf(child);
          <div class="child-row" [class.two-lines]="twoLines()" [class.with-eval]="evaluations()">
          <div class="child-item" role="button" tabindex="0" [class.variation-only]="child.variationOnly" [class.database-only]="child.databaseOnly"
               [class.displaced]="child.displaced"
               [class.has-origin]="child.sources?.length" (click)="nodeSelected.emit(child.san)"
               [attr.aria-label]="figurine() ? (child.san | san:'spoken') + (mark?.sign ?? '') + ' ' + (resultsOf(child) ? ('repertoire.tree.resultsLabel' | translate: resultsOf(child)!) + ', ' : '') + (shareOf(child) ?? '') + ' ' + ((child.databaseOnly ? 'repertoire.tree.databaseOnly' : child.count === 1 ? 'repertoire.tree.lineCount' : 'repertoire.tree.lineCountPlural') | translate: { count: child.count }) : null"
               (keydown.enter)="nodeSelected.emit(child.san)" (keydown.space)="$event.preventDefault(); nodeSelected.emit(child.san)">
            <span class="child-san">{{ child.san | san }}{{ mark?.sign }}</span>
            @if (evaluation; as e) {
              <span class="child-eval" [class.white]="e.side > 0" [class.even]="e.side === 0" [class.black]="e.side < 0" aria-hidden="true">{{ e.text }}</span>
            } @else if (evaluation === null) {
              <span class="child-eval running" role="img" [attr.aria-label]="'repertoire.tree.evalRunning' | translate">…</span>
            }
            @if (resultsOf(child); as r) {
              <app-result-bar class="child-results" [white]="r.w" [draws]="r.d" [black]="r.b" [label]="'repertoire.tree.resultsLabel' | translate: r" />
            }
            @if (shareOf(child); as share) {
              <span class="child-pop" [matTooltip]="'repertoire.tree.popTip' | translate">{{ share }}</span>
            }
            @if (!twoLines()) { <ng-container [ngTemplateOutlet]="lineCount" [ngTemplateOutletContext]="{ $implicit: child }" /> }
          </div>
          @if (evaluation; as e) {
            <!-- Liegt über dem Feld statt darin: ein Knopf im Knopf wäre per Tastatur nicht erreichbar. -->
            <button type="button" class="eval-open" [attr.aria-expanded]="openEval === child.san" [attr.aria-label]="'repertoire.tree.evalLabel' | translate: { value: e.text }"
                    (click)="openEval = openEval === child.san ? null : child.san"></button>
            @if (openEval === child.san) {
              <p class="eval-detail">{{ evalSource[e.source] | translate: { value: e.text, depth: e.depth, engine: e.engine } }}</p>
            }
          }
          @if (child.sources ?? (twoLines() ? [] : null); as sources) {
            <!-- Herkunft: eigene Zeile unter dem Zug, nicht darin — ein Knopf im Knopf wäre per Tastatur nicht erreichbar. -->
            <div class="child-origin">
              @if (mark?.evaluation; as judgement) { <span class="child-judgement" [matTooltip]="'repertoire.tree.judgementTip' | translate">{{ judgement }}</span> }
              @if (twoLines()) { <ng-container [ngTemplateOutlet]="lineCount" [ngTemplateOutletContext]="{ $implicit: child }" /> }
              @if (mark?.split?.length) {
                <button type="button" class="origin-toggle split-toggle" [attr.aria-expanded]="openSplit === child.san"
                        (click)="openSplit = openSplit === child.san ? null : child.san">
                  {{ 'repertoire.tree.judgedDifferently' | translate }}
                  <mat-icon>{{ openSplit === child.san ? 'expand_less' : 'expand_more' }}</mat-icon>
                </button>
              }
              @if (child.transposition) {
                <span class="mark" [matTooltip]="'repertoire.tree.transpositionTip' | translate">
                  <mat-icon>shuffle</mat-icon>{{ 'repertoire.tree.transposition' | translate }}
                </span>
              }
              @if (child.variationOnly) {
                <span class="mark" [matTooltip]="'repertoire.tree.variationOnlyTip' | translate">
                  <mat-icon>call_split</mat-icon>{{ 'repertoire.tree.variationOnly' | translate }}
                </span>
              }
              @if (child.own) {
                <span class="mark own" [matTooltip]="'repertoire.tree.ownTip' | translate"><mat-icon>edit_note</mat-icon><span class="own-text">{{ 'repertoire.tree.own' | translate }}</span></span>
              }
              @if (sources.length === 1) {
                <span class="origin-name">{{ child.transposition ? ('repertoire.tree.continuesIn' | translate: { name: sources[0].name }) : sources[0].name }}</span>
              } @else if (sources.length > 1) {
                <button type="button" class="origin-toggle" [attr.aria-expanded]="openOrigin === child.san"
                        (click)="openOrigin = openOrigin === child.san ? null : child.san">
                  {{ 'positionInReps.repsCount' | translate: { count: sources.length } }}
                  <mat-icon>{{ openOrigin === child.san ? 'expand_less' : 'expand_more' }}</mat-icon>
                </button>
              }
              @if (twoLines()) {
                @if (trendOf(child); as t) {
                  <span class="child-trend" role="img" [attr.aria-label]="'repertoire.tree.trendLabel' | translate: t">{{ t.up ? '↑' : '↓' }} {{ 'repertoire.tree.trend' | translate: t }}</span>
                } @else if (statOf(child); as g) {
                  <span class="child-games">{{ (g.games === 1 ? 'repertoire.tree.gamesOne' : 'repertoire.tree.games') | translate: { count: compact(g.games) } }}@if (g.lastYear) { · {{ 'repertoire.tree.lastPlayed' | translate: { year: g.lastYear } }}}</span>
                }
              }
              @if (openSplit === child.san && mark?.split?.length) {
                <ul class="origin-list split-list">
                  @for (s of mark!.split; track $index) {
                    <li><span class="split-sign">{{ s.text }}</span><span class="origin-name">{{ s.repertoires }}</span></li>
                  }
                </ul>
              }
              @if (sources.length > 1 && openOrigin === child.san) {
                <ul class="origin-list">
                  @for (s of sources; track s.id) {
                    <li>
                      <span class="origin-name">{{ s.name }}</span>
                      @if (s.transposition && !child.transposition) {
                        <span class="mark"><mat-icon>shuffle</mat-icon>{{ 'repertoire.tree.transposition' | translate }}</span>
                      }
                      <span class="origin-count">{{ (s.count === 1 ? 'repertoire.tree.lineCount' : 'repertoire.tree.lineCountPlural') | translate: { count: s.count } }}</span>
                    </li>
                  }
                </ul>
              }
              @if (child.role; as role) {
                <span class="roles" role="group" [attr.aria-label]="child.san | san:'text'" [matTooltip]="role === 'mixed' ? ('repertoire.tree.role.mixed' | translate) : ''">
                  @for (r of roles; track r) {
                    <button type="button" [attr.aria-pressed]="role === r" [disabled]="roleBusy()" (click)="roleChange.emit({ san: child.san, role: r })">{{ 'repertoire.tree.role.' + r | translate }}</button>
                  }
                </span>
              }
              @if (child.displaced && !child.role) {
                <button mat-button type="button" class="play-also" [disabled]="playAlsoBusy()" (click)="playAlso.emit(child.san)"
                        [matTooltip]="'repertoire.mergedTree.playAlsoTip' | translate">
                  <mat-icon>add</mat-icon>{{ 'repertoire.mergedTree.playAlso' | translate }}
                </button>
              }
            </div>
          }
          </div>
        } @empty {
          @if (emptyKey(); as key) { <div class="empty-state">{{ key | translate }}</div> }
        }
      </div>
      <ng-template #lineCount let-child><span class="child-count">{{ child.databaseOnly ? ('repertoire.tree.databaseOnly' | translate) : (child.count === 1 ? 'repertoire.tree.lineCount' : 'repertoire.tree.lineCountPlural') | translate: { count: child.count } }}</span></ng-template>
    </div>
  `,
  styles: [`
    :host { display: block; height: 100%; }
    .tree-container { display: flex; flex-direction: column; height: 100%; min-height: 0; max-height: inherit; }
    .breadcrumbs {
      display: flex;
      align-items: center;
      flex-wrap: wrap;
      gap: 2px;
      padding: 8px 12px;
      /* d12-rk-baum-start-trennlinie-dunkel-weiss: leise wie die Zeilen (.child-item), nicht fest hell (DESIGN 3.1). */
      border-bottom: 1px solid color-mix(in srgb, currentColor 12%, transparent);
      font-size: 14px;
      min-height: 40px;
    }
    .crumb {
      cursor: pointer;
      padding: 2px 6px;
      border-radius: 4px;
      font-weight: 500;
    }
    .crumb.draft { font-weight: 400; font-style: italic; color: color-mix(in srgb, var(--rh-ink) 65%, transparent); }
    .crumb:hover { background: color-mix(in srgb, currentColor 8%, transparent); }
    .crumb-sep { font-size: 18px; width: 18px; height: 18px; color: color-mix(in srgb, var(--rh-ink) 40%, transparent); }
    .tree-actions { display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap; margin: 4px; }
    .back-btn { align-self: flex-start; }
    .children-list { flex: 1; overflow-y: auto; container-type: inline-size; }
    .child-item {
      display: flex;
      justify-content: space-between;
      align-items: center;
      padding: 12px 16px;
      border-bottom: 1px solid color-mix(in srgb, currentColor 12%, transparent);
      cursor: pointer;
      transition: background 0.15s;
    }
    .child-item:hover { background: color-mix(in srgb, currentColor 4%, transparent); }
    .child-san {
      font-family: 'Roboto Mono', monospace;
      font-weight: 600;
      font-size: 15px;
    }
    .child-pop { margin-left: auto; margin-right: 12px; font-size: 13px; font-variant-numeric: tabular-nums;
      color: var(--mat-sys-primary); text-align: right; }
    /* Gesamtbaum: oben Zug, Balken, Anteil, darunter Linien und Trend. Die ganze Zeile führt den Zug aus, Knöpfe und Marken liegen darüber. */
    .child-row { position: relative; }
    .two-lines .child-item { display: grid; grid-template-columns: minmax(64px, auto) minmax(0, 1fr) minmax(52px, auto); gap: 0 8px; min-height: 24px;
      padding: 8px 16px 0; border-bottom: 0; }
    .two-lines .child-item::after { content: ''; position: absolute; inset: 0; }
    .two-lines .child-results { grid-column: 2; margin: 0; max-width: none; }
    .two-lines .child-pop { grid-column: 3; margin: 0; position: relative; z-index: 1; }
    .two-lines .child-origin { min-height: 24px; padding-bottom: 6px; }
    .two-lines .child-count { white-space: nowrap; }
    .two-lines .origin-name { flex: 1 1 60px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .two-lines .origin-list .origin-name { white-space: normal; }
    .two-lines .child-origin button, .two-lines .mark, .two-lines .child-judgement, .two-lines .origin-list { position: relative; z-index: 1; }
    .two-lines .play-also { flex: none; }
    /* Bewertung aus Sicht von Weiß: hell = Weiß steht deutlich besser, dunkel = Schwarz. */
    .two-lines.with-eval .child-item { grid-template-columns: minmax(64px, auto) 48px minmax(0, 1fr) minmax(52px, auto); }
    .with-eval .child-results { grid-column: 3; }
    .with-eval .child-pop { grid-column: 4; }
    .child-eval { grid-column: 2; box-sizing: border-box; height: 20px; border: 1px solid color-mix(in srgb, currentColor 30%, transparent); border-radius: 4px;
      font-size: 12px; font-weight: 500; line-height: 18px; text-align: center; white-space: nowrap; font-variant-numeric: tabular-nums; }
    .child-eval.white { background: var(--rh-result-white); color: var(--rh-on-result-white); }
    .child-eval.even { background: var(--rh-result-draw); color: var(--rh-on-result-draw); }
    .child-eval.black { background: var(--rh-result-black); color: var(--rh-on-result-black); }
    .child-eval.running { border-style: dashed; color: color-mix(in srgb, var(--rh-ink) 65%, transparent); }
    .eval-open { position: absolute; z-index: 1; top: 0; left: 84px; width: 56px; height: 44px; padding: 0; border: 0; border-radius: 4px; background: none; cursor: pointer; }
    .eval-open:focus-visible { outline: 2px solid var(--mat-sys-primary); outline-offset: -2px; }
    .eval-detail { margin: 0; padding: 4px 16px; font-size: 13px; }
    .child-games, .child-trend { margin-left: auto; white-space: nowrap; font-size: 12px; font-variant-numeric: tabular-nums; }
    .child-trend { font-weight: 500; color: var(--rh-ink); }
    .child-results { flex: 1 1 60px; min-width: 60px; max-width: 220px; margin: 0 12px; }
    .pop-bar { height: 3px; }
    .pop-source { padding: 4px 12px; font-size: 11px; color: color-mix(in srgb, var(--rh-ink) 55%, transparent);
      border-bottom: 1px solid color-mix(in srgb, currentColor 8%, transparent); }
    .pop-source.with-button { display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 0 4px 0 12px; }
    .pop-filter { display: block; }
    .pop-source.opens { padding: 0; }
    .pop-source.opens .pop-text { display: block; }
    .pop-open { box-sizing: border-box; display: flex; align-items: center; justify-content: space-between; gap: 8px; width: 100%; min-height: 44px;
      padding: 4px 12px; border: 0; background: none; color: var(--mat-sys-primary); font: inherit; font-size: 13px; text-align: left; cursor: pointer; }
    .pop-open:hover { background: color-mix(in srgb, currentColor 8%, transparent); }
    .pop-open:focus-visible { outline: 2px solid var(--mat-sys-primary); outline-offset: -2px; }
    .pop-open mat-icon { flex: none; }
    .pop-settings { flex: none; color: var(--mat-sys-on-surface-variant); }   /* die Zeile ist schon gedämpft, --rh-ink mischte doppelt */
    .pop-source.note { color: var(--mat-sys-error, #b00020); }
    .child-count { color: color-mix(in srgb, var(--rh-ink) 60%, transparent); font-size: 13px; }
    .child-origin .child-count { color: inherit; }   /* die Zeile ist schon gedämpft — doppelt gemischt blieben ~39 % (DESIGN 3.1) */
    /* Gesamtbaum: Zug und Herkunft bilden eine Zeile, die Trennlinie steht darunter. */
    .child-item.has-origin { border-bottom: 0; padding-bottom: 2px; }
    .child-item.variation-only .child-san { font-weight: 400; font-style: italic; }
    /* Datenbankzug: leiser als die eigenen, der Text rechts sagt warum. */
    .child-item.database-only .child-san { font-weight: 400; color: color-mix(in srgb, var(--rh-ink) 70%, transparent); }
    .child-item.database-only .child-count { font-style: italic; }
    .two-lines .database-only + .child-origin .child-count { font-style: italic; }
    .child-item.displaced .child-san { font-weight: 400; color: color-mix(in srgb, var(--rh-ink) 70%, transparent); }
    .play-also { min-height: 44px; margin-left: auto; }
    .roles { display: inline-flex; margin-left: auto; border: 1px solid color-mix(in srgb, currentColor 40%, transparent); border-radius: 16px; overflow: hidden; }
    .roles button { min-height: 28px; padding: 0 10px; border: 0; background: none; color: inherit; font: inherit; font-size: 12px; white-space: nowrap; cursor: pointer; }
    .roles button + button { border-left: 1px solid color-mix(in srgb, currentColor 40%, transparent); }
    .roles button[aria-pressed=true] { background: var(--mat-sys-secondary-container); color: var(--mat-sys-on-secondary-container); font-weight: 500; }
    .roles button:focus-visible { outline: 2px solid var(--mat-sys-primary); outline-offset: -2px; }
    @media (pointer: coarse) { .roles { border-radius: 22px; } .roles button { min-height: 44px; } }
    .child-origin { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 8px; padding: 0 16px 8px; font-size: 13px;
      color: color-mix(in srgb, var(--rh-ink) 65%, transparent);
      border-bottom: 1px solid color-mix(in srgb, currentColor 12%, transparent); }
    .origin-name { min-width: 0; overflow-wrap: anywhere; }
    .mark { display: inline-flex; align-items: center; gap: 3px; padding: 1px 7px 1px 5px; border-radius: 999px; font-size: 0.72rem;
      white-space: nowrap; background: color-mix(in srgb, currentColor 10%, transparent); }
    .mark mat-icon { font-size: 14px; width: 14px; height: 14px; }
    /* Schmale Spalte (Tablet): nur das Symbol, sonst rutscht die Partienzahl in eine dritte Zeile. Vorleser lesen das Wort weiter. */
    @container (max-width: 359.98px) {
      .mark.own { position: relative; padding: 1px 5px; }
      .own-text { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
    }
    .origin-toggle { position: relative; display: inline-flex; align-items: center; gap: 2px; padding: 2px 4px; margin-left: -4px;
      border: 0; border-radius: 4px; background: none; color: inherit; font: inherit; cursor: pointer; }
    .origin-toggle:hover { background: color-mix(in srgb, currentColor 8%, transparent); }
    .origin-toggle mat-icon { font-size: 18px; width: 18px; height: 18px; }
    /* Tippziel 44 px hoch, ohne die Zeile zu strecken (DESIGN 7). */
    @media (pointer: coarse) { .origin-toggle::after { content: ''; position: absolute; inset: -4px -8px -14px; } }
    .origin-list { flex: 1 0 100%; list-style: none; margin: 0; padding: 0; }
    .origin-list li { display: flex; align-items: center; gap: 8px; padding: 3px 0; }
    .origin-count { margin-left: auto; white-space: nowrap; }
    .child-judgement, .split-sign { font-weight: 600; color: var(--rh-ink); font-family: Roboto, 'RookHub Symbols', sans-serif; }
    .split-sign { min-width: 32px; }
    .empty-state { color: var(--mat-sys-on-surface-variant); }
  `]
})
export class RepertoireTreeComponent implements OnChanges {
  readonly figurine = figurineNotation;
  @Input() children: readonly TreeMove[] = [];
  @Input() breadcrumbs: readonly TreeCrumb[] = [];
  /** Zugstatistik der aktuellen Stellung (Explorer); null = keine. */
  @Input() popularity: ExplorerPosition | null = null;
  @Input() popularityLoading = false;
  /** i18n-Key eines Hinweises (Token fehlt, Lichess bremst, Fehler). */
  @Input() popularityNote: string | null = null;

  /** Zugzeile und „Zurück“. Aus, wo die Seite beides selbst zeigt (Gesamtbaum am Handy). */
  readonly navigation = input(true);
  /** „Zurück“ unter der Statistikzeile; aus, wo der Inhalt der Seite selbst eins hat. */
  readonly backButton = input(true);
  /** Knopf „Linien dieser Stellung“ neben „Zurück“. */
  readonly linesButton = input(true);
  /** Satz ohne Fortsetzung; `null` = keiner (die Seite sagt es selbst). */
  readonly emptyKey = input<string | null>('repertoire.tree.empty');

  /** Fertiger Satz statt Quelle und Datenbank (Gesamtbaum: Partien eines Spielers). */
  readonly popularityText = input<string | null>(null);
  /** Dieser Satz ist ein Knopf (Gesamtbaum: zu den Partien des Spielers). */
  readonly popularityOpens = input(false);
  readonly popularityOpen = output<void>();

  /** Zeile mit der Quelle der Zahlen. Aus, wo die Seite sie anderswo nennt; Hinweise und `popularityText` bleiben. */
  readonly sourceLine = input(true);
  /** ⚙ an der Statistikzeile (Quelle, Elo, Tempo …). */
  readonly statsButton = input(false);
  /** Geltende Elo-/Tempo-Auswahl als Text, eigene Zeile unter der Quelle. */
  readonly statsFilter = input<string | null>(null);

  /** Balken Weiß/Remis/Schwarz neben jedem Zug mit Statistik. */
  readonly resultBars = input(false);

  /** Zwei Zeilen je Zug: unter Zug und Anteil links die Linien, rechts der Trend, sonst die Zahl der Partien und, wo bekannt,
   *  das Jahr der letzten. */
  readonly twoLines = input(false);
  /** Trend je Zug (`canonSan`). */
  readonly trends = input<ReadonlyMap<string, MoveTrend>>(new Map());

  /** Engine-Bewertung je Zug (`canonSan`), `null` darin = kommt noch; ohne Angabe keine Spalte. */
  readonly evaluations = input<ReadonlyMap<string, PositionEvaluation | null> | null>(null);
  protected readonly evalSource = EVAL_SOURCE;

  /** Zeichen aus den Repertoires je Zug (`canonSan`). */
  readonly marks = input<ReadonlyMap<string, MoveMark>>(new Map());

  /** Solange gespeichert wird, ist „Auch spielen“ gesperrt. */
  readonly playAlsoBusy = input(false);

  readonly roles = ['play', 'alternative'] as const;
  readonly roleBusy = input(false);
  readonly roleChange = output<{ san: string; role: 'play' | 'alternative' }>();

  /** Zug, dessen Herkunft aufgeklappt ist. */
  openOrigin: string | null = null;
  /** Zug, dessen Engine und Tiefe aufgeklappt sind. */
  openEval: string | null = null;
  /** Zug, dessen verschiedene Urteile aufgeklappt sind. */
  openSplit: string | null = null;

  @Output() nodeSelected = new EventEmitter<string>();
  @Output() goUp = new EventEmitter<void>();
  @Output() goToRoot = new EventEmitter<void>();
  @Output() goToDepth = new EventEmitter<number>();
  /** „Linien dieser Stellung“: Linienliste auf die aktuelle Baum-Stellung filtern. */
  readonly filterLines = output<void>();
  readonly statsSettings = output<void>();
  /** „Auch spielen“ an einem verdrängten Zug. */
  readonly playAlso = output<string>();

  ngOnChanges(changes: SimpleChanges): void {
    if (changes['breadcrumbs']) this.openOrigin = this.openEval = this.openSplit = null;   // derselbe Zug an einer anderen Stellung hat andere Herkunft
  }

  /** Wie oft dieser Zug in der aktuellen Stellung gespielt wird — „—", wenn der Explorer ihn nicht
   *  führt (kaum gespielt), null ohne Statistik. */
  shareOf(child: TreeMove): string | null {
    const p = this.popularity;
    if (!p || p.total <= 0) return null;
    const move = this.statOf(child);
    return move ? formatPercent(move.games / p.total) : '—';
  }

  /** Anteil über alle Jahre und zuletzt, ganze Prozent; null = keine deutliche Änderung. */
  trendOf(child: TreeMove): { up: boolean; from: string; to: string } | null {
    const t = this.trends().get(canonSan(child.san));
    return t ? { up: t.to > t.from, from: t.from.toFixed(0), to: t.to.toFixed(0) } : null;
  }

  markOf(child: TreeMove): MoveMark | undefined { return this.marks().get(canonSan(child.san)); }

  /** Bewertung für die Anzeige, `side` = wer deutlich besser steht (ab 0,7 Bauern); null = kommt noch, undefined = keine. */
  evaluationOf(child: TreeMove): { text: string; side: -1 | 0 | 1; depth: number; source: PositionEvaluation['source']; engine: string } | null | undefined {
    const e = this.evaluations()?.get(canonSan(child.san));
    if (!e) return e;
    const pawns = e.mate != null ? Math.sign(e.mate) * 100 : (e.cp ?? 0) / 100;
    const text = e.mate != null ? '#' + e.mate
      : pawns.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2, signDisplay: 'exceptZero' });
    return { text: text.replace('-', '−'), side: pawns >= 0.7 ? 1 : pawns <= -0.7 ? -1 : 0, depth: e.depth, source: e.source, engine: e.engine ?? '' };
  }

  /** Ergebnisse nach diesem Zug in Prozent (`w`/`d`/`b` genau, der Rest gerundet für die Anzeige); null = keine Zahlen. */
  resultsOf(child: TreeMove): { w: number; d: number; b: number; white: string; draws: string; black: string } | null {
    if (!this.resultBars()) return null;
    const move = this.statOf(child);
    const games = move ? move.white + move.draws + move.black : 0;
    if (!move || !(games > 0)) return null;
    const [w, d, b] = [move.white, move.draws, move.black].map(n => 100 * n / games);
    return { w, d, b, white: w.toFixed(0), draws: d.toFixed(0), black: b.toFixed(0) };
  }

  statOf(child: TreeMove): ExplorerPositionMove | undefined {
    return this.popularity?.moves.find(m => canonSan(m.san) === canonSan(child.san));
  }

  get sourceLabel(): string { return popularitySourceKey(this.popularity); }

  get databaseLabel(): string { return popularityDatabaseKey(this.popularity); }

  compact(n: number): string { return compactCount(n); }
}

