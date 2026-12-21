import {
  applyProgressChange, progressPercent, resumePosition,
  chapterHeading, formatBytes, formatDuration, groupByChapter, groupVideos, isNotConfigured, lessonTitle, sourceName, transcriptParagraphs,
} from './user-videos.util';
import { uvItem } from './user-videos.testing';

describe('user-videos.util', () => {
  it('groupVideos: Quelle (chessly vor chessable) → Kurs (nach Titel) → Kapitel (nach Nr., ohne Kapitel zuletzt)', () => {
    const groups = groupVideos([
      uvItem({ id: 1, source: 'chessable', courseId: 'x', courseTitle: 'Zeta', chapterNo: 1, chapterTitle: 'A', lessonNo: 2 }),
      uvItem({ id: 2, source: 'chessly', courseId: 'b', courseTitle: 'Beta', chapterNo: 2, chapterTitle: 'Zwei', lessonNo: 1, sizeBytes: 10 }),
      uvItem({ id: 3, source: 'chessly', courseId: 'a', courseTitle: 'Alpha', lessonNo: 1 }),
      uvItem({ id: 4, source: 'chessly', courseId: 'b', courseTitle: 'Beta', chapterNo: 1, chapterTitle: 'Eins', lessonNo: 3, sizeBytes: 5 }),
      uvItem({ id: 5, source: 'chessly', courseId: 'b', courseTitle: 'Beta', chapterNo: 1, chapterTitle: 'Eins', lessonNo: 1 }),
      uvItem({ id: 6, source: 'chessly', courseId: 'b', courseTitle: 'Beta' }),
    ]);
    expect(groups.map(g => g.name)).toEqual(['Chessly', 'Chessable']);
    expect(groups[0].count).toBe(5);
    expect(groups[0].courses.map(c => c.courseTitle)).toEqual(['Alpha', 'Beta']);
    const beta = groups[0].courses[1];
    expect(beta.totalBytes).toBe(15);
    expect(beta.chapters.map(c => c.chapterTitle)).toEqual(['Eins', 'Zwei', null]);
    expect(beta.chapters[0].videos.map(v => v.id)).toEqual([5, 4]);
  });

  it('groupByChapter: Kapitel-Id hat Vorrang, Lektionen ohne Nr. zuletzt', () => {
    const g = groupByChapter([
      uvItem({ id: 1, chapterId: 'k1', chapterNo: 1, chapterTitle: 'X' }),
      uvItem({ id: 2, chapterId: 'k1', chapterNo: 1, chapterTitle: 'X', lessonNo: 1 }),
    ]);
    expect(g.length).toBe(1);
    expect(g[0].videos.map(v => v.id)).toEqual([2, 1]);
  });

  it('Bezeichnungen: Lektion vor Videotitel, Kapitel „Nr. Titel“, Quelle als Eigenname', () => {
    expect(lessonTitle({ lessonTitle: ' Gabel ', title: 'vimeo-1' })).toBe('Gabel');
    expect(lessonTitle({ lessonTitle: '', title: 'Video' })).toBe('Video');
    expect(lessonTitle({ lessonTitle: null, title: '  ' })).toBeNull();
    expect(chapterHeading({ chapterNo: 3, chapterTitle: 'Endspiele' })).toBe('3. Endspiele');
    expect(chapterHeading({ chapterNo: 3, chapterTitle: null })).toBeNull();
    expect(sourceName('chessable')).toBe('Chessable');
    expect(sourceName('other')).toBe('other');
  });

  it('formatDuration und formatBytes in der Sprache der Oberfläche', () => {
    const plain = (s: string) => s.replace(/\s/g, ' ');
    expect(formatDuration(null)).toBe('');
    expect(formatDuration(0)).toBe('');
    expect(formatDuration(754)).toBe('12:34');
    expect(formatDuration(3723)).toBe('1:02:03');
    expect(formatBytes(null)).toBe('');
    expect(plain(formatBytes(1_400_000_000, 'en'))).toBe('1.4 GB');
    expect(plain(formatBytes(1_400_000_000, 'de'))).toBe('1,4 GB');
    expect(plain(formatBytes(250_000_000, 'en'))).toBe('250 MB');
    expect(plain(formatBytes(512, 'ja'))).toBe('512 byte');
  });

  it('transcriptParagraphs trennt an Leerzeilen und wirft leere weg', () => {
    expect(transcriptParagraphs(null)).toEqual([]);
    expect(transcriptParagraphs('Eins\nweiter\r\n\r\nZwei\n\n  \n\nDrei ')).toEqual(['Eins\nweiter', 'Zwei', 'Drei']);
  });

  it('isNotConfigured erkennt nur 503 mit code videos_not_configured', () => {
    expect(isNotConfigured({ status: 503, error: { code: 'videos_not_configured' } })).toBeTrue();
    expect(isNotConfigured({ status: 503, error: {} })).toBeFalse();
    expect(isNotConfigured(null)).toBeFalse();
  });
it('resumePosition: 3 s vor der Stelle; nichts/kaum angefangen/≥ 90 % → von vorne', () => {
    expect(resumePosition(null)).toBeNull();
    expect(resumePosition({ positionSec: 4, durationSec: 600, watched: false, watchedAt: null, updatedAt: 'x' })).toBeNull();
    expect(resumePosition({ positionSec: 300, durationSec: 600, watched: false, watchedAt: null, updatedAt: 'x' })).toBe(297);
    expect(resumePosition({ positionSec: 540, durationSec: 600, watched: true, watchedAt: null, updatedAt: 'x' })).toBeNull();
    expect(resumePosition({ positionSec: 200, durationSec: 600, watched: true, watchedAt: null, updatedAt: 'x' })).toBe(197);         // gesehen, erneut bis zur Mitte
    expect(resumePosition({ positionSec: 300, durationSec: 0, watched: false, watchedAt: null, updatedAt: 'x' }, 320)).toBeNull();           // Länge aus dem Player
  });

  it('progressPercent: Balken nur für angefangene, nicht gesehene', () => {
    expect(progressPercent(null)).toBeNull();
    expect(progressPercent({ positionSec: 540, durationSec: 600, watched: true, watchedAt: null, updatedAt: 'x' })).toBeNull();
    expect(progressPercent({ positionSec: 0.2, durationSec: 600, watched: false, watchedAt: null, updatedAt: 'x' })).toBeNull();
    expect(progressPercent({ positionSec: 150, durationSec: 600, watched: false, watchedAt: null, updatedAt: 'x' })).toBe(25);
    expect(progressPercent({ positionSec: 3, durationSec: 0, watched: false, watchedAt: null, updatedAt: 'x' }, 1000)).toBe(1);
  });

  it('applyProgressChange: setzt nur das betroffene Video, sonst dieselbe Liste', () => {
    const list = [uvItem({ id: 1 }), uvItem({ id: 2 })];
    expect(applyProgressChange(list, { id: 9, progress: null })).toBe(list);
    const next = applyProgressChange(list, { id: 2, progress: { positionSec: 10, durationSec: 100, watched: false, watchedAt: null, updatedAt: 'x' } });
    expect(next[1].progress?.positionSec).toBe(10);
    expect(next[0]).toBe(list[0]);
  });
});
