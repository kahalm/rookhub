/**
 * Die EINE Stelle, an der RookHub etwas in die Zwischenablage schreibt (Defender-Fehlalarm 03.12.2026).
 *
 * Regeln, damit kein Virenschutz-Verhaltensmuster („ClickFix“: Seite legt heimlich Befehle in die Zwischenablage)
 * auch nur ähnlich aussieht:
 * - nur `navigator.clipboard.writeText` — reiner Text, kein HTML, kein `ClipboardItem`;
 * - kein `document.execCommand('copy')`-Ersatz mit verstecktem Textfeld;
 * - Aufruf SYNCHRON im Klick-Handler: vor `copyText` kein `await`, kein `setTimeout`, kein Netzaufruf. Wo der Link erst
 *   vom Server kommt, bietet {@link offerCopy} (bzw. `SnackbarService.offerCopy`) einen eigenen Kopier-Knopf an, statt
 *   nach der Antwort ungefragt zu schreiben;
 * - einzige Ausnahme vom reinen Text ist {@link copyImage}: ein fertiges PNG, auf ausdrückliches „Bild teilen“;
 * - der Text ist immer ein fertig berechneter String (URL, FEN, PGN …), nie DOM-Inhalt (`textContent`, Auswahl).
 *
 * `true`, wenn geschrieben; `false`, wenn die Zwischenablage fehlt (unsicherer Kontext) oder der Browser ablehnt — der
 * Aufrufer zeigt dann den Text zum Abschreiben/Markieren.
 */
export function copyText(text: string, nav: { clipboard?: Pick<Clipboard, 'writeText'> } | undefined =
  typeof navigator !== 'undefined' ? navigator : undefined): Promise<boolean> {
  const clip = nav?.clipboard;
  if (!text || typeof clip?.writeText !== 'function') return Promise.resolve(false);
  try {
    return clip.writeText(text).then(() => true, () => false);
  } catch {
    return Promise.resolve(false);
  }
}

/**
 * Bild in die Zwischenablage (nur PNG, anderes nehmen die Browser nicht an). Synchron im Klick rufen und das Bild als Versprechen
 * übergeben: so zählt das Antippen noch, auch wenn das Zeichnen dauert. `false` = geht hier nicht, nichts liegt in der Zwischenablage.
 */
export async function copyImage(png: Promise<Blob>, nav: { clipboard?: Pick<Clipboard, 'write'> } = navigator): Promise<boolean> {
  png.catch(() => undefined);   // der Aufrufer meldet es; ohne Zwischenablage hörte sonst niemand zu
  const clip = nav.clipboard;
  if (typeof clip?.write !== 'function' || typeof ClipboardItem === 'undefined') return false;
  try {
    await clip.write([new ClipboardItem({ 'image/png': png })]);
    return true;
  } catch { return false; }
}

/** Ergebnis von {@link shareOrCopy}. */
export type ShareOrCopyResult = 'shared' | 'copied' | 'aborted' | 'failed';

/**
 * Link teilen: am Handy (grobes Zeigegerät UND Web-Share vorhanden) über das Teilen-Blatt des Geräts, sonst direkt
 * {@link copyText}. Abbruch des Blatts → `'aborted'` (nichts weiter); scheitert das Blatt anders, wird kopiert.
 * Am PC ruft das `writeText` synchron im selben Klick auf.
 */
export function shareOrCopy(url: string, data: { title?: string; text?: string } = {},
  nav: Navigator | undefined = typeof navigator !== 'undefined' ? navigator : undefined,
  win: Window | undefined = typeof window !== 'undefined' ? window : undefined): Promise<ShareOrCopyResult> {
  const copy = () => copyText(url, nav).then(ok => (ok ? 'copied' : 'failed') as ShareOrCopyResult);
  let coarse = false;
  try { coarse = !!win?.matchMedia?.('(pointer: coarse)').matches; } catch { coarse = false; }
  if (typeof nav?.share !== 'function' || !coarse) return copy();
  return nav.share({ ...data, url }).then(
    () => 'shared' as ShareOrCopyResult,
    (e: unknown) => ((e as { name?: string } | null)?.name === 'AbortError' ? 'aborted' as ShareOrCopyResult : copy()));
}
