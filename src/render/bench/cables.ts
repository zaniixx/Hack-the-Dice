/**
 * Cables: the physical link between the player's deck and the machine.
 *
 * A cable leaves each port straight along the port's axis for a plug's length
 * (that is how a seated plug looks), then droops under its own weight onto the
 * desk and back up. The path is a Catmull-Rom curve swept into a thin tube.
 * Ends get the right connector: an RJ45 with its clear body, latch and strain
 * boot in the cable's colour, or a USB-A shell.
 *
 * On execute, light runs down the cable from the deck to the machine: a short
 * train of glowing beads (glow layer, no outlines).
 */
import * as THREE from 'three';
import { glowOnly, toon } from './materials';

export type PlugKind = 'rj45' | 'usb' | 'none';

export interface CableEnd {
  p: THREE.Vector3;
  /** Direction the cable leaves the port. */
  n: THREE.Vector3;
  plug: PlugKind;
}

const DESK_Y = -0.36;

function plug(kind: PlugKind, color: string): THREE.Group {
  const g = new THREE.Group();
  if (kind === 'rj45') {
    // Clear 8P8C body, gold contacts showing, latch on top, coloured boot.
    g.add(new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.09, 0.16), toon({ color: '#d8e4ea', transparent: true, opacity: 0.85 })).translateZ(0.08));
    g.add(new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.015, 0.04), toon({ color: '#ffd27a' })).translateZ(0.02).translateY(-0.04));
    g.add(new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.02, 0.1), toon({ color: '#d8e4ea' })).translateZ(0.09).translateY(0.055));
    g.add(new THREE.Mesh(new THREE.BoxGeometry(0.13, 0.11, 0.14), toon({ color })).translateZ(0.22));
  } else if (kind === 'usb') {
    g.add(new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.05, 0.12), toon({ color: '#cfd6ea' })).translateZ(0.06));
    g.add(new THREE.Mesh(new THREE.BoxGeometry(0.15, 0.08, 0.2), toon({ color: '#24222f' })).translateZ(0.22));
  }
  g.traverse(o => { if ((o as THREE.Mesh).isMesh) o.castShadow = true; });
  return g;
}

export class Cable {
  readonly group = new THREE.Group();
  private tube: THREE.Mesh | null = null;
  private curve: THREE.CatmullRomCurve3 | null = null;
  private plugs: THREE.Group[] = [];
  private beads: THREE.Mesh[] = [];
  private pulses: { t: number; delay: number; strength: number }[] = [];
  private mat: THREE.MeshToonMaterial;
  private length = 1;

  constructor(private color: string, private radius = 0.045, pulseColor = '#47e5ff', private sag = 0.6) {
    this.mat = toon({ color });
    const beadMat = new THREE.MeshBasicMaterial({ color: pulseColor, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false });
    for (let i = 0; i < 5; i++) {
      const b = glowOnly(new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), beadMat));
      b.visible = false;
      this.beads.push(b);
      this.group.add(b);
    }
  }

  /** Re-route between two ports. */
  connect(a: CableEnd, b: CableEnd): void {
    if (this.tube) { this.group.remove(this.tube); this.tube.geometry.dispose(); }
    for (const p of this.plugs) this.group.remove(p);
    this.plugs = [];
    const lead = (e: CableEnd) => (e.plug === 'none' ? 0.05 : e.plug === 'usb' ? 0.32 : 0.3);
    const a1 = a.p.clone().addScaledVector(a.n, lead(a));
    const b1 = b.p.clone().addScaledVector(b.n, lead(b));
    const a2 = a1.clone().addScaledVector(a.n, 0.25);
    const b2 = b1.clone().addScaledVector(b.n, 0.25);
    // Droop: interior points sag toward the desk, and rest on it where they reach it.
    const pts = [a.p.clone(), a1, a2];
    const n = 6;
    const span = a2.distanceTo(b2);
    for (let i = 1; i < n; i++) {
      const s = i / n;
      const q = a2.clone().lerp(b2, s);
      q.y -= Math.sin(Math.PI * s) * (this.sag + span * 0.12);
      q.y = Math.max(DESK_Y + this.radius, q.y);
      // A little lateral wander so parallel cables do not look ruled.
      q.x += Math.sin(s * 9 + span) * 0.06;
      pts.push(q);
    }
    pts.push(b2, b1, b.p.clone());
    this.curve = new THREE.CatmullRomCurve3(pts, false, 'centripetal');
    this.length = this.curve.getLength();
    const geo = new THREE.TubeGeometry(this.curve, Math.max(24, Math.round(this.length * 10)), this.radius, 5, false);
    this.tube = new THREE.Mesh(geo, this.mat);
    this.tube.castShadow = true;
    this.tube.receiveShadow = true;
    this.group.add(this.tube);
    for (const e of [a, b]) {
      if (e.plug === 'none') continue;
      const p = plug(e.plug, this.color);
      p.position.copy(e.p);
      p.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), e.n.clone().normalize());
      this.plugs.push(p);
      this.group.add(p);
    }
  }

  /** Send light from end A to end B after `delay` seconds. */
  pulse(strength = 1, delay = 0): void {
    this.pulses.push({ t: 0, delay, strength });
  }

  update(dt: number): void {
    const curve = this.curve;
    for (const b of this.beads) b.visible = false;
    if (!curve) return;
    const speed = 9 / this.length; // world units per second, as a fraction of the cable
    let bi = 0;
    this.pulses = this.pulses.filter(p => {
      if (p.delay > 0) { p.delay -= dt; return true; }
      p.t += dt * speed;
      for (let k = 0; k < 3 && bi < this.beads.length; k++) {
        const u = p.t - k * 0.035;
        if (u < 0 || u > 1) continue;
        const b = this.beads[bi++];
        b.visible = true;
        b.position.copy(curve.getPointAt(u));
        b.scale.setScalar((this.radius * 2.6 - k * 0.02) * (0.8 + p.strength * 0.4));
      }
      return p.t < 1.1;
    });
  }

  /** Where a pulse currently is, for arrival effects (null when none in flight). */
  get busy(): boolean {
    return this.pulses.length > 0;
  }
}
