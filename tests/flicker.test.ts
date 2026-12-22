import { beforeAll, describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { ARTIFACTS, EDITIONS } from '../src/engine/artifacts';
import { findFights, type Fight } from './coplanar';

/** The models paint their labels and screens on canvases; under Node a mute stand-in is enough to build them. */
function stubCanvas(): void {
  if (typeof document !== 'undefined') return;
  const ctx: unknown = new Proxy(() => ctx, {
    get: (_t, k) => (k === 'measureText' ? () => ({ width: 0 }) : k === Symbol.toPrimitive ? () => 0 : k === 'data' ? new Uint8ClampedArray(4) : ctx),
    set: () => true,
    apply: () => ctx,
  });
  (globalThis as unknown as { document: unknown }).document = {
    createElement: () => ({ width: 1, height: 1, getContext: () => ctx, style: {} }),
  };
}

/** Only what the camera can see: it always looks down from the front, never from behind or below. */
const inView = (f: Fight) => f.normal[1] > -0.5 && f.normal[2] > -0.5;

const report = (where: string, fights: Fight[]) =>
  fights.filter(inView).map(f => `${where}: ${f.a} vs ${f.b} · area ${f.area.toFixed(3)} at ${f.at.join(',')} facing ${f.normal.join(',')}`);

describe('no two different surfaces share a plane (they would flicker)', () => {
  beforeAll(stubCanvas);

  it('finds a fight when there is one, and respects polygonOffset', () => {
    const box = (color: string, h: number, offset = false) => new THREE.Mesh(new THREE.BoxGeometry(1, h, 1), new THREE.MeshBasicMaterial({ color, polygonOffset: offset, polygonOffsetUnits: offset ? -1 : 0 }));
    const g = new THREE.Group();
    const a = box('#ff0000', 1), b = box('#00ff00', 0.5);
    b.position.set(0.5, 0.25, 0.3); // tops level at y = 0.5, overlapping
    g.add(a, b);
    expect(findFights(g).length).toBeGreaterThan(0);
    b.position.y = 0.26;
    expect(findFights(g)).toEqual([]);
    g.clear();
    const c = box('#0000ff', 0.5, true);
    c.position.copy(b.position).setY(0.25);
    g.add(a, c);
    expect(findFights(g)).toEqual([]);
  });

  it('on the bench, the tray and the rig dock', async () => {
    const { WorldScene } = await import('../src/render/world-scene');
    const world = new WorldScene();
    world.setArtifacts([], {}, 6);
    world.dock.update(0.016);
    if (world.machine) world.machine.root.visible = false; // each machine has its own test
    expect(report('scene', findFights(world.scene))).toEqual([]);
    world.setArtifacts(['duck', 'floppy'], { duck: 'negative' }, 6);
    world.setRigLocked(true);
    for (let i = 0; i < 90; i++) world.dock.update(0.033);
    expect(report('locked dock', findFights(world.dock.group))).toEqual([]);
  });

  it('and flat faces never sit on a shading threshold (the toon shader patch is in place)', async () => {
    const { TOON_LIGHTS, TOON_RAMP, toon } = await import('../src/render/bench/materials');
    // These fail if a three.js update rewords the chunks the patch hooks into.
    expect(TOON_LIGHTS).toContain('mix( 1.0, ( directLight.visible && receiveShadow ) ? getShadow( directionalShadowMap');
    expect(TOON_RAMP).toContain('the nearest of the ramp');
    const shader = { fragmentShader: '#include <gradientmap_pars_fragment>\n#include <lights_fragment_begin>' };
    toon().onBeforeCompile(shader as never, null as never);
    expect(shader.fragmentShader).toBe(`${TOON_RAMP}\n${TOON_LIGHTS}`);
  });

  it('on every machine', async () => {
    const { MACHINE_BUILDERS } = await import('../src/render/machines/catalog');
    const { Machine } = await import('../src/render/machines/machine');
    const bad = Object.keys(MACHINE_BUILDERS).flatMap(kind => report(kind, findFights(new Machine(MACHINE_BUILDERS[kind](), kind).root)));
    expect(bad).toEqual([]);
  });

  it('on every artifact, in every edition', async () => {
    const { buildArtifact } = await import('../src/render/bench/artifact-models');
    const bad: string[] = [];
    for (const id of Object.keys(ARTIFACTS)) for (const ed of [null, ...Object.keys(EDITIONS)]) {
      const m = buildArtifact(id, ed);
      m.anim?.(0.8, 0, 0);
      m.group.scale.setScalar(2.4); // as it stands on the dock
      bad.push(...report(`${id}${ed ? ` (${ed})` : ''}`, findFights(m.group)));
      m.dispose();
    }
    expect(bad).toEqual([]);
  });
});
