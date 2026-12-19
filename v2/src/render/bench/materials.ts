/**
 * Shared materials. Everything solid in the world is cel-shaded with the same
 * three-band ramp (DESIGN.md, Look) so dice, bench and machines read as one
 * kind of pixel art. Self-lit things (LEDs, screens, cable pulses) use basic
 * materials, which the toon light never touches.
 */
import * as THREE from 'three';

let toonRamp: THREE.DataTexture | null = null;

/** The cel ramp: three lit bands plus full. Nearest-sampled so bands stay hard. */
export function ramp(): THREE.DataTexture {
  if (!toonRamp) {
    toonRamp = new THREE.DataTexture(new Uint8Array([70, 140, 205, 255]), 4, 1, THREE.RedFormat);
    toonRamp.minFilter = toonRamp.magFilter = THREE.NearestFilter;
    toonRamp.generateMipmaps = false;
    toonRamp.needsUpdate = true;
  }
  return toonRamp;
}

export const toon = (params: THREE.MeshToonMaterialParameters = {}) => new THREE.MeshToonMaterial({ gradientMap: ramp(), ...params });

/** Unlit, for anything that emits light. */
export const lit = (color: THREE.ColorRepresentation) => new THREE.MeshBasicMaterial({ color });

/**
 * Layer 1 is drawn in the colour pass only, never into the pixel pipeline's
 * normal pass, so it gets no outlines: glows, sparks, smoke, light pulses.
 * WorldScene toggles the camera's layers per pass.
 */
export const GLOW_LAYER = 1;

export function glowOnly<T extends THREE.Object3D>(o: T): T {
  o.traverse(c => c.layers.set(GLOW_LAYER));
  return o;
}
