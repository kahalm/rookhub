import { FORMAT_LOCALES } from '../../core/locale.service';
import { formatSecondsClock } from '../../shared/clock-format.util';
import { UserVideoListItem, UserVideoProgress, UserVideoProgressChange } from './user-videos.service';

/** Anzeigename der Quelle (Eigenname, nicht übersetzt). */
export const USER_VIDEO_SOURCE_NAMES: Readonly<Record<string, string>> = { chessly: 'Chessly', chessable: 'Chessable' };

export function sourceName(source: string): string {
  return USER_VIDEO_SOURCE_NAMES[source] ?? source;
}

export interface UserVideoChapterGroup {
  /** Stabiler Schlüssel (für `track`). */
  key: string;
  chapterNo: number | null;
  chapterTitle: string | null;
  videos: UserVideoListItem[];
}

export interface UserVideoCourseGroup {
  key: string;
  courseTitle: string | null;
  chapters: UserVideoChapterGroup[];
  count: number;
  totalBytes: number;
}

export interface UserVideoSourceGroup {
  source: string;
  name: string;
  courses: UserVideoCourseGroup[];
  count: number;
}

const clean = (s: string | null | undefined): string | null => (s && s.trim() ? s.trim() : null);

function cmpNum(a: number | null, b: number | null): number {
  if (a == null && b == null) return 0;
  if (a == null) return 1;
  if (b == null) return -1;
  return a - b;
}

/** Videos eines Kapitels/einer Gruppe in Lektionsreihenfolge (Nr., dann Titel, dann Id). */
function sortLessons(list: UserVideoListItem[]): UserVideoListItem[] {
  return [...list].sort((a, b) => cmpNum(a.lessonNo, b.lessonNo)
    || (lessonTitle(a) ?? '').localeCompare(lessonTitle(b) ?? '') || a.id - b.id);
}

/** Nach Kapitel gruppieren (Reihenfolge: Kapitel-Nr., Videos ohne Kapitel zuletzt). */
export function groupByChapter(videos: readonly UserVideoListItem[]): UserVideoChapterGroup[] {
  const map = new Map<string, UserVideoChapterGroup>();
  for (const v of videos) {
    const title = clean(v.chapterTitle);
    const key = v.chapterId ?? (v.chapterNo != null || title ? `${v.chapterNo ?? ''}|${title ?? ''}` : '');
    let g = map.get(key);
    if (!g) { g = { key, chapterNo: v.chapterNo, chapterTitle: title, videos: [] }; map.set(key, g); }
    g.videos.push(v);
  }
  return [...map.values()]
    .map(g => ({ ...g, videos: sortLessons(g.videos) }))
    .sort((a, b) => Number(a.key === '') - Number(b.key === '') || cmpNum(a.chapterNo, b.chapterNo)
      || (a.chapterTitle ?? '').localeCompare(b.chapterTitle ?? ''));
}

/** Quelle → Kurs → Kapitel. Quellen in fester Reihenfolge (chessly, chessable, Rest), Kurse nach Titel. */
export function groupVideos(videos: readonly UserVideoListItem[]): UserVideoSourceGroup[] {
  const bySource = new Map<string, Map<string, UserVideoListItem[]>>();
  for (const v of videos) {
    const s = v.source || '';
    if (!bySource.has(s)) bySource.set(s, new Map());
    const courses = bySource.get(s)!;
    const ck = v.courseId ?? clean(v.courseTitle) ?? '';
    if (!courses.has(ck)) courses.set(ck, []);
    courses.get(ck)!.push(v);
  }
  const order = (s: string) => { const i = Object.keys(USER_VIDEO_SOURCE_NAMES).indexOf(s); return i < 0 ? 99 : i; };
  return [...bySource.entries()]
    .sort(([a], [b]) => order(a) - order(b) || a.localeCompare(b))
    .map(([source, courses]) => {
      const list: UserVideoCourseGroup[] = [...courses.entries()].map(([key, vs]) => ({
        key,
        courseTitle: vs.map(v => clean(v.courseTitle)).find(t => t != null) ?? null,
        chapters: groupByChapter(vs),
        count: vs.length,
        totalBytes: vs.reduce((n, v) => n + (v.sizeBytes ?? 0), 0),
      }));
      list.sort((a, b) => Number(a.key === '') - Number(b.key === '')
        || (a.courseTitle ?? '').localeCompare(b.courseTitle ?? ''));
      return { source, name: sourceName(source), courses: list, count: list.reduce((n, c) => n + c.count, 0) };
    });
}

/** Lektionstitel, sonst Videotitel, sonst null (dann zeigt die Oberfläche „Lektion N“ bzw. „Video ohne Titel“). */
export function lessonTitle(v: Pick<UserVideoListItem, 'lessonTitle' | 'title'>): string | null {
  return clean(v.lessonTitle) ?? clean(v.title);
}

/** Kapitel-Überschrift ohne Übersetzung: „3. Titel“, „3.“ ohne Titel wird „null“ (dann übersetzter Ersatz). */
export function chapterHeading(g: Pick<UserVideoChapterGroup, 'chapterNo' | 'chapterTitle'>): string | null {
  if (g.chapterTitle && g.chapterNo != null) return `${g.chapterNo}. ${g.chapterTitle}`;
  return g.chapterTitle;
}

/** Dauer als Uhr („12:34“, „1:02:03“); leer ohne Angabe. */
export function formatDuration(sec: number | null | undefined): string {
  return sec != null && sec > 0 ? formatSecondsClock(sec) : '';
}

const UNITS = ['byte', 'kilobyte', 'megabyte', 'gigabyte', 'terabyte'] as const;

/**
 * Dateigröße in der Sprache der Oberfläche (de „1,4 GB“, en „1.4 GB“; DESIGN 5.13) über `Intl.NumberFormat` mit Einheit —
 * Sprachen ohne registrierte Locale-Daten schreiben englisch (wie `formatPct`). Ab KB eine Nachkommastelle unter 10.
 */
export function formatBytes(bytes: number | null | undefined, lang?: string | null): string {
  if (bytes == null || !Number.isFinite(bytes) || bytes < 0) return '';
  let v = bytes, i = 0;
  while (v >= 1000 && i < UNITS.length - 1) { v /= 1000; i++; }
  const loc = lang && FORMAT_LOCALES.includes(lang) ? lang : 'en';
  return new Intl.NumberFormat(loc, {
    style: 'unit', unit: UNITS[i], unitDisplay: 'short', maximumFractionDigits: i > 0 && v < 10 ? 1 : 0,
  }).format(v);
}

/** Transkript in Absätze (Leerzeile trennt); leere fallen weg. */
export function transcriptParagraphs(text: string | null | undefined): string[] {
  if (!text) return [];
  return text.replace(/\r\n/g, '\n').split(/\n\s*\n/).map(p => p.trim()).filter(p => p.length > 0);
}

/** Antwortet der Server „kein Speicherort eingerichtet“ (503 `videos_not_configured`)? */
export function isNotConfigured(err: unknown): boolean {
  const e = err as { status?: number; error?: { code?: unknown } } | null;
  return e?.status === 503 && e.error?.code === 'videos_not_configured';
}

/** Ab diesem Anteil gilt ein Video als gesehen (Server: `UserVideoProgressService.WatchedFraction`). */
export const WATCHED_FRACTION = 0.9;
/** So weit vor der gemerkten Stelle geht es weiter (Anschluss finden). */
export const RESUME_BACK_SEC = 3;
/** Darunter lohnt kein „Weiter ab“ — das Video beginnt von vorne. */
export const RESUME_MIN_SEC = 5;

/**
 * Stelle, ab der ein Video weiterläuft, oder null (von vorne): nichts gemerkt, kaum angefangen, oder schon (fast) zu Ende
 * gesehen — gesehene Videos starten von vorne, das Häkchen bleibt. Ein gesehenes Video, das man erneut bis zur Mitte
 * angesehen hat, läuft dort weiter.
 */
export function resumePosition(p: UserVideoProgress | null | undefined, durationSec?: number | null): number | null {
  if (!p || !Number.isFinite(p.positionSec) || p.positionSec < RESUME_MIN_SEC) return null;
  const dur = durationSec != null && Number.isFinite(durationSec) && durationSec > 0 ? durationSec : p.durationSec;
  if (dur > 0 && p.positionSec >= WATCHED_FRACTION * dur) return null;
  return Math.max(0, p.positionSec - RESUME_BACK_SEC);
}

/** Angesehener Anteil (1–99 %) eines angefangenen, noch nicht gesehenen Videos — sonst null (kein Balken). */
export function progressPercent(p: UserVideoProgress | null | undefined, fallbackDurationSec?: number | null): number | null {
  if (!p || p.watched) return null;
  const dur = p.durationSec > 0 ? p.durationSec : fallbackDurationSec ?? 0;
  if (!(dur > 0) || !(p.positionSec >= 1)) return null;
  return Math.min(99, Math.max(1, Math.round(p.positionSec / dur * 100)));
}

/** Neuen Stand in eine Liste übernehmen (nur wenn das Video darin ist; sonst dieselbe Liste, kein Neuzeichnen). */
export function applyProgressChange(list: UserVideoListItem[], c: UserVideoProgressChange): UserVideoListItem[] {
  return list.some(v => v.id === c.id) ? list.map(v => (v.id === c.id ? { ...v, progress: c.progress } : v)) : list;
}
