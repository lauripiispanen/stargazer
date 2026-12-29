import { describe, expect, it } from 'vitest';
import type { AlignmentPoint, AlignmentState, MountState } from '@stargazer/shared/api.ts';
import { chooseSimple, isInstalledApp } from './appMode.ts';
import { connectProblem, guideStep, whereToLook } from './guide.ts';

const mount = (over: Partial<Pick<MountState, 'connection' | 'location'>> = {}, quality: AlignmentState['quality'] = 'none', stars = 0) => ({
  connection: 'connected' as const, location: { lat: 60, lon: 25, elevation: 0, source: 'city' as const },
  alignment: { quality, points: Array.from({ length: stars }, () => ({}) as AlignmentPoint), params: null, rmsArcmin: null, solved: [] } as AlignmentState,
  ...over,
});

describe('guideStep', () => {
  it('walks from location to exploring', () => {
    expect(guideStep('closed', mount(), 'auto')).toBe('starting');
    expect(guideStep('open', null, 'auto')).toBe('starting');
    expect(guideStep('open', mount({ location: null, connection: 'disconnected' }), 'auto')).toBe('location');
    expect(guideStep('open', mount({ connection: 'disconnected' }), 'auto')).toBe('connect');
    expect(guideStep('open', mount(), 'auto')).toBe('level');
    expect(guideStep('open', mount({}, 'rough'), 'auto')).toBe('stars');
    expect(guideStep('open', mount({}, 'aligned', 1), 'auto')).toBe('stars');
    expect(guideStep('open', mount({}, 'aligned', 2), 'auto')).toBe('explore');
  });

  it('never lets a choice skip connecting or levelling', () => {
    expect(guideStep('open', mount({ connection: 'error' }, 'aligned', 2), 'explore')).toBe('connect');
    expect(guideStep('open', mount(), 'explore')).toBe('level');
    expect(guideStep('open', mount({}, 'aligned', 1), 'explore')).toBe('explore');
    expect(guideStep('open', mount({}, 'aligned', 3), 'stars')).toBe('stars');
    expect(guideStep('open', mount({}, 'aligned', 3), 'location')).toBe('location');
  });
});

describe('wording', () => {
  it('describes directions', () => {
    expect(whereToLook({ az: 359, alt: 10 })).toBe('low in the north');
    expect(whereToLook({ az: 225, alt: 40 })).toBe('halfway up in the south-west');
    expect(whereToLook({ az: 90, alt: 60 })).toBe('high in the east');
    expect(whereToLook({ az: 90, alt: 80 })).toBe('almost straight up');
    expect(whereToLook({ az: 90, alt: -3 })).toBe('below the horizon');
  });
  it('explains connection errors', () => {
    expect(connectProblem(undefined)).toBeNull();
    expect(connectProblem('connect timeout to 1.2.3.4:2000')).toMatch(/Could not reach/);
    expect(connectProblem('Connection lost: connection closed')).toMatch(/Lost contact/);
  });
});

describe('chooseSimple', () => {
  it('is on in the installed app unless the user chose otherwise', () => {
    expect(isInstalledApp('Mozilla/5.0 Chrome/156.0 Electron/45.8.2 Safari/537.36')).toBe(true);
    expect(isInstalledApp('Mozilla/5.0 Chrome/156.0 Safari/537.36')).toBe(false);
    expect(chooseSimple('', null, true)).toBe(true);
    expect(chooseSimple('', null, false)).toBe(false);
    expect(chooseSimple('', '0', true)).toBe(false);
    expect(chooseSimple('?full', '1', true)).toBe(false);
    expect(chooseSimple('?mock&simple', '0', false)).toBe(true);
  });
});
