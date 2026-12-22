/**
 * Rotation symmetries of a solid, found numerically.
 *
 * A die's visible mesh is turned inside its collider so the decided face lands
 * up. That turn must be a true symmetry of the solid, or the silhouette would
 * jump at the moment of the swap. Given a set of characteristic vectors (face
 * centres: normal × distance), a symmetry is any proper rotation that maps the
 * set onto itself. Two non-parallel vectors fix a rotation, so we try every
 * image pair and keep the ones that permute the whole set.
 *
 * Cube: 24. Octahedron: 24. Dodecahedron and icosahedron: 60. A box with three
 * different sides: 4. Small sets, computed once per solid.
 */
import * as THREE from 'three';

const EPS = 1e-4;

function frame(a: THREE.Vector3, b: THREE.Vector3): THREE.Matrix4 {
  const x = a.clone().normalize();
  const z = new THREE.Vector3().crossVectors(a, b).normalize();
  const y = new THREE.Vector3().crossVectors(z, x);
  return new THREE.Matrix4().makeBasis(x, y, z);
}

export function rotationGroup(vectors: readonly THREE.Vector3[], keep?: (q: THREE.Quaternion) => boolean): THREE.Quaternion[] {
  const a = vectors[0];
  const b = vectors.find(v => new THREE.Vector3().crossVectors(a, v).lengthSq() > 1e-6);
  if (!b) return [new THREE.Quaternion()];
  const fInv = frame(a, b).invert();
  const out: THREE.Quaternion[] = [];
  const ab = a.dot(b);
  for (const a2 of vectors) {
    if (Math.abs(a2.length() - a.length()) > EPS) continue;
    for (const b2 of vectors) {
      if (Math.abs(b2.length() - b.length()) > EPS || Math.abs(a2.dot(b2) - ab) > EPS) continue;
      const m = frame(a2, b2).multiply(fInv);
      const ok = vectors.every(v => {
        const w = v.clone().applyMatrix4(m);
        return vectors.some(u => u.distanceToSquared(w) < EPS);
      });
      if (!ok) continue;
      const q = new THREE.Quaternion().setFromRotationMatrix(m);
      if (keep && !keep(q)) continue;
      if (!out.some(o => Math.abs(o.dot(q)) > 1 - 1e-6)) out.push(q);
    }
  }
  return out;
}
