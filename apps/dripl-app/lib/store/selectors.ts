import type { CanvasStoreState } from './types';

export function selectEraserCursorPosition(
  state: CanvasStoreState
): CanvasStoreState['cursorPosition'] {
  return state.activeTool === 'eraser' ? state.cursorPosition : null;
}
