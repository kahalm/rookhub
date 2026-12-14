/// <reference lib="webworker" />
import { GrayImage, findBoard } from './board-finder';

/** Brettsuche abseits des Hauptthreads (am Handy Sekunden) — ein Foto je Worker, siehe `features/analysis/board-photo/board-search.service.ts`. */
addEventListener('message', ({ data }: MessageEvent<GrayImage>) => postMessage(findBoard(data)));
