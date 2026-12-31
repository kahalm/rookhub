import { ChangeDetectionStrategy, Component, input, model } from '@angular/core';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatSelectModule } from '@angular/material/select';
import { MatSlideToggleModule } from '@angular/material/slide-toggle';
import { TranslatePipe } from '@ngx-translate/core';
import type { RoomParticipant } from './analysis-room.models';
import { ROOM_CHOICES, RoomSettings } from './room-rules';

const QUESTIONS = ['follow', 'engine', 'write'] as const;

/** Die Regeln eines Raums: wer führt, ob die anderen folgen, was die Engine zeigt, wer schreibt. Beim Eröffnen und im Raum. */
@Component({
  selector: 'app-room-rules-form',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MatFormFieldModule, MatSelectModule, MatSlideToggleModule, TranslatePipe],
  template: `
    <mat-form-field subscriptSizing="dynamic">
      <mat-label>{{ 'analysisRoom.rules.lead.question' | translate }}</mat-label>
      <mat-select class="rule-lead" [value]="settings().lead" (valueChange)="set({ lead: $event })">
        @for (c of choices.lead; track c) { <mat-option [value]="c">{{ 'analysisRoom.rules.lead.' + c | translate }}</mat-option> }
      </mat-select>
    </mat-form-field>
    @if (settings().lead === 'person') {
      @if (people(); as list) {
        <mat-form-field subscriptSizing="dynamic">
          <mat-label>{{ 'analysisRoom.rules.person' | translate }}</mat-label>
          <mat-select class="rule-person" [(value)]="person">
            @for (p of list; track p.id) { <mat-option [value]="p.id">{{ p.name }}</mat-option> }
          </mat-select>
        </mat-form-field>
        @if (!list.length) { <p>{{ 'analysisRoom.rules.nobody' | translate }}</p> }
      } @else {
        <p>{{ 'analysisRoom.rules.personLater' | translate }}</p>
      }
    }
    @if (settings().lead !== 'all' && maySetPassOn()) {
      <mat-slide-toggle class="rule-pass-on" labelPosition="before" [checked]="settings().passOn" (change)="set({ passOn: $event.checked })">
        {{ 'analysisRoom.rules.passOn' | translate }}</mat-slide-toggle>
    }
    @for (q of questions; track q) {
      <mat-form-field subscriptSizing="dynamic">
        <mat-label>{{ 'analysisRoom.rules.' + q + '.question' | translate }}</mat-label>
        <mat-select [class]="'rule-' + q" [value]="settings()[q]" (valueChange)="answer(q, $event)">
          @for (c of choices[q]; track c) { <mat-option [value]="c">{{ 'analysisRoom.rules.' + q + '.' + c | translate }}</mat-option> }
        </mat-select>
      </mat-form-field>
    }
  `,
  styles: [`
    :host { display: flex; flex-direction: column; gap: 12px; }
    p { margin: 0; color: var(--mat-sys-on-surface-variant); font-size: 0.875rem; }
    mat-slide-toggle { min-height: 44px; }
    mat-slide-toggle ::ng-deep .mat-internal-form-field { width: 100%; min-height: 44px; justify-content: space-between; }
    mat-slide-toggle ::ng-deep label { margin: 0 auto 0 0; padding: 0; }
  `],
})
export class RoomRulesFormComponent {
  readonly settings = model.required<RoomSettings>();
  /** Wer die Leitung bekommen kann; ohne (beim Eröffnen) ist noch niemand da. */
  readonly people = input<readonly RoomParticipant[]>();
  readonly person = model<string | null>(null);
  readonly maySetPassOn = input(true);
  protected readonly choices = ROOM_CHOICES;
  protected readonly questions = QUESTIONS;

  protected answer(question: keyof RoomSettings, value: unknown): void { this.set({ [question]: value }); }
  protected set(patch: Partial<RoomSettings>): void { this.settings.update(s => ({ ...s, ...patch })); }
}
