import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { ARTIFACTS, EDITIONS } from '../src/engine/artifacts';
import { Run } from '../src/engine/run';
import { DOCK, ITEM_BOX, bayXs, itemScale, moved } from '../src/render/bench/rig-dock';
import { MODELLED_ARTIFACTS, buildArtifact } from '../src/render/bench/artifact-models';

describe('rig dock layout', () => {
  it('spreads n bays symmetrically across the dock, left to right, never wider than the max pitch', () => {
    for (let n = 1; n <= 12; n++) {
      const xs = bayXs(n);
      expect(xs).toHaveLength(n);
      xs.slice(1).forEach((x, i) => expect(x).toBeGreaterThan(xs[i]));
      expect(xs[0] + xs[n - 1]).toBeCloseTo(0, 6);
      expect(Math.abs(xs[0])).toBeLessThanOrEqual(DOCK.span + 1e-9);
      if (n > 1) expect(xs[1] - xs[0]).toBeLessThanOrEqual(DOCK.maxPitch + 1e-9);
    }
    expect(bayXs(0)).toEqual([]);
  });

  it('keeps artifacts full size for every normal slot count and shrinks them only when bays crowd', () => {
    const full = itemScale(5);
    for (let n = 1; n <= 8; n++) expect(itemScale(n)).toBe(full);
    for (let n = 9; n <= 12; n++) {
      expect(itemScale(n)).toBeLessThan(full);
      const xs = bayXs(n);
      // Neighbouring artifacts never overlap.
      expect(ITEM_BOX.halfW * 2 * (itemScale(n) / full)).toBeLessThan(xs[1] - xs[0]);
    }
  });

  it('previews a drag exactly the way the engine reorders the rig', () => {
    const ids = ['botnet', 'quantum', 'overclock', 'hash'];
    for (let from = 0; from < ids.length; from++) for (let to = 0; to < ids.length; to++) {
      const run = new Run({ seed: 'DOCKMOVE', artifacts: ids });
      run.moveArtifact(from, to);
      expect(moved(ids, from, to)).toEqual(run.state.artifacts);
    }
  });
});

describe('artifact desk objects', () => {
  it('model every artifact the engine has', () => {
    expect([...MODELLED_ARTIFACTS].sort()).toEqual(Object.keys(ARTIFACTS).sort());
  });

  it('fit their bay: no object spills into a neighbour or towers over the machine', () => {
    const bad: string[] = [];
    for (const id of Object.keys(ARTIFACTS)) {
      for (const ed of [null, ...Object.keys(EDITIONS)]) {
        const m = buildArtifact(id, ed);
        m.anim?.(1.3, 0.016, 0.5);
        const box = new THREE.Box3().setFromObject(m.group, true);
        const size = box.getSize(new THREE.Vector3());
        const where = `${id}${ed ? ` (${ed})` : ''}`;
        const r = (n: number) => n.toFixed(3);
        if (box.min.y < -0.01) bad.push(`${where} below the bay (${r(box.min.y)})`);
        if (box.max.y > 0.75) bad.push(`${where} too tall (${r(box.max.y)})`);
        if (Math.max(-box.min.x, box.max.x) > 0.4) bad.push(`${where} too wide (${r(Math.max(-box.min.x, box.max.x))})`);
        if (Math.max(-box.min.z, box.max.z) > 0.4) bad.push(`${where} too deep (${r(Math.max(-box.min.z, box.max.z))})`);
        if (size.x < 0.2) bad.push(`${where} too small to read (${r(size.x)})`);
        m.dispose();
      }
    }
    expect(bad).toEqual([]);
  });
});
