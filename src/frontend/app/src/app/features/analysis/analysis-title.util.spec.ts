import {
  jobTitleParts, pgnTitle, analysisTitle, analysisHeading, analysisHeadingMeta, analysisHeadingText, analysisHeadingView, joinTitleParts, titleHint,
  titleHintFromQuery, titleHintFromState, titleHintQuery, titleHintState, TITLE_HINT_MAX, SUBTITLE_HINT_MAX,
} from './analysis-title.util';

/** Auftragstitel: die Züge sind englisch gespeichert und gehen getrennt durch die Zugschreibweise. */
describe('jobTitleParts', () => {
  it('trennt den Zug ab und schreibt die Zugnummer wie überall', () => {
    expect(jobTitleParts('Rotlewi - Rubinstein, Lodz 1907 · 15s Ne5')).toEqual({ head: 'Rotlewi - Rubinstein, Lodz 1907 · ', moves: '15… Ne5' });
    expect(jobTitleParts('A – B · 17w Nf6+')).toEqual({ head: 'A – B · ', moves: '17. Nf6+' });
    expect(jobTitleParts('A – B · 17...Nf8 / e5')).toEqual({ head: 'A – B · ', moves: '17… Nf8 / e5' });
  });

  it('lässt andere Titel, wie sie sind', () => {
    for (const t of ['Linien: Testdorf – Musterstadt', 'Meine Stellung mit Nf3', 'Buch · Kapitel 3 · Seite 12']) {
      expect(jobTitleParts(t)).toEqual({ head: t, moves: '' });
    }
  });
});

/** v1-rk-analysis-pgn-placeholder-title: „? – ?" aus PGN-Platzhaltern ist kein Titel. */
describe('analysisTitle', () => {
  const texts = { untitled: 'Ohne Titel', noName: 'ohne Name' };
  it('macht aus leeren Titeln und reinen Platzhaltern „Ohne Titel"', () => {
    expect(analysisTitle(null, texts)).toBe('Ohne Titel');
    expect(analysisTitle('', texts)).toBe('Ohne Titel');
    expect(analysisTitle('? – ?', texts)).toBe('Ohne Titel');
    expect(analysisTitle('?? – -', texts)).toBe('Ohne Titel');
    expect(analysisTitle('?', texts)).toBe('Ohne Titel');
  });
  it('ersetzt einen fehlenden Namen durch „ohne Name"', () => {
    expect(analysisTitle('kahalm – ?', texts)).toBe('kahalm – ohne Name');
    expect(analysisTitle('? – Gegner', texts)).toBe('ohne Name – Gegner');
  });
  it('behält den Knoten-Zusatz und lässt echte Titel unverändert', () => {
    expect(analysisTitle('? – ? (50k nodes)', texts)).toBe('Ohne Titel (50k nodes)');
    expect(analysisTitle('Anderssen – Kieseritzky', texts)).toBe('Anderssen – Kieseritzky');
    expect(analysisTitle('Landesliga', texts)).toBe('Landesliga');
  });
});

describe('pgnTitle', () => {
  it('Weiß – Schwarz, sonst ein Name oder das Turnier, Platzhalter „?" zählen nicht', () => {
    expect(pgnTitle({ White: 'A', Black: 'B', Event: 'E' })).toBe('A – B');
    expect(pgnTitle({ White: '?', Black: 'B' })).toBe('B');
    expect(pgnTitle({ White: '?', Black: '?', Event: 'E' })).toBe('E');
    expect(pgnTitle({ Event: '?' })).toBeNull();
  });
});

/** Wunsch 2026-11-28: oben steht der Titel der Partie statt nur „Analyse". */
describe('analysisHeading', () => {
  const text = (h: Record<string, string> | null, ex?: string | null) => {
    const r = analysisHeading(h, ex);
    return r ? analysisHeadingText(r, 'ohne Name') : null;
  };
  const meta = (h: Record<string, string>) => analysisHeadingMeta(analysisHeading(h)!, r => `Runde ${r}`);

  it('„Weiß – Schwarz" aus den Kopfzeilen', () => {
    expect(text({ White: 'Carlsen, Magnus', Black: 'Nakamura, Hikaru' })).toBe('Carlsen, Magnus – Nakamura, Hikaru');
  });
  it('fehlen beide Namen („?", „-", leer) oder die Kopfzeilen, gibt es keinen Titel — auch nicht mit Turnier', () => {
    expect(analysisHeading(null)).toBeNull();
    expect(analysisHeading({})).toBeNull();
    expect(analysisHeading({ White: '?', Black: '?', Event: 'Open' })).toBeNull();
    expect(analysisHeading({ White: ' ', Black: '-' })).toBeNull();
    expect(analysisHeading(null, '? – ?')).toBeNull();
    expect(analysisHeading(null, '')).toBeNull();
  });
  it('ein fehlender Name steht als „ohne Name" da', () => {
    expect(text({ White: 'kahalm', Black: '?' })).toBe('kahalm – ohne Name');
    expect(text({ White: '??', Black: 'Gegner' })).toBe('ohne Name – Gegner');
  });
  it('ein ausdrücklicher Titel (Kapitel, Title) geht vor, das Turnier doppelt sich nicht', () => {
    expect(text({ ChapterName: 'Kapitel 3: Isolani', White: 'A', Black: 'B' })).toBe('Kapitel 3: Isolani');
    expect(text({ Title: 'Unsterbliche Partie', White: '?', Black: '?' })).toBe('Unsterbliche Partie');
    expect(analysisHeading({ Title: 'Open', Event: 'Open' })!.event).toBeNull();
  });
  it('Titel eines Verlauf-Eintrags: „A – B" wird zerlegt, sonst frei übernommen; Kopfzeilen gehen vor', () => {
    expect(text(null, 'Carlsen – Nakamura')).toBe('Carlsen – Nakamura');
    expect(text(null, 'kahalm – ?')).toBe('kahalm – ohne Name');
    expect(text(null, 'Landesliga')).toBe('Landesliga');
    expect(text({ White: 'X', Black: 'Y' }, 'Alt')).toBe('X – Y');
  });
  it('lange Namen bleiben ganz (gekürzt wird per CSS mit „…")', () => {
    const long = 'Wolfgang Amadeus Theophilus von Schachmattingen-Hohenzollern'.repeat(2);
    expect(text({ White: long, Black: 'B' })).toBe(`${long} – B`);
  });
  it('Zeile darunter: Ergebnis · Turnier, Runde · Jahr — nur, was da ist', () => {
    expect(meta({ White: 'A', Black: 'B', Result: '1/2-1/2', Event: 'Tata Steel', Round: '3', Date: '2024.01.20' }))
      .toBe('½–½ · Tata Steel, Runde 3 · 2024');
    expect(meta({ White: 'A', Black: 'B', Result: '1-0' })).toBe('1–0');
    expect(meta({ White: 'A', Black: 'B', Result: '*', Event: '?', Round: '-', Date: '????.??.??' })).toBe('');
    expect(meta({ White: 'A', Black: 'B', Result: '0-1', Round: '5' })).toBe('0–1 · Runde 5');
  });
});

// Wunsch 2026-11-29: „aus den anderen Bereichen … das Buch/Kapitel und so mitgeben".
describe('mitgegebener Titel (titleHint)', () => {
  const params = (o: Record<string, string>) => ({ get: (k: string) => o[k] ?? null });

  it('säubert: Steuerzeichen und Leerraum zusammengefasst, leer = nichts, ohne Titel rückt die Unterzeile hoch', () => {
    expect(titleHint('  Mein\nBuch\t ', ' Kapitel  3 ')).toEqual({ title: 'Mein Buch', subtitle: 'Kapitel 3' });
    expect(titleHint('', '')).toBeNull();
    expect(titleHint(42, null)).toBeNull();
    expect(titleHint(null, 'nur Unterzeile')).toEqual({ title: 'nur Unterzeile', subtitle: null });
    expect(titleHint('gleich', 'gleich')).toEqual({ title: 'gleich', subtitle: null });
  });

  it('kürzt auf die Höchstlänge mit „…" (nach Zeichen, kein halbes Emoji)', () => {
    const h = titleHint('x'.repeat(500), '♞'.repeat(500))!;
    expect(Array.from(h.title).length).toBe(TITLE_HINT_MAX);
    expect(h.title.endsWith('…')).toBeTrue();
    expect(Array.from(h.subtitle!).length).toBe(SUBTITLE_HINT_MAX);
    expect(titleHint('😀'.repeat(200))!.title).toBe('😀'.repeat(TITLE_HINT_MAX - 1) + '…');
  });

  it('liest Router-State und Adresse; fremde Formen ergeben null; HTML bleibt Text', () => {
    expect(titleHintFromState({ analysisTitle: { title: 'Puzzle #5', subtitle: 'Wertung 1800' } }))
      .toEqual({ title: 'Puzzle #5', subtitle: 'Wertung 1800' });
    expect(titleHintFromState({ analysisTitle: 'Text' })).toBeNull();
    expect(titleHintFromState(null)).toBeNull();
    expect(titleHintFromState({ pgn: '1. e4' })).toBeNull();
    expect(titleHintFromQuery(params({ title: '<b>Buch</b>', sub: 'Seite 3' }))).toEqual({ title: '<b>Buch</b>', subtitle: 'Seite 3' });
    expect(titleHintFromQuery(params({}))).toBeNull();
  });

  it('baut Query und State für den Aufrufer (ohne Titel leer)', () => {
    expect(titleHintQuery('Buch', 'Kapitel 1')).toEqual({ title: 'Buch', sub: 'Kapitel 1' });
    expect(titleHintQuery('Buch')).toEqual({ title: 'Buch' });
    expect(titleHintQuery(null, null)).toEqual({});
    expect(titleHintState('Buch', null)).toEqual({ analysisTitle: { title: 'Buch', subtitle: null } });
    expect(titleHintState('')).toEqual({});
  });

  it('joinTitleParts: „ · ", leere und doppelte Teile fallen weg', () => {
    expect(joinTitleParts('Buch', null, '', 'Kapitel 2', false, 'Buch')).toBe('Buch · Kapitel 2');
    expect(joinTitleParts(null, undefined)).toBeNull();
  });
});

describe('analysisHeadingView (Vorrang)', () => {
  const round = (r: string) => `Runde ${r}`;
  const hint = { title: 'Mein Buch', subtitle: 'Kapitel 3 · Seite 12' };

  it('Partie mit Namen vor dem mitgegebenen Titel — die Herkunft hängt an der Zeile darunter', () => {
    const h = analysisHeading({ White: 'Gukesh D', Black: 'Carlsen', Result: '1-0', Event: 'Tata Steel', Date: '2024.01.20' });
    expect(analysisHeadingView(h, hint, 'ohne Name', round))
      .toEqual({ text: 'Gukesh D – Carlsen', meta: '1–0 · Tata Steel · 2024 · Mein Buch · Kapitel 3 · Seite 12' });
    expect(analysisHeadingView(h, null, 'ohne Name', round)).toEqual({ text: 'Gukesh D – Carlsen', meta: '1–0 · Tata Steel · 2024' });
  });

  it('ohne Partie: der mitgegebene Titel; ohne beides: null („Analyse")', () => {
    expect(analysisHeadingView(null, hint, 'ohne Name', round)).toEqual({ text: 'Mein Buch', meta: 'Kapitel 3 · Seite 12' });
    expect(analysisHeadingView(null, { title: 'Puzzle #7', subtitle: null }, 'ohne Name', round)).toEqual({ text: 'Puzzle #7', meta: '' });
    expect(analysisHeadingView(null, null, 'ohne Name', round)).toBeNull();
    expect(analysisHeadingView(analysisHeading({ White: '?', Black: '?' }), hint, 'ohne Name', round)?.text).toBe('Mein Buch');
  });

  it('wiederholt den Titel nicht, wenn er schon oben steht', () => {
    const h = analysisHeading({ ChapterName: 'Mein Buch' });
    expect(analysisHeadingView(h, { title: 'Mein Buch', subtitle: null }, 'ohne Name', round)).toEqual({ text: 'Mein Buch', meta: '' });
  });
});
