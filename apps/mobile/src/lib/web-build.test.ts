import { describe, expect, it } from 'vitest';
import { isBuildId, newerBuild } from './web-build';

describe('web build ids', () => {
  it('accepts only a 12-digit build id', () => {
    expect(isBuildId('0123456789ab')).toBe(true);
    expect(isBuildId('__SW_VERSION__')).toBe(false);
    expect(isBuildId('0123456789AB')).toBe(false);
    expect(isBuildId(undefined)).toBe(false);
  });

  it('reports a different build on the server', () => {
    expect(newerBuild('0123456789ab', { build: 'ba9876543210' })).toBe('ba9876543210');
  });

  it('stays quiet for the same build, a development page or a broken file', () => {
    expect(newerBuild('0123456789ab', { build: '0123456789ab' })).toBeNull();
    expect(newerBuild('__SW_VERSION__', { build: 'ba9876543210' })).toBeNull();
    expect(newerBuild('0123456789ab', '<!doctype html>')).toBeNull();
    expect(newerBuild('0123456789ab', null)).toBeNull();
    expect(newerBuild('0123456789ab', { build: 42 })).toBeNull();
  });
});
