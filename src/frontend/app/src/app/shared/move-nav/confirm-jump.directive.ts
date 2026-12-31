import { DestroyRef, Directive, Injector, inject, input, output } from '@angular/core';
import { ConfirmService } from '../confirm-dialog/confirm-dialog.component';
import { TranslateService } from '@ngx-translate/core';

/**
 * Sprung ganz an den Anfang oder ans Ende einer Partie/Stellung/Linie: erst nach Rückfrage (1.243.4, Wunsch 31.12.; DESIGN 5.12).
 * Die beiden Knöpfe liegen neben „zurück“ und „vor“, ein Fehlgriff kostet die Stelle, an der man war.
 *
 *     <button appConfirmJump="start" (jump)="toStart()">…</button>
 *
 * Gefragt wird beim Klick auf den Knopf; die Tasten (Pos1/Ende …) springen direkt. `move-nav-everywhere.spec.ts` hält fest,
 * dass jede Zugleiste mit beiden Knöpfen die Rückfrage hat.
 */
@Directive({ selector: 'button[appConfirmJump]', standalone: true, host: { '(click)': 'ask()' } })
export class ConfirmJumpDirective {
  readonly appConfirmJump = input.required<'start' | 'end'>();
  /** Bestätigt. */
  readonly jump = output<void>();

  /** Dialogdienst erst beim Klick holen: er hängt sich an `matchMedia`, das braucht nicht jede Zugleiste schon beim Aufbau. */
  private readonly injector = inject(Injector);
  private readonly translate = inject(TranslateService);
  private gone = false;

  constructor() { inject(DestroyRef).onDestroy(() => { this.gone = true; }); }

  ask(): void {
    const start = this.appConfirmJump() === 'start';
    this.injector.get(ConfirmService).ask(start ? 'pgnViewer.nav.firstConfirm' : 'pgnViewer.nav.lastConfirm', undefined,
      { confirm: this.translate.instant(start ? 'playerCard.toStart' : 'playerCard.toEnd'), harmless: true })
      .subscribe(yes => { if (yes && !this.gone) this.jump.emit(); });
  }
}
