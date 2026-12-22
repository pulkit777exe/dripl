import { describe, expect, it } from 'vitest';
import { normalizeImportedElement } from '@/utils/export/normalize';

const imported = (over: Record<string, unknown> = {}) =>
  normalizeImportedElement(
    { id: 'e1', type: 'rectangle', x: 0, y: 0, width: 20, height: 30, ...over },
    {}
  );

describe('normalizeImportedElement — group membership', () => {
  it('reads groupId from the current string field', () => {
    expect(imported({ groupId: 'g1' })!.groupId).toBe('g1');
  });

  it('keeps groupId empty rather than reaching for the legacy array', () => {
    const element = imported({ groupId: 'current', groupIds: ['legacy'] });
    expect(element!.groupId).toBe('current');
    expect(element!.groupId).not.toBe('legacy');
  });

  it('preserves nested legacy groupIds with the outermost groupId', () => {
    expect(imported({ groupIds: ['g1', 'g2'] })).toMatchObject({
      groupId: 'g2',
      groupIds: ['g1', 'g2'],
    });
  });

  it('falls back to the legacy array when groupId is not a string', () => {
    expect(imported({ groupId: 7, groupIds: ['legacy'] })!.groupId).toBe('legacy');
    expect(imported({ groupId: null, groupIds: ['legacy'] })!.groupId).toBe('legacy');
    expect(imported({ groupId: 7 })?.groupId).toBeUndefined();
    expect(imported({ groupId: 7 })).not.toBeNull();
  });

  it('ignores a legacy array whose first entry is not a string', () => {
    expect(imported({ groupIds: [7, 'g1'] })?.groupId).toBeUndefined();
    expect(imported({ groupIds: [] })?.groupId).toBeUndefined();
  });

  it('leaves an element with no group information ungrouped', () => {
    expect(imported()?.groupId).toBeUndefined();
  });
});
