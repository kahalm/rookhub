import { formatPct, pctLocale } from '../../../shared/format/pct';
import { YearReview, YearReviewWin } from '../year-review.models';
import { C, Measure, SLIDE_SIZE, SlideFormat, TextFit, TextOptions, esc, hexagon, n1, polygon, rect, text } from './slide-draw';
import { KNIGHT, PIECES } from './slide-pieces';

export type SlideId = 'title' | 'time' | 'days' | 'streak' | 'solved' | 'hours' | 'ratings' | 'courses' | 'games' | 'overview' | 'glance';

export interface SlideContext {
  review: YearReview;
  /** Sprache der Oberfläche. */
  lang: string;
  t: (key: string, params?: Record<string, unknown>) => string;
  measure: Measure;
  /** Adresse in der Fußzeile. */
  host: string;
}

export interface Slide {
  id: SlideId;
  title: string;
  /** Inhalt in Worten (Vorlesehilfe, Alternativtext). */
  description: string;
  svg: (format: SlideFormat) => string;
}

interface Box { x: number; y: number; w: number; h: number }

const KANJI_TITLE: Readonly<Record<SlideId, string>> = {
  title: '年間総括', time: '総訓練時間', days: '訓練日数', streak: '連続記録', solved: '解答総数', hours: '時間帯',
  ratings: '棋力推移', courses: '教材', games: '対局数', overview: '総合判定', glance: '戦績',
};
const PAD: Readonly<Record<SlideFormat, { x: number; top: number; bottom: number }>> = {
  wide: { x: 70, top: 56, bottom: 56 }, post: { x: 50, top: 50, bottom: 50 }, story: { x: 60, top: 230, bottom: 270 },
};
const HEX_LEVEL = ['#14573c', '#23936a', C.green, C.orange, C.red] as const;
const STREAK_COLORS = [C.blue, C.green, C.orange, C.red, C.cream] as const;
const SOURCE_COLOR = { fide: C.orange, chesscom: C.green, lichess: C.blue } as const;

const dayOf = (iso: string): Date => new Date(iso + 'T00:00:00Z');
const dayIndex = (iso: string): number => Math.round((dayOf(iso).getTime() - Date.UTC(dayOf(iso).getUTCFullYear(), 0, 1)) / 864e5);
export const daysInYear = (year: number): number => (Date.UTC(year + 1, 0, 1) - Date.UTC(year, 0, 1)) / 864e5;

/** „Nachname, Vorname“ → „Vorname Nachname“, mit Titel davor. */
export function opponentLabel(win: Pick<YearReviewWin, 'opponent' | 'opponentTitle'>): string {
  const [last, first] = (win.opponent ?? '').split(',').map(s => s.trim());
  return [win.opponentTitle, first ? first + ' ' + last : last].filter(Boolean).join(' ');
}

/** Welche Folien es gibt. Ohne Inhaltsfolie auch kein Titelblatt — die Seite zeigt dann den leeren Zustand. */
export function slideIds(r: YearReview): SlideId[] {
  const games = gamesOf(r);
  const content: SlideId[] = [];
  if (r.time.totalSeconds >= 60) content.push('time');
  if (r.days.length) content.push('days');
  if ((r.streak?.days ?? 0) >= 2) content.push('streak');
  if (r.solved.total > 0) content.push('solved');
  if (r.hourMinutes.some(m => m > 0)) content.push('hours');
  if (r.ratings.length) content.push('ratings');
  if (r.courses.length) content.push('courses');
  if (games.total > 0) content.push('games');
  if (!content.length && !r.bestWin) return [];
  const ids: SlideId[] = ['title', ...content];
  if (overviewTiles(r) >= 3) ids.push('overview');
  if (r.bestWin || [r.time.totalSeconds >= 7200, games.board > 0, games.online > 0].filter(Boolean).length >= 2) ids.push('glance');
  return ids;
}

function gamesOf(r: YearReview) {
  const online = (r.games.chessCom ?? 0) + (r.games.lichess ?? 0), board = r.games.league + r.games.tournament;
  return { online, board, total: online + board };
}

function overviewTiles(r: YearReview): number {
  return [r.time.totalSeconds >= 60, r.days.length, (r.streak?.days ?? 0) >= 2, r.solved.total, r.ratings.length, gamesOf(r).total,
    r.time.chessableMoves, r.solved.accuracy != null].filter(Boolean).length;
}

export function buildSlides(ctx: SlideContext): Slide[] {
  const painter = new SlidePainter(ctx);
  return slideIds(ctx.review).map(id => painter.slide(id));
}

class SlidePainter {
  private readonly r: YearReview;
  private readonly f: TextFit;
  private readonly locale: string;

  constructor(private readonly ctx: SlideContext) {
    this.r = ctx.review;
    this.f = new TextFit(ctx.measure);
    this.locale = pctLocale(ctx.lang);
  }

  // ── Texte ─────────────────────────────────────────────────────────────────────────────────────

  private t(key: string, params?: Record<string, unknown>): string { return this.ctx.t('yearReview.slides.' + key, params); }
  private num(v: number): string { return Math.round(v).toLocaleString(this.locale); }
  private day(iso: string): string {
    return new Intl.DateTimeFormat(this.locale, { day: 'numeric', month: 'long', timeZone: 'UTC' }).format(dayOf(iso));
  }
  private month(i: number): string {
    return new Intl.DateTimeFormat(this.locale, { month: 'short', timeZone: 'UTC' }).format(Date.UTC(2024, i, 1)).replace(/\.$/, '');
  }
  private hours(seconds: number): string { return this.num(Math.floor(seconds / 3600)); }
  /** „34 h 51 min“, unter einer Stunde „12 min“. */
  private duration(seconds: number): string {
    const h = Math.floor(seconds / 3600), m = Math.floor(seconds % 3600 / 60);
    return h ? this.t('durationHm', { h: this.num(h), m: String(m).padStart(2, '0') }) : this.t('durationM', { m });
  }
  private short(seconds: number): string {
    return seconds >= 3600 ? this.t('durationH', { h: this.hours(seconds) }) : this.t('durationM', { m: Math.floor(seconds / 60) });
  }
  private star(own: boolean): string { return own ? ' *' : ''; }

  private titleOf(id: SlideId): string {
    return id === 'title' ? this.coverText() : this.t(id + '.title', { year: this.r.year });
  }
  private coverText(): string { return this.t(this.r.name ? 'cover' : 'coverNoName', { name: this.r.name, year: this.r.year }); }

  private readonly sources = () => {
    const t = this.r.time;
    return [
      { label: this.t('time.puzzles'), seconds: t.puzzleSeconds }, { label: this.t('time.courses'), seconds: t.courseSeconds },
      { label: 'Chessable' + this.star(t.chessableOwn), seconds: t.chessableSeconds },
      { label: this.t('time.woodpecker'), seconds: t.woodpeckerSeconds },
      { label: this.t('time.blitz'), seconds: t.blitzSeconds }, { label: this.t('time.rapid'), seconds: t.rapidSeconds },
      { label: this.t('time.classical'), seconds: t.classicalSeconds },
      { label: this.t('time.lessons'), seconds: t.lessonSeconds },
      { label: this.t('time.rct'), seconds: t.rctSeconds },
      { label: this.t('time.offline') + this.star(t.offlineOwn), seconds: t.offlineSeconds },
    ].filter(s => s.seconds >= 60).sort((a, b) => b.seconds - a.seconds);
  };

  private describe(id: SlideId): string {
    const r = this.r, g = gamesOf(r);
    switch (id) {
      case 'title': return this.coverText();
      case 'time': return [this.t('time.sub', { time: this.duration(r.time.totalSeconds) }),
        ...this.sources().map(s => `${s.label}: ${this.short(s.seconds)}`)].join(' ');
      case 'days': return `${this.num(r.days.length)} ${this.t('days.unit', { total: daysInYear(r.year) })}`;
      case 'streak': return `${this.num(r.streak!.days)} ${this.t('streak.unit')}. ${this.streakSub()}`;
      case 'solved': return [this.num(r.solved.total), this.accuracySub()].filter(Boolean).join('. ');
      case 'hours': return `${this.peakHour()}:00 ${this.t('hours.unit')}`;
      case 'ratings': return r.ratings.map(x => `${this.ratingName(x.source)}: ${x.current}, ${this.t('ratings.peak', { value: x.peak })}`).join('. ');
      case 'courses': return r.courses.map(c => `${c.name}: ${this.duration(c.seconds)}`).join('. ');
      case 'games': return `${this.num(g.total)} ${this.gamesUnit()}. ${this.gameParts().map(p => `${p.label}: ${this.num(p.value)}`).join(', ')}`;
      case 'overview': return this.tiles().map(x => `${x.label}: ${x.value}`).join(', ');
      case 'glance': return [...this.glanceStats().map(s => `${s.value} ${s.label}`),
        r.bestWin ? `${this.t('glance.bestWin')}: ${[opponentLabel(r.bestWin), r.bestWin.opponentRating].filter(Boolean).join(' ')}` : ''].filter(Boolean).join(', ');
    }
  }

  // ── Rahmen ────────────────────────────────────────────────────────────────────────────────────

  slide(id: SlideId): Slide {
    const title = this.titleOf(id), description = this.describe(id);
    return { id, title, description, svg: format => this.frame(id, format, title, description) };
  }

  private usesOwnEntry(id: SlideId): boolean {
    const t = this.r.time;
    const time = t.chessableOwn || t.offlineOwn, streak = !!this.r.streak?.own;
    return id === 'time' || id === 'glance' ? time : id === 'streak' ? streak : id === 'overview' ? time || streak || t.chessableMovesOwn : false;
  }

  private frame(id: SlideId, format: SlideFormat, title: string, description: string): string {
    const [w, h] = SLIDE_SIZE[format], pad = PAD[format];
    const inner = w - 2 * pad.x, footY = h - pad.bottom - 8;
    const label = id === 'title' ? description : `${title}: ${description}`;
    const open = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" direction="ltr" role="img" aria-label="${esc(label)}">`;
    const hostOptions: TextOptions = { size: 32, color: C.orange, weight: 700, anchor: 'end' };
    const hostFit = this.f.fit(this.ctx.host, inner * 0.55, hostOptions, 24);
    const host = text(w - pad.x, footY, hostFit.value, { ...hostOptions, size: hostFit.size });
    const tapes = format === 'story' ? hazard(id, w, 0) + hazard(id, w, h - 56) : '';
    if (id === 'title') return open + rect(0, 0, w, h, C.black) + this.cover(format, w, h) + tapes + host + '</svg>';

    const kanji: TextOptions = { size: 46, color: C.orange, weight: 900, family: 'kanji', squeeze: 0.8, anchor: 'end' };
    const head = this.f.draw(pad.x, pad.top + 51, title, inner - this.f.width(KANJI_TITLE[id], kanji) - 40, { size: 62, color: C.orange, weight: 700 }, 40)
      + text(w - pad.x, pad.top + 56, KANJI_TITLE[id], kanji) + rect(pad.x, pad.top + 78, inner, 4, C.orange);
    const left = [this.r.name, this.usesOwnEntry(id) ? this.t('ownEntry') : ''].filter(Boolean).join('   ');
    const foot = this.f.draw(pad.x, footY, left, inner - this.f.width(hostFit.value, { ...hostOptions, size: hostFit.size }) - 40,
      { size: 32, color: C.grey }, 24) + host;
    const top = pad.top + 110;
    const body = this.body(id, format, { x: pad.x, y: top, w: inner, h: footY - 32 - 26 - top });
    return open + rect(0, 0, w, h, C.black) + tapes + head + body + foot + '</svg>';
  }

  private body(id: SlideId, format: SlideFormat, box: Box): string {
    const r = this.r;
    switch (id) {
      case 'time': return this.time(format, box);
      case 'days': return this.withNumber(format, box, this.num(r.days.length), this.t('days.unit', { total: daysInYear(r.year) }), C.green,
        this.t('days.sub'), b => this.hexDays(b));
      case 'streak': return this.withNumber(format, box, this.num(r.streak!.days) + this.star(r.streak!.own), this.t('streak.unit'), C.orange, this.streakSub(),
        b => this.chevrons(b));
      case 'solved': return this.withNumber(format, box, this.num(r.solved.total), '', C.green, this.accuracySub(), b => this.solvedColumns(b));
      case 'hours': return this.withNumber(format, box, this.peakHour() + ':00', this.t('hours.unit'), C.orange, this.t('hours.sub'), b => this.hourColumns(b, format));
      case 'ratings': return this.ratings(format, box);
      case 'courses': return this.courses(box);
      case 'games': return this.withNumber(format, box, this.num(gamesOf(r).total), this.gamesUnit(), C.orange, '', b => this.gameBoxes(b));
      case 'overview': return this.overview(format, box);
      case 'glance': return this.glance(format, box);
      default: return '';
    }
  }

  /** Bewegter Teil einer Folie: baut sich beim Aufschlagen auf (CSS der Seite, im Bild ohne Wirkung). */
  private graphic(content: string): string { return `<g class="yr-graphic">${content}</g>`; }

  /** Große Zahl mit Zusatz, Grafik und Satz darunter; im Breitformat Text links, Grafik rechts. */
  private withNumber(format: SlideFormat, box: Box, value: string, unit: string, color: string, sub: string, draw: (b: Box) => string): string {
    if (format === 'wide') {
      const col = 520, unitOptions: TextOptions = { size: 56 }, subOptions: TextOptions = { size: 36, weight: 500 };
      const big = this.f.fit(value, col, { size: 240, weight: 700, color }, 90);
      const numberWidth = this.f.width(big.value, { size: big.size, weight: 700 });
      const room = col - numberWidth - 22;
      const unitLines = unit ? this.f.wrap(unit, col, unitOptions, 3) : [];
      const beside = unitLines.length > 0 && this.f.wrap(unit, Math.max(1, room), unitOptions, 2).every(l => !l.endsWith('…')) && room > 150;
      const lines = beside ? this.f.wrap(unit, room, unitOptions, 2) : unitLines;
      const subLines = sub ? this.f.wrap(sub, col, subOptions, 4) : [];
      const numberH = big.size * 0.72, unitH = beside ? Math.max(0, (lines.length - 1) * 58) : lines.length * 58 + (lines.length ? 14 : 0);
      const total = numberH + unitH + (subLines.length ? 40 + subLines.length * 43 : 0);
      let y = box.y + (box.h - total) / 2 + numberH;
      let out = text(box.x, y, big.value, { size: big.size, weight: 700, color });
      if (beside) { out += lines.map((l, i) => text(box.x + numberWidth + 22, y + i * 58, l, unitOptions)).join(''); y += unitH; }
      else if (lines.length) { out += lines.map((l, i) => text(box.x, y + 68 + i * 58, l, unitOptions)).join(''); y += unitH; }
      out += subLines.map((l, i) => text(box.x, y + 72 + i * 43, l, subOptions)).join('');
      return out + this.graphic(draw({ x: box.x + col + 60, y: box.y + 6, w: box.w - col - 60, h: box.h - 12 }));
    }
    const base = format === 'story' ? 270 : 210;
    const big = this.f.fit(value, box.w * (unit ? 0.68 : 1), { size: base, weight: 700, color }, 100);
    const numberWidth = this.f.width(big.value, { size: big.size, weight: 700 });
    const baseline = box.y + base * 0.81;
    const unitOptions: TextOptions = { size: 60 };
    const lines = unit ? this.f.wrap(unit, box.w - numberWidth - 22, unitOptions, 2) : [];
    const subOptions: TextOptions = { size: 42, weight: 500 };
    const subLines = sub ? this.f.wrap(sub, box.w, subOptions, 2) : [];
    const bottom = baseline + (lines.length > 1 ? 61 : 0) + 14 + 28;
    const end = box.y + box.h - (subLines.length ? subLines.length * 50 + 22 : 0);
    return text(box.x, baseline, big.value, { size: big.size, weight: 700, color })
      + lines.map((l, i) => text(box.x + numberWidth + 22, baseline + i * 61, l, unitOptions)).join('')
      + this.graphic(draw({ x: box.x, y: bottom, w: box.w, h: end - bottom }))
      + subLines.map((l, i) => text(box.x, box.y + box.h - 10 - (subLines.length - 1 - i) * 50, l, subOptions)).join('');
  }

  // ── Folien ────────────────────────────────────────────────────────────────────────────────────

  private cover(format: SlideFormat, w: number, h: number): string {
    const r = 34, dx = r * 1.732, dy = r * 1.5, side = Math.min(w, h);
    const cx = format === 'wide' ? w * 0.74 : format === 'post' ? w * 0.66 : w / 2;
    const cy = h * (format === 'wide' ? 0.5 : format === 'post' ? 0.4 : 0.46);
    let out = '';
    for (let j = -1; j * dy < h + r; j++) for (let i = -1; i * dx < w + dx; i++) {
      const x = i * dx + (j % 2 ? dx / 2 : 0), y = j * dy, d = Math.hypot(x - cx, y - cy) / (side * 0.62);
      const c = d < 0.36 ? C.red : d < 0.62 ? C.orange : d < 0.85 ? '#1f8f6a' : '#23407c';
      out += polygon(hexagon(x, y, r - 2), c, `fill-opacity="${Math.max(0, 0.42 - d * 0.42).toFixed(2)}" stroke="${c}" stroke-opacity="${Math.max(0.14, 0.95 - d * 0.8).toFixed(2)}" stroke-width="2"`);
    }
    const k = side * (format === 'wide' ? 0.86 : format === 'post' ? 0.66 : 0.92) / 50;
    out += `<g transform="translate(${n1(cx - 25 * k)} ${n1(cy - 25.5 * k)}) scale(${k.toFixed(3)})" fill-rule="evenodd" stroke="${C.orange}" stroke-width="${(7 / k).toFixed(3)}" stroke-linejoin="round">`
      + `<path d="${KNIGHT[0]}" fill="${C.black}"/><path d="${KNIGHT[1]}" fill="${C.black}" stroke-width="${(4 / k).toFixed(3)}"/></g>`;
    const pad = PAD[format], top = format === 'story' ? 190 : 150;
    out += text(pad.x, pad.top + top * 0.88, KANJI_TITLE.title, { size: top, weight: 900, family: 'kanji', squeeze: 0.72 });
    const base = format === 'story' ? 150 : format === 'wide' ? 124 : 118;
    const max = format === 'wide' ? w * 0.5 : w - 2 * pad.x;
    let size = base, lines: string[] = [];
    for (; size >= 64; size -= 6) {
      lines = this.f.wrap(this.coverText(), max, { size, weight: 900, family: 'serif', squeeze: 0.74 }, size > 90 ? 2 : 3);
      if (lines.every(l => !l.endsWith('…'))) break;
    }
    size = Math.max(size, 64);
    const last = h - pad.bottom - 82;
    return out + lines.map((l, i) => text(pad.x, last - (lines.length - 1 - i) * size * 0.98, l, { size, weight: 900, family: 'serif', squeeze: 0.74 })).join('');
  }

  private time(format: SlideFormat, box: Box): string {
    const total = this.r.time.totalSeconds, sub = this.t('time.sub', { time: this.duration(total) });
    const wide = format === 'wide', col = wide ? 520 : 0;
    let out = '';
    if (wide) {
      const hours = total >= 7200, big = this.f.fit(hours ? this.hours(total) : String(Math.floor(total / 60)), col, { size: 240, weight: 700 }, 100);
      const lines = this.f.wrap(this.t(hours ? 'time.hoursUnit' : 'time.minutesUnit'), col, { size: 56 }, 2);
      const y = box.y + (box.h - 173 - 72 - lines.length * 58) / 2 + 173;
      out = text(box.x, y, big.value, { size: big.size, weight: 700, color: C.red }) + lines.map((l, i) => text(box.x, y + 76 + i * 58, l, { size: 56 })).join('');
    } else out = this.f.draw(box.x, box.y + box.h - 10, sub, box.w, { size: 42, weight: 500 });
    const b: Box = wide ? { x: box.x + col + 60, y: box.y, w: box.w - col - 60, h: box.h } : { ...box, h: box.h - 72 };
    return out + this.graphic(this.clock(b));
  }

  private clock(b: Box): string {
    const total = this.r.time.totalSeconds, src = this.sources(), many = src.length > 6;
    const ph = Math.min(b.h * (b.h < 760 ? 0.43 : 0.5) * (many ? 0.8 : 1), 400);
    let out = `<rect x="${b.x + 4}" y="${n1(b.y + 4)}" width="${b.w - 8}" height="${n1(ph)}" fill="none" stroke="${C.red}" stroke-width="8"/>` + rect(b.x + 4, b.y + 4, b.w - 8, 26, C.red);
    const str = String(Math.floor(total / 3600)).padStart(3, ' ') + ':' + String(Math.floor(total % 3600 / 60)).padStart(2, '0');
    const gh = ph - (many ? 80 : 120), y0 = b.y + (many ? 50 : 64), units = (str.length - 1) * 1.18 + 0.35;
    const gw = Math.min((b.w - 110) / units, many ? gh * 0.62 : Infinity);
    let x = b.x + 44 + (b.w - 110 - gw * units) / 2;
    for (const ch of str) {
      if (ch === ':') {
        for (const at of [0.3, 0.7]) out += `<circle cx="${n1(x + gw * 0.14 + gh * (1 - at) * 0.07)}" cy="${n1(y0 + gh * at)}" r="${n1(Math.min(15, gw * 0.15))}" fill="${C.red}"/>`;
        x += gw * 0.38;
      } else { out += digit(x, y0, gw, gh, ch); x += gw * 1.18; }
    }
    const top = b.y + ph + 40, rh = Math.min((b.y + b.h - top) / Math.max(src.length, 3), 170), max = src[0]?.seconds ?? 1;
    const cells = 48;
    if (many) {
      // Viele Quellen: Name, Balken und Zeit in einer Zeile, sonst würde die Schrift auf den Bildern zu klein.
      const size = Math.min(40, rh * 0.74), bar = Math.min(rh * 0.42, 26), values = src.map(s => this.short(s.seconds));
      const labelWidth = Math.min(b.w * 0.4, Math.max(...src.map(s => this.f.width(s.label, { size })))), valueWidth = Math.max(...values.map(v => this.f.width(v, { size, weight: 700 })));
      const bx = b.x + labelWidth + 24, bw = b.w - labelWidth - valueWidth - 48;
      src.forEach((s, i) => {
        const y = top + (i + 0.5) * rh, base = y + size * 0.36;
        out += this.f.draw(b.x, base, s.label, labelWidth + 2, { size }) + text(b.x + b.w, base, values[i], { size, weight: 700, color: C.orange, anchor: 'end' }) + rect(bx, y - bar / 2, bw, bar, C.track);
        for (let q = 0; q < cells; q++) if (q / cells < s.seconds / max) out += rect(bx + q * bw / cells, y - bar / 2, bw / cells - 3, bar, C.orange);
      });
      return out;
    }
    const size = Math.min(42, rh * 0.56), bar = Math.min(rh * 0.26, 34);
    src.forEach((s, i) => {
      const y = top + i * rh, value = this.short(s.seconds), valueWidth = this.f.width(value, { size, weight: 700 });
      out += this.f.draw(b.x, y + rh * 0.44, s.label, b.w - valueWidth - 30, { size }) + text(b.x + b.w, y + rh * 0.44, value, { size, weight: 700, color: C.orange, anchor: 'end' })
        + rect(b.x, y + rh * 0.52, b.w, bar, C.track);
      for (let q = 0; q < cells; q++) if (q / cells < s.seconds / max) out += rect(b.x + q * b.w / cells, y + rh * 0.52, b.w / cells - 4, bar, C.orange);
    });
    return out;
  }

  private hexDays(b: Box): string {
    const n = daysInYear(this.r.year), levels = new Map(this.r.days.map(d => [dayIndex(d.date), d.level]));
    const from = dayIndex(this.r.from), through = dayIndex(this.r.through);
    let best = { r: 0, c: 8 };
    for (let c = 8; c < 44; c++) {
      const r = Math.min(b.w / ((c + 0.5) * 1.732), b.h / (Math.ceil(n / c) * 1.5 + 0.5));
      if (r > best.r) best = { r, c };
    }
    const { r, c } = best, dx = r * 1.732, ox = b.x + (b.w - (c + 0.5) * dx) / 2;
    let out = '';
    for (let i = 0; i < n; i++) {
      const j = Math.floor(i / c), level = levels.get(i) ?? 0;
      const fill = level ? HEX_LEVEL[Math.min(level, 5) - 1] : C.black;
      // Tage ohne Training grau umrandet; Tage, die es für das Konto (noch) nicht gibt, nur angedeutet.
      const stroke = level ? fill : i >= from && i <= through ? C.grey : '#33190a';
      out += polygon(hexagon(ox + dx / 2 + (i % c) * dx + (j % 2 ? dx / 2 : 0), b.y + r + j * r * 1.5, r - 3.5), fill, `stroke="${stroke}" stroke-width="2.5"`);
    }
    return out;
  }

  private streakSub(): string {
    const s = this.r.streak!;
    const range = this.t('streak.range', { from: this.day(s.from), to: this.day(s.to) });
    const sentence = range.endsWith('.') ? range : range + '.';   // ungarische Daten enden schon auf einen Punkt
    return dayOf(s.from).getUTCMonth() === dayOf(s.to).getUTCMonth() ? sentence : sentence + ' ' + this.t('streak.colors');
  }

  private chevrons(b: Box): string {
    const s = this.r.streak!, n = s.days, cols = n > 200 ? 14 : b.h > 700 ? 8 : 10, rows = Math.max(6, Math.ceil(n / cols));
    const cw = b.w / cols, rh = b.h / (rows + 0.9), start = dayOf(s.from), first = start.getUTCMonth();
    let out = '';
    for (let i = 0; i < n; i++) {
      const c = Math.floor(i / rows), x = b.x + c * cw + 6, y = b.y + (i % rows) * rh + Math.min(rh * 0.75, 60), w = cw - 22, h = rh * 0.64;
      const k = Math.min(rh * 0.75, 60), a = c % 2 ? -k : 0, e = c % 2 ? 0 : -k;
      const month = new Date(start.getTime() + i * 864e5).getUTCMonth() - first;
      out += polygon([[x, y + a], [x + w, y + e], [x + w, y + e + h], [x, y + a + h]], STREAK_COLORS[month % STREAK_COLORS.length]);
    }
    return out;
  }

  private accuracySub(): string {
    return this.r.solved.accuracy == null ? '' : this.t('solved.sub', { percent: formatPct(this.r.solved.accuracy, this.ctx.lang) });
  }

  private solvedColumns(b: Box): string {
    const r = this.r, months = r.solved.months, start = Math.min(dayOf(r.from).getUTCMonth(), months.findIndex(v => v > 0));
    const end = Math.max(dayOf(r.through).getUTCMonth(), ...months.map((v, i) => v > 0 ? i : 0));
    const values = months.slice(start, end + 1), max = Math.max(...values), n = values.length, steps = 24;
    const cw = b.w / Math.max(n, 4), top = 56, bh = b.h - top - 56;
    const valueSize = Math.min(...values.map(v => this.f.fit(this.num(v), cw - 4, { size: 38, weight: 700 }, 18).size));
    const monthSize = Math.min(...values.map((_, i) => this.f.fit(this.month(start + i), cw - 8, { size: 40 }, 20).size));
    let out = '';
    values.forEach((v, i) => {
      const color = v === max ? C.orange : C.green, x = b.x + i * cw, on = v ? Math.max(1, Math.ceil(v / max * steps)) : 0;
      for (let q = 0; q < steps; q++) out += rect(x + 5, b.y + top + bh - (q + 1) * bh / steps, cw - 10, bh / steps - 5, q < on ? color : C.trackGreen);
      out += text(x + cw / 2, b.y + b.h - 8, this.month(start + i), { size: monthSize, anchor: 'middle' });
      if (v) out += text(x + cw / 2, b.y + top + bh - on * bh / steps - 12, this.num(v), { size: valueSize, weight: 700, color, anchor: 'middle' });
    });
    return out;
  }

  private peakHour(): number { return this.r.hourMinutes.indexOf(Math.max(...this.r.hourMinutes)); }

  private hourColumns(b: Box, format: SlideFormat): string {
    const a = this.r.hourMinutes, max = Math.max(...a), cw = b.w / 24, bh = b.h - 64, base = b.y + bh, id = 'yr-hours-' + format;
    let out = `<defs><linearGradient id="${id}" x1="0" y1="${n1(base)}" x2="0" y2="${n1(b.y)}" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="#14a08c"/><stop offset="1" stop-color="#a8ee3a"/></linearGradient></defs>`;
    for (let i = 0; i <= 24; i += 3) out += `<path d="M${n1(b.x + i * cw)} ${n1(b.y)}V${n1(base)}" stroke="${C.line}" stroke-width="2" stroke-dasharray="3 12"/>`;
    a.forEach((v, i) => {
      const h = v / max * (bh - 20);
      if (i === this.peakHour()) {
        const n = Math.max(1, Math.round(h / 32));
        for (let q = 0; q < n; q++) out += rect(b.x + i * cw + 1, base - (q + 1) * h / n + 3, cw - 2, h / n - 6, '#ffa01e', 'rx="9"');
      } else if (h > 0) out += rect(b.x + i * cw, base - h, cw + 0.5, h, `url(#${id})`);
    });
    out += rect(b.x, base, b.w, 6, C.green);
    for (let i = 0; i < 24; i += 3) out += text(b.x + i * cw + cw / 2, b.y + b.h - 6, String(i), { size: 40, anchor: 'middle' });
    return out;
  }

  private ratingName(source: keyof typeof SOURCE_COLOR): string {
    return this.t(source === 'fide' ? 'ratings.fide' : source === 'chesscom' ? 'ratings.chessCom' : 'ratings.lichess');
  }

  private ratings(format: SlideFormat, box: Box): string {
    const list = this.r.ratings;
    const stats = list.map(x => ({
      value: String(x.current), color: SOURCE_COLOR[x.source], label: [this.ratingName(x.source), this.t('ratings.peak', { value: x.peak })],
    }));
    if (format === 'wide') {
      const size = 120, step = Math.min(box.h / stats.length, 204);
      const y0 = box.y + (box.h - step * stats.length) / 2;
      const left = stats.map((s, i) => text(box.x, y0 + i * step + 92, s.value, { size, weight: 700, color: s.color })
        + s.label.map((l, k) => this.f.draw(box.x, y0 + i * step + 132 + k * 38, l, 380, { size: 34, weight: 500 })).join('')).join('');
      return left + this.graphic(this.ratingLines({ x: box.x + 440, y: box.y + 10, w: box.w - 440, h: box.h - 20 }));
    }
    if (format === 'story') {
      const step = 250, left = stats.map((s, i) => {
        const y = box.y + 154 + i * step, w = this.f.width(s.value, { size: 190, weight: 700 }) + 28;
        return text(box.x, y, s.value, { size: 190, weight: 700, color: s.color })
          + s.label.map((l, k) => this.f.draw(box.x + w, y + k * 62, l, box.w - w, { size: 56, weight: 500 })).join('');
      }).join('');
      const top = box.y + stats.length * step - 10;
      return left + this.graphic(this.ratingLines({ x: box.x, y: top, w: box.w, h: box.y + box.h - top }));
    }
    const cw = box.w / 3;
    const head = stats.map((s, i) => {
      const x = box.x + i * cw;
      return text(x, box.y + 122, s.value, { size: 150, weight: 700, color: s.color })
        + s.label.map((l, k) => this.f.draw(x, box.y + 165 + k * 45, l, cw - 24, { size: 40, weight: 500 })).join('');
    }).join('');
    return head + this.graphic(this.ratingLines({ x: box.x, y: box.y + 245, w: box.w, h: box.h - 245 }));
  }

  private ratingLines(b: Box): string {
    const r = this.r, all = r.ratings.flatMap(x => x.points.map(p => p.value));
    const span = Math.max(...all) - Math.min(...all), step = span > 1200 ? 500 : span > 320 ? 200 : 100;
    const pad = Math.max(20, span * 0.06), lo = Math.min(Math.min(...all) - pad, Math.max(...all) - step * 1.2), hi = Math.max(...all) + pad;
    const bh = b.h - 60, n = daysInYear(r.year), end = dayIndex(r.through);
    const fx = (d: number) => b.x + 84 + d / n * (b.w - 96), fy = (v: number) => b.y + bh - (v - lo) / (hi - lo) * bh;
    let out = '';
    for (let v = Math.ceil(lo / step) * step; v <= hi; v += step)
      out += `<path d="M${b.x + 84} ${n1(fy(v))}H${b.x + b.w}" stroke="${C.line}" stroke-width="2" stroke-dasharray="4 10"/>` + text(b.x + 70, fy(v) + 13, String(v), { size: 36, color: C.grey, anchor: 'end' });
    for (const x of [...r.ratings].reverse()) {
      const p = x.points, color = SOURCE_COLOR[x.source], last = fy(p[p.length - 1].value);
      const d = p.slice(1).reduce((s, q) => s + `H${n1(fx(dayIndex(q.date)))}V${n1(fy(q.value))}`, `M${n1(fx(dayIndex(p[0].date)))} ${n1(fy(p[0].value))}`);
      out += `<path d="${d}H${n1(fx(end))}" fill="none" stroke="${color}" stroke-width="7" stroke-linejoin="round"/><circle cx="${n1(fx(end))}" cy="${n1(last)}" r="13" fill="${color}"/>`;
    }
    for (let m = 0; m < 12; m += 2) out += text(fx(dayIndex(`${r.year}-${String(m + 1).padStart(2, '0')}-01`)), b.y + b.h - 6, this.month(m), { size: 38 });
    return out;
  }

  private courses(box: Box): string {
    const list = this.r.courses.slice(0, 5), rh = box.h / 5, size = 44;
    const times = list.map(c => this.duration(c.seconds)), tw = Math.max(...times.map(t => this.f.width(t, { size: 60, weight: 700 }))) + 40;
    const nw = box.w - tw - 16;
    let out = '';
    list.forEach((c, i) => {
      const y = box.y + i * rh, mid = y + rh / 2;
      out += this.f.draw(box.x + 8, mid - 6, c.name, nw, { size }, 34)
        + this.graphic(rect(box.x + 8, mid + 18, nw, 14, C.track) + rect(box.x + 8, mid + 18, nw * c.seconds / list[0].seconds, 14, C.orange))
        + text(box.x + box.w - 8, mid + 22, times[i], { size: 60, weight: 700, color: C.green, anchor: 'end' }) + rect(box.x, y + rh - 2, box.w, 2, C.line);
    });
    return out;
  }

  private gamesUnit(): string {
    const g = gamesOf(this.r);
    if (g.total === 1) return this.t(g.online ? 'glance.onlineOne' : 'glance.boardOne');
    return this.t(g.online && g.board ? 'games.unitBoth' : g.online ? 'games.unitOnline' : 'games.unitBoard');
  }

  private gameParts(): { label: string; value: number; color: string }[] {
    const g = this.r.games;
    const parts = [
      { label: 'chess.com', value: g.chessCom ?? 0 }, { label: 'Lichess', value: g.lichess ?? 0 }, { label: this.t('games.board'), value: g.league + g.tournament },
    ].filter(p => p.value > 0);
    return parts.map((p, i) => ({ ...p, color: i === 0 ? C.orange : C.green }));
  }

  private gameBoxes(b: Box): string {
    const parts = this.gameParts(), bw = b.w * 0.44, bh = Math.min(b.h * 0.36, 300), cut = bh * 0.36, mx = b.x + b.w / 2, cy = b.y + b.h / 2;
    const value = (x: number, y: number, p: { label: string; value: number }) =>
      this.f.draw(x + bw / 2, y + bh * 0.56, this.num(p.value), bw - 40, { size: bh * 0.46, weight: 700, color: C.black, anchor: 'middle' })
      + this.f.draw(x + bw / 2, y + bh * 0.78, p.label, bw - 40, { size: 44, color: C.black, anchor: 'middle' });
    const outline = `stroke="${C.orange}" stroke-width="5"`;
    const center = (y: number) => rect(mx - 130, y - 36, 260, 72, C.black, outline) + text(mx, y + 16, '対局', { size: 44, weight: 900, color: C.orange, anchor: 'middle', family: 'kanji' });
    const link = (d: string) => `<path d="${d}" fill="none" stroke="${C.orange}" stroke-width="62"/><path d="${d}" fill="none" stroke="#5a2c08" stroke-width="52"/>`;
    const shape = (x: number, y: number, pts: [number, number][], color: string) => polygon(pts.map(([px, py]) => [x + px, y + py] as [number, number]), color, outline);
    if (parts.length < 3) {
      const y = cy - bh / 2, xs = parts.length === 1 ? [mx - bw / 2] : [b.x + 4, b.x + b.w - bw - 4];
      const links = parts.length === 2 ? link(`M${n1(b.x + bw)} ${n1(cy)}H${n1(b.x + b.w - bw)}`) : '';
      return links + parts.map((p, i) => rect(xs[i], y, bw, bh, p.color, outline) + value(xs[i], y, p)).join('') + (parts.length === 2 ? center(y - 60) : '');
    }
    const top = cy - bh * 1.36, bot = cy + bh * 0.36;
    const at: [number, number, [number, number][]][] = [
      [mx - bw / 2, top, [[0, 0], [bw, 0], [bw, bh - cut], [bw - cut, bh], [cut, bh], [0, bh - cut]]],
      [b.x + 4, bot, [[0, 0], [bw - cut, 0], [bw, cut], [bw, bh], [0, bh]]],
      [b.x + b.w - bw - 4, bot, [[cut, 0], [bw, 0], [bw, bh], [0, bh], [0, cut]]],
    ];
    const footY = bot + cut * 0.65, inset = bw - cut * 0.35;
    return link(`M${n1(mx)} ${n1(cy)}L${n1(b.x + inset)} ${n1(footY)}`) + link(`M${n1(mx)} ${n1(cy)}L${n1(b.x + b.w - inset)} ${n1(footY)}`)
      + link(`M${n1(mx)} ${n1(top + bh)}V${n1(cy)}`)
      + parts.map((p, i) => shape(at[i][0], at[i][1], at[i][2], p.color) + value(at[i][0], at[i][1], p)).join('') + center(cy);
  }

  private tiles(): { value: string; label: string; color: string }[] {
    const r = this.r, t = r.time, g = gamesOf(r), timeOwn = t.chessableOwn || t.offlineOwn;
    const rating = r.ratings[0];
    const tiles: { value: string; label: string; color: string }[] = [];
    const add = (show: unknown, value: string, label: string, color: string) => { if (show) tiles.push({ value, label, color }); };
    add(t.totalSeconds >= 60, this.short(t.totalSeconds) + this.star(timeOwn), this.t('time.title'), C.red);
    add(r.days.length, this.num(r.days.length), this.t('days.title'), C.green);
    add((r.streak?.days ?? 0) >= 2, this.num(r.streak?.days ?? 0) + this.star(!!r.streak?.own), this.t('overview.streak'), C.orange);
    add(r.solved.total, this.num(r.solved.total), this.t('solved.title'), C.green);
    if (rating) add(true, String(rating.current), this.ratingName(rating.source), C.orange);
    add(g.total, this.num(g.total), this.t('games.title', { year: r.year }), C.cream);
    add(t.chessableMoves, this.num(t.chessableMoves) + this.star(t.chessableMovesOwn), this.t('overview.moves'), C.blue);
    if (r.solved.accuracy != null) add(true, formatPct(r.solved.accuracy, this.ctx.lang), this.t('overview.accuracy'), C.green);
    return tiles;
  }

  private overview(format: SlideFormat, box: Box): string {
    const tiles = this.tiles(), cols = format === 'wide' ? Math.min(4, Math.max(2, Math.ceil(tiles.length / 2))) : 2, rows = Math.ceil(tiles.length / cols), gap = 18;
    const w = (box.w - gap * (cols - 1)) / cols, h = Math.min((box.h - gap * (rows - 1)) / rows, 330);
    const size = format === 'story' ? 124 : 104, label = format === 'wide' ? 32 : 38;
    return this.graphic(tiles.map((t, i) => {
      // Letzte Kachel einer unvollständigen Reihe füllt den Rest.
      const span = i === tiles.length - 1 ? cols - (i % cols) : 1, tw = w * span + gap * (span - 1);
      const x = box.x + (i % cols) * (w + gap), y = box.y + Math.floor(i / cols) * (h + gap), mid = y + h / 2 + size * 0.2;
      return rect(x + 1, y + 1, tw - 2, h - 2, 'none', `stroke="${C.line}" stroke-width="2"`)
        + this.f.draw(x + 26, mid, t.value, tw - 48, { size, weight: 700, color: t.color }, 48) + this.f.draw(x + 26, mid + label + 12, t.label, tw - 48, { size: label, weight: 500 }, 22);
    }).join(''));
  }

  private glanceStats(): { value: string; label: string; color: string }[] {
    const r = this.r, g = gamesOf(r), t = r.time, out: { value: string; label: string; color: string }[] = [];
    if (t.totalSeconds >= 7200) out.push({ value: this.hours(t.totalSeconds) + this.star(t.chessableOwn || t.offlineOwn), label: this.t('glance.hours'), color: C.red });
    if (g.board) out.push({ value: this.num(g.board), label: this.t(g.board === 1 ? 'glance.boardOne' : 'glance.board'), color: C.green });
    if (g.online) out.push({ value: this.num(g.online), label: this.t(g.online === 1 ? 'glance.onlineOne' : 'glance.online'), color: C.orange });
    return out;
  }

  private glance(format: SlideFormat, box: Box): string {
    const stats = this.glanceStats(), win = this.r.bestWin;
    const column = (b: Box, size: number, labelSize: number, below: boolean) => {
      const step = below ? Math.min(b.h / stats.length, 204) : size * 1.1;
      const y0 = below ? b.y + (b.h - step * stats.length) / 2 : b.y;
      return stats.map((s, i) => {
        const big = this.f.fit(s.value, below ? b.w : b.w * 0.75, { size, weight: 700 }, 60);
        const y = y0 + i * step + size * 0.8, vw = this.f.width(big.value, { size: big.size, weight: 700 });
        return text(b.x, y, big.value, { size: big.size, weight: 700, color: s.color })
          + (below ? this.f.draw(b.x, y + labelSize + 8, s.label, b.w, { size: labelSize, weight: 500 }) : this.f.draw(b.x + vw + 24, y, s.label, b.w - vw - 24, { size: labelSize, weight: 500 }));
      }).join('');
    };
    if (!win) return column(box, format === 'wide' ? 160 : 210, 56, false);
    if (format === 'wide') {
      const w = stats.length ? 380 : 0, x = box.x + (w ? w + 60 : 0);
      return (w ? column({ ...box, w }, 150, 40, true) + rect(x, box.y, 4, box.h, C.orange) : '')
        + this.bestWin(win, { x: x + (w ? 60 : 0), y: box.y, w: box.x + box.w - x - (w ? 60 : 0), h: box.h }, 560);
    }
    if (format === 'story') {
      const top = stats.length * 209 + (stats.length ? 34 : 0);
      return column(box, 190, 56, false) + (stats.length ? rect(box.x, box.y + top - 30, box.w, 4, C.orange) : '')
        + this.bestWin(win, { x: box.x, y: box.y + top, w: box.w, h: box.h - top }, 540);
    }
    const cw = box.w / Math.max(stats.length, 1);
    const head = stats.map((s, i) => this.f.draw(box.x + i * cw, box.y + 122, s.value, cw - 24, { size: 150, weight: 700, color: s.color }, 60)
      + this.f.draw(box.x + i * cw, box.y + 168, s.label, cw - 24, { size: 40, weight: 500 })).join('');
    const top = stats.length ? 214 : 0;
    return head + (stats.length ? rect(box.x, box.y + 194, box.w, 4, C.orange) : '') + this.bestWin(win, { x: box.x, y: box.y + top, w: box.w, h: box.h - top }, 500);
  }

  private bestWin(win: YearReviewWin, b: Box, size: number): string {
    const side = Math.min(size, b.h), y = b.y + (b.h - side) / 2, tx = b.x + side + 40, tw = b.x + b.w - tx;
    const rows: { value: string; o: TextOptions; before: number }[] = [];
    const add = (value: string, o: TextOptions, before: number, lines: number) =>
      this.f.wrap(value, tw, o, lines).forEach((l, i) => rows.push({ value: l, o, before: i ? o.size * 1.08 : before }));
    add(this.t('glance.bestWin'), { size: 50, weight: 700, color: C.orange }, 50, 2);
    const name = opponentLabel(win);
    // Lange Namen kleiner statt gekürzt.
    const nameSize = [46, 40, 34].find(size => this.f.wrap(name, tw, { size }, 2).every(l => !l.endsWith('…'))) ?? 34;
    if (name) add(name, { size: nameSize }, 62, 2);
    if (win.opponentRating) add(String(win.opponentRating), { size: 150, weight: 700, color: C.green }, 122, 1);
    if (win.ownRating && win.opponentRating) add(this.t('glance.beatenWith', { rating: win.ownRating }), { size: 46 }, 60, 2);
    const small: TextOptions = { size: 36, weight: 500 };
    if (win.event) add(win.event, small, 60, 2);
    const when = [win.date ? this.day(win.date) : '', win.moves ? this.t(win.moves === 1 ? 'glance.move' : 'glance.moves', { count: win.moves }) : ''].filter(Boolean).join(', ');
    if (when) add(when, small, win.event ? 42 : 60, 2);
    let at = b.y + (b.h - rows.reduce((s, r) => s + r.before, 0)) / 2 - 8;
    return this.graphic(board(win, b.x, y, side)) + rows.map(r => { at += r.before; return text(tx, at, r.value, r.o); }).join('');
  }
}

// ── feste Formen ──────────────────────────────────────────────────────────────────────────────────

/** Warnband am oberen und unteren Rand des Hochformats. */
function hazard(id: SlideId, w: number, y: number): string {
  const name = `yr-tape-${id}-${y ? 'b' : 't'}`;
  return `<defs><pattern id="${name}" width="88" height="88" patternUnits="userSpaceOnUse" patternTransform="rotate(35)">${rect(0, 0, 44, 88, C.orange)}${rect(44, 0, 44, 88, '#1a0c00')}</pattern></defs>${rect(0, y, w, 56, `url(#${name})`)}`;
}

const SEGMENTS: Readonly<Record<string, string>> = {
  0: 'abcdef', 1: 'bc', 2: 'abged', 3: 'abgcd', 4: 'fgbc', 5: 'afgcd', 6: 'afgecd', 7: 'abc', 8: 'abcdefg', 9: 'abcdfg', ' ': '',
};

/** Ziffer der Uhr aus sieben Segmenten, leicht geneigt; dunkle Segmente bleiben sichtbar. */
function digit(x: number, y: number, w: number, h: number, ch: string): string {
  const t = w * 0.2, g = 3, m = h / 2, on = SEGMENTS[ch] ?? '';
  const flat = (yy: number): [number, number][] => [[t * 0.55 + g, yy], [t + g, yy - t / 2], [w - t - g, yy - t / 2], [w - t * 0.55 - g, yy], [w - t - g, yy + t / 2], [t + g, yy + t / 2]];
  const tall = (xx: number, a: number, b: number): [number, number][] => [[xx, a + g], [xx + t / 2, a + t / 2 + g], [xx + t / 2, b - t / 2 - g], [xx, b - g], [xx - t / 2, b - t / 2 - g], [xx - t / 2, a + t / 2 + g]];
  const parts: Record<string, [number, number][]> = {
    a: flat(t / 2), g: flat(m), d: flat(h - t / 2), f: tall(t / 2, t / 2, m), b: tall(w - t / 2, t / 2, m), e: tall(t / 2, m, h - t / 2), c: tall(w - t / 2, m, h - t / 2),
  };
  return Object.entries(parts).map(([k, p]) => polygon(p.map(([a, b]) => [x + a + (h - b) * 0.07, y + b] as [number, number]), on.includes(k) ? C.red : C.trackRed)).join('');
}

/** Schlussstellung, von der eigenen Seite aus; das Zielfeld des letzten Zugs ist grün umrandet. */
function board(win: YearReviewWin, x: number, y: number, size: number): string {
  const s = size / 8, at = (file: number, row: number): [number, number] => win.ownWhite ? [file, row] : [7 - file, 7 - row];
  let out = '';
  for (let r = 0; r < 8; r++) for (let c = 0; c < 8; c++) out += rect(x + c * s, y + r * s, s + 0.5, s + 0.5, (r + c) % 2 ? '#2a1405' : '#7a3d0c');
  const target = /^[a-h][1-8]([a-h])([1-8])/.exec(win.lastMove ?? '');
  if (target) {
    const [c, r] = at(target[1].charCodeAt(0) - 97, 8 - Number(target[2]));
    out += rect(x + c * s + s * 0.05, y + r * s + s * 0.05, s * 0.9, s * 0.9, 'none', `stroke="${C.green}" stroke-width="${n1(s * 0.1)}"`);
  }
  win.fen.split(' ')[0].split('/').slice(0, 8).forEach((row, r) => {
    let file = 0;
    for (const ch of row) {
      if (/[1-8]/.test(ch)) { file += Number(ch); continue; }
      const piece = PIECES[ch.toLowerCase()];
      if (piece && file < 8) {
        const [c, rr] = at(file, r), color = ch < 'a' ? C.cream : C.red;
        out += `<g transform="translate(${n1(x + c * s)} ${n1(y + rr * s)}) scale(${(s / 45).toFixed(3)})" fill="${color}">${piece.replaceAll('{c}', color).replaceAll('{d}', '#1a0c04')}</g>`;
      }
      file++;
    }
  });
  return out;
}
