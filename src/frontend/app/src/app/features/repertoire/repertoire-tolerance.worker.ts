/// <reference lib="webworker" />
import { buildToleranceGraph } from './repertoire-tree.util';

/** Geduldete Züge eines großen Repertoires abseits des Hauptthreads lesen — siehe `repertoire-tolerance-loader.ts`. */
addEventListener('message', ({ data }: MessageEvent<string>) => postMessage(buildToleranceGraph(data)));
