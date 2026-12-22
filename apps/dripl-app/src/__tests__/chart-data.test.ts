import { describe, expect, it } from 'vitest';
import { DriplElementSchema } from '@dripl/common';
import { chartElements, parseChartData } from '@/lib/canvas/chart-data';

describe('chart clipboard data', () => {
  it('preserves labels, series and signed numeric values from CSV and TSV', () => {
    const expected = {
      labels: ['January', 'February'],
      series: [
        { name: 'Income', values: [10, 20] },
        { name: 'Costs', values: [-2, -5.5] },
      ],
    };
    expect(parseChartData('Month,Income,Costs\nJanuary,10,-2\nFebruary,20,-5.5')).toEqual(expected);
    expect(parseChartData('Month\tIncome\tCosts\nJanuary\t10\t-2\nFebruary\t20\t-5.5')).toEqual(
      expected
    );
    expect(parseChartData('Month,Income\n"A, B",2\nC,3')?.labels).toEqual(['A, B', 'C']);
    expect(parseChartData('\tIncome\nJanuary\t10\nFebruary\t20\n')?.series[0]?.name).toBe('Income');
  });
  it.each(['some prose', 'a,b\nc,d', 'a,1\nb,missing', 'a,1\nb,2,3', '1,2\n3,4'])(
    'leaves ambiguous data as text: %s',
    text => {
      expect(parseChartData(text)).toBeNull();
    }
  );
  it.each(['bar', 'line'] as const)('generates native, finite and editable %s elements', kind => {
    const data = parseChartData('Month,Total\nA,-12\nB,0\nC,20')!;
    const elements = chartElements(data, kind);
    expect(elements.every(el => DriplElementSchema.safeParse(el).success)).toBe(true);
    expect(new Set(elements.map(el => el.id)).size).toBe(elements.length);
    expect(
      elements.filter(el => el.type === (kind === 'bar' ? 'rectangle' : 'ellipse'))
    ).toHaveLength(3);
    expect(elements.every(el => el.groupId === 'chart-group')).toBe(true);
  });
});
