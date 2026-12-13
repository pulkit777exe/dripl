import type { DriplElement } from '@dripl/common';

export const CSV_COLUMNS = [
  'id',
  'type',
  'x',
  'y',
  'width',
  'height',
  'angle',
  'rotation',
  'opacity',
  'strokeColor',
  'backgroundColor',
  'fillColor',
  'strokeWidth',
  'strokeStyle',
  'fillStyle',
  'roughness',
  'seed',
  'version',
  'versionNonce',
  'updated',
  'isDeleted',
  'locked',
  'groupId',
  'zIndex',
  'fractionalIndex',
  'containerId',
  'labelId',
  'link',
  'flipHorizontal',
  'flipVertical',
] as const;

export const EXTRA_COLUMN = 'extra';

const COLUMN_SET: ReadonlySet<string> = new Set<string>(CSV_COLUMNS);

const FORMULA_LEAD = /^[=+@\t\r]|^-[0-9(]/;

export interface CsvOptions {
  neutraliseFormulas?: boolean;
}

function escapeField(value: string): string {
  if (/[",\r\n]/.test(value)) {
    return `"${value.replace(/"/g, '""')}"`;
  }
  return value;
}

function escapeFormulaField(value: string): string {
  return `"'${value.replace(/"/g, '""')}"`;
}

function escape(value: string, neutralise: boolean): string {
  return neutralise && FORMULA_LEAD.test(value) ? escapeFormulaField(value) : escapeField(value);
}

function scalarToCell(value: unknown): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : '';
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  if (typeof value === 'string') return value;
  return '';
}

function extraJson(element: DriplElement): string {
  const rest: Record<string, unknown> = {};
  for (const key of Object.keys(element).sort()) {
    if (COLUMN_SET.has(key)) continue;
    const value = element[key];
    if (value === undefined) continue;
    rest[key] = value;
  }
  return Object.keys(rest).length === 0 ? '' : JSON.stringify(rest);
}

export function buildCsv(elements: DriplElement[], options: CsvOptions = {}): string {
  const { neutraliseFormulas = true } = options;

  const header = [...CSV_COLUMNS, EXTRA_COLUMN].join(',');
  const rows = elements.map(element => {
    const cells = CSV_COLUMNS.map(column => {
      const value = element[column];
      const cell = scalarToCell(value);
      return escape(cell, neutraliseFormulas && typeof value === 'string');
    });
    cells.push(escapeField(extraJson(element)));
    return cells.join(',');
  });

  return [header, ...rows].join('\r\n');
}

export function exportToCsv(elements: DriplElement[]): Blob {
  return new Blob(['﻿', buildCsv(elements)], { type: 'text/csv;charset=utf-8' });
}
