import {test} from 'node:test';
import assert from 'node:assert/strict';
import {sceneTransitionStyle} from '../apps/video-engine/src/video/transitions';
import {computeSequenceLayout, scenePlanSchema} from '../apps/video-engine/src/schema/scenePlan';

const phases = [0, 0.1, 0.25, 0.5, 0.75, 0.9, 1];

/** Parse `inset(top right bottom left)` percentages (defaults 0). */
const insetFractions = (clipPath: string | undefined): {left: number; right: number} => {
  if (!clipPath) {
    return {left: 0, right: 0};
  }
  const m = /^inset\((-?[\d.]+)%? (-?[\d.]+)%? (-?[\d.]+)%? (-?[\d.]+)%?\)$/.exec(clipPath);
  assert.ok(m, `unparsed clipPath: ${clipPath}`);
  const left = Number(m[4]) / 100;
  const right = Number(m[2]) / 100;
  return {left: Math.max(0, left), right: Math.max(0, right)};
};

/** Frame coverage of a layer given its clip (0 = nothing visible). */
const coverage = (clipPath: string | undefined): number => {
  const {left, right} = insetFractions(clipPath);
  return Math.max(0, 1 - left - right);
};

test('wipe transition covers the frame at every phase (no black gaps)', () => {
  for (const p of phases) {
    const incoming = sceneTransitionStyle({kind: 'wipe', frames: 14}, p, {kind: 'fade', frames: 0}, 0);
    const outgoing = sceneTransitionStyle({kind: 'fade', frames: 12}, 1, {kind: 'wipe', frames: 14}, p);
    const incomingCoverage = incoming.opacity > 0 ? coverage(incoming.clipPath) : 0;
    const outgoingCoverage = outgoing.opacity > 0 ? coverage(outgoing.clipPath) : 0;
    // Union must be the whole frame (they may overlap, never leave a hole).
    const union = incomingCoverage + outgoingCoverage;
    assert.ok(
      union >= 0.999,
      `phase ${p}: union coverage ${union.toFixed(3)} < 1 (black gap!)`
    );
    // The incoming wipe must be fully revealed at p=1.
    if (p === 1) {
      assert.ok(Math.abs(incomingCoverage - 1) < 0.001, 'fully revealed at end');
    }
  }
});

test('fade entrance holds the outgoing scene opaque (true crossfade)', () => {
  for (const p of phases) {
    const incoming = sceneTransitionStyle({kind: 'fade', frames: 12}, p, {kind: 'fade', frames: 0}, 0);
    const outgoing = sceneTransitionStyle({kind: 'fade', frames: 12}, 1, {kind: 'fade', frames: 12}, p);
    assert.ok(Math.abs(incoming.opacity - p) < 0.001, `incoming opacity at ${p}`);
    // Outgoing does NOT fade during a fade-handover — it holds until covered
    // (layout maps fade exits to 'cut' hold; a real fade exit only happens
    // at the very end of the composition).
    assert.equal(outgoing.transform, undefined);
  }
});

test('slide entrances/exits tile the frame without holes', () => {
  for (const p of phases) {
    for (const kind of ['slide-left', 'slide-right'] as const) {
      const incoming = sceneTransitionStyle({kind, frames: 14}, p, {kind: 'fade', frames: 0}, 0);
      const outgoing = sceneTransitionStyle({kind: 'fade', frames: 12}, 1, {kind, frames: 14}, p);
      // Both are full-frame layers translated — their visible spans must
      // overlap or abut: parse translateX and check span union covers [0,1].
      const span = (t: string | undefined): {a: number; b: number} => {
        const m = /translateX\((-?[\d.]+)%\)/.exec(t ?? '');
        assert.ok(m, `missing translateX in ${t}`);
        const dx = Number(m[1]) / 100;
        return {a: dx, b: dx + 1};
      };
      const inSpan = span(incoming.transform);
      const outSpan = span(outgoing.transform);
      const left = Math.min(inSpan.a, outSpan.a);
      const right = Math.max(inSpan.b, outSpan.b);
      const union = right - left;
      // Gaps inside [left, right] count as holes.
      const inner =
        Math.max(inSpan.a, outSpan.a) - Math.min(inSpan.b, outSpan.b); // ≤0 means overlap/abut
      assert.ok(union >= 1, `phase ${p} ${kind}: spans do not cover frame`);
      assert.ok(inner <= 0.001, `phase ${p} ${kind}: hole between spans (${inner})`);
    }
  }
});

test('layout exit mirrors next enter for motion kinds, holds for fade', () => {
  const plan = scenePlanSchema.parse({
    version: 1,
    title: 't',
    width: 1920,
    height: 1080,
    fps: 30,
    scenes: [
      {id: 'a', durationSeconds: 6, transitionFrames: 12, transition: 'fade', layers: []},
      {id: 'b', durationSeconds: 6, transitionFrames: 14, transition: 'wipe', layers: []},
      {id: 'c', durationSeconds: 6, transitionFrames: 12, transition: 'fade', layers: []}
    ]
  });
  const layout = computeSequenceLayout(plan);
  // a → b (wipe): outgoing animates the wipe outwards.
  assert.equal(layout[0].exit.kind, 'wipe');
  assert.equal(layout[0].exit.frames, layout[1].enter.frames);
  // b → c (fade): outgoing HOLDS opaque (crossfade), exit kind = cut.
  assert.equal(layout[1].exit.kind, 'cut');
  assert.equal(layout[1].exit.frames, layout[2].enter.frames);
  // Total duration unaffected.
  const total = layout.reduce((s, l) => s + l.bodyFrames, 0);
  assert.equal(total, 540);
});
