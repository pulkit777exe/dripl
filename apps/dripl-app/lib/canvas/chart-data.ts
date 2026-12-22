import type { ChartData, ChartKind, ChartOptions, DriplElement, Point } from '@dripl/common';
import { createTextElement } from '@/utils/tools/text';

export type { ChartData, ChartKind, ChartOptions } from '@dripl/common';

function splitRow(row: string, separator: string): string[] | null {
  const cells: string[] = [];
  let value = '';
  let quoted = false;
  let closedQuote = false;
  for (let i = 0; i < row.length; i++) {
    const char = row[i]!;
    if (char === '"') {
      if (quoted && row[i + 1] === '"') {
        value += '"';
        i++;
      } else if (quoted) {
        quoted = false;
        closedQuote = true;
      } else {
        if (value.trim() || closedQuote) return null;
        quoted = true;
      }
    } else if (char === separator && !quoted) {
      cells.push(value.trim());
      value = '';
      closedQuote = false;
    } else {
      if (closedQuote && char.trim()) return null;
      value += char;
    }
  }
  if (quoted) return null;
  cells.push(value.trim());
  return cells;
}

const numeric = (value: string) =>
  /^[-+]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[-+]?\d+)?$/i.test(value) &&
  Number.isFinite(Number(value)) &&
  Math.abs(Number(value)) <= 1e12;

// Recognize only rectangular, unambiguous labelled numeric tables. Other clipboard
// text remains ordinary text, including partial and unsupported tables.
export function parseChartData(text: string): ChartData | null {
  if (text.length > 10_000) return null;
  const lines = text.replace(/^\r?\n|\r?\n$/g, '').split(/\r?\n/);
  if (lines.length < 2 || lines.length > 41) return null;
  const separator = lines[0]!.includes('\t') ? '\t' : lines[0]!.includes(',') ? ',' : ';';
  const rows = lines.map(line => splitRow(line, separator));
  const first = rows[0];
  if (
    !first ||
    first.length < 2 ||
    first.length > 5 ||
    rows.some(
      (row, rowIndex) =>
        !row ||
        row.length !== first.length ||
        row.some((cell, column) => (!cell && (rowIndex !== 0 || column !== 0)) || cell.length > 60)
    )
  )
    return null;
  const data = rows as string[][];
  const hasHeader = first.slice(1).every(value => !numeric(value));
  if (!hasHeader && !first[0]) return null;
  const values = hasHeader ? data.slice(1) : data;
  if (!values.length || values.length > 40 || values.some(row => !row.slice(1).every(numeric)))
    return null;
  const labels = values.map(row => row[0]!);
  if (!hasHeader && labels.every(numeric)) return null;
  return {
    labels,
    series: first.slice(1).map((name, index) => ({
      name: hasHeader ? name : `Series ${index + 1}`,
      values: values.map(row => Number(row[index + 1])),
    })),
  };
}

const COLORS = ['#4263eb', '#e8590c', '#087f5b', '#ae3ec9'];

export function supportsRadar(data: ChartData): boolean {
  return data.labels.length >= 3 && data.labels.length <= 12;
}

export function chartElements(
  data: ChartData,
  kind: ChartKind,
  options: ChartOptions = {}
): DriplElement[] {
  const result: DriplElement[] = [];
  const groupId = 'chart-group';
  let index = 0;
  const base = (strokeColor: string) => ({
    id: `chart-${index++}`,
    groupId,
    strokeColor,
    opacity: 1,
    roughness: 0,
    strokeWidth: 2,
  });
  const label = (text: string, x: number, y: number, width = 110, color = '#495057') => {
    result.push({
      ...createTextElement(
        { position: { x, y }, text, fontSize: 14, fontFamily: 'sans-serif' },
        base(color)
      ),
      width,
      height: 22,
      textAlign: 'center',
    });
  };
  const line = (points: Point[], color: string) => {
    const x = Math.min(...points.map(p => p.x)),
      y = Math.min(...points.map(p => p.y));
    result.push({
      ...base(color),
      type: 'line',
      x,
      y,
      width: Math.max(...points.map(p => p.x)) - x,
      height: Math.max(...points.map(p => p.y)) - y,
      points: points.map(p => ({ x: p.x - x, y: p.y - y })),
    });
  };
  const min = Math.min(0, ...data.series.flatMap(series => series.values));
  const max = Math.max(0, ...data.series.flatMap(series => series.values));
  const range = max - min || 1;
  const format = (value: number) => Number(value.toPrecision(5)).toString();
  function finish() {
    return result.map((element, part) => ({
      ...element,
      chartPart: part,
      ...(part === 0 ? { chart: { data, kind, options, partCount: result.length } } : {}),
    }));
  }
  if (kind === 'radar') {
    if (!supportsRadar(data)) return [];
    const center = { x: 300, y: 295 };
    const radius = 155;
    const polar = (index: number, ratio: number): Point => {
      const angle = -Math.PI / 2 + (index * Math.PI * 2) / data.labels.length;
      return {
        x: center.x + Math.cos(angle) * radius * ratio,
        y: center.y + Math.sin(angle) * radius * ratio,
      };
    };
    for (let step = 1; step <= 4; step++) {
      const ring = data.labels.map((_, index) => polar(index, step / 4));
      line([...ring, ring[0]!], '#adb5bd');
      label(
        format(min + (range * step) / 4),
        center.x + 6,
        center.y - (radius * step) / 4 - 12,
        70
      );
    }
    if (min !== 0) label(format(min), center.x - 35, center.y, 70);
    data.labels.forEach((name, index) => {
      const endpoint = polar(index, 1);
      line([center, endpoint], '#adb5bd');
      const position = polar(index, 1.34);
      label(name, position.x - 65, position.y - 11, 130);
    });
    data.series.forEach((series, seriesIndex) => {
      const color = COLORS[(seriesIndex + (options.palette ?? 0)) % COLORS.length]!;
      const points = series.values.map((value, index) => polar(index, (value - min) / range));
      line([...points, points[0]!], color);
      points.forEach((point, index) => {
        result.push({
          ...base(color),
          type: 'ellipse',
          x: point.x - 4,
          y: point.y - 4,
          width: 8,
          height: 8,
          backgroundColor: color,
          fillStyle: 'solid',
        });
        if (options.showValues !== false)
          label(
            format(series.values[index]!),
            point.x - 40,
            point.y + 5 + seriesIndex * 15,
            80,
            color
          );
      });
      label(series.name, 25 + seriesIndex * 145, 28, 140, color);
    });
    if (options.title?.trim()) label(options.title.trim(), 20, 0, 560);
    return finish();
  }
  const left = 120,
    top = 90,
    height = 280;
  const lane = Math.max(95, Math.min(180, 600 / data.labels.length));
  const width = lane * data.labels.length;
  const yOf = (value: number) => top + ((max - value) / range) * height;
  const zero = yOf(0);
  line(
    [
      { x: left, y: top },
      { x: left, y: top + height },
    ],
    '#868e96'
  );
  line(
    [
      { x: left, y: zero },
      { x: left + width, y: zero },
    ],
    '#868e96'
  );
  for (let tick = 0; tick <= 4; tick++) {
    const value = min + (range * tick) / 4;
    const y = yOf(value);
    if (max === min && tick !== 0) continue;
    label(format(value), 0, y - 10, 110);
  }
  data.labels.forEach((name, i) => label(name, left + i * lane, top + height + 14, lane));
  data.series.forEach((series, seriesIndex) => {
    const color = COLORS[(seriesIndex + (options.palette ?? 0)) % COLORS.length]!;
    const points = series.values.map((value, i) => ({ x: left + (i + 0.5) * lane, y: yOf(value) }));
    if (kind === 'line' && points.length > 1) line(points, color);
    points.forEach((point, i) => {
      if (kind === 'bar') {
        const barWidth = (lane * 0.75) / data.series.length;
        const x = left + i * lane + lane * 0.125 + seriesIndex * barWidth;
        result.push({
          ...base(color),
          type: 'rectangle',
          x,
          y: Math.min(zero, point.y),
          width: Math.max(1, barWidth - 3),
          height: Math.max(1, Math.abs(zero - point.y)),
          backgroundColor: color,
          fillStyle: 'solid',
        });
        if (options.showValues !== false)
          label(
            String(series.values[i]!),
            x - 10,
            point.y < zero ? point.y - 23 : point.y + 2,
            barWidth + 20,
            color
          );
      } else {
        result.push({
          ...base(color),
          type: 'ellipse',
          x: point.x - 4,
          y: point.y - 4,
          width: 8,
          height: 8,
          backgroundColor: color,
          fillStyle: 'solid',
        });
        if (options.showValues !== false)
          label(
            String(series.values[i]!),
            point.x - 48,
            point.y - 28 - seriesIndex * 12,
            96,
            color
          );
      }
    });
    label(series.name, left + seriesIndex * 150, 30, 140, color);
  });
  if (options.title?.trim()) label(options.title.trim(), left, 0, Math.max(width, 140));
  return finish();
}
