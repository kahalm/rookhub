import { Injectable, signal } from '@angular/core';
import { SavedPlanRule } from './plans.models';

/** Kennung einer neuen eigenen Regel (`x|…`); eindeutig je Kapitel genügt. */
export function newOwnKey(): string {
  return 'x|' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);
}

/** Wozu ein Formular gehört und womit es aufgeht: eine festgehaltene Regel oder ein Vorschlag (`suggestionDraft`). */
export type DraftSource = Pick<SavedPlanRule, 'key' | 'text' | 'note' | 'positions'>;

/** Formular „Umformulieren“ an einem Vorschlag: eines je Entscheidung (`group`), damit es bleibt, wenn jemand andere Begründungen ankreuzt. */
export const suggestionDraft = (group: string, text = ''): DraftSource => ({ key: '?' + group, text });

/** Offenes Formular; `key` ist bei eigenen Regeln die Kennung, unter der gespeichert wird. */
export interface OwnDraft { readonly key: string; readonly text: string; readonly note: string; readonly positions: readonly string[]; }

/**
 * Die offenen Formulare „Eigene Merkregel“ und „Umformulieren“ (je Seite eine Instanz). Sie überleben den Wechsel der Ansicht und gehören zu
 * ihrem Kapitel: In einem anderen sind sie weder zu sehen noch zu speichern, nach der Rückkehr stehen sie wieder da.
 */
@Injectable()
export class PlanOwnDrafts {
  private readonly drafts = signal<ReadonlyMap<string, OwnDraft>>(new Map());

  /** `item` = bearbeitete Regel, `null` = das Formular für eine neue. */
  get(chapter: string, item: DraftSource | null): OwnDraft | null { return this.drafts().get(this.slot(chapter, item)) ?? null; }

  /** Öffnet das Formular mit dem, was gespeichert ist. */
  open(chapter: string, item: DraftSource | null): void {
    this.set(chapter, item, { key: item?.key ?? newOwnKey(), text: item?.text ?? '', note: item?.note ?? '', positions: item?.positions ?? [] });
  }

  patch(chapter: string, item: DraftSource | null, change: Partial<Omit<OwnDraft, 'key'>>): void {
    const draft = this.get(chapter, item);
    if (draft) this.set(chapter, item, { ...draft, ...change });
  }

  close(chapter: string, item: DraftSource | null): void {
    const next = new Map(this.drafts());
    if (next.delete(this.slot(chapter, item))) this.drafts.set(next);
  }

  private set(chapter: string, item: DraftSource | null, draft: OwnDraft): void {
    this.drafts.set(new Map(this.drafts()).set(this.slot(chapter, item), draft));
  }

  private slot(chapter: string, item: DraftSource | null): string { return JSON.stringify([chapter, item?.key ?? null]); }
}
