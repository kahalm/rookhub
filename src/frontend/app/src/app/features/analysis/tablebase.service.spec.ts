import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TablebaseResult, TablebaseService } from './tablebase.service';

describe('TablebaseService', () => {
  const FEN = '8/8/8/4k3/8/8/8/KQ6 w - - 0 1';

  for (const [status, expected] of [[429, 'rateLimited'], [502, 'unavailable']] as const) {
    it(`HTTP ${status} der eigenen API heißt „${expected}“ und wird nicht festgehalten`, () => {
      TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting()] });
      const service = TestBed.inject(TablebaseService), http = TestBed.inject(HttpTestingController);
      let got: TablebaseResult | undefined;
      service.lookup(FEN).subscribe(r => { got = r; });
      http.expectOne(r => r.url === '/api/tablebase').flush('', { status, statusText: 'x' });
      expect(got?.status).toBe(expected);
      service.lookup(FEN).subscribe();
      http.expectOne(r => r.url === '/api/tablebase');
    });
  }
});
