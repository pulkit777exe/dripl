import { describe, expect, it } from 'vitest';
import type { DriplElement } from '@dripl/common';
import { buildCsv, exportToCsv, CSV_COLUMNS, EXTRA_COLUMN } from '@/utils/export/csv';
import type { CsvOptions } from '@/utils/export/csv';
import { exportCanvas } from '@/utils/export/serialization';

class Rfc4180Error extends Error {}

interface CsvField {
  readonly raw: string;
  readonly value: string;
}

type CsvRecord = readonly CsvField[];
type CsvDocument = readonly CsvRecord[];

function parseCsvFields(text: string): CsvDocument {
  const records: CsvRecord[] = [];
  let record: CsvField[] = [];
  let field = '';
  let raw = '';
  let quoted = false;
  let index = 0;

  const endField = () => {
    record.push({ raw, value: field });
    field = '';
    raw = '';
  };
  const endRecord = () => {
    record.push({ raw, value: field });
    records.push(record);
    record = [];
    field = '';
    raw = '';
  };

  while (index < text.length) {
    const char = text[index]!;

    if (quoted) {
      if (char !== '"') {
        field += char;
        raw += char;
        index += 1;
        continue;
      }
      if (text[index + 1] === '"') {
        field += '"';
        raw += '""';
        index += 2;
        continue;
      }
      quoted = false;
      index += 1;
      raw += '"';
      const next = text[index];
      if (next !== undefined && next !== ',' && next !== '\r' && next !== '\n') {
        throw new Rfc4180Error(`unexpected ${JSON.stringify(next)} after a closing quote`);
      }
      continue;
    }

    if (char === '"') {
      if (field !== '') {
        throw new Rfc4180Error('a quote may only open a field, not appear inside one');
      }
      quoted = true;
      raw += '"';
      index += 1;
      continue;
    }

    if (char === ',') {
      endField();
      index += 1;
      continue;
    }

    if (char === '\r' || char === '\n') {
      if (char === '\r' && text[index + 1] === '\n') index += 1;
      index += 1;
      endRecord();
      continue;
    }

    field += char;
    raw += char;
    index += 1;
  }

  if (quoted) throw new Rfc4180Error('unterminated quoted field');
  if (field !== '' || raw !== '' || record.length > 0) endRecord();

  return records;
}

function parseCsv(text: string): string[][] {
  return parseCsvFields(text).map(record => record.map(field => field.value));
}

const BOM = '﻿';

const rect = (over: Record<string, unknown> = {}): DriplElement =>
  ({
    id: 'e1',
    type: 'rectangle',
    x: 0,
    y: 0,
    width: 10,
    height: 10,
    ...over,
  }) as unknown as DriplElement;

const textElement = (text: string, over: Record<string, unknown> = {}): DriplElement =>
  rect({ type: 'text', text, originalText: text, fontSize: 20, ...over });

const HEADER = [...CSV_COLUMNS, EXTRA_COLUMN];

const columnAt = (name: string): number => {
  const index = CSV_COLUMNS.indexOf(name as (typeof CSV_COLUMNS)[number]);
  if (index !== -1) return index;
  if (name === EXTRA_COLUMN) return CSV_COLUMNS.length;
  throw new Error(`${name} is neither a column nor the extra column`);
};

const EXTRA_AT = CSV_COLUMNS.length;

function readBlob(blob: Blob): Promise<string> {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      resolve(new TextDecoder('utf-8', { ignoreBOM: true }).decode(reader.result as ArrayBuffer));
    };
    reader.onerror = () => reject(reader.error);
    reader.readAsArrayBuffer(blob);
  });
}

const records = (csv: string): string[][] => parseCsv(csv);

const rowOf = (element: DriplElement, options?: CsvOptions): CsvRecord => {
  const parsed = parseCsvFields(buildCsv([element], options));
  expect(parsed).toHaveLength(2);
  return parsed[1]!;
};

const extraOf = (element: DriplElement, options?: CsvOptions): Record<string, unknown> => {
  const value = rowOf(element, options)[EXTRA_AT]!.value;
  return JSON.parse(value) as Record<string, unknown>;
};

const rawCell = (element: DriplElement, column: string, options?: CsvOptions): string =>
  rowOf(element, options)[columnAt(column)]!.raw;

const cell = (element: DriplElement, column: string, options?: CsvOptions): string =>
  rowOf(element, options)[columnAt(column)]!.value;

const crlfCount = (text: string): number => text.split('\r\n').length - 1;

const bareLfCount = (text: string): number => text.replaceAll('\r\n', '').split('\n').length - 1;

const STRING_COLUMNS = ['id', 'strokeColor', 'groupId', 'link'] as const;

describe('the RFC 4180 reader used by this file', () => {
  it('reads a bare document', () => {
    expect(parseCsv('a,b\r\n1,2\r\n')).toEqual([
      ['a', 'b'],
      ['1', '2'],
    ]);
  });

  it('rejects a quote inside an unquoted field, which is how a missing escape shows up', () => {
    expect(() => parseCsv('ab"c",d')).toThrow(Rfc4180Error);
    expect(() => parseCsv('a,"b"c,d')).toThrow(Rfc4180Error);
  });

  it('rejects an unterminated quoted field', () => {
    expect(() => parseCsv('a,"b')).toThrow(Rfc4180Error);
  });

  it('un-escapes a doubled quote, so quoting is not lossy', () => {
    expect(parseCsv('a,"say ""hi""",c')).toEqual([['a', 'say "hi"', 'c']]);
  });
});

describe('CSV_COLUMNS and EXTRA_COLUMN', () => {
  it('opens with the column list followed by extra, in order', () => {
    expect(buildCsv([])).toBe(HEADER.join(','));
  });

  it('lists no column twice, which would make the header and the cells disagree', () => {
    const seen = new Set<string>(CSV_COLUMNS);
    expect(seen.size).toBe(CSV_COLUMNS.length);
  });

  it('does not include extra among the columns', () => {
    expect(CSV_COLUMNS).not.toContain(EXTRA_COLUMN);
  });

  it('gives every element exactly one cell per column plus extra', () => {
    const csv = buildCsv([rect({ id: 'a' }), rect({ id: 'b' }), textElement('hi', { id: 'c' })]);
    const parsed = records(csv);

    expect(parsed).toHaveLength(4);
    for (const record of parsed) expect(record).toHaveLength(HEADER.length);
  });
});

describe('buildCsv — RFC 4180 escaping', () => {
  it('quotes a field holding a comma, a quote and a newline, and keeps it one field', () => {
    const element = textElement('He said "hi",\nthen left');
    const csv = buildCsv([element]);
    const parsed = records(csv);

    expect(parsed).toHaveLength(2);
    expect(parsed[0]).toEqual(HEADER);
    expect(parsed[1]).toHaveLength(HEADER.length);
    expect(extraOf(element)['text']).toBe('He said "hi",\nthen left');
    expect(crlfCount(csv)).toBe(1);
  });

  it('keeps a raw CR or LF inside a quoted cell rather than starting a new record', () => {
    for (const brk of ['\n', '\r\n', '\r']) {
      const element = rect({ strokeColor: `a${brk}b` });
      const csv = buildCsv([element]);
      const parsed = records(csv);

      expect(parsed).toHaveLength(2);
      expect(parsed[1]).toHaveLength(HEADER.length);
      expect(cell(element, 'strokeColor')).toBe(`a${brk}b`);
    }
  });

  it('leaves an ordinary field unquoted, so the common case stays readable', () => {
    const csv = buildCsv([rect({ id: 'plain' })]);
    const row = records(csv)[1]!;

    expect(row[0]).toBe('plain');
    expect(csv).not.toContain('"');
    expect(crlfCount(csv)).toBe(1);
  });

  it('separates records with CRLF, never a bare LF', () => {
    const csv = buildCsv([rect({ id: 'a' }), rect({ id: 'b' }), rect({ id: 'c' })]);

    expect(crlfCount(csv)).toBe(3);
    expect(bareLfCount(csv)).toBe(0);
    expect(csv.startsWith(`${HEADER.join(',')}\r\n`)).toBe(true);
  });

  it('writes no trailing record break', () => {
    const csv = buildCsv([rect({ id: 'a' }), rect({ id: 'b' })]);

    expect(crlfCount(csv)).toBe(2);
    expect(csv.endsWith('\r\n')).toBe(false);
  });

  it('emits the header alone for an empty scene', () => {
    const parsed = records(buildCsv([]));

    expect(parsed).toEqual([HEADER]);
    expect(crlfCount(buildCsv([]))).toBe(0);
  });
});

describe('buildCsv — the extra column', () => {
  it('collects every field that is not a column, including unknown ones', () => {
    const element = rect({
      text: 'kept',
      fontSize: 32,
      points: [
        [0, 0],
        [1, 1],
      ],
      customFlag: true,
      nested: { deep: { deeper: 1 } },
    });

    expect(extraOf(element)).toEqual({
      text: 'kept',
      fontSize: 32,
      points: [
        [0, 0],
        [1, 1],
      ],
      customFlag: true,
      nested: { deep: { deeper: 1 } },
    });
  });

  it('never repeats a column as JSON', () => {
    const allColumns = rect({
      id: 'a',
      x: -50,
      locked: true,
      strokeColor: '#fff',
      fractionalIndex: 'a1',
    });

    expect(rowOf(allColumns)[EXTRA_AT]!.value).toBe('');

    const withExtra = rowOf(rect({ id: 'a', x: -50, fontSize: 12 }))[EXTRA_AT]!.value;

    expect(JSON.parse(withExtra) as object).toEqual({ fontSize: 12 });
    for (const column of CSV_COLUMNS) expect(withExtra).not.toContain(`"${column}":`);
  });

  it('writes an empty cell when an element has no non-column fields', () => {
    const row = rowOf(rect({ id: 'a' }));

    expect(row[EXTRA_AT]!.raw).toBe('');
    expect(row[EXTRA_AT]!.value).toBe('');
  });

  it('sorts its keys, so the same element serialises identically whatever order it was built in', () => {
    const forward = Object.fromEntries([
      ['id', 'e1'],
      ['type', 'rectangle'],
      ['x', 1],
      ['y', 2],
      ['width', 3],
      ['height', 4],
      ['zeta', 'z'],
      ['alpha', 'a'],
      ['mid', 'm'],
    ]) as unknown as DriplElement;
    const backward = Object.fromEntries(
      [...Object.entries(forward)].reverse()
    ) as unknown as DriplElement;

    expect(Object.keys(forward)).not.toEqual(Object.keys(backward));
    expect(buildCsv([forward])).toBe(buildCsv([backward]));
    expect(Object.keys(JSON.parse(rowOf(forward)[EXTRA_AT]!.value) as object)).toEqual([
      'alpha',
      'mid',
      'zeta',
    ]);
  });

  it('omits a field whose value is undefined, and empties the cell when nothing is left', () => {
    const onlyUndefined = rect({ note: undefined, other: 1 });

    expect(extraOf(onlyUndefined)).toEqual({ other: 1 });
    expect(onlyUndefined).toHaveProperty('note');
    expect(rowOf(rect({ note: undefined }))[EXTRA_AT]!.value).toBe('');
  });

  it('keeps a field whose value is null, which is not the same as absent', () => {
    expect(extraOf(rect({ roundness: null }))).toEqual({ roundness: null });
  });

  it('is never formula-neutralised, because JSON always starts with a brace', () => {
    const element = textElement('=1+1');

    expect(cell(element, EXTRA_COLUMN)).not.toContain("'");
    expect(rawCell(element, EXTRA_COLUMN)).toContain('{');
    expect(extraOf(element)['text']).toBe('=1+1');
  });
});

describe('buildCsv — scalar cells', () => {
  it('renders a non-finite number as an empty cell, not as NaN or Infinity', () => {
    const nonFinite = [
      { value: Number.NaN, why: 'NaN' },
      { value: Number.POSITIVE_INFINITY, why: '+Infinity' },
      { value: Number.NEGATIVE_INFINITY, why: '-Infinity, which also leads with -' },
    ];

    for (const { value, why } of nonFinite) {
      const element = rect({ x: value, y: value, width: value, height: value });
      const row = rowOf(element);

      expect(
        row.slice(columnAt('x'), columnAt('height') + 1).map(f => f.value),
        why
      ).toEqual(['', '', '', '']);
      expect(buildCsv([element]), why).not.toMatch(/NaN|Infinity/);
      expect(row[0]!.value).toBe('e1');
    }
  });

  it('renders a boolean as true or false', () => {
    const element = rect({ locked: true, isDeleted: false, flipHorizontal: 1 });

    expect(cell(element, 'locked')).toBe('true');
    expect(cell(element, 'isDeleted')).toBe('false');
    expect(cell(element, 'flipHorizontal')).toBe('1');
  });

  it('renders undefined and null as empty cells', () => {
    const element = rect({ groupId: undefined, link: null, strokeColor: '#000' });

    expect(cell(element, 'groupId')).toBe('');
    expect(cell(element, 'link')).toBe('');
    expect(cell(element, 'strokeColor')).toBe('#000');
  });

  it('renders a non-scalar as an empty cell rather than [object Object]', () => {
    const element = rect({ x: { a: 1 }, y: [1, 2], width: () => 1, height: Symbol('s') });

    expect(
      rowOf(element)
        .slice(columnAt('x'), columnAt('height') + 1)
        .map(f => f.value)
    ).toEqual(['', '', '', '']);
    expect(buildCsv([element])).not.toContain('[object Object]');
  });
});

describe('buildCsv — formula neutralisation', () => {
  it('prefixes a leading =, +, @, tab or CR with an apostrophe outside the quotes', () => {
    const leads = [
      { value: '=1+1', why: 'equals' },
      { value: '+1+1', why: 'plus' },
      { value: '@SUM(1)', why: 'at' },
      { value: '\t=value', why: 'tab' },
      { value: '\rvalue', why: 'carriage return' },
    ];

    for (const { value, why } of leads) {
      const element = rect({ link: value });

      expect(rawCell(element, 'link'), why).toBe(`"'${value}"`);
      expect(cell(element, 'link'), why).toBe(`'${value}`);
    }
  });

  it('neutralises a leading hyphen only before a digit or an open paren', () => {
    const bullet = rect({ link: '- item' });
    const numeric = rect({ link: '-1' });
    const expression = rect({ link: '-(1+2)' });

    expect(rawCell(bullet, 'link')).toBe('- item');
    expect(cell(bullet, 'link')).toBe('- item');
    expect(rawCell(numeric, 'link')).toBe(`"'-1"`);
    expect(cell(numeric, 'link')).toBe("'-1");
    expect(rawCell(expression, 'link')).toBe(`"'-(1+2)"`);
    expect(cell(expression, 'link')).toBe("'-(1+2)");
  });

  it('leaves a negative number alone, so a left-positioned element keeps its x', () => {
    const element = rect({ x: -50, y: -12.5 });

    expect(cell(element, 'x')).toBe('-50');
    expect(cell(element, 'y')).toBe('-12.5');
    expect(buildCsv([element])).not.toContain("'-");
    expect(rawCell(rect({ link: '-50' }), 'link')).toBe(`"'-50"`);
    expect(cell(rect({ link: '-50' }), 'link')).toBe("'-50");
  });

  it('quotes a neutralised formula with the apostrophe outside, so =SUM("a") stays a formula', () => {
    const element = rect({ link: '=SUM("a")' });

    expect(rawCell(element, 'link')).toBe('"\'=SUM(""a"")"');
    expect(cell(element, 'link')).toBe('\'=SUM("a")');
  });

  it('neutralises in every string column, not just one', () => {
    for (const column of STRING_COLUMNS) {
      const element = rect({ [column]: '=cmd' });

      expect(cell(element, column)).toBe("'=cmd");
    }
  });

  it('passes the raw value through when neutraliseFormulas is false', () => {
    const formula = rect({ link: '=SUM("a")' });
    const bullet = rect({ link: '- item' });

    expect(rawCell(formula, 'link', { neutraliseFormulas: false })).toBe('"=SUM(""a"")"');
    expect(cell(formula, 'link', { neutraliseFormulas: false })).toBe('=SUM("a")');
    expect(cell(bullet, 'link', { neutraliseFormulas: false })).toBe('- item');
    expect(buildCsv([formula], { neutraliseFormulas: false })).not.toContain("'");
    expect(buildCsv([textElement('a,"b"')], { neutraliseFormulas: false })).toContain('""');
  });
});

describe('exportToCsv', () => {
  it('prepends a UTF-8 BOM, so Excel reads the file as UTF-8', async () => {
    const blob = exportToCsv([textElement('café — naïve', { id: 't1' })]);
    const text = await readBlob(blob);

    expect(text.charCodeAt(0)).toBe(0xfeff);
    expect(text.startsWith(BOM)).toBe(true);
    expect(text.slice(1)).toContain('café');
  });

  it('declares text/csv with the utf-8 charset', () => {
    expect(exportToCsv([]).type).toBe('text/csv;charset=utf-8');
  });

  it('is buildCsv behind the BOM, and nothing else', async () => {
    const elements = [rect({ id: 'a' }), textElement('x,y', { id: 'b' })];
    const text = await readBlob(exportToCsv(elements));

    expect(text).toBe(`${BOM}${buildCsv(elements)}`);
  });

  it('keeps the BOM out of buildCsv, whose output is directly assertable', async () => {
    expect(buildCsv([]).startsWith('id,')).toBe(true);
    expect(buildCsv([])).not.toContain(BOM);
    expect((await readBlob(exportToCsv([]))).charCodeAt(0)).toBe(0xfeff);
  });
});

describe('exportCanvas — the csv route', () => {
  it('returns the CSV blob', async () => {
    const elements = [rect({ id: 'a' }), textElement('x,"y"\nz', { id: 'b' })];
    const blob = await Promise.resolve(exportCanvas('csv', elements));
    const text = await readBlob(blob);

    expect(blob.type).toBe('text/csv;charset=utf-8');
    expect(text).toBe(`${BOM}${buildCsv(elements)}`);

    const parsed = records(text.replace(BOM, ''));

    expect(parsed).toHaveLength(3);
    expect(parsed[0]).toEqual(HEADER);
    expect(parsed[2]).toHaveLength(HEADER.length);
    expect(JSON.parse(parsed[2]![EXTRA_AT]!)['text']).toBe('x,"y"\nz');
  });

  it('returns the blob synchronously, like svg and dripl and unlike png', () => {
    const raw = exportCanvas('csv', [rect({ id: 'a' })]) as Blob;

    expect(raw).toBeInstanceOf(Blob);
    expect((raw as unknown as { then?: unknown }).then).toBeUndefined();
  });

  it('still refuses pdf, which the union does not include', () => {
    const unchecked = 'pdf' as Parameters<typeof exportCanvas>[0];

    expect(() => exportCanvas(unchecked, [rect({ id: 'a' })])).toThrow(
      /unsupported export format: "pdf"/i
    );
  });
});
