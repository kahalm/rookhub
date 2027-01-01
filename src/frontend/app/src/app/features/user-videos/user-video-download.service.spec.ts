import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideTranslateService } from '@ngx-translate/core';
import { of } from 'rxjs';
import { ConfirmService } from '../../shared/confirm-dialog/confirm-dialog.component';
import { UserVideoDownloadService } from './user-video-download.service';
import { uvItem } from './user-videos.testing';

describe('UserVideoDownloadService', () => {
  let dl: UserVideoDownloadService;
  let http: HttpTestingController;
  let confirm: jasmine.SpyObj<ConfirmService>;
  let urls: string[];

  beforeEach(() => {
    confirm = jasmine.createSpyObj<ConfirmService>('ConfirmService', ['ask']);
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting(), provideTranslateService({ fallbackLang: 'en' }),
        { provide: ConfirmService, useValue: confirm }],
    });
    dl = TestBed.inject(UserVideoDownloadService);
    http = TestBed.inject(HttpTestingController);
    urls = [];
    spyOn(dl, 'trigger').and.callFake((u: string) => { urls.push(u); });
  });

  afterEach(() => http.verify());

  function token(): void {
    http.expectOne('/api/user-videos/access-token').flush({ token: 'a/b', expiresAt: new Date(Date.now() + 12 * 3600e3).toISOString() });
  }

  it('lädt mp4, Untertitel und Transkript als Anhang mit Ausweis', () => {
    dl.download(uvItem({ id: 5 }), 'video');
    token();
    dl.download(uvItem({ id: 5 }), 'subtitles');
    dl.download(uvItem({ id: 5 }), 'transcript');
    expect(urls).toEqual([
      '/api/user-videos/5/video?t=a%2Fb&download=1',
      '/api/user-videos/5/subtitles?t=a%2Fb&download=1',
      '/api/user-videos/5/transcript?t=a%2Fb',
    ]);
  });

  it('„Alle herunterladen“: nach Rückfrage nacheinander Einzel-Downloads', () => {
    jasmine.clock().install();
    try {
      confirm.ask.and.returnValue(of(true));
      dl.downloadAll([uvItem({ id: 1, sizeBytes: 1000 }), uvItem({ id: 2 }), uvItem({ id: 3 })]);
      expect(confirm.ask).toHaveBeenCalledWith('userVideos.download.allConfirm', jasmine.objectContaining({ count: 3 }), { confirm: 'userVideos.download.all', harmless: true });
      token();
      expect(urls).toEqual(['/api/user-videos/1/video?t=a%2Fb&download=1']);
      jasmine.clock().tick(dl.gapMs);
      expect(urls.length).toBe(2);
      jasmine.clock().tick(dl.gapMs);
      expect(urls[2]).toBe('/api/user-videos/3/video?t=a%2Fb&download=1');
    } finally {
      jasmine.clock().uninstall();
    }
  });

  it('„Alle herunterladen“ abgelehnt: nichts', () => {
    confirm.ask.and.returnValue(of(false));
    dl.downloadAll([uvItem({ id: 1 })]);
    expect(urls).toEqual([]);
  });
});
