import { inject, Injectable } from '@angular/core';
import { TranslateService } from '@ngx-translate/core';
import { firstValueFrom } from 'rxjs';
import { apiErrorText } from '../../core/api-error';
import { OfflineQueueService } from '../../core/offline-queue.service';
import { SnackbarService } from '../../core/snackbar.service';
import { pctLocale } from '../../shared/format/pct';
import { ConfirmService } from '../../shared/confirm-dialog/confirm-dialog.component';
import { nextCycleDays, WoodpeckerPlan, WoodpeckerService } from './woodpecker.service';

/** Zyklus 1 vorzeitig beenden — ein Weg für Übersicht und Löser, mit Rückfrage, die die Folge in Zahlen nennt. */
@Injectable({ providedIn: 'root' })
export class WoodpeckerFinishService {
  private readonly service = inject(WoodpeckerService);
  private readonly queue = inject(OfflineQueueService);
  private readonly confirm = inject(ConfirmService);
  private readonly snackbar = inject(SnackbarService);
  private readonly translate = inject(TranslateService);

  /** Erst vorgemerkte Versuche senden und den Stand neu holen: was noch in der Warteschlange läge, fiele sonst aus dem
   *  Satz. Ergebnis: der neue Plan (auch, wenn der Zyklus inzwischen von selbst zu Ende ging), `null` = nichts geändert. */
  async finish(plan: WoodpeckerPlan): Promise<WoodpeckerPlan | null> {
    if (navigator.onLine === false) return this.refuse('woodpecker.deadline.offline');
    if (!await this.sendPending(`/api/woodpecker/${plan.id}/attempts`)) return null;
    try {
      const fresh = await firstValueFrom(this.service.get(plan.id));
      const c = fresh.cycles[fresh.cycles.length - 1];
      if (c.number !== 1 || c.finishedAt) return fresh;
      if (c.attempted === 0) return this.refuse('woodpecker.fixed.nothingDone');
      const num = (n: number) => n.toLocaleString(pctLocale(this.translate.getCurrentLang()));
      const days = nextCycleDays(fresh);
      const ok = await firstValueFrom(fresh.mode === 'fixed'
        ? this.confirm.ask(days === 1 ? 'woodpecker.fixed.finishConfirmOne' : 'woodpecker.fixed.finishConfirm',
            { done: num(c.attempted), total: num(fresh.setSize), days }, { confirm: this.translate.instant('woodpecker.fixed.finish') })
        : this.confirm.ask('woodpecker.finishSetConfirm', { n: fresh.setSize }, { confirm: this.translate.instant('woodpecker.finishSet') }));
      return ok ? await firstValueFrom(this.service.finishSet(plan.id)) : null;
    } catch (err) {
      this.snackbar.warn(apiErrorText(err, this.translate, 'woodpecker.saveFailed'));
      return null;
    }
  }

  /** Runde beenden („x von y“ bleibt stehen); ohne Versuch wird sie verworfen. Vorgemerkte Versuche zuerst senden. */
  async finishRecap(plan: WoodpeckerPlan, recapId: number): Promise<WoodpeckerPlan | null> {
    if (navigator.onLine === false) return this.refuse('woodpecker.deadline.offline');
    if (!await this.sendPending(`/api/woodpecker/${plan.id}/recaps/${recapId}/attempts`)) return null;
    try {
      const fresh = await firstValueFrom(this.service.get(plan.id));
      const r = fresh.recaps?.find(x => x.id === recapId);
      if (!r || r.finishedAt) return fresh;
      const ok = await firstValueFrom(this.confirm.ask(r.attempted ? 'woodpecker.recap.finishConfirm' : 'woodpecker.recap.discardConfirm',
        { n: r.number, done: r.attempted, total: fresh.setSize }, { confirm: this.translate.instant('woodpecker.recap.finish') }));
      return ok ? await firstValueFrom(this.service.finishRecap(plan.id, recapId)) : null;
    } catch (err) {
      this.snackbar.warn(apiErrorText(err, this.translate, 'woodpecker.saveFailed'));
      return null;
    }
  }

  /** Vorgemerkte Versuche zuerst senden — was beim Abschließen noch in der Warteschlange läge, fiele aus dem Zyklus.
   *  `false` = es blieb etwas liegen (Hinweis gezeigt): nicht abschließen. */
  async sendPending(url: string): Promise<boolean> {
    if (!this.queue.has('POST', url)) return true;
    await this.queue.flushAndWait(10_000);
    if (!this.queue.has('POST', url)) return true;
    this.refuse('woodpecker.fixed.pending');
    return false;
  }

  private refuse(key: string): null {
    this.snackbar.warn(this.translate.instant(key));
    return null;
  }
}
