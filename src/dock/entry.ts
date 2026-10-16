// Entry Illustration animation logic
// Spec: P5. Docking. "Optional 'Show entry (illustration)': about 2 s of interpolation from outside the box into the final pose.
// It has a permanent on-screen label 'Illustration, not a simulation of how the drug binds' and can never autoplay."

import type { DockingAtom, DockingBox } from './types';
import { type Vec3, vAdd, vNorm, vScale } from './templates';

export const ENTRY_ILLUSTRATION_LABEL =
  'Illustration, not a simulation of how the drug binds';

export const ENTRY_ANIMATION_DURATION_MS = 2000;

/** Smooth cubic easeInOut curve */
function easeInOutCubic(t: number): number {
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}

/**
 * Compute the entry start offset from outside the box.
 */
function getEntryOffset(box: DockingBox): Vec3 {
  const [sx, sy, sz] = box.size;
  const maxDim = Math.max(sx, sy, sz);
  // Entry vector pointing outward along diagonal with +z bias
  const dir = vNorm([0.6, 0.4, 0.7]);
  return vScale(dir, maxDim * 0.8 + 10.0);
}

/**
 * Interpolate atoms from outside the binding pocket into the docked pose.
 * @param finalAtoms Atoms in the docked pose
 * @param box Docking bounding box
 * @param progress Value from 0.0 (outside) to 1.0 (docked pose)
 */
export function interpolateEntryPose(
  finalAtoms: DockingAtom[],
  box: DockingBox,
  progress: number
): DockingAtom[] {
  const pClamped = Math.max(0, Math.min(1, progress));
  const t = easeInOutCubic(pClamped);

  const offset = getEntryOffset(box);
  // At progress 0, offset is full; at progress 1, offset is [0, 0, 0]
  const curOffset = vScale(offset, 1 - t);

  // Slight gentle rotation around centroid during flight
  const angle = (1 - t) * 0.8; // radians
  const cosA = Math.cos(angle);
  const sinA = Math.sin(angle);

  // Centroid of final atoms
  let cx = 0, cy = 0, cz = 0;
  for (const a of finalAtoms) { cx += a.x; cy += a.y; cz += a.z; }
  cx /= finalAtoms.length || 1;
  cy /= finalAtoms.length || 1;
  cz /= finalAtoms.length || 1;

  return finalAtoms.map((a) => {
    // Relative to centroid
    const rx = a.x - cx;
    const ry = a.y - cy;
    const rz = a.z - cz;

    // Rotate around Y axis
    const rotX = rx * cosA + rz * sinA;
    const rotZ = -rx * sinA + rz * cosA;

    return {
      ...a,
      x: cx + rotX + curOffset[0],
      y: cy + ry + curOffset[1],
      z: cz + rotZ + curOffset[2],
    };
  });
}
