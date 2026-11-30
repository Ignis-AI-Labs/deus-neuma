// The REO loop's judgment (backend/services/reo/reo-shape.js, vendored whole from the REO loop's canonical repository),
// on turns shaped as real probes print them: the canonical tests, run where the copy ships. RULE 0: nothing mocked.
import { describe, it } from 'vitest';
import assert from 'node:assert/strict';
import { readReoLine, classOf, standOf, noiseOf, compassOf, compareTurns, cardProblems } from '../../backend/services/reo/reo-shape.js';

const card = {
  id: 'site-read', function: 'company-reader.js readSitePages', purpose: 'a company\'s own words from its own site',
  flow: ['domain', 'home page', 'its own pages', 'its words'], delivers: { unit: 'sites read' }, stability: 'same sample twice',
  guards: ['never past a wall'], sample: 'every 20th', cost: 'network', run: ['node', 'probe.mjs'],
  classes: { walled: 'rule', parked: 'world', moved: 'world', dead: 'unsplit', empty: 'ours' },
  ceiling: { from: 'losses', derivation: '1 − (world + rule) / of' }, efficiency: { metric: 'ms per site', ceiling: null },
};
const turn = (rev, score, causes, cost = {}) => ({ rev, summary: { score, of: 100, unit: 'sites read', causes, cost } });

describe('a probe\'s line', () => {
  it('is its last REO line, or a first loop\'s LOOP line, zero losses left out', () => {
    assert.deepEqual(readReoLine('noise\nREO {"score":0.5,"of":10,"unit":"u","causes":{"a":3,"b":0},"cost":{"ms":12}}'), { score: 0.5, of: 10, unit: 'u', causes: { a: 3 }, cost: { ms: 12 } });
    assert.equal(readReoLine('LOOP {"score":0.25,"of":4,"causes":{}}').score, 0.25);
    assert.equal(readReoLine('crashed'), null);
    assert.equal(readReoLine('REO {"score": 52}'), null);
  });
});

describe('every loss to one class, and the ceiling', () => {
  it('classes a split cause by its family unless the family was the unsplit one', () => {
    assert.equal(classOf(card, 'walled'), 'rule');
    assert.equal(classOf({ classes: { dead: 'world' } }, 'dead:404'), 'world');
    assert.equal(classOf(card, 'dead:404'), 'unknown');
    assert.equal(classOf(card, 'gone'), 'unknown');
  });
  it('calculates the ceiling from what the world and the rules take, and the gap as what is still ours', () => {
    const stand = standOf(card, { score: 0.52, of: 100, causes: { walled: 10, parked: 8, dead: 20, empty: 10 } });
    assert.deepEqual(stand.by, { ours: 10, world: 8, rule: 10, unsplit: 20, unknown: 0 });
    assert.equal(stand.ceiling, 0.82);
    assert.equal(stand.gap, 0.3);
  });
  it('takes a declared ceiling when the losses do not partition the sample', () => {
    assert.equal(standOf({ ceiling: { from: 'value', value: 1 } }, { score: 0.645, of: 112, causes: { x: 300 } }).gap, 0.355);
  });
});

describe('the noise and the move', () => {
  it('is the widest spread of turns repeated on one version of the code', () => {
    assert.equal(noiseOf([turn('a', 0.5, {}), turn('b', 0.6, {}), turn('b', 0.62, {})]).toFixed(3), '0.020');
    assert.equal(noiseOf([turn('a', 0.5, {}), turn('b', 0.6, {})]), null);
  });
  it('says what grew and shrank, and a first turn moved nothing', () => {
    assert.deepEqual(compareTurns({ score: 0.24, causes: { a: 20, b: 5 } }, { score: 0.29, causes: { b: 9 } }), { delta: 0.05, grew: [{ cause: 'b', was: 5, now: 9 }], shrank: [{ cause: 'a', was: 20, now: 0 }] });
    assert.deepEqual(compareTurns(null, { score: 0.29, causes: { b: 9 } }), { delta: null, grew: [], shrank: [] });
  });
});

describe('the compass (REO.md §4), in its order', () => {
  const state = (c, turns) => compassOf(c, turns).state;
  it('UNMEASURED, then BROKEN', () => {
    assert.equal(state(card, []), 'UNMEASURED');
    assert.equal(state(card, [{ rev: 'a', summary: null }]), 'BROKEN');
    assert.equal(state(card, [{ rev: 'a', summary: { score: 0, of: 0, causes: {} } }]), 'EMPTY');
  });
  it('UNKNOWN CAUSES before anything is judged', () => {
    const c = compassOf(card, [turn('a', 0.5, { gone: 3, walled: 2 })]);
    assert.equal(c.move, 'CLASSIFY');
    assert.match(c.why, /"gone" \(3\)/);
  });
  it('UNSPLIT when the largest loss still in play hides several', () => {
    assert.equal(compassOf(card, [turn('a', 0.5, { walled: 30, dead: 20, empty: 5 })]).move, 'SPLIT');
  });
  it('UNSTABLE when the noise is larger than the gap', () => {
    // the same version measured twice: 80% then 89% — the 9-point noise hides whether the 1-point gap is real
    assert.equal(state(card, [turn('a', 0.8, { walled: 10, empty: 10 }), turn('a', 0.89, { walled: 10, empty: 1 })]), 'UNSTABLE');
  });
  it('OPEN: refine the largest loss that is ours', () => {
    const c = compassOf(card, [turn('a', 0.7, { walled: 10, empty: 20 })]);
    assert.deepEqual([c.state, c.move], ['OPEN', 'REFINE']);
    assert.match(c.why, /"empty" \(20\)/);
  });
  it('CONVERGED after three versions of the code that did not move it', () => {
    const turns = [turn('a', 0.7, { walled: 10, empty: 20 }), turn('b', 0.701, { walled: 10, empty: 19.9 }), turn('c', 0.7, { walled: 10, empty: 20 })];
    assert.deepEqual([state(card, turns), compassOf(card, turns).move], ['CONVERGED', 'CHANGE PERSPECTIVE']);
  });
  it('AT CEILING with a cost still to refine, and never perfect without a calculated cost ceiling', () => {
    const c = compassOf(card, [turn('a', 0.9, { walled: 10 }, { 'ms per site': 900 }), turn('a', 0.9, { walled: 10 }, { 'ms per site': 910 })]);
    assert.deepEqual([c.state, c.move], ['AT CEILING', 'ACCELERATE']);
    assert.match(c.why, /no calculated ceiling/);
  });
  it('PERFECT only at both ceilings, and steady', () => {
    const bounded = { ...card, efficiency: { metric: 'ms per site', ceiling: 800 } };
    const steady = [turn('a', 0.9, { walled: 10 }, { 'ms per site': 810 }), turn('a', 0.9, { walled: 10 }, { 'ms per site': 805 })];
    assert.deepEqual([state(bounded, steady), compassOf(bounded, steady).move], ['PERFECT', 'WATCH']);
    assert.equal(state(bounded, [steady[0]]), 'AT CEILING'); // its noise was never measured: not perfect
  });
});

describe('a card', () => {
  it('is whole, or says what it owes; a candidate owes only who it is, what it is for, and its cost', () => {
    assert.deepEqual(cardProblems(card), []);
    assert.deepEqual(cardProblems({ id: 'speed', function: 'llama-server', purpose: 'tokens a second at real load', cost: 'gpu', candidate: true }), []);
    assert.deepEqual(cardProblems({ id: 'speed', candidate: true, cost: 'gpu' }), ['function is missing', 'purpose is missing']);
    const { run, ...noProbe } = card;
    assert.ok(run);
    assert.match(cardProblems(noProbe).join(' '), /its probe is missing/);
    assert.deepEqual(cardProblems({ ...noProbe, native: 'sales-review' }), []);
    assert.deepEqual(cardProblems({ ...noProbe, recorded: true }), []);
    assert.deepEqual(cardProblems({ id: 'x', candidate: true, cost: 'cheap', classes: { a: 'mine' }, ceiling: { from: 'value' } }).slice(-4), [
      'cost "cheap" is not one of free, network, model, gpu, credits',
      'the class of "a" is "mine", not one of ours, world, rule, unsplit',
      'ceiling.derivation is missing: a ceiling is calculated and shown, never asserted',
      'ceiling.value is missing: from "value" names the number',
    ]);
  });
});
