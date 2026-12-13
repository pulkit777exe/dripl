import type { ActiveTool } from '@/lib/store';

export const LETTER_TOOLS: Record<string, ActiveTool> = {
  v: 'select',
  r: 'rectangle',
  d: 'diamond',
  e: 'ellipse',
  o: 'ellipse',
  p: 'freedraw',
  l: 'line',
  a: 'arrow',
  t: 'text',
  f: 'frame',
  x: 'eraser',
  h: 'hand',
};

export const NUMERIC_TOOLS: Record<string, ActiveTool> = {
  '1': 'select',
  '2': 'rectangle',
  '3': 'diamond',
  '4': 'ellipse',
  '5': 'arrow',
  '6': 'line',
  '7': 'freedraw',
  '8': 'text',
  '9': 'image',
  '0': 'eraser',
};

export type KeybindingAction =
  | { kind: 'tool'; tool: ActiveTool }
  | { kind: 'zoom-in' }
  | { kind: 'zoom-out' }
  | { kind: 'reset-view' }
  | { kind: 'undo' }
  | { kind: 'redo' }
  | { kind: 'select-all' }
  | { kind: 'find' }
  | { kind: 'copy' }
  | { kind: 'paste' }
  | { kind: 'duplicate' }
  | { kind: 'toggle-grid' }
  | { kind: 'group' }
  | { kind: 'ungroup' }
  | { kind: 'fit' }
  | { kind: 'send-backward' }
  | { kind: 'send-to-back' }
  | { kind: 'bring-forward' }
  | { kind: 'bring-to-front' }
  | { kind: 'delete-selection' }
  | { kind: 'escape' }
  | { kind: 'nudge'; dx: number; dy: number }
  | { kind: 'copy-style' }
  | { kind: 'paste-style' };

export interface KeybindingInput {
  key: string;
  cmdOrCtrl: boolean;
  altKey: boolean;
  shiftKey: boolean;
  readOnly: boolean;
  hasSelection: boolean;
}

export interface ResolvedKeybinding {
  action: KeybindingAction;
  preventDefault: boolean;
}

export function resolveKeybinding(input: KeybindingInput): ResolvedKeybinding | null {
  const { key, cmdOrCtrl, altKey, shiftKey, readOnly, hasSelection } = input;
  const plain = !cmdOrCtrl && !altKey && !shiftKey;

  if (plain) {
    const tool = LETTER_TOOLS[key];
    if (tool) return { action: { kind: 'tool', tool }, preventDefault: false };
    const numericTool = NUMERIC_TOOLS[key];
    if (numericTool) return { action: { kind: 'tool', tool: numericTool }, preventDefault: true };
  }

  if (!cmdOrCtrl && !altKey && (key === '+' || key === '=')) {
    return { action: { kind: 'zoom-in' }, preventDefault: true };
  }
  if (!cmdOrCtrl && !altKey && (key === '-' || key === '_')) {
    return { action: { kind: 'zoom-out' }, preventDefault: true };
  }

  if (cmdOrCtrl && key === 'z') {
    if (readOnly) return null;
    return { action: shiftKey ? { kind: 'redo' } : { kind: 'undo' }, preventDefault: true };
  }
  if (cmdOrCtrl && key === 'y') {
    if (readOnly) return null;
    return { action: { kind: 'redo' }, preventDefault: true };
  }
  if (cmdOrCtrl && key === 'a') {
    return { action: { kind: 'select-all' }, preventDefault: true };
  }
  if (cmdOrCtrl && shiftKey && key === 'f') {
    return { action: { kind: 'fit' }, preventDefault: true };
  }
  if (cmdOrCtrl && key === 'f') {
    return { action: { kind: 'find' }, preventDefault: true };
  }
  if (cmdOrCtrl && shiftKey && key === 'c') {
    return { action: { kind: 'copy-style' }, preventDefault: true };
  }
  if (cmdOrCtrl && shiftKey && key === 'v') {
    if (readOnly) return null;
    return { action: { kind: 'paste-style' }, preventDefault: true };
  }
  if (cmdOrCtrl && key === 'c') {
    return { action: { kind: 'copy' }, preventDefault: true };
  }
  if (cmdOrCtrl && key === 'v') {
    if (readOnly) return null;
    return { action: { kind: 'paste' }, preventDefault: true };
  }
  if (cmdOrCtrl && key === 'd') {
    if (readOnly) return null;
    return { action: { kind: 'duplicate' }, preventDefault: true };
  }
  if (cmdOrCtrl && altKey && key === 'g') {
    return { action: { kind: 'toggle-grid' }, preventDefault: true };
  }
  if (cmdOrCtrl && key === 'g') {
    if (readOnly) return null;
    return { action: shiftKey ? { kind: 'ungroup' } : { kind: 'group' }, preventDefault: true };
  }
  if (cmdOrCtrl && key === '0') {
    return { action: { kind: 'fit' }, preventDefault: true };
  }
  if (cmdOrCtrl && shiftKey && key === 'h') {
    return { action: { kind: 'reset-view' }, preventDefault: true };
  }

  if (key === '[') {
    if (readOnly) return null;
    return {
      action: cmdOrCtrl ? { kind: 'send-to-back' } : { kind: 'send-backward' },
      preventDefault: true,
    };
  }
  if (key === ']') {
    if (readOnly) return null;
    return {
      action: cmdOrCtrl ? { kind: 'bring-to-front' } : { kind: 'bring-forward' },
      preventDefault: true,
    };
  }

  if (key === 'delete' || key === 'backspace') {
    if (readOnly || !hasSelection) return null;
    return { action: { kind: 'delete-selection' }, preventDefault: true };
  }

  if (key === 'escape') {
    return { action: { kind: 'escape' }, preventDefault: false };
  }

  if (!cmdOrCtrl && !altKey) {
    const step = shiftKey ? 10 : 1;
    if (key === 'arrowup' || key === 'arrowdown' || key === 'arrowleft' || key === 'arrowright') {
      if (readOnly || !hasSelection) return null;
      const dx = key === 'arrowleft' ? -step : key === 'arrowright' ? step : 0;
      const dy = key === 'arrowup' ? -step : key === 'arrowdown' ? step : 0;
      return { action: { kind: 'nudge', dx, dy }, preventDefault: true };
    }
  }

  return null;
}
