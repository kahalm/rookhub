/// <reference lib="webworker" />
import { GifImage, gifFrame } from './gif-encoder';

/** Farben und Kodierung je Folie abseits des Hauptthreads (am Handy rund eine Sekunde je Bild), siehe `slide-gif.ts`. */
addEventListener('message', ({ data }: MessageEvent<GifImage>) => {
  const frame = gifFrame(data);
  postMessage(frame, [frame.buffer]);
});
