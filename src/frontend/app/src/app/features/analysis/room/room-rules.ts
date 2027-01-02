import { localStore, readJson, writeJson } from '../../../core/local-json-store';
import type { AnalysisRoomState } from './analysis-room-state';
import type { RoomEngineLevel, RoomMode, RoomRules } from './analysis-room.models';

/** Die Regeln, wie der Dialog sie fragt. Der Server kennt sie als Modus, Engine-Stufe und {@link RoomRules}. */
export interface RoomSettings {
  /** `all` = jeder zieht für alle (gemeinsames Brett bzw. ohne feste Leitung). */
  lead: 'me' | 'person' | 'all';
  /** Darf die Leitung sie selbst weitergeben? */
  passOn: boolean;
  follow: RoomRules['follow'];
  engine: RoomEngineLevel;
  write: RoomRules['write'];
}

/** Was beim Anlegen und bei „Regeln ändern“ an den Server geht. */
export interface RoomRulesRequest { mode: RoomMode; engine: RoomEngineLevel; rules: RoomRules; }

export const ROOM_RULES_KEY = 'rookhub_analysis_room_rules';
export const DEFAULT_ROOM_SETTINGS: RoomSettings = { lead: 'me', passOn: true, follow: 'loose', engine: 'off', write: 'link' };

/** Auswahl je Frage, in der Reihenfolge des Dialogs. */
export const ROOM_CHOICES = {
  lead: ['me', 'person', 'all'], follow: ['fixed', 'loose', 'free'], engine: ['off', 'eval', 'free'], write: ['leader', 'link', 'all'],
} as const;

export function rulesRequest(s: RoomSettings): RoomRulesRequest {
  return {
    mode: s.lead === 'all' && s.follow !== 'free' ? 'shared' : 'free', engine: s.engine,
    rules: { lead: s.lead === 'all' ? 'take' : s.passOn ? 'give' : 'fixed', follow: s.follow, write: s.write },
  };
}

/** Die geltenden Regeln eines Raums. */
export function settingsOf(state: AnalysisRoomState): RoomSettings {
  const { lead, follow, write } = state.rules;
  return {
    lead: state.shared || lead === 'take' ? 'all' : state.isLeader ? 'me' : 'person',
    passOn: lead !== 'fixed', follow: state.shared && follow === 'free' ? 'loose' : follow, engine: state.engine, write,
  };
}

/** Zuletzt gewählte Regeln dieses Geräts; Unbekanntes fällt auf die Vorgabe. */
export function storedRoomSettings(): RoomSettings {
  const s = (readJson(localStore(), ROOM_RULES_KEY) ?? {}) as Partial<RoomSettings>;
  const pick = <K extends keyof typeof ROOM_CHOICES>(k: K) =>
    ((ROOM_CHOICES[k] as readonly unknown[]).includes(s[k]) ? s[k] : DEFAULT_ROOM_SETTINGS[k]) as RoomSettings[K];
  return { lead: pick('lead'), passOn: s.passOn !== false, follow: pick('follow'), engine: pick('engine'), write: pick('write') };
}

export function rememberRoomSettings(s: RoomSettings): void { writeJson(localStore(), ROOM_RULES_KEY, s); }
