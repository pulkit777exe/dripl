import { describe, expect, it } from 'vitest';
import { resolveKeybinding, type KeybindingInput } from '@/lib/canvas/keybindings';

const input = (key: string, extra: Partial<KeybindingInput> = {}): KeybindingInput => ({
  key,
  cmdOrCtrl: false,
  altKey: false,
  shiftKey: false,
  readOnly: false,
  hasSelection: true,
  ...extra,
});

const refused = (key: string, extra: Partial<KeybindingInput> = {}): boolean =>
  resolveKeybinding(input(key, { readOnly: true, ...extra })) === null;

describe('redo is refused read-only, and undo with it', () => {
  it('refuses Cmd/Ctrl+Y but honours it with write access', () => {
    expect(resolveKeybinding(input('y', { cmdOrCtrl: true }))).toEqual({
      action: { kind: 'redo' },
      preventDefault: true,
    });
    expect(refused('y', { cmdOrCtrl: true })).toBe(true);
  });

  it('refuses redo under every modifier that still routes to the redo branch', () => {
    expect(refused('y', { cmdOrCtrl: true, shiftKey: true })).toBe(true);
    expect(refused('y', { cmdOrCtrl: true, altKey: true })).toBe(true);
  });

  it('still refuses undo read-only, so the two history chords agree', () => {
    expect(refused('z', { cmdOrCtrl: true })).toBe(true);
    expect(refused('z', { cmdOrCtrl: true, shiftKey: true })).toBe(true);
  });
});

describe('z-order keys are refused read-only', () => {
  it('refuses [ and ] with write access allowed, in both the plain and Cmd forms', () => {
    expect(resolveKeybinding(input('['))?.action).toEqual({ kind: 'send-backward' });
    expect(resolveKeybinding(input('[', { cmdOrCtrl: true }))?.action).toEqual({
      kind: 'send-to-back',
    });
    expect(resolveKeybinding(input(']'))?.action).toEqual({ kind: 'bring-forward' });
    expect(resolveKeybinding(input(']', { cmdOrCtrl: true }))?.action).toEqual({
      kind: 'bring-to-front',
    });

    expect(refused('[')).toBe(true);
    expect(refused('[', { cmdOrCtrl: true })).toBe(true);
    expect(refused(']')).toBe(true);
    expect(refused(']', { cmdOrCtrl: true })).toBe(true);
  });

  it('does not gate z-order on having a selection', () => {
    expect(resolveKeybinding(input('[', { hasSelection: false }))?.action).toEqual({
      kind: 'send-backward',
    });
    expect(resolveKeybinding(input(']', { hasSelection: false }))?.action).toEqual({
      kind: 'bring-forward',
    });
    expect(refused('[', { hasSelection: false })).toBe(true);
  });

  it('refuses z-order even under Shift and Alt, which never changed the chord', () => {
    expect(refused('[', { shiftKey: true })).toBe(true);
    expect(refused('[', { altKey: true })).toBe(true);
    expect(refused(']', { shiftKey: true })).toBe(true);
    expect(refused(']', { altKey: true })).toBe(true);
  });
});

describe('read-only permits every chord that only reads', () => {
  it('keeps view, selection and clipboard-read chords available', () => {
    expect(resolveKeybinding(input('a', { cmdOrCtrl: true, readOnly: true }))?.action).toEqual({
      kind: 'select-all',
    });
    expect(resolveKeybinding(input('c', { cmdOrCtrl: true, readOnly: true }))?.action).toEqual({
      kind: 'copy',
    });
    expect(
      resolveKeybinding(input('c', { cmdOrCtrl: true, shiftKey: true, readOnly: true }))?.action
    ).toEqual({ kind: 'copy-style' });
    expect(resolveKeybinding(input('f', { cmdOrCtrl: true, readOnly: true }))?.action).toEqual({
      kind: 'find',
    });
    expect(
      resolveKeybinding(input('f', { cmdOrCtrl: true, shiftKey: true, readOnly: true }))?.action
    ).toEqual({ kind: 'fit' });
    expect(resolveKeybinding(input('0', { cmdOrCtrl: true, readOnly: true }))?.action).toEqual({
      kind: 'fit',
    });
    expect(
      resolveKeybinding(input('h', { cmdOrCtrl: true, shiftKey: true, readOnly: true }))?.action
    ).toEqual({ kind: 'reset-view' });
    expect(
      resolveKeybinding(input('g', { cmdOrCtrl: true, altKey: true, readOnly: true }))?.action
    ).toEqual({ kind: 'toggle-grid' });
  });

  it('keeps zoom, escape, tool selection and deletion-by-selection decisions intact', () => {
    expect(resolveKeybinding(input('+', { readOnly: true }))?.action).toEqual({ kind: 'zoom-in' });
    expect(resolveKeybinding(input('-', { readOnly: true }))?.action).toEqual({
      kind: 'zoom-out',
    });
    expect(resolveKeybinding(input('r', { readOnly: true }))).toEqual({
      action: { kind: 'tool', tool: 'rectangle' },
      preventDefault: false,
    });
    expect(resolveKeybinding(input('escape', { readOnly: true }))).toEqual({
      action: { kind: 'escape' },
      preventDefault: false,
    });
    expect(refused('delete')).toBe(true);
    expect(refused('backspace')).toBe(true);
    expect(refused('arrowup')).toBe(true);
    expect(refused('v', { cmdOrCtrl: true, shiftKey: true })).toBe(true);
    expect(refused('v', { cmdOrCtrl: true })).toBe(true);
    expect(refused('d', { cmdOrCtrl: true })).toBe(true);
    expect(refused('g', { cmdOrCtrl: true })).toBe(true);
    expect(refused('g', { cmdOrCtrl: true, shiftKey: true })).toBe(true);
  });
});
