import { localStore, readRaw, writeRaw } from '../../core/local-json-store';

/** Gerät merkt sich, ob am Handy das Brett über der Linienliste steht (Vorgabe: zu). */
const LINES_BOARD_KEY = 'rh.repertoire.linesBoard';
export function readLinesBoardOpen(): boolean { return readRaw(localStore(), LINES_BOARD_KEY) === '1'; }
export function writeLinesBoardOpen(on: boolean): void { writeRaw(localStore(), LINES_BOARD_KEY, on ? '1' : '0'); }
