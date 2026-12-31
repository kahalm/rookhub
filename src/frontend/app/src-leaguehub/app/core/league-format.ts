import { Fixture, LeagueRound, Phase } from './league.models';

// Reine Hilfsfunktionen (ohne Angular) — aus der Python/JS-Fassung übernommen.

/** Zahl und „%“ mit geschütztem Leerzeichen (DESIGN 5.13) — sonst brach „%)“ allein um (d8-l-prozent-umbruch-allein). */
export const pct = (p: number): string => `${Math.round(p * 100)}\u00a0%`;

/** chess-results kürzt lange Teamnamen und lässt dabei „/" oder „-" am Ende stehen. */
export const tn = (s: string | null | undefined): string => String(s ?? '').replace(/[\s/-]+$/, '');

/** Liganame mit Saison — aber nur, wenn der Name sie nicht schon trägt („TMM 1.Klasse 2026/2027" + „2026/27" ergab
 *  „… 2026/2027 2026/27", UI-Sweep 2026-11-30 d12-l-partie-link-saison-doppelt). */
export const leagueWithSeason = (name: string | null | undefined, season: string | null | undefined): string => {
  const n = String(name ?? '').trim();
  if (!season || /\b\d{4}\/\d{2,4}\b/.test(n) || n.includes(season.slice(0, 4))) return n;
  return n ? `${n} ${season}` : season;
};

/** Für Nachrichten: „Spg Fügen-Mayrhofen/Zillertal/" → „Fügen-Mayrhofen/Zillertal". */
export const shortTeam = (s: string | null | undefined): string => tn(s).replace(/^Spg\.?\s+/i, '');

/**
 * Brettergebnis zur Anzeige (DESIGN 8.4, d15): „1–0“, „0–1“, „½–½“ mit Halbgeviertstrich, kampflos „+ : −“, „− : +“, „− : −“
 * (Minuszeichen U+2212, geschützte Leerzeichen). Leer und „*“ ergeben einen leeren Text, Unbekanntes bleibt, wie es kam.
 * Nur Anzeige: Die Quelle liefert „1 - 0“ bzw. „+ - -“, zerlegt und getauscht wird immer der Rohwert.
 */
export function boardResult(r: string | null | undefined): string {
  const raw = String(r ?? '').trim();
  if (raw === '*') return '';
  const compact = raw.replace(/\s+/g, '').replace(/1\/2/g, '½');
  const points = /^([01½])[-–:]([01½])$/.exec(compact);
  if (points) return `${points[1]}–${points[2]}`;
  const forfeit = /^([-+−])[-–:]([-+−])$/.exec(compact);
  if (!forfeit) return raw;
  const sign = (s: string) => s === '+' ? '+' : '\u2212';
  return `${sign(forfeit[1])}\u00a0:\u00a0${sign(forfeit[2])}`;
}

const DE: Record<string, string> = { N: 'S', B: 'L', R: 'T', Q: 'D', K: 'K' };

/** SAN englisch → deutsch (S, L, T, D): „1.e4 c5 2.Nf3" → „1.e4 c5 2.Sf3". */
export function de(s: string | null | undefined): string {
  return String(s ?? '')
    .replace(/(^|[\s.])([NBRQK])(?=[a-h1-8x])/g, (_m, a: string, p: string) => a + DE[p])
    .replace(/=([NBRQ])/g, (_m, p: string) => '=' + DE[p]);
}

export const PHASE_TEXT: Record<Phase, string> = {
  'R1': 'erste Runde der Saison, noch ohne Aufstellungen aus dieser Saison',
  'R2+': 'mit den bisherigen Runden dieser Saison',
  'So vorab': 'Sonntag vorab, der Samstag ist noch nicht gespielt',
  'So nach Sa': 'Sonntag, mit der Aufstellung vom Samstag',
};

export const SPEED = /blitz|rapid|schnell|bullet|armageddon/i;

export function roundLabel(r: LeagueRound): string {
  const tag = r.played ? 'gespielt' : r.open ? 'Prognose' : 'vorläufig';
  const d = r.date ? `, ${r.date.replace(/\d{4}$/, '')}` : '';
  return `Runde ${r.round}${d} (${tag})`;
}

/** „…, 6323 Bad Häring" → „Bad Häring"; sonst der erste Teil vor Komma/Klammer. */
export function venueShort(v: string | null | undefined): string {
  if (!v) return '';
  const m = v.match(/\b\d{4}\s+([^,;()]+?)\s*$/);
  return (m ? m[1] : v.split(/[,(;]/)[0]).trim();
}

/** „2024.05.01" → „01.05.2024" (unbekannte Teile „??" fallen weg). */
export function pgnDate(d: string | null | undefined): string {
  return String(d ?? '').replace(/\.\?\?/g, '').split('.').reverse().join('.');
}

/**
 * WhatsApp-Text einer Begegnung: pro Brett die drei Wahrscheinlichsten (Wunsch des Nutzers — „für die
 * Vorbereitung relevant"; derselbe Spieler darf an mehreren Brettern stehen), „andere x %" ab 15 %.
 */
export function shareText(leagueName: string, team: string, rnd: number, e: Fixture): string {
  const last = (n: string) => n.split(',')[0].trim();
  const count: Record<string, number> = {};
  (e.roster ?? []).forEach(r => { count[last(r.n)] = (count[last(r.n)] || 0) + 1; });
  const short = (n: string) => {
    const l = last(n);
    const first = (n.split(',')[1] || '').trim();
    return count[l] > 1 && first ? `${l} ${first[0]}.` : l;
  };
  const d = (e.date || '').replace(/\d{4}$/, '');
  const head = [`${leagueName} R${rnd}`, [d, e.time].filter(Boolean).join(', '), venueShort(e.venue)].filter(Boolean).join(' · ');
  const home = e.home ? team : e.opp!, away = e.home ? e.opp! : team;
  const fmt = (c: { n: string; elo: number | null; p: number }) => `${short(c.n)}${c.elo ? ` ${c.elo}` : ''} – ${Math.round(c.p * 100)} %`;
  const lines = (e.boards ?? []).map(b => {
    const sq = b.opp_color === 'w' ? '⬜' : '⬛';
    const cs = b.cand.filter(c => c.p >= 0.02);
    if (!cs.length) return `${b.board} ${sq} offen`;
    const rest = cs.slice(1).map(fmt);
    if (b.other >= 0.15) rest.push(`andere ${Math.round(b.other * 100)} %`);
    return `${b.board} ${sq} *${fmt(cs[0])}*${rest.length ? `\n     ${rest.join(', ')}` : ''}`;
  });
  const foot = ({
    'R1': 'Prognose aus früheren Saisonen, Runde 1 ist die unsicherste.',
    'R2+': 'Prognose aus früheren Saisonen und den bisherigen Runden.',
    'So vorab': 'Prognose vor dem Samstag, nach dem Samstag wird sie genauer.',
    'So nach Sa': 'Prognose mit der Aufstellung vom Samstag.',
  } as Record<string, string>)[e.phase ?? ''] ?? 'Prognose aus früheren Saisonen.';
  return [`*${head}*`, `*${shortTeam(home)} – ${shortTeam(away)}*`,
    'Tipp Gegner je Brett (% = sitzt an diesem Brett, ⬜/⬛ = Farbe des Gegners)', '', ...lines, '', foot].join('\n');
}
