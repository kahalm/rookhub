// Gleichartige Seiten (docs/DESIGN.md 8.1 „Gleichartige Übersichten“): Gruppen von Katalog-Routen, die für dieselbe Art
// Inhalt stehen und deshalb gleich aussehen müssen. Der Design-Check (Skill ui-design-check, Stufe 3b) legt je Gruppe
// die Aufnahmen DERSELBEN Breite/Rolle/Thema nebeneinander und vergleicht die genannten Punkte — unabhängig vom
// Pixel-Diff, denn eine Abweichung zwischen ZWEI Seiten fällt in keinem Vorher/Nachher-Vergleich einer Seite auf
// (30.11.2026: Banner und Karten-Symbole von /courses wichen lange unbemerkt von /repertoires ab).
//
// Felder: `model` (freiwillig) = Vorbild, an dem die übrigen Seiten gemessen werden; `onlyRole` (freiwillig) = Seite gibt
// es nur in dieser Rolle. Neue gleichartige Übersicht → in die passende Gruppe; `node --test similar-pages.test.mjs` prüft, dass jede Id im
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
      'Abschnittsköpfe (.overview-section-head): gleiche Schrift und gleicher Abstand zu den Karten; die Erklärung steht bei beiden im ⓘ neben der Überschrift, nie als Zeile darunter (Abschnittssymbole dürfen abweichen)',
      'Unterzeile der Karte (.overview-card-meta: „1 Datei · Privat“ / „30 Puzzles“): gleiche Größe, Stärke und Farbe, klar leiser als der Titel',
    ],
  },
  {
    // Inhalt und Karten sind verschieden (Liste, Regal, Tabelle) — verglichen wird NUR der Seitenkopf.
    id: 'uebersichten-seitenkopf',
    routes: ['rookhub__courses', 'rookhub__worksheets', 'rookhub__ebooks', 'rookhub__training-videos', 'rookhub__games'],
    model: 'rookhub__courses',
    // Seiten, die es nur in dieser Rolle gibt; in den übrigen Rollen ohne sie vergleichen.
    onlyRole: { 'rookhub__training-videos': 'admin' },
    compare: [
      'Seitenkante: Inhalt beginnt links und endet rechts auf derselben Linie, gleicher Abstand unter der Kopfleiste',
      'Titelhöhe: gleiche Schriftgröße und gleiche Höhenlage des Seitentitels',
      'Symbol vor dem Titel: alle mit oder alle ohne',
      'Erklärsatz und Hilfesymbol: sichtbarer Satz oder ⓘ/? am Titel — gleiche Form und Lage',
      'Lage der Kopfknöpfe und der Suche: gleiche Seite, gleiche Zeile, Hauptknopf an derselben Stelle',
    ],
  },
];
