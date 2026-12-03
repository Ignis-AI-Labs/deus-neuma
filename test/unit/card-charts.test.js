import { describe, test, expect } from 'vitest';
import { chartRefusals, chartRuleRefusals, renderChart } from '../../backend/services/branding/card-charts.js';
import { renderCardSvg } from '../../backend/services/branding/card-svg.js';
import { specRefusals } from '../../backend/services/branding/card-safety.js';

// THE CHART LAYER (Design note, 2026-11-24: […]). A chart is a
// field whose data is numbers; the renderer draws it. Same law as the rest of a card: pure, and refuse by name, never deform.
const TOKENS = { colors: { bg: '#000', ink: '#EEE', accent: '#4FD6E8', muted: '#999', hairline: '#333' }, type: { data: 'monospace', numeral: 'monospace' } };
const BARS = { kind: 'bars', x: 100, y: 100, width: 1000, height: 300, max: 3, labelMax: 10 };
const LINE = { kind: 'line', x: 0, y: 0, width: 600, height: 300, max: 6, labelMax: 8 };
const RING = { kind: 'ring', x: 0, y: 0, width: 200, height: 200 };

describe('a chart refuses by name, with the numbers', () => {
  test('bars: a list of rows, each a label and a number from zero up, no more than the card holds', () => {
    expect(chartRefusals('rows', BARS, [{ label: 'NEUMA', value: 71.2, mark: true }, { label: 'OTHER', value: 50 }])).toEqual([]);
    expect(chartRefusals('rows', BARS, 'seventy')[0]).toMatch(/"rows" is a list of rows/);
    expect(chartRefusals('rows', BARS, [1, 2, 3, 4].map((v) => ({ label: 'A', value: v })))[0]).toMatch(/has 4 rows and this card holds 3/);
    expect(chartRefusals('rows', BARS, [{ label: 'A VERY LONG LABEL', value: 1 }])[0]).toMatch(/row 1 label is 17 characters and the card holds 10/);
    expect(chartRefusals('rows', BARS, [{ label: 'A', value: '71%' }])[0]).toMatch(/row 1 value is "71%": a number/);
    expect(chartRefusals('rows', BARS, [{ label: 'A', value: -3 }])[0]).toMatch(/zero or more/);
    expect(chartRefusals('rows', BARS, [{ label: 'A', value: 1, mark: true }, { label: 'B', value: 2, mark: true }])[0]).toMatch(/marks 2 rows/);
    expect(chartRefusals('rows', BARS, [{ label: 'A', value: 1, show: 'ELEVEN CHARS' }])[0]).toMatch(/reads "ELEVEN CHARS", 12 characters/);
  });
  test('line: two points or more, every one a number, and a range that is the right way up', () => {
    expect(chartRefusals('s', LINE, { points: [1, 2, 3], from: 'OCT', to: 'NOV' })).toEqual([]);
    expect(chartRefusals('s', LINE, { points: [1] })[0]).toMatch(/needs at least 2/);
    expect(chartRefusals('s', LINE, { points: [1, 2, 3, 4, 5, 6, 7] })[0]).toMatch(/has 7 points and this card holds 6/);
    expect(chartRefusals('s', LINE, { points: [1, 'two'] })[0]).toMatch(/point 2 is "two", not a number/);
    expect(chartRefusals('s', LINE, { points: [1, 2], floor: 5, ceil: 5 })[0]).toMatch(/floor is not below its ceil/);
    expect(chartRefusals('s', LINE, [1, 2, 3])[0]).toMatch(/"s" is \{"points"/);
  });
  test('ring: one share of a whole', () => {
    expect(chartRefusals('r', RING, { value: 88, show: '88%' })).toEqual([]);
    expect(chartRefusals('r', RING, { value: 140 })[0]).toMatch(/0 to 100/);
    expect(chartRefusals('r', RING, 88)[0]).toMatch(/0 to 100/);
  });
  test('a sidecar\'s chart rule is checked when a design is saved', () => {
    expect(chartRuleRefusals('rows', BARS)).toEqual([]);
    expect(chartRuleRefusals('rows', { kind: 'pie', x: 0, y: 0, width: 1, height: 1 })[0]).toMatch(/kind "pie" is not one of bars, line, ring/);
    expect(chartRuleRefusals('rows', { kind: 'bars', x: 0, y: 0, width: 'wide', height: 1 })[0]).toMatch(/chart width is a number/);
    expect(specRefusals({ fields: { rows: { required: true, chart: { kind: 'pie' } } } }).join(' ')).toMatch(/kind "pie"/);
  });
});

describe('a chart is drawn from the numbers', () => {
  test('bars start at zero and are as long as their value: the longest fills the track, half the value lights half the cells', () => {
    const svg = renderChart('rows', { ...BARS, labelWidth: 200, valueWidth: 100, cell: 10 }, [{ label: 'TOP', value: 100, mark: true }, { label: 'HALF', value: 50 }], TOKENS);
    const cells = Math.floor((1000 - 200 - 100) / 14);
    const lit = (colour, opacity) => (svg.match(new RegExp(`fill="${colour}" opacity="${opacity}"/>`, 'g')) || []).length;
    expect(lit('#4FD6E8', '1')).toBe(cells);                       // the marked row, in the accent
    expect(lit('#EEE', '0.62')).toBe(Math.round(cells / 2));       // half the value, half the cells
    expect(svg).toContain('>TOP<');
    expect(svg).toContain('>100<');
  });
  test('the same numbers give the same bytes, and every word a chart prints is escaped', () => {
    const rows = [{ label: 'A&B <x>', value: 3 }];
    const a = renderChart('rows', BARS, rows, TOKENS);
    expect(a).toBe(renderChart('rows', BARS, rows, TOKENS));
    expect(a).toContain('A&amp;B &lt;X&gt;');
    expect(a).not.toContain('<x>');
  });
  test('a line writes its true range on its grid: the data\'s own lowest and highest', () => {
    const svg = renderChart('s', LINE, { points: [212, 400, 1220], from: 'OCT', to: 'NOV' }, TOKENS);
    expect(svg).toContain('>1220<');
    expect(svg).toContain('>212<');
    expect(svg).toContain('>OCT<');
  });
  test('two charts on one card never share an id', () => {
    const a = renderChart('aRing', RING, { value: 10 }, TOKENS);
    const b = renderChart('bRing', RING, { value: 10 }, TOKENS);
    expect(a).toContain('id="chart-aRing-glow"');
    expect(b).toContain('id="chart-bRing-glow"');
  });
});

describe('a chart field on a card', () => {
  const template = '<svg xmlns="http://www.w3.org/2000/svg"><text>{{data.headline}}</text>{{chart.rows}}</svg>';
  const spec = { fields: { headline: { required: true, max: 20 }, rows: { required: true, label: 'the ranking', chart: BARS } } };
  test('good numbers draw; the card carries the chart and the words', () => {
    const card = renderCardSvg(template, { tokens: TOKENS, spec, data: { headline: 'RESULTS', rows: [{ label: 'NEUMA', value: 7 }] } });
    expect(card.ok).toBe(true);
    expect(card.svg).toContain('>NEUMA<');
    expect(card.svg).toContain('<rect');
  });
  test('bad numbers refuse the whole card by name: no card is drawn with a hole where the chart was', () => {
    const card = renderCardSvg(template, { tokens: TOKENS, spec, data: { headline: 'RESULTS', rows: [{ label: 'NEUMA', value: 'high' }] } });
    expect(card.ok).toBe(false);
    expect(card.errors).toEqual(['"rows" row 1 value is "high": a number, zero or more (a bar starts at zero)']);
  });
  test('a required chart that was not given is named once', () => {
    const card = renderCardSvg(template, { tokens: TOKENS, spec, data: { headline: 'RESULTS' } });
    expect(card.ok).toBe(false);
    expect(card.errors).toEqual(['"rows" is required by this template and was not given']);
  });
});
