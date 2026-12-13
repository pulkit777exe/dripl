'use client';

import { useCallback } from 'react';
import { useCanvasStore } from '@/lib/store';
import { logError } from '@dripl/common';
import { downloadBlob, exportCanvas, exportToDripl, parseDriplDocument } from '@/utils/export';
import { applyRestoredAppState, restoreAppState } from '@/lib/scene';
import { buildRasterExportOptions, exportFileName } from '@/lib/export-options';
import { resolveCanvasBackground, resolveDisplayTheme } from '@/lib/canvas/background';

export function useTopBarFileOps({ onActionDone }: { onActionDone: () => void }) {
  const fileId = useCanvasStore(state => state.fileId);
  const fileName = useCanvasStore(state => state.fileName);
  const zoom = useCanvasStore(state => state.zoom);
  const panX = useCanvasStore(state => state.panX);
  const panY = useCanvasStore(state => state.panY);
  const gridEnabled = useCanvasStore(state => state.gridEnabled);
  const gridSize = useCanvasStore(state => state.gridSize);
  const canvasBackground = useCanvasStore(state => state.canvasBackground);
  const theme = useCanvasStore(state => state.theme);
  const setElements = useCanvasStore(state => state.setElements);
  const setSelectedIds = useCanvasStore(state => state.setSelectedIds);
  const setZoom = useCanvasStore(state => state.setZoom);
  const setPan = useCanvasStore(state => state.setPan);
  const setGridEnabled = useCanvasStore(state => state.setGridEnabled);
  const setGridSize = useCanvasStore(state => state.setGridSize);
  const setCanvasBackground = useCanvasStore(state => state.setCanvasBackground);
  const setTheme = useCanvasStore(state => state.setTheme);
  const setFileMetadata = useCanvasStore(state => state.setFileMetadata);

  const handleResetCanvas = useCallback(() => {
    if (useCanvasStore.getState().readOnly) return;
    if (confirm('Clear this canvas? You can undo this.')) {
      useCanvasStore.getState().setElements([]);
    }
    onActionDone();
  }, [onActionDone]);

  const handleSaveToFile = useCallback(() => {
    const elements = useCanvasStore.getState().elements;
    const blob = exportToDripl(elements, {
      zoom,
      panX,
      panY,
      gridEnabled,
      gridSize,
      canvasBackground,
      theme,
      fileName,
    });
    const safeName = (fileName || 'untitled').replace(/[^a-z0-9-_]+/gi, '-').toLowerCase();
    downloadBlob(blob, `${safeName || 'untitled'}.dripl`);
    onActionDone();
  }, [zoom, panX, panY, gridEnabled, gridSize, canvasBackground, theme, fileName, onActionDone]);

  const handleOpenFile = useCallback(() => {
    if (useCanvasStore.getState().readOnly) return;
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.dripl,application/json';
    input.onchange = async event => {
      const file = (event.target as HTMLInputElement).files?.[0];
      if (!file) return;
      try {
        const raw = await file.text();
        const current = useCanvasStore.getState();
        if (current.readOnly || current.fileId !== fileId) return;
        const document = parseDriplDocument(raw);
        if (document.partial) {
          throw new Error(
            `${document.dropped} element(s) in this file could not be read.`
          );
        }

        setElements(document.elements);
        setSelectedIds(new Set<string>());
        applyRestoredAppState(restoreAppState(document.appState), {
          setZoom,
          setPan,
          setGridEnabled,
          setGridSize,
          setCanvasBackground,
          setTheme,
        });
        setFileMetadata(fileId, file.name.replace(/\.dripl$/i, ''));
      } catch (error) {
        logError('Failed to open .dripl file:', error);
        alert('Could not open this file. Please choose a valid .dripl file.');
      }
    };
    input.click();
    onActionDone();
  }, [
    fileId,
    onActionDone,
    setElements,
    setSelectedIds,
    setZoom,
    setPan,
    setGridEnabled,
    setGridSize,
    setCanvasBackground,
    setTheme,
    setFileMetadata,
  ]);

  const handleExportImage = useCallback(async () => {
    try {
      const elements = useCanvasStore.getState().elements;
      const displayTheme = resolveDisplayTheme(theme);
      const exportBackground = resolveCanvasBackground(canvasBackground, displayTheme);
      const blob = await Promise.resolve(
        exportCanvas('png', elements, buildRasterExportOptions({}, exportBackground, displayTheme))
      );
      downloadBlob(blob, exportFileName('png'));
    } catch (error) {
      logError('PNG export failed:', error);
      alert('Failed to export PNG image.');
    } finally {
      onActionDone();
    }
  }, [canvasBackground, theme, onActionDone]);

  return { handleResetCanvas, handleSaveToFile, handleOpenFile, handleExportImage };
}
