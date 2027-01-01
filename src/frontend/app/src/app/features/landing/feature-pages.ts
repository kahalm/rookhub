/**
 * Öffentliche Detailseiten der stärksten Funktionen (1.097.0) — Texte und Markup an EINER Stelle, wie
 * `landing-content.ts` (Startseite). Adressen: Englisch `/features/<slug>`, Deutsch `/de/features/<slug>` — dasselbe
 * Schema wie die Startseite (`/` Englisch, `/de` Deutsch), englische Slugs in beiden Sprachen, damit die
 * hreflang-Paare nur am Präfix hängen.
 *
 * Zwei Leser: `FeaturePageComponent` (App, `[innerHTML]`) und `scripts/prerender-landing.mjs` (nach `ng build app`:
 * `feature-<slug>.html` / `feature-de-<slug>.html`, nginx `location ~ ^/(de/)?features/…`). Deshalb NUR löschbare
 * TypeScript-Syntax und KEINE Imports (Node lädt die Datei direkt per Type-Stripping) — der Rahmen der vorgerenderten
 * Fassung (`renderStaticFrame`) kommt im Skript aus `landing-content.ts` dazu.
 *
 * Inhalt: nur Funktionen, die es gibt (Hilfe-Texte `help.s.*`, i18n und docs/ als Quelle), keine Nutzernamen, keine
 * Partien von Privatpersonen; die E-Book-Bibliothek (Verlagsbücher) wird hier bewusst NICHT erwähnt. Die Bilder liegen
 * in `public-app/landing/` (Dev-Demo-Daten, ohne persönliche Daten). FAQ zusätzlich als JSON-LD (`FAQPage`) im Kopf der
 * vorgerenderten Seite — ein `application/ld+json`-Block ist kein ausführbares Skript, die CSP bleibt unberührt.
 */

export type FeatureLang = 'de' | 'en';

export type FeatureSlug =
  'woodpecker' | 'worksheets' | 'repertoire-training' | 'game-analysis' | 'endless-puzzles' | 'live-boards';

/** Reihenfolge der Seiten (Sitemap, „Weitere Funktionen“). */
export const FEATURE_SLUGS: readonly FeatureSlug[] = [
  'woodpecker', 'worksheets', 'repertoire-training', 'game-analysis', 'endless-puzzles', 'live-boards',
];

export function isFeatureSlug(slug: string | null | undefined): slug is FeatureSlug {
  return !!slug && (FEATURE_SLUGS as readonly string[]).includes(slug);
}

/** Pfad einer Detailseite je Sprache. */
export function featurePath(lang: FeatureLang, slug: FeatureSlug): string {
  return (lang === 'de' ? '/de' : '') + '/features/' + slug;
}

export interface FeatureImage {
  readonly src: string;
  readonly width: number;
  readonly height: number;
}

/** Bildschirmfotos je Seite (Reihenfolge = Reihenfolge der Texte in `images`). */
export const FEATURE_IMAGES: Readonly<Record<FeatureSlug, readonly FeatureImage[]>> = {
  'woodpecker': [
    { src: '/landing/woodpecker-1.webp', width: 1200, height: 750 },
    { src: '/landing/woodpecker-2.webp', width: 1200, height: 750 },
  ],
  'worksheets': [
    { src: '/landing/worksheets-1.webp', width: 1200, height: 750 },
    { src: '/landing/worksheets-2.webp', width: 1200, height: 750 },
  ],
  'repertoire-training': [
    { src: '/landing/repertoire-training-1.webp', width: 1200, height: 750 },
    { src: '/landing/repertoire-training-2.webp', width: 1200, height: 750 },
    { src: '/landing/repertoire-training-3.webp', width: 1200, height: 750 },
  ],
  'game-analysis': [
    { src: '/landing/game-analysis-1.webp', width: 1200, height: 750 },
    { src: '/landing/game-analysis-2.webp', width: 1200, height: 750 },
  ],
  'endless-puzzles': [
    { src: '/landing/endless-puzzles-1.webp', width: 1200, height: 750 },
    { src: '/landing/endless-puzzles-2.webp', width: 1200, height: 750 },
  ],
  'live-boards': [
    { src: '/landing/live-boards-1.webp', width: 1200, height: 750 },
    { src: '/landing/live-boards-2.webp', width: 1200, height: 750 },
  ],
};

/** Abschlussaktion: offen ausprobieren, Konto anlegen oder (Live-Bretter) zur Turnierseite. */
export type FeatureCta =
  { readonly kind: 'try'; readonly href: string } | { readonly kind: 'register' } | { readonly kind: 'tournament' };

export const FEATURE_CTA: Readonly<Record<FeatureSlug, FeatureCta>> = {
  'woodpecker': { kind: 'register' },
  'worksheets': { kind: 'register' },
  'repertoire-training': { kind: 'register' },
  'game-analysis': { kind: 'register' },
  'endless-puzzles': { kind: 'try', href: '/puzzles/endless' },
  'live-boards': { kind: 'tournament' },
};

/**
 * Weg zur Funktion in der App — der EINE Hauptknopf für Angemeldete (statt „Konto anlegen“ / „Anmelden“). Die
 * Live-Bretter liegen auf der Turnierseite und behalten ihren Knopf dorthin.
 */
export const FEATURE_APP_PATH: Readonly<Record<Exclude<FeatureSlug, 'live-boards'>, string>> = {
  'woodpecker': '/woodpecker',
  'worksheets': '/worksheets',
  'repertoire-training': '/repertoires',
  'game-analysis': '/games',
  'endless-puzzles': '/puzzles/endless',
};

export interface FeatureFaq {
  readonly q: string;
  readonly a: string;
}

export interface FeaturePageTexts {
  /** `<title>` und og:title. */
  readonly pageTitle: string;
  /** meta description / og:description (≤ 160 Zeichen). */
  readonly description: string;
  /** Kurzname (Link „Weitere Funktionen“). */
  readonly name: string;
  readonly heading: string;
  readonly lead: string;
  /** Was es ist (Absätze). */
  readonly intro: readonly string[];
  /** Wie es geht, Schritt für Schritt. */
  readonly steps: readonly string[];
  /** Für wen (Absätze). */
  readonly who: readonly string[];
  readonly faq: readonly FeatureFaq[];
  /** Je Bild in `FEATURE_IMAGES`: Alternativtext (was zu sehen ist). */
  readonly images: readonly string[];
}

export interface FeatureCommonTexts {
  readonly home: string;
  readonly how: string;
  readonly who: string;
  readonly faq: string;
  readonly screenshots: string;
  readonly ctaHeading: string;
  readonly ctaText: Readonly<Record<FeatureCta['kind'], string>>;
  readonly tryLabel: string;
  readonly register: string;
  readonly login: string;
  readonly tournament: string;
  /** Hauptknopf für Angemeldete je Funktion (`FEATURE_APP_PATH`). */
  readonly open: Readonly<Record<keyof typeof FEATURE_APP_PATH, string>>;
  readonly more: string;
  readonly otherLang: string;
}

export const FEATURE_COMMON: Readonly<Record<FeatureLang, FeatureCommonTexts>> = {
  en: {
    home: 'RookHub home',
    how: 'How it works',
    who: 'Who it is for',
    faq: 'Frequently asked questions',
    screenshots: 'Screenshots',
    ctaHeading: 'Get started',
    ctaText: {
      try: 'No sign-up needed – open it and start. With a free account your results are saved.',
      register: 'This part of RookHub needs a free account.',
      tournament: 'The tournament site is public; an account is only needed for subscriptions and players you follow.',
    },
    tryLabel: 'Try without an account',
    register: 'Create account',
    login: 'Log in',
    tournament: 'Open the tournament site',
    open: {
      'woodpecker': 'Open Woodpecker training',
      'worksheets': 'Open worksheets',
      'repertoire-training': 'Open repertoires',
      'game-analysis': 'Open my games',
      'endless-puzzles': 'Open endless mode',
    },
    more: 'More features',
    otherLang: 'Deutsche Fassung',
  },
  de: {
    home: 'RookHub-Startseite',
    how: 'So funktioniert es',
    who: 'Für wen ist das?',
    faq: 'Häufige Fragen',
    screenshots: 'Bildschirmfotos',
    ctaHeading: 'Loslegen',
    ctaText: {
      try: 'Ohne Anmeldung – öffnen und loslegen. Mit einem kostenlosen Konto werden deine Ergebnisse gespeichert.',
      register: 'Dieser Teil von RookHub braucht ein kostenloses Konto.',
      tournament: 'Die Turnierseite ist öffentlich; ein Konto brauchst du nur für Abos und verfolgte Spieler.',
    },
    tryLabel: 'Ohne Konto ausprobieren',
    register: 'Konto anlegen',
    login: 'Anmelden',
    tournament: 'Zur Turnierseite',
    open: {
      'woodpecker': 'Woodpecker-Training öffnen',
      'worksheets': 'Aufgabenblätter öffnen',
      'repertoire-training': 'Repertoires öffnen',
      'game-analysis': 'Meine Partien öffnen',
      'endless-puzzles': 'Endlos-Modus öffnen',
    },
    more: 'Weitere Funktionen',
    otherLang: 'English version',
  },
};

export const FEATURE_PAGES: Readonly<Record<FeatureLang, Readonly<Record<FeatureSlug, FeaturePageTexts>>>> = {
  en: {
    'woodpecker': {
      pageTitle: 'Woodpecker Method tactics training – RookHub',
      description: 'Train tactics with the Woodpecker Method: the same puzzles in fixed cycles, each in half the time. '
        + 'RookHub keeps the set, deadlines and statistics.',
      name: 'Woodpecker training',
      heading: 'Woodpecker training',
      lead: 'Solve the same tactics puzzles again and again, each time in half the time – following the rules of the '
        + 'Woodpecker Method, while RookHub keeps track of cycles, deadlines and progress.',
      intro: [
        'The Woodpecker Method by Axel Smith and Hans Tikkanen trains pattern recognition through repetition. Instead '
          + 'of seeing a new puzzle every time, you go through one fixed set several times until the solutions come '
          + 'almost by themselves. RookHub applies the rules as the book describes them, so you need no spreadsheet, '
          + 'calendar or notebook to follow them.',
        'A training is based on one or more courses with puzzles – your own courses or courses a coach or friend has '
          + 'shared with you. In the first cycle you decide how big your set becomes; after that, RookHub sets the pace.',
      ],
      steps: [
        'Pick one or more courses and start a new training. Cycle 1 goes through the courses in the order you ticked '
          + 'them. If you started earlier, move the start of cycle 1 back – what you solved in these courses since '
          + 'then counts.',
        'Cycle 1 lasts four weeks: solve as many puzzles as you can in course order. Everything you solve becomes your '
          + 'set. You can also close the set early.',
        'After at least one day off, each further cycle brings the same set in random order and half the time: 14, 7, '
          + '4, 2, 1 and 1 days.',
        'Only your first attempt per puzzle counts in a cycle. Hints are allowed, but they are counted separately.',
        'The overview shows a daily target, how many puzzles are left, your average time per puzzle and whether you '
          + 'are on schedule. A table compares your time and success rate on the same puzzles across cycles.',
        'You are done once you solve the whole set within one day, or after the seventh cycle. Old trainings go to '
          + 'the archive and stay readable.',
      ],
      who: [
        'Players who want to sharpen their tactical vision in a structured way and can set aside regular, focused time '
          + 'over several weeks. It also suits coaches who share a course with a group so that everyone trains the same '
          + 'set.',
        'If you prefer short sessions without a plan, the regular puzzles or endless mode are the better choice.',
      ],
      faq: [
        { q: 'Do I need an account?',
          a: 'Yes. The training, its cycles and your attempts are stored in your account, so you can continue on any '
            + 'device.' },
        { q: 'Which puzzles can I use?',
          a: 'Any course with puzzles that you can open in RookHub: your own courses and courses shared with you. You '
            + 'can combine several courses in one training.' },
        { q: 'What happens if I miss a deadline?',
          a: 'The cycle is marked “Deadline passed”, and the schedule shows how far you are behind. The book’s idea is '
            + 'to keep the pace, so it pays to plan the cycles in advance.' },
        { q: 'Can I run two trainings at the same time?',
          a: 'There is one active training at a time. Starting a new one archives the current one; you can restore it '
            + 'from the archive later.' },
      ],
      images: [
        'Statistics of a Woodpecker cycle: time, success rate, hints and puzzles per day.',
        'Solving a puzzle in cycle 1, with the size of the set, the days left and today’s count.',
      ],
    },
    'worksheets': {
      pageTitle: 'Printable chess worksheets from courses and puzzles – RookHub',
      description: 'Collect chess positions from courses and puzzles, arrange them and print worksheets with 1 to 16 '
        + 'diagrams per page – or share them by link and QR code.',
      name: 'Worksheets',
      heading: 'Worksheets',
      lead: 'Turn positions from courses and puzzles into printable worksheets for training at the board, in class or '
        + 'at the club.',
      intro: [
        'A worksheet is a named, ordered collection of chess positions. You print it with several diagrams per page '
          + 'and room for the solution, or save it as a PDF from the print dialog. The solutions are never on the '
          + 'paper. Positions are written out when you send them, so a finished sheet stays the same even if the '
          + 'course changes later.',
        'Worksheets are made for coaches preparing a lesson, for teachers in school chess and for players who like to '
          + 'solve on paper, away from the screen.',
      ],
      steps: [
        'Choose “Send to worksheet” in a course, on a chapter, for marked lines, for a single position or after a '
          + 'solved puzzle. Everything lands on your clipboard first.',
        'On the clipboard you remove positions, drag them into order, flip a board or add a position by pasting a FEN. '
          + 'Each task can get its own heading and accompanying text.',
        'Save the clipboard under a name. The positions move to the new sheet, and the clipboard is free for the next '
          + 'one. Themes – suggested from the tasks or your own words – help you find the sheet later.',
        'Choose the density: 1, 2, 4, 6, 8, 9, 12 or 16 diagrams per page. The board can be printed in black and '
          + 'white – hatched or with light grey squares – to save ink, or in one of the colour themes.',
        'Courses can contain info lines: explanations that are not quizzed. They are not printed unless you switch '
          + 'them on one by one.',
        'Print the sheet or save it as a PDF. Every page has a name line and, if the sheet is shared, a QR code in the '
          + 'footer.',
      ],
      who: [
        'Coaches and club trainers who hand out exercises, teachers in school chess and players who want to solve '
          + 'without a screen. Shared sheets also work as homework: whoever scans the QR code can play the tasks on a '
          + 'board in the browser and sees how many they solved at the first attempt.',
      ],
      faq: [
        { q: 'Can students solve a sheet without an account?',
          a: 'Yes. A shared sheet gets a link and a QR code. Whoever opens it can play the tasks on the board without '
            + 'logging in. Keep in mind that the solutions are behind the link as well.' },
        { q: 'How do I stop sharing?',
          a: 'Switch sharing off. The link stops working at once; sharing again creates a new link, so printed QR '
            + 'codes of the old one lead nowhere.' },
        { q: 'Are the solutions printed?',
          a: 'No. The printout contains the diagrams, your headings and texts, and space for the answer. Solutions are '
            + 'only in RookHub and behind the shared link.' },
        { q: 'Can I add my own positions?',
          a: 'Yes, paste a FEN. A position without a stored solution becomes a free board on the shared page, where '
            + 'moves are not checked – useful for calculation exercises.' },
      ],
      images: [
        'Editing a worksheet: diagrams per page, board theme, sharing, and a heading and text per task.',
        'Print preview with six hatched black-and-white diagrams per page and a name line.',
      ],
    },
    'repertoire-training': {
      pageTitle: 'Opening repertoire trainer with spaced repetition and RepCheck – RookHub',
      description: 'Upload your openings as PGN, learn and review the lines with spaced repetition, find holes with the '
        + 'opening explorer and check your online games with RepCheck.',
      name: 'Repertoire training',
      heading: 'Repertoire training',
      lead: 'Upload your openings as PGN, learn the lines, review them at the right time – and see in your online games '
        + 'where you left your preparation.',
      intro: [
        'A repertoire in RookHub is a collection of PGN files for openings, middlegames or endgames. RookHub reads the '
          + 'lines and variations and builds a move tree from them. The trainer asks for your moves and plays the '
          + 'opponent’s moves itself.',
        'With the free browser extension RepCheck, your repertoire also comes along to chess.com and lichess.org: on '
          + 'their analysis pages RepCheck shows the move at which your game left your repertoire.',
      ],
      steps: [
        'Create a repertoire and add PGN files by drag and drop (up to 10 MB per file).',
        'In “Learn” mode the trainer first shows you each new move, then you play it yourself. Learned lines move into '
          + 'your practice pool.',
        'In “Review” mode the due lines come back with spaced repetition: a correct line returns later, a mistake '
          + 'brings it back soon. If your move is not in the repertoire, the engine tells you how much worse it is.',
        'Choose the order of the lines: least trained first, random, repertoire order, or the lines you reach most '
          + 'often in real games. A hint shows the piece, then the arrow, then the move; lines can be skipped or '
          + 'paused.',
        'The hole finder walks through your repertoire and asks an opening explorer what opponents play in each '
          + 'position. Frequent moves you have no answer to are listed as holes.',
        'Install RepCheck in Chrome or Firefox and connect it to RookHub with one click. On chess.com and Lichess it '
          + 'marks where your game left the repertoire and can save the game to RookHub for analysis.',
      ],
      who: [
        'Club and tournament players who have their openings in PGN form – from their own analysis, a course or a '
          + 'database – and want to actually remember them. Training also works offline from a downloaded copy; the '
          + 'results are synchronised once you are back online.',
      ],
      faq: [
        { q: 'Does RepCheck upload my repertoire anywhere?',
          a: 'No. The repertoire stays on the RookHub server. The extension only sends the move list of the current '
            + 'game and gets the deviation back.' },
        { q: 'Which browsers does RepCheck support?',
          a: 'RepCheck is available in the Chrome Web Store and as a signed Firefox add-on. Its source code is public '
            + 'on GitHub.' },
        { q: 'Can I share a repertoire?',
          a: 'Yes, with your friends on RookHub. Everyone keeps their own training progress, and you can withdraw the '
            + 'share at any time.' },
        { q: 'What does the hole finder need?',
          a: 'A source for the move statistics: master games or Lichess games, filtered by rating and speed. You set '
            + 'the threshold from which a missing reply counts as a hole.' },
      ],
      images: [
        'The repertoire trainer asks for White’s next move in a Sicilian line.',
        'A demo repertoire with its chapters and lines, ready for review or learning.',
        'The hole finder lists frequent opponent moves the repertoire has no answer to.',
      ],
    },
    'game-analysis': {
      pageTitle: 'Chess game analysis with explanations of your mistakes – RookHub',
      description: 'Analyse your chess games in the background: evaluation graph, accuracy, move classes and short '
        + 'explanations of your mistakes – then replay them.',
      name: 'Game analysis',
      heading: 'Game analysis with explanations',
      lead: 'Bring your games to RookHub, let the engine work through them in the background and read in plain words '
        + 'why a move was a mistake.',
      intro: [
        'Engines give you numbers. After a game you want to know where it went wrong and why. RookHub’s game analysis '
          + 'combines both: the engine evaluates every position, and for the important mistakes a language model '
          + 'writes one or two sentences about the better move and what your move allowed. The model receives the '
          + 'engine’s lines and puts them into words – it does not calculate by itself.',
        'Afterwards you can replay your own mistakes as exercises, so the analysis turns into training.',
      ],
      steps: [
        'Add a game: upload a PGN, save it from chess.com or Lichess with the RepCheck extension, or take a photo of '
          + 'your scoresheet and let RookHub read it. Every move is checked on the board; you correct uncertain moves '
          + 'yourself.',
        'Click “Analyse game”. The analysis runs in the background on the server, so you can close the page. The '
          + 'evaluation graph fills in as the positions are done.',
        'Below the board you see the evaluation graph, the accuracy of both sides and a class for every move, from '
          + '“Best” and “Excellent” to “Inaccuracy”, “Mistake” and “Blunder”. Moves from your repertoire or established '
          + 'opening theory are marked as book moves.',
        'With “Explain my mistakes” the explanations are written in your interface language and appear under the badge '
          + 'of the move. If a master annotated the same position, the explanation can draw on that comment and names '
          + 'the source.',
        '“Replay your mistakes” turns every mistake into an exercise: find a better move than the one you played. You '
          + 'can also collect the open mistakes of many games and work through them on one board.',
      ],
      who: [
        'Players who want to learn from their own games, online or over the board, without going through engine lines '
          + 'move by move. It helps most with games you played yourself and still remember: the explanation names the '
          + 'idea you missed, the replay makes you find it.',
      ],
      faq: [
        { q: 'Which engine is used?',
          a: 'Stockfish. The background analysis runs on the server; on the analysis board Stockfish also runs directly '
            + 'in your browser, even offline.' },
        { q: 'How are the explanations written?',
          a: 'A language model gets the position, the engine’s best line and the evaluation before and after your move, '
            + 'and explains the difference. If the game was already lost before the move, no explanation is written.' },
        { q: 'Where does the scoresheet photo go?',
          a: 'To read the moves, the photo is sent to an AI model (Claude by Anthropic, USA). RookHub then checks every '
            + 'move on the board. The number of scans per day is limited.' },
        { q: 'Can I share an analysed game?',
          a: 'Yes, by link, or download it as PGN. You can withdraw a shared link at any time.' },
      ],
      images: [
        'The analysis board with three engine lines and arrows for the best moves (Morphy’s Opera Game, 1858).',
        'The same game with the evaluation next to every move in the move list.',
      ],
    },
    'endless-puzzles': {
      pageTitle: 'Endless chess puzzles – timed, with bonus time or Bronstein delay – RookHub',
      description: 'Solve an endless series of ever harder chess puzzles with three lives, against the clock with bonus '
        + 'time or Bronstein delay – and share your settings by link.',
      name: 'Endless puzzles',
      heading: 'Endless puzzles',
      lead: 'An endless series of tactics puzzles that keeps getting harder – how far can you go? No account needed.',
      intro: [
        'Endless mode gives you one puzzle after another, starting at a rating you choose. You have three lives: three '
          + 'mistakes and the run is over. Your high score and finished runs are saved, so you can see whether you get '
          + 'further over time.',
        'A wrong move does not simply end the puzzle: Stockfish takes over the other side and you play on. If you '
          + 'checkmate Stockfish, that counts as an alternative solution; if Stockfish mates you or you give up, you '
          + 'lose a life.',
      ],
      steps: [
        'Set the start rating and, if you like, themes such as fork or pin – or pick a quick preset like “Mate in 1” '
          + 'or “Endgames”. The computer search depth sets how strongly it plays after a wrong move.',
        'Start the run and play the solution on the board. In the classic mode the rating rises quickly at first, then '
          + 'more slowly between two thresholds that RookHub derives from your previous runs; you can adjust them.',
        'Switch on “Timed” to play against the clock: 3 or 5 minutes or a custom time from 1 to 30 minutes. Each '
          + 'puzzle is 40 points harder than the previous one. The run ends after three mistakes or when time is up.',
        'Choose a time bonus per solved puzzle: off, +2, +5, +10 seconds or your own value. As a fixed bonus the '
          + 'seconds are added after every solved puzzle; as a Bronstein delay you get back the time you spent on the '
          + 'puzzle, at most the chosen number of seconds.',
        'With “Share run” you create a link that opens endless mode with exactly your settings – start rating, '
          + 'themes, time and bonus. Whoever opens it starts with one click.',
        'After the run, the review lists every puzzle. Replay your mistakes in one go or open a puzzle on the '
          + 'analysis board.',
      ],
      who: [
        'Anyone who likes tactics under pressure: as a warm-up before a game, as a challenge between friends or club '
          + 'mates with identical settings, or to practise calculating when time is short. Without an account your '
          + 'progress stays on your device; with an account it is saved and synchronised.',
      ],
      faq: [
        { q: 'Do I need an account?',
          a: 'No. Endless mode works without an account. With an account your runs, high score and history are saved.' },
        { q: 'What is the difference between a fixed bonus and a Bronstein delay?',
          a: 'A fixed bonus adds the full number of seconds for every solved puzzle, so your clock can grow. A Bronstein '
            + 'delay only gives back the time you actually spent, at most the set number of seconds – the clock never '
            + 'goes above where it stood before the puzzle. A failed puzzle gives nothing back in either case.' },
        { q: 'Are runs with different settings compared?',
          a: 'No. Timed bests are kept separately for each time and bonus, for example “3 min + 5 s”, and runs with a '
            + 'fixed bonus are never compared with Bronstein runs.' },
        { q: 'Does it work offline?',
          a: 'The classic mode does, once you have opened it online so that puzzles could be stored. A timed run needs a '
            + 'connection to load its chain.' },
      ],
      images: [
        'Endless mode settings: timed run of 3 minutes with a Bronstein delay of 5 seconds.',
        'A timed endless run with clock, rating level, three lives and the computer search depth.',
      ],
    },
    'live-boards': {
      pageTitle: 'Live chess boards with engine bar on the tournament site – RookHub',
      description: 'Follow broadcast chess games live on the RookHub tournament site: boards per round or team, clocks, '
        + 'engine bar, boards from other broadcasts and shared views.',
      name: 'Live boards',
      heading: 'Live boards on the tournament site',
      lead: 'Watch the games of a tournament live – all boards of a round or of one team on one page, with clocks and '
        + 'an engine bar.',
      intro: [
        'The RookHub tournament site is a separate, public site with a tournament calendar, tournament data from '
          + 'chess-results.com and subscriptions to your tournaments. When a tournament is broadcast on Lichess, the '
          + 'tournament site shows its games live; events broadcast on chess.com can be linked as well.',
        'RookHub matches the broadcast with the pairings from chess-results.com. In a team competition you see each '
          + 'match with its boards, and a click on a team shows only its boards.',
      ],
      steps: [
        'Open a tournament on the tournament site. RookHub looks for a matching Lichess broadcast by itself; logged-in '
          + 'users can also link a broadcast by hand.',
        'Choose the round and, in team events, a team or a player. Every board shows names, ratings, clocks, the last '
          + 'move and the result.',
        'Switch the engine bar and the best-move arrow on or off – each viewer decides for themselves. The evaluation '
          + 'comes from the broadcast, the Lichess cloud evaluation or RookHub’s own engines.',
        'Add more boards, even from another broadcast – for example your club’s match next to a world championship '
          + 'game.',
        'Share your selection as a short link. Whoever opens it follows your board selection, and when you add boards, '
          + 'their view updates too.',
        'Open a board in full screen or on the analysis board, including the clock times. From full screen you can '
          + 'also start an analysis room to look at the position together.',
      ],
      who: [
        'Club members following their team, parents watching their children’s games, and everyone who wants to see '
          + 'several games of a round at once. Logged in, you also see live games of players you follow – yourself, '
          + 'your friends or players you have added.',
      ],
      faq: [
        { q: 'Do I need an account?',
          a: 'No, watching is open to everyone. An account is only needed to link a broadcast by hand or to see the '
            + 'live games of players you follow.' },
        { q: 'How does RookHub find the broadcast?',
          a: 'It compares the tournament from chess-results.com with the Lichess broadcasts and assigns the rounds by '
            + 'their number or order. If a link turns out to be wrong, it can be removed, and the search starts again.' },
        { q: 'Which broadcasts are supported?',
          a: 'Lichess broadcasts and events broadcast on chess.com. Only games the organiser transmits can be shown.' },
        { q: 'Why does a board show no evaluation yet?',
          a: 'When the broadcast sends no evaluation, the Lichess cloud evaluation or RookHub’s engines step in. For a '
            + 'new position this can take a moment.' },
        { q: 'Can I watch on my phone?',
          a: 'Yes. The boards are arranged in a grid that adapts to the screen, and every board can be shown full '
            + 'screen.' },
      ],
      images: [
        'Live boards of a finished round with clocks, results and engine bars.',
        'One game in full screen with the move list and the time spent on each move.',
      ],
    },
  },
  de: {
    'woodpecker': {
      pageTitle: 'Woodpecker-Methode: Taktiktraining in Zyklen – RookHub',
      description: 'Taktik nach der Woodpecker-Methode: dieselben Aufgaben in festen Zyklen, jedes Mal in halber Zeit. '
        + 'RookHub führt Satz, Fristen und Statistik.',
      name: 'Woodpecker-Training',
      heading: 'Woodpecker-Training',
      lead: 'Löse dieselben Taktikaufgaben immer wieder, jedes Mal in der halben Zeit – nach den Regeln der '
        + 'Woodpecker-Methode, und RookHub behält Zyklen, Fristen und Fortschritt im Blick.',
      intro: [
        'Die Woodpecker-Methode von Axel Smith und Hans Tikkanen schult die Mustererkennung durch Wiederholung. Statt '
          + 'ständig neue Aufgaben zu sehen, gehst du einen festen Satz mehrmals durch, bis die Lösungen fast von '
          + 'selbst kommen. RookHub setzt die Regeln so um, wie sie im Buch stehen – du brauchst weder Tabelle noch '
          + 'Kalender oder Notizbuch, um ihnen zu folgen.',
        'Ein Training beruht auf einem oder mehreren Kursen mit Aufgaben – deinen eigenen oder solchen, die dir ein '
          + 'Trainer oder Freund freigegeben hat. Im ersten Zyklus bestimmst du, wie groß dein Satz wird; danach gibt '
          + 'RookHub das Tempo vor.',
      ],
      steps: [
        'Wähle einen oder mehrere Kurse und starte ein neues Training. Zyklus 1 geht die Kurse in der Reihenfolge '
          + 'durch, in der du sie angehakt hast. Hast du schon früher begonnen, leg den Start von Zyklus 1 zurück – '
          + 'was du seitdem in diesen Kursen gelöst hast, zählt mit.',
        'Zyklus 1 dauert vier Wochen: Löse in Kursreihenfolge so viele Aufgaben wie möglich. Alles Gelöste wird dein '
          + 'Satz. Du kannst den Satz auch vorzeitig schließen.',
        'Nach mindestens einem Tag Pause bringt jeder weitere Zyklus denselben Satz in zufälliger Reihenfolge und in der '
          + 'halben Zeit: 14, 7, 4, 2, 1 und 1 Tag.',
        'In jedem Zyklus zählt nur dein erster Versuch je Aufgabe. Tipps sind erlaubt, werden aber eigens gezählt.',
        'Die Übersicht zeigt ein Tagesziel, wie viele Aufgaben noch offen sind, deine durchschnittliche Zeit je Aufgabe '
          + 'und ob du im Plan liegst. Eine Tabelle vergleicht Zeit und Trefferquote auf denselben Aufgaben über die '
          + 'Zyklen.',
        'Fertig bist du, wenn du den ganzen Satz an einem Tag löst, oder nach dem siebten Zyklus. Alte Trainings '
          + 'wandern ins Archiv und bleiben lesbar.',
      ],
      who: [
        'Für Spielerinnen und Spieler, die ihren Blick für Taktik planvoll schärfen wollen und über einige Wochen '
          + 'regelmäßig konzentrierte Zeit einplanen können. Es passt auch für Trainer, die einer Gruppe einen Kurs '
          + 'freigeben, damit alle denselben Satz trainieren.',
        'Wer lieber kurz und ohne Plan übt, ist mit den normalen Puzzles oder dem Endlos-Modus besser bedient.',
      ],
      faq: [
        { q: 'Brauche ich ein Konto?',
          a: 'Ja. Training, Zyklen und deine Versuche werden in deinem Konto gespeichert, so kannst du auf jedem Gerät '
            + 'weitermachen.' },
        { q: 'Welche Aufgaben kann ich verwenden?',
          a: 'Jeden Kurs mit Aufgaben, den du in RookHub öffnen kannst: deine eigenen Kurse und Kurse, die dir '
            + 'freigegeben wurden. Mehrere Kurse lassen sich in einem Training kombinieren.' },
        { q: 'Was passiert, wenn ich eine Frist verpasse?',
          a: 'Der Zyklus wird mit „Frist abgelaufen“ markiert, und der Zeitplan zeigt, wie weit du zurückliegst. Die '
            + 'Idee des Buchs ist, das Tempo zu halten – es lohnt sich, die Zyklen vorab einzuplanen.' },
        { q: 'Kann ich zwei Trainings gleichzeitig führen?',
          a: 'Es gibt immer ein aktives Training. Ein neues archiviert das bisherige; aus dem Archiv kannst du es '
            + 'später wiederherstellen.' },
      ],
      images: [
        'Statistik eines Woodpecker-Zyklus: Zeit, Trefferquote, Tipps und Aufgaben je Tag.',
        'Eine Aufgabe in Zyklus 1 lösen, mit Größe des Satzes, verbleibenden Tagen und heutiger Zahl.',
      ],
    },
    'worksheets': {
      pageTitle: 'Aufgabenblätter zum Ausdrucken aus Kursen und Puzzles – RookHub',
      description: 'Sammle Schachstellungen aus Kursen und Puzzles, ordne sie und drucke Aufgabenblätter mit 1 bis 16 '
        + 'Diagrammen je Seite – oder teile sie per Link und QR-Code.',
      name: 'Aufgabenblätter',
      heading: 'Aufgabenblätter',
      lead: 'Mach aus Stellungen von Kursen und Puzzles Aufgabenblätter zum Ausdrucken – für das Training am Brett, im '
        + 'Unterricht oder im Verein.',
      intro: [
        'Ein Aufgabenblatt ist eine benannte, geordnete Sammlung von Schachstellungen. Du druckst es mit mehreren '
          + 'Diagrammen je Seite und Platz für die Lösung oder speicherst es im Druckdialog als PDF. Die Lösungen stehen '
          + 'nie auf dem Papier. Die Stellungen werden beim Senden ausgeschrieben – ein fertiges Blatt bleibt also '
          + 'gleich, auch wenn sich der Kurs später ändert.',
        'Gedacht sind Aufgabenblätter für Trainer, die eine Stunde vorbereiten, für Lehrkräfte im Schulschach und für '
          + 'alle, die lieber auf Papier als am Bildschirm lösen.',
      ],
      steps: [
        'Wähle „An Aufgabenblatt senden“ in einem Kurs, bei einem Kapitel, für markierte Linien, für eine einzelne '
          + 'Stellung oder nach einem gelösten Puzzle. Alles landet zuerst in deiner Zwischenablage.',
        'In der Zwischenablage nimmst du Stellungen heraus, ordnest sie per Ziehen, drehst ein Brett oder fügst eine '
          + 'Stellung als FEN hinzu. Jede Aufgabe kann eine eigene Überschrift und einen Begleittext bekommen.',
        'Sichere die Zwischenablage unter einem Namen. Die Stellungen wandern auf das neue Blatt, und die Ablage ist '
          + 'frei für das nächste. Themen – aus den Aufgaben vorgeschlagen oder eigene Wörter – helfen beim '
          + 'Wiederfinden.',
        'Wähle die Dichte: 1, 2, 4, 6, 8, 9, 12 oder 16 Diagramme je Seite. Das Brett lässt sich tintensparend '
          + 'schwarzweiß drucken – schraffiert oder mit hellgrauen Feldern – oder in einem der Farbthemen.',
        'Kurse können Info-Linien enthalten: Erklärungen, die nicht abgefragt werden. Sie werden nicht gedruckt, außer '
          + 'du schaltest sie einzeln ein.',
        'Drucke das Blatt oder speichere es als PDF. Jede Seite hat eine Namenszeile und, wenn das Blatt geteilt ist, '
          + 'einen QR-Code in der Fußzeile.',
      ],
      who: [
        'Für Trainer und Vereinsübungsleiter, die Aufgaben austeilen, für Lehrkräfte im Schulschach und für alle, die '
          + 'ohne Bildschirm lösen wollen. Geteilte Blätter taugen auch als Hausübung: Wer den QR-Code scannt, spielt '
          + 'die Aufgaben im Browser am Brett durch und sieht, wie viele beim ersten Versuch gelöst waren.',
      ],
      faq: [
        { q: 'Können Schüler ein Blatt ohne Konto lösen?',
          a: 'Ja. Ein geteiltes Blatt bekommt einen Link und einen QR-Code. Wer ihn öffnet, spielt die Aufgaben ohne '
            + 'Anmeldung am Brett durch. Bedenke: Hinter dem Link stehen auch die Lösungen.' },
        { q: 'Wie beende ich das Teilen?',
          a: 'Schalte das Teilen ab. Der Link funktioniert sofort nicht mehr; erneutes Teilen erzeugt einen neuen Link, '
            + 'gedruckte QR-Codes des alten führen dann ins Leere.' },
        { q: 'Werden die Lösungen mitgedruckt?',
          a: 'Nein. Der Ausdruck enthält die Diagramme, deine Überschriften und Texte und Platz für die Antwort. Die '
            + 'Lösungen gibt es nur in RookHub und hinter dem geteilten Link.' },
        { q: 'Kann ich eigene Stellungen hinzufügen?',
          a: 'Ja, als FEN. Eine Stellung ohne gespeicherte Lösung wird auf der geteilten Seite zum freien Rechenbrett, '
            + 'auf dem nichts bewertet wird – praktisch für Rechenübungen.' },
      ],
      images: [
        'Ein Aufgabenblatt bearbeiten: Diagramme je Seite, Brett-Design, Teilen sowie Überschrift und Text je Aufgabe.',
        'Druckvorschau mit sechs schraffierten Schwarzweiß-Diagrammen je Seite und Namenszeile.',
      ],
    },
    'repertoire-training': {
      pageTitle: 'Eröffnungsrepertoire trainieren mit Wiederholung und RepCheck – RookHub',
      description: 'Eröffnungen als PGN hochladen, Linien lernen und in Abständen wiederholen, Lücken mit dem Explorer '
        + 'finden und Online-Partien mit RepCheck prüfen.',
      name: 'Repertoire-Training',
      heading: 'Repertoire-Training',
      lead: 'Lade deine Eröffnungen als PGN hoch, lerne die Linien, wiederhole sie zur rechten Zeit – und sieh in deinen '
        + 'Online-Partien, wo du die Vorbereitung verlassen hast.',
      intro: [
        'Ein Repertoire ist in RookHub eine Sammlung von PGN-Dateien für Eröffnung, Mittelspiel oder Endspiel. RookHub '
          + 'liest Linien und Varianten und baut daraus einen Zugbaum. Der Trainer fragt deine Züge ab und spielt die '
          + 'Züge des Gegners selbst.',
        'Mit der kostenlosen Browser-Erweiterung RepCheck kommt dein Repertoire auch auf chess.com und lichess.org mit: '
          + 'Auf deren Analyseseiten zeigt RepCheck den Zug, mit dem deine Partie das Repertoire verlassen hat.',
      ],
      steps: [
        'Lege ein Repertoire an und füge PGN-Dateien per Ziehen und Ablegen hinzu (bis 10 MB je Datei).',
        'Im Modus „Lernen“ zeigt dir der Trainer jeden neuen Zug zuerst, dann spielst du ihn selbst. Gelernte Linien '
          + 'kommen in deinen Übungspool.',
        'Im Modus „Abfragen“ kommen die fälligen Linien in wachsenden Abständen wieder: Eine richtige Linie kehrt '
          + 'später zurück, ein Fehler holt sie bald wieder. Steht dein Zug nicht im Repertoire, sagt dir die Engine, '
          + 'um wie viel er schlechter ist.',
        'Wähle die Reihenfolge der Linien: am wenigsten trainierte zuerst, zufällig, wie im Repertoire oder die Linien, '
          + 'die du in echten Partien am häufigsten erreichst. Ein Tipp zeigt erst die Figur, dann den Pfeil, dann den '
          + 'Zug; Linien lassen sich überspringen oder pausieren.',
        'Der Lochfinder geht dein Repertoire durch und fragt einen Eröffnungs-Explorer, was Gegner in jeder Stellung '
          + 'spielen. Häufige Züge, auf die du keine Antwort hast, stehen als Lücken in einer Liste.',
        'Installiere RepCheck in Chrome oder Firefox und verbinde es mit einem Klick mit RookHub. Auf chess.com und '
          + 'Lichess markiert es, wo deine Partie das Repertoire verlassen hat, und speichert die Partie auf Wunsch zur '
          + 'Analyse in RookHub.',
      ],
      who: [
        'Für Vereins- und Turnierspieler, die ihre Eröffnungen als PGN haben – aus eigener Analyse, einem Kurs oder '
          + 'einer Datenbank – und sie auch wirklich behalten wollen. Das Training geht auch offline mit einer '
          + 'heruntergeladenen Kopie; die Ergebnisse werden abgeglichen, sobald du wieder online bist.',
      ],
      faq: [
        { q: 'Lädt RepCheck mein Repertoire irgendwohin hoch?',
          a: 'Nein. Das Repertoire bleibt auf dem RookHub-Server. Die Erweiterung schickt nur die Zugliste der aktuellen '
            + 'Partie und bekommt die Abweichung zurück.' },
        { q: 'Welche Browser unterstützt RepCheck?',
          a: 'RepCheck gibt es im Chrome Web Store und als signiertes Firefox-Add-on. Der Quelltext ist öffentlich auf '
            + 'GitHub.' },
        { q: 'Kann ich ein Repertoire teilen?',
          a: 'Ja, mit deinen Freunden auf RookHub. Jede Person behält ihren eigenen Trainingsstand, und du kannst die '
            + 'Freigabe jederzeit zurücknehmen.' },
        { q: 'Was braucht der Lochfinder?',
          a: 'Eine Quelle für die Zugstatistik: Meisterpartien oder Lichess-Partien, gefiltert nach Wertung und Tempo. '
            + 'Du legst fest, ab welchem Anteil eine fehlende Antwort als Lücke zählt.' },
      ],
      images: [
        'Der Repertoire-Trainer fragt den nächsten Zug von Weiß in einer Sizilianisch-Linie ab.',
        'Ein Demo-Repertoire mit Kapiteln und Linien, bereit zum Abfragen oder Lernen.',
        'Der Lochfinder listet häufige Gegnerzüge, auf die das Repertoire keine Antwort hat.',
      ],
    },
    'game-analysis': {
      pageTitle: 'Partieanalyse mit Erklärungen deiner Fehler – RookHub',
      description: 'Schachpartien im Hintergrund auswerten: Bewertungskurve, Genauigkeit, Zugklassen und kurze '
        + 'Erklärungen deiner Fehler – danach die Fehler nachspielen.',
      name: 'Partieanalyse',
      heading: 'Partieanalyse mit Erklärungen',
      lead: 'Bring deine Partien nach RookHub, lass die Engine sie im Hintergrund durchrechnen und lies in klaren Worten, '
        + 'warum ein Zug ein Fehler war.',
      intro: [
        'Engines liefern Zahlen. Nach einer Partie willst du aber wissen, wo es schiefging und warum. Die Partieanalyse '
          + 'von RookHub verbindet beides: Die Engine bewertet jede Stellung, und zu den wichtigen Fehlern schreibt ein '
          + 'Sprachmodell ein, zwei Sätze über den besseren Zug und darüber, was dein Zug zugelassen hat. Das Modell '
          + 'bekommt die Linien der Engine und fasst sie in Worte – selbst rechnet es nicht.',
        'Danach spielst du deine eigenen Fehler als Aufgaben nach – so wird aus der Analyse Training.',
      ],
      steps: [
        'Füge eine Partie hinzu: Lade ein PGN hoch, speichere sie mit der Erweiterung RepCheck von chess.com oder '
          + 'Lichess, oder fotografiere dein Partieformular und lass RookHub es lesen. Jeder Zug wird am Brett geprüft; '
          + 'unsichere Züge korrigierst du selbst.',
        'Klicke auf „Partie analysieren“. Die Analyse läuft im Hintergrund auf dem Server, du kannst die Seite '
          + 'schließen. Die Bewertungskurve füllt sich, sobald die Stellungen fertig sind.',
        'Unter dem Brett stehen Bewertungskurve, Genauigkeit beider Seiten und eine Klasse für jeden Zug, von „Bester“ '
          + 'und „Ausgezeichnet“ bis „Ungenauigkeit“, „Fehler“ und „Patzer“. Züge aus deinem Repertoire oder aus '
          + 'gesicherter Eröffnungstheorie sind als Buchzüge markiert.',
        'Mit „Fehler erklären lassen“ entstehen die Erklärungen in deiner Oberflächensprache; sie stehen unter dem '
          + 'Abzeichen des Zugs. Hat ein Meister dieselbe Stellung kommentiert, kann die Erklärung darauf zurückgreifen '
          + 'und nennt die Quelle.',
        '„Eigene Fehler nachspielen“ macht aus jedem Fehler eine Aufgabe: Finde einen besseren Zug als den gespielten. '
          + 'Du kannst auch die offenen Fehler vieler Partien sammeln und auf einem Brett durcharbeiten.',
      ],
      who: [
        'Für alle, die aus ihren eigenen Partien lernen wollen, online wie am Brett, ohne Engine-Linien Zug für Zug '
          + 'durchzugehen. Am meisten bringt es bei Partien, an die du dich noch erinnerst: Die Erklärung nennt die '
          + 'Idee, die du übersehen hast, das Nachspielen lässt sie dich selbst finden.',
      ],
      faq: [
        { q: 'Welche Engine wird verwendet?',
          a: 'Stockfish. Die Analyse im Hintergrund läuft auf dem Server; am Analysebrett rechnet Stockfish zusätzlich '
            + 'direkt in deinem Browser, auch offline.' },
        { q: 'Wie entstehen die Erklärungen?',
          a: 'Ein Sprachmodell bekommt die Stellung, die beste Linie der Engine und die Bewertung vor und nach deinem Zug '
            + 'und erklärt den Unterschied. War die Partie vor dem Zug schon verloren, gibt es keine Erklärung.' },
        { q: 'Wohin geht das Foto des Partieformulars?',
          a: 'Zum Lesen der Züge wird das Foto an ein KI-Modell geschickt (Claude von Anthropic, USA). RookHub prüft '
            + 'danach jeden Zug am Brett. Die Zahl der Scans pro Tag ist begrenzt.' },
        { q: 'Kann ich eine analysierte Partie teilen?',
          a: 'Ja, per Link, oder du lädst sie als PGN herunter. Einen geteilten Link kannst du jederzeit zurückziehen.' },
      ],
      images: [
        'Das Analysebrett mit drei Engine-Linien und Pfeilen für die besten Züge (Morphys Opernpartie, 1858).',
        'Dieselbe Partie mit der Bewertung neben jedem Zug in der Zugliste.',
      ],
    },
    'endless-puzzles': {
      pageTitle: 'Endlos-Puzzles – auf Zeit, mit Bonuszeit oder Bronstein-Delay – RookHub',
      description: 'Löse eine endlose Serie immer schwererer Schachaufgaben mit drei Leben, auf Zeit mit Bonuszeit oder '
        + 'Bronstein-Delay – und teile deine Einstellungen per Link.',
      name: 'Endlos-Puzzles',
      heading: 'Endlos-Puzzles',
      lead: 'Eine endlose Serie von Taktikaufgaben, die immer schwerer wird – wie weit kommst du? Ohne Konto.',
      intro: [
        'Der Endlos-Modus stellt dir eine Aufgabe nach der anderen, beginnend bei einer Wertung, die du wählst. Du hast '
          + 'drei Leben: drei Fehler, und der Lauf ist vorbei. Bestwert und fertige Läufe werden gespeichert, so siehst '
          + 'du, ob du mit der Zeit weiterkommst.',
        'Ein falscher Zug beendet die Aufgabe nicht einfach: Stockfish übernimmt die andere Seite und du spielst weiter. '
          + 'Setzt du Stockfish matt, zählt das als andere Lösung; setzt Stockfish dich matt oder gibst du auf, kostet '
          + 'das ein Leben.',
      ],
      steps: [
        'Stell die Start-Wertung ein und, wenn du willst, Themen wie Gabel oder Fesselung – oder nimm eine Schnellwahl '
          + 'wie „Matt in 1“ oder „Endspiele“. Die Rechentiefe des Computers bestimmt, wie stark er nach einem '
          + 'falschen Zug spielt.',
        'Starte den Lauf und spiel die Lösung am Brett. Im klassischen Modus steigt die Wertung zuerst schnell, dann '
          + 'langsamer zwischen zwei Schwellen, die RookHub aus deinen bisherigen Läufen ableitet; du kannst sie '
          + 'anpassen.',
        'Schalte „Auf Zeit“ ein, um gegen die Uhr zu spielen: 3 oder 5 Minuten oder eine eigene Zeit von 1 bis 30 '
          + 'Minuten. Jede Aufgabe ist 40 Punkte schwerer als die vorige. Der Lauf endet nach drei Fehlern oder wenn die '
          + 'Zeit abgelaufen ist.',
        'Wähle eine Zeitgutschrift je gelöster Aufgabe: aus, +2, +5, +10 Sekunden oder ein eigener Wert. Als fester '
          + 'Bonus kommen die Sekunden nach jeder gelösten Aufgabe dazu; als Bronstein-Delay bekommst du die für die '
          + 'Aufgabe verbrauchte Zeit zurück, höchstens die gewählten Sekunden.',
        'Mit „Lauf teilen“ erzeugst du einen Link, der den Endlos-Modus mit genau deinen Einstellungen öffnet – '
          + 'Start-Wertung, Themen, Zeit und Gutschrift. Wer ihn öffnet, startet mit einem Klick.',
        'Nach dem Lauf listet der Rückblick jede Aufgabe. Spiel deine Fehler am Stück nach oder öffne eine Aufgabe am '
          + 'Analysebrett.',
      ],
      who: [
        'Für alle, die Taktik unter Druck mögen: zum Aufwärmen vor einer Partie, als Wettstreit unter Freunden oder im '
          + 'Verein mit gleichen Einstellungen, oder um das Rechnen bei knapper Zeit zu üben. Ohne Konto bleibt dein '
          + 'Fortschritt auf dem Gerät; mit Konto wird er gespeichert und abgeglichen.',
      ],
      faq: [
        { q: 'Brauche ich ein Konto?',
          a: 'Nein. Der Endlos-Modus läuft ohne Konto. Mit Konto werden Läufe, Bestwert und Verlauf gespeichert.' },
        { q: 'Was ist der Unterschied zwischen festem Bonus und Bronstein-Delay?',
          a: 'Ein fester Bonus gibt für jede gelöste Aufgabe die vollen Sekunden dazu, die Uhr kann also wachsen. Ein '
            + 'Bronstein-Delay gibt nur die tatsächlich verbrauchte Zeit zurück, höchstens die eingestellten Sekunden – '
            + 'die Uhr steigt nie über den Stand vor der Aufgabe. Eine verfehlte Aufgabe gibt in beiden Fällen nichts '
            + 'zurück.' },
        { q: 'Werden Läufe mit verschiedenen Einstellungen verglichen?',
          a: 'Nein. Bestwerte auf Zeit gelten je Zeit und Gutschrift, etwa „3 min + 5 s“, und Läufe mit festem Bonus '
            + 'werden nie mit Bronstein-Läufen verglichen.' },
        { q: 'Geht das auch offline?',
          a: 'Der klassische Modus ja, sobald du ihn einmal online geöffnet hast und Aufgaben gespeichert werden konnten. '
            + 'Ein Lauf auf Zeit braucht eine Verbindung, um seine Kette zu laden.' },
      ],
      images: [
        'Einstellungen des Endlos-Modus: Lauf auf Zeit mit 3 Minuten und 5 Sekunden Bronstein-Delay.',
        'Ein Endlos-Lauf auf Zeit mit Uhr, Wertungsstufe, drei Leben und der Rechentiefe des Computers.',
      ],
    },
    'live-boards': {
      pageTitle: 'Live-Bretter mit Engine-Balken auf der Turnierseite – RookHub',
      description: 'Übertragene Schachpartien live auf der RookHub-Turnierseite: Bretter je Runde oder Mannschaft, '
        + 'Uhren, Engine-Balken und geteilte Ansichten.',
      name: 'Live-Bretter',
      heading: 'Live-Bretter auf der Turnierseite',
      lead: 'Schau die Partien eines Turniers live – alle Bretter einer Runde oder einer Mannschaft auf einer Seite, mit '
        + 'Uhren und Engine-Balken.',
      intro: [
        'Die Turnierseite von RookHub ist eine eigene, öffentliche Seite mit Turnierkalender, Turnierdaten von '
          + 'chess-results.com und Abos für deine Turniere. Wird ein Turnier auf Lichess übertragen, zeigt die '
          + 'Turnierseite seine Partien live; auf chess.com übertragene Veranstaltungen lassen sich ebenfalls verknüpfen.',
        'RookHub ordnet die Übertragung den Paarungen von chess-results.com zu. Bei Mannschaftsturnieren siehst du jede '
          + 'Begegnung mit ihren Brettern, ein Klick auf eine Mannschaft zeigt nur deren Bretter.',
      ],
      steps: [
        'Öffne ein Turnier auf der Turnierseite. RookHub sucht selbst nach einer passenden Lichess-Übertragung; '
          + 'Angemeldete können eine Übertragung auch von Hand verknüpfen.',
        'Wähle die Runde und bei Mannschaftsturnieren eine Mannschaft oder einen Spieler. Jedes Brett zeigt Namen, '
          + 'Wertungen, Uhren, den letzten Zug und das Ergebnis.',
        'Schalte Engine-Balken und Pfeil für den besten Zug ein oder aus – das entscheidet jeder Zuschauer für sich. '
          + 'Die Bewertung kommt aus der Übertragung, aus der Lichess-Cloud-Bewertung oder von RookHubs eigenen Engines.',
        'Füge weitere Bretter hinzu, auch aus einer anderen Übertragung – etwa den Mannschaftskampf deines Vereins '
          + 'neben einer WM-Partie.',
        'Teile deine Auswahl als kurzen Link. Wer ihn öffnet, folgt deiner Brettauswahl, und fügst du Bretter hinzu, '
          + 'ändert sich auch seine Ansicht.',
        'Öffne ein Brett im Vollbild oder am Analysebrett, samt Uhrzeiten. Aus dem Vollbild startest du auch einen '
          + 'Analyseraum, um die Stellung gemeinsam anzusehen.',
      ],
      who: [
        'Für Vereinsmitglieder, die ihrer Mannschaft folgen, Eltern, die die Partien ihrer Kinder mitverfolgen, und '
          + 'alle, die mehrere Partien einer Runde gleichzeitig sehen wollen. Angemeldet siehst du außerdem Live-Partien '
          + 'von Spielern, denen du folgst – dir selbst, deinen Freunden oder Spielern, die du hinzugefügt hast.',
      ],
      faq: [
        { q: 'Brauche ich ein Konto?',
          a: 'Nein, zuschauen kann jeder. Ein Konto brauchst du nur, um eine Übertragung von Hand zu verknüpfen oder die '
            + 'Live-Partien verfolgter Spieler zu sehen.' },
        { q: 'Wie findet RookHub die Übertragung?',
          a: 'RookHub vergleicht das Turnier von chess-results.com mit den Lichess-Übertragungen und ordnet die Runden '
            + 'nach ihrer Nummer oder Reihenfolge zu. Stellt sich eine Verknüpfung als falsch heraus, lässt sie sich '
            + 'lösen, und die Suche beginnt von vorn.' },
        { q: 'Welche Übertragungen werden unterstützt?',
          a: 'Lichess-Übertragungen und auf chess.com übertragene Veranstaltungen. Gezeigt werden kann nur, was der '
            + 'Veranstalter überträgt.' },
        { q: 'Warum zeigt ein Brett noch keine Bewertung?',
          a: 'Schickt die Übertragung keine Bewertung, springen die Lichess-Cloud-Bewertung oder RookHubs Engines ein. '
            + 'Bei einer neuen Stellung kann das einen Moment dauern.' },
        { q: 'Geht das auch am Handy?',
          a: 'Ja. Die Bretter stehen in einem Raster, das sich dem Bildschirm anpasst, und jedes Brett lässt sich im '
            + 'Vollbild zeigen.' },
      ],
      images: [
        'Live-Bretter einer beendeten Runde mit Uhren, Ergebnissen und Engine-Balken.',
        'Eine Partie im Vollbild mit Zugliste und Bedenkzeit je Zug.',
      ],
    },
  },
};

function esc(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

/** Wie `bodyText` in landing-content.ts (ohne Import wie `esc`: das Vorrendern lädt diese Datei direkt in Node). */
function bodyText(s: string): string {
  return esc(s).replace(/chess-results\.com/g, '<span class="rh-nowrap">$&</span>');
}

function figure(img: FeatureImage, alt: string): string {
  return '<figure class="rh-feature-shot">'
    + `<img src="${esc(img.src)}" alt="${esc(alt)}" width="${img.width}" height="${img.height}">`
    + `<figcaption>${esc(alt)}</figcaption></figure>`;
}

function ctaButtons(lang: FeatureLang, slug: FeatureSlug, tournamentUrl: string, signedIn: boolean): string {
  const c = FEATURE_COMMON[lang];
  const cta = FEATURE_CTA[slug];
  const btn = (href: string, label: string, primary: boolean): string =>
    `<a class="rh-landing-btn${primary ? ' rh-landing-btn-primary' : ''}" href="${esc(href)}">${esc(label)}</a>`;
  if (signedIn) {
    return slug === 'live-boards'
      ? btn(tournamentUrl, c.tournament, true)
      : btn(FEATURE_APP_PATH[slug], c.open[slug], true);
  }
  if (cta.kind === 'try') return btn(cta.href, c.tryLabel, true) + btn('/register', c.register, false);
  if (cta.kind === 'tournament') return btn(tournamentUrl, c.tournament, true) + btn('/register', c.register, false);
  return btn('/register', c.register, true) + btn('/login', c.login, false);
}

/**
 * Inhalt einer Detailseite — in der App per `[innerHTML]` und vorgerendert in `<app-root>` derselbe Text. Nur
 * Elemente/Attribute, die Angulars Sanitizer stehen lässt (kein `id`, kein `loading`, keine `data-*`); interne Links
 * sind normale `href`s, die `FeaturePageComponent` an den Router gibt. `signedIn` (nur in der App): Abschluss mit genau
 * einem Knopf zur Funktion, ohne Konto-Aufforderung; vorgerendert wird immer die Gastfassung (Vorgabe `false`).
 * `tournamentUrl`: `tournamentSiteUrl()` aus core/partner-site.ts (hängt am Umzugsschalter) — vom Aufrufer, weil diese
 * Datei ohne Importe bleibt.
 */
export function renderFeatureBody(lang: FeatureLang, slug: FeatureSlug, tournamentUrl: string, signedIn = false): string {
  const t = FEATURE_PAGES[lang][slug];
  const c = FEATURE_COMMON[lang];
  const other: FeatureLang = lang === 'de' ? 'en' : 'de';
  const imgs = FEATURE_IMAGES[slug];
  const home = lang === 'de' ? '/de' : '/';
  const more = FEATURE_SLUGS.filter(s => s !== slug)
    .map(s => `<li><a href="${featurePath(lang, s)}">${esc(FEATURE_PAGES[lang][s].name)}</a></li>`).join('');
  return `<div class="rh-landing rh-feature" lang="${lang}">`
    + `<p class="rh-feature-home"><a href="${home}">${esc(c.home)}</a></p>`
    + '<article>'
    + `<h1>${esc(t.heading)}</h1>`
    + `<p class="rh-landing-lead">${bodyText(t.lead)}</p>`
    + t.intro.map(p => `<p>${bodyText(p)}</p>`).join('')
    + (imgs[0] ? figure(imgs[0], t.images[0] ?? '') : '')
    + `<h2>${esc(c.how)}</h2>`
    + `<ol class="rh-feature-steps">${t.steps.map(s => `<li>${bodyText(s)}</li>`).join('')}</ol>`
    + imgs.slice(1).map((img, i) => figure(img, t.images[i + 1] ?? '')).join('')
    + `<h2>${esc(c.who)}</h2>`
    + t.who.map(p => `<p>${bodyText(p)}</p>`).join('')
    + `<h2>${esc(c.faq)}</h2>`
    + `<div class="rh-feature-faq">${t.faq.map(f => `<h3>${esc(f.q)}</h3><p>${bodyText(f.a)}</p>`).join('')}</div>`
    + '<section class="rh-feature-cta">'
    + `<h2>${esc(c.ctaHeading)}</h2>`
    + (signedIn ? '' : `<p>${esc(c.ctaText[FEATURE_CTA[slug].kind])}</p>`)
    + `<div class="rh-landing-cta">${ctaButtons(lang, slug, tournamentUrl, signedIn)}</div>`
    + '</section>'
    + '</article>'
    + `<nav class="rh-feature-more" aria-label="${esc(c.more)}"><h2>${esc(c.more)}</h2><ul>${more}</ul></nav>`
    + `<p class="rh-landing-lang"><a href="${featurePath(other, slug)}" hreflang="${other}" lang="${other}">`
    + `${esc(c.otherLang)}</a></p>`
    + '</div>';
}

/** FAQ als schema.org `FAQPage` (JSON-LD im Kopf der vorgerenderten Seite). */
export function featureFaqJsonLd(lang: FeatureLang, slug: FeatureSlug): Record<string, unknown> {
  return {
    '@context': 'https://schema.org',
    '@type': 'FAQPage',
    inLanguage: lang,
    mainEntity: FEATURE_PAGES[lang][slug].faq.map(f => ({
      '@type': 'Question',
      name: f.q,
      acceptedAnswer: { '@type': 'Answer', text: f.a },
    })),
  };
}

/** Wörter des sichtbaren Texts einer Seite (Test: 400–700 je Seite). */
export function featureWordCount(lang: FeatureLang, slug: FeatureSlug): number {
  const t = FEATURE_PAGES[lang][slug];
  const all = [t.heading, t.lead, ...t.intro, ...t.steps, ...t.who, ...t.faq.flatMap(f => [f.q, f.a]), ...t.images];
  return all.join(' ').split(/\s+/).filter(w => /[\p{L}\p{N}]/u.test(w)).length;
}
