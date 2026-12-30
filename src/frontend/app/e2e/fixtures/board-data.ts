import { API_BASE, Api, adminApi, apiClient, newUserApi, upload } from './api';
import { startFakeEngine } from './fake-engine';

/**
 * Testdaten für board-flip.spec.ts: je Brett-Seite eine Funktion, die über die echte API anlegt, was die Seite braucht, und
 * die Adresse liefert. Alles entsteht erst beim Aufruf — ein kaputter Endpunkt reißt nur seinen eigenen Test mit.
 * Vorbild für Endpunkte und Rümpfe: tools/ui-sweep/seed.mjs, tools/dev-seed/.
 */

export const GAME_PGN = '[Event "E2E"]\n[White "Weiss, Erna"]\n[Black "Schwarz, Emil"]\n[Result "1-0"]\n[Date "2026.10.10"]\n\n'
  + '1. e4 e5 2. Nf3 Nc6 3. Bb5 a6 4. Ba4 Nf6 5. O-O Be7 6. Re1 b5 7. Bb3 d6 8. c3 O-O 9. h3 Nb8 10. d4 Nbd7 1-0\n';

const REPERTOIRE_PGN = '[Event "Italienisch"]\n[White "?"]\n[Black "?"]\n[Result "*"]\n\n'
  + '1. e4 e5 2. Nf3 Nc6 3. Bc4 Bc5 4. c3 Nf6 5. d3 d6 6. O-O O-O 7. Re1 *\n'; // letzter Zug Weiß: daran erkennt RookHub ein Weiß-Repertoire

/** Zwei Linien, Weiß löst beide: Springergabel (drei Halbzüge) und Grundreihenmatt. */
export const COURSE_LINES = [
  { fen: '4k3/8/8/3N3q/8/8/8/4K3 w - - 0 1', pgn: '1. Nf6+ Ke7 2. Nxh5', solution: [['d5', 'f6'], ['f6', 'h5']] },
  { fen: '6k1/5ppp/8/8/8/8/5PPP/3R2K1 w - - 0 1', pgn: '1. Rd8#', solution: [['d1', 'd8']] },
] as const;

const TRAINING_LESSON = {
  schema: 1, date: '2026-10-27', video: { file: '2026-10-27.mp4', durationSec: 600 }, summary: 'E2E-Stunde',
  games: [{ id: 'g1', kind: 'lesson', white: 'A', black: 'B', result: '*', from: '0:00:10', to: '0:09:00', pgn: '1. e4 e5 2. Nf3 Nc6 *' }],
  segments: [{
    t: '0:00:10', tEnd: '0:01:00', gameId: 'g1', fen: 'rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2', move: 'Nf3',
    comment: 'Entwickeln.', tags: [], question: { prompt: 'Was spielt Weiß?', answer: 'Nf3', answerLine: '2. Nf3', explanation: 'Entwickeln.' },
  }],
  notes: [],
};

export class BoardData {
  private readonly cache = new Map<string, Promise<any>>();
  private engine?: { stop: () => Promise<void> };

  private once<T>(key: string, make: () => Promise<T>): Promise<T> {
    if (!this.cache.has(key)) this.cache.set(key, make());
    return this.cache.get(key)!;
  }

  user(): Promise<Api> { return this.once('user', newUserApi); }
  admin(): Promise<Api> { return this.once('admin', adminApi); }

  async dispose(): Promise<void> { await this.engine?.stop(); }

  /** Ein zufälliges echtes Puzzle samt Lösung (Moves[0] ist der Aufgabenzug des Gegners). */
  puzzle(): Promise<{ id: number; fen: string; moves: string }> {
    return apiClient(null).get('/api/puzzles/random');
  }

  course(): Promise<{ bookId: number; puzzles: { id: number }[] }> {
    return this.once('course', async () => {
      const a = await this.admin();
      const name = 'e2e-drehen-' + Date.now().toString(36);
      const pgn = COURSE_LINES.map((l, i) => '[Event "E2E-Kurs"]\n[Round "001.00' + (i + 1) + '"]\n[White "Linie ' + (i + 1)
        + '"]\n[Black "Kapitel"]\n[Result "*"]\n[SetUp "1"]\n[FEN "' + l.fen + '"]\n\n' + l.pgn + ' *\n').join('\n');
      const res = await a.post('/api/admin/books/import', upload('files', pgn, name + '.pgn'));
      const bookId = res.books[0].bookId as number;
      await a.put('/api/admin/books/' + bookId, { displayName: name, forDaily: true });
      const everyone = (await a.get<any[]>('/api/admin/groups')).find(g => g.isEveryone);
      await a.put('/api/admin/books/' + bookId + '/groups', { groupIds: [everyone.id] });
      return { bookId, puzzles: await (await this.user()).get('/api/courses/' + bookId + '/puzzles') };
    });
  }

  calcCourse(): Promise<number> {
    return this.once('calc', async () => {
      const u = await this.user();
      const fd = new FormData();
      fd.append('name', 'Kalkulation E2E');
      const own = await u.post('/api/courses', fd);
      await u.post('/api/courses/' + own.bookId + '/lines', { chapter: 'Woche 1', text: '2r3k1/pp3ppp/2n5/3p4/3P4/2PB4/P4PPP/4R1K1 w - - 0 1 Weiß am Zug' });
      await u.put('/api/courses/' + own.bookId + '/calculation', { isCalculation: true });
      return own.bookId as number;
    });
  }

  private async makeRepertoire(api: Api): Promise<number> {
    const rep = await api.post('/api/repertoires', { name: 'E2E Weiß', description: '', isPublic: false, kind: 'Opening' });
    await api.post('/api/repertoires/' + rep.id + '/files', upload('file', REPERTOIRE_PGN, 'e2e.pgn'));
    return rep.id;
  }
  repertoire(): Promise<number> { return this.once('repertoire', async () => this.makeRepertoire(await this.user())); }

  sharedLine(): Promise<string> {
    return this.once('line', async () =>
      (await (await this.user()).post('/api/repertoires/' + await this.repertoire() + '/share-line', { pgn: REPERTOIRE_PGN, title: 'E2E' })).shareToken);
  }

  /** Ein Gegner im Bestand der Spielervorbereitung, der 2…d6 spielt; das Repertoire des Admins kennt nur 2…Nc6. */
  deviationUrl(): Promise<string> {
    return this.once('deviation', async () => {
      const a = await this.admin();
      const surname = 'Gegner' + Date.now().toString(36);
      const games = ['Bc4 Be7 5. O-O O-O 6. Nc3 c6', 'Bb5+ c6 5. Bc4 Nf6 6. Nc3 Be7'].map((tail, i) =>
        '[Event "E2E"]\n[Site "?"]\n[Date "2026.0' + (i + 1) + '.01"]\n[Round "1"]\n[White "Muster, Max"]\n[Black "' + surname + ', Emil"]\n[Result "1-0"]\n'
        + '[WhiteElo "2000"]\n[BlackElo "2000"]\n\n1. e4 e5 2. Nf3 d6 3. d3 Nf6 4. ' + tail + ' 7. h3 h6 8. a3 a6 9. Re1 Nh7 10. Be3 Nf6 1-0\n').join('\n');
      const chunk = Math.floor(Date.now() / 1000) % 2_000_000_000;
      await a.post('/api/prep/admin/games?source=Mega&chunk=' + chunk + '&first=0', games);
      const player = (await a.get<{ items: any[] }>('/api/prep/players?q=' + surname)).items[0];
      if (!player) throw new Error('Gegner nicht im Bestand');
      return '/repertoires/deviations?deviations=prep:' + player.id + '&color=w&repertoire=' + await this.makeRepertoire(a) + '&name=Emil';
    });
  }

  game(): Promise<{ id: number; shareToken: string }> {
    return this.once('game', async () => {
      const u = await this.user();
      await u.post('/api/games/import', { pgn: GAME_PGN });
      const list = await u.get('/api/games?take=20');
      return u.get('/api/games/' + (Array.isArray(list) ? list : list.items)[0].id);
    });
  }

  reconstruction(): Promise<{ id: number; shareToken: string }> {
    return this.once('reconstruction', async () => {
      const u = await this.user();
      const rc = await u.post('/api/reconstructions', { title: 'E2E', white: 'A', black: 'B' });
      await u.post('/api/reconstructions/' + rc.id + '/parts', { kind: 0, moves: 'e4 e5 Nf3 Nc6 Bb5 a6', continuesPrevious: true });
      return { id: rc.id, shareToken: (await u.post('/api/reconstructions/' + rc.id + '/share')).shareToken };
    });
  }

  worksheet(): Promise<{ id: number; shareToken: string }> {
    return this.once('worksheet', async () => {
      const u = await this.user();
      const ws = await u.post('/api/worksheets', { name: 'E2E', perPage: 6 });
      await u.post('/api/worksheets/items', { worksheetId: ws.id, items: [
        { fen: '6k1/5ppp/8/8/8/8/5PPP/3R2K1 w - - 0 1', heading: 'Grundreihe', solutionMoves: 'd1d8' }] });
      return { id: ws.id, shareToken: (await u.post('/api/worksheets/' + ws.id + '/share')).shareToken };
    });
  }

  /** Trainerstunde des Admins (Menüpunkt und Import gehören ihm). */
  lesson(): Promise<number> {
    return this.once('lesson', async () => {
      const a = await this.admin();
      const report = await a.post('/api/admin/training-videos/import?dryRun=false&user=' + a.auth!.userId, TRAINING_LESSON);
      if (!report.lessonId) throw new Error('Trainerstunde nicht angelegt: ' + JSON.stringify(report).slice(0, 300));
      return report.lessonId as number;
    });
  }

  /** Meldet die Attrappe als Hintergrund-Engine des Kontos an (einmal je Lauf). */
  private withEngine(): Promise<Api> {
    return this.once('engine', async () => {
      const u = await this.user();
      this.engine = await startFakeEngine(u, API_BASE);
      return u;
    });
  }

  /** Partie-Analyse, in der mindestens die Stellungen bis zum Einstieg gerechnet sind. */
  gameAnalysis(): Promise<number> {
    return this.once('analysis', async () => {
      const u = await this.withEngine();
      const { id } = await u.post('/api/game-analyses/guess', { pgn: GAME_PGN, title: 'E2E' });
      return id as number;
    });
  }

  guessSession(): Promise<number> {
    return this.once('guess', async () => {
      const u = await this.withEngine();
      const gameAnalysisId = await this.gameAnalysis();
      for (let i = 0; ; i++) {
        // Solange keine Stellung gerechnet ist, lehnt die API den Start mit 400 ab.
        try { return (await u.post('/api/guess-sessions', { gameAnalysisId, guessWhite: true })).id; }
        catch (e) { if (i >= 40) throw e; await new Promise(r => setTimeout(r, 1000)); }
      }
    });
  }

  comparison(): Promise<number> {
    return this.once('comparison', async () => {
      const u = await this.withEngine();
      return (await u.post('/api/move-comparisons', {
        fen: 'r1bqk1nr/pppp1ppp/2n5/2b1p3/2B1P3/5N2/PPPP1PPP/RNBQK2R w KQkq - 4 4', moves: ['d2d4', 'c2c3'], title: 'E2E', lang: 'de' })).id;
    });
  }
}
