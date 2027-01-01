import { Pipe, PipeTransform, inject } from '@angular/core';
import { TranslateService } from '@ngx-translate/core';

/** Tag eines Zeitpunkts in Worten der Sprache: „heute“, „gestern“, sonst das Datum. Leer ohne Zeitpunkt. */
export function lastDay(iso: string | null | undefined, lang: string | null | undefined, now = new Date()): string {
  const at = iso ? new Date(iso) : null;
  if (!at || Number.isNaN(at.getTime())) return '';
  const midnight = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const days = Math.round((midnight(at) - midnight(now)) / 86_400_000);
  const locale = lang || 'en';
  return days === 0 || days === -1 ? new Intl.RelativeTimeFormat(locale, { numeric: 'auto' }).format(days, 'day')
    : new Intl.DateTimeFormat(locale, { dateStyle: 'medium' }).format(at);
}

@Pipe({ name: 'lastDay', standalone: true, pure: false })
export class LastDayPipe implements PipeTransform {
  private readonly translate = inject(TranslateService, { optional: true });

  transform(iso: string | null | undefined): string { return lastDay(iso, this.translate?.currentLang()); }
}
