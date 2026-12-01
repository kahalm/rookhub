import { roomLink } from './room-share-dialog.component';

describe('roomLink', () => {
  it('Schlüssel nur im Anker (geht nie an den Server), ohne Schlüssel = Zuschauer-Link', () => {
    expect(roomLink('https://rookhub.example', 'AbCdEfGhIj', 'k1')).toBe('https://rookhub.example/analysis/room/AbCdEfGhIj#key=k1');
    expect(roomLink('https://rookhub.example', 'AbCdEfGhIj', null)).toBe('https://rookhub.example/analysis/room/AbCdEfGhIj');
  });
});
