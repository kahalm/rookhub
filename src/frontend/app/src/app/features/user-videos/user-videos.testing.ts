import { UserVideoListItem } from './user-videos.service';

/** Testdaten (nur Specs): ein Listeneintrag mit sinnvollen Vorgaben. */
export function uvItem(p: Partial<UserVideoListItem> & { id: number }): UserVideoListItem {
  return {
    source: 'chessly', vimeoId: null, title: null, courseId: 'c1', courseTitle: 'Kurs', chapterId: null, chapterTitle: null,
    chapterNo: null, lessonId: null, lessonTitle: null, lessonNo: null, durationSec: null, height: null, sizeBytes: null,
    subtitleLangs: [], createdAt: '2026-12-20T10:00:00Z', ...p,
  };
}
