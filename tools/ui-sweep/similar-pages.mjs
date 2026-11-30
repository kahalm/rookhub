// Gleichartige Seiten (docs/DESIGN.md 8.1 „Gleichartige Übersichten“): Gruppen von Katalog-Routen, die für dieselbe Art
// Inhalt stehen und deshalb gleich aussehen müssen. Der Design-Check (Skill ui-design-check, Stufe 3b) legt je Gruppe
// die Aufnahmen DERSELBEN Breite/Rolle/Thema nebeneinander und vergleicht die genannten Punkte — unabhängig vom
// Pixel-Diff, denn eine Abweichung zwischen ZWEI Seiten fällt in keinem Vorher/Nachher-Vergleich einer Seite auf
// (30.11.2026: Banner und Karten-Symbole von /courses wichen lange unbemerkt von /repertoires ab).
//
// Neue gleichartige Übersicht → in die passende Gruppe; `node --test similar-pages.test.mjs` prüft, dass jede Id im
// Katalog (routes.mjs) steht.

export const SIMILAR_PAGES = [
  {
    id: 'uebersichten-kurse-repertoires',
    routes: ['rookhub__repertoires', 'rookhub__courses'],
    compare: [
      'Aktualisieren-Banner oben (app-reprocess-banner): Fläche, Symbol, Kurzsatz, Knopf bzw. „Update läuft – noch N von M“ — identisch, kein Zusatz in nur einer Seite',
      'Karten-Symbole gleicher Bedeutung: (!) „braucht neuen Import“ (app-stale-badge neben dem Titel), geteilt (group), offline (cloud_download/cloud_done), ⋮ (more_vert) — gleiche Form, Größe, Farbe, Abstand',
      'Aktionsknöpfe der Karte: Lage (unten bündig), Stil (Primär gefüllt/umrandet), Symbolgrößen',
      'Kopfzeile: Titel, ⓘ, Suche, Anlegen/Import-Knöpfe in derselben Anordnung',
    ],
  },
];
