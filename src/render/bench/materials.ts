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

/*
 * Two things flickered on flat faces, both because a whole face shares one
 * angle to the light, so "just about" on a threshold is decided by rounding
 * error, differently per pixel and per frame:
 *
 *   Shadows. The ramp lights faces that point away from the light too (that
 *   keeps the shadow side readable), but a shadow map only makes sense where
 *   the light can reach. Elsewhere it samples the face against itself,
 *   edge-on: stripes on the front of every die, teeth along the tray wall. So
 *   the shadow fades out before the face turns away.
 *
 *   Bands. A face lying exactly on the line between two cel bands speckled
 *   between them. The bands now meet over a hair-wide blend: still hard to the
 *   eye, no longer a coin toss.
 */
const SHADOW_LINE = /directLight\.color \*= (\( directLight\.visible && receiveShadow \) \? getShadow\( directionalShadowMap\[ i \][^;]*: 1\.0);/;
export const TOON_LIGHTS = THREE.ShaderChunk.lights_fragment_begin.replace(
  SHADOW_LINE, 'directLight.color *= mix( 1.0, $1, smoothstep( 0.1, 0.18, dot( geometryNormal, directLight.direction ) ) );',
);
export const TOON_RAMP = THREE.ShaderChunk.gradientmap_pars_fragment.replace(
  'return vec3( texture2D( gradientMap, coord ).r );',
  `float edge = floor( coord.x * 4.0 + 0.5 ) * 0.25; // the nearest of the ramp's four band lines
		const float w = 0.008;
		float lo = texture2D( gradientMap, vec2( coord.x - w, 0.0 ) ).r;
		float hi = texture2D( gradientMap, vec2( coord.x + w, 0.0 ) ).r;
		return vec3( mix( lo, hi, clamp( ( coord.x - edge + w ) / ( 2.0 * w ), 0.0, 1.0 ) ) );`,
);

export const toon = (params: THREE.MeshToonMaterialParameters = {}) => {
  const m = new THREE.MeshToonMaterial({ gradientMap: ramp(), ...params });
  m.onBeforeCompile = shader => {
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <gradientmap_pars_fragment>', TOON_RAMP)
      .replace('#include <lights_fragment_begin>', TOON_LIGHTS);
  };
  m.customProgramCacheKey = () => 'toon-steady';
  return m;
};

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
