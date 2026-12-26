import { pctLocale } from './pct';

/**
 * „1,2 MB“ — Bytes lesbar in der Sprache der Oberfläche (DESIGN 5.13), unter 10 in der Einheit eine Nachkommastelle,
 * Zahl und Einheit mit geschütztem Leerzeichen. Binär gerechnet (÷ 1024, Einheiten wie im Betriebssystem „kB/MB/GB“):
 * die Upload-Grenze des Servers ist 300 MiB und soll überall als „300 MB“ erscheinen, nicht als „315 MB“
 * (c2-eb-upload-limit-315-300).
 */
export function formatBytes(bytes: number, lang?: string | null): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '';
  const units = ['B', 'kB', 'MB', 'GB'];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) { value /= 1024; unit++; }
  const digits = unit === 0 ? 0 : value < 10 ? 1 : 0;
  return `${value.toLocaleString(pctLocale(lang), { maximumFractionDigits: digits, minimumFractionDigits: digits })}\xa0${units[unit]}`;
}
