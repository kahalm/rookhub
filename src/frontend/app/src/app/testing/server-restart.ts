import { HttpErrorResponse } from '@angular/common/http';
import { Injectable } from '@angular/core';
import { flushMicrotasks, tick } from '@angular/core/testing';
import { ServerRestartService } from '../core/server-restart.service';

/** Proxy-Antwort beim Deploy: HTML-Rumpf (als Text), kein JSON der API. */
export const proxyError = (status: number) => new HttpErrorResponse({ status, error: '<html>502 Bad Gateway</html>', url: '/api/x' });

/** Dienst ohne Netz, Uhr und Neuladen — Tests steuern Nachfrage, Version und Zeit. */
@Injectable()
export class TestServerRestartService extends ServerRestartService {
  clock = 0;
  up = false;
  newer = false;
  probes = 0;
  /** Antwortet der Host (`version.json`)? Standard ja — dann ist ein Proxy-Fehler ein Neustart. */
  hostUp = true;
  hostProbes = 0;
  readonly log: string[] = [];
  override now(): number { return this.clock; }
  override probe(): Promise<boolean> { this.probes++; return Promise.resolve(this.up); }
  override probeHost(): Promise<boolean> { this.hostProbes++; return Promise.resolve(this.hostUp); }
  override markUnreachable(): void { this.log.push('unreachable'); }
  override flushQueue(): Promise<void> { this.log.push('flush'); return Promise.resolve(); }
  override newerFrontend(): Promise<boolean> { return Promise.resolve(this.newer); }
  override reloadPage(): void { this.log.push('reload'); }
}

/** Uhr des Dienstes und fakeAsync gemeinsam vorstellen. */
export function advance(svc: TestServerRestartService, ms: number): void {
  svc.clock += ms;
  tick(ms);
  flushMicrotasks();
}
