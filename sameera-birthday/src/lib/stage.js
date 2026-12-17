// Shared stage constants + the mutable camera rig that GSAP tweens and the
// CameraRig component reads every frame. Mutating a plain object avoids React
// re-renders at 60fps (a key R3F performance rule: never setState per frame).
export const FOV = 42;
export const CAM_Z = 80; // camera distance to the drone formation plane (z = 0)
export const SHOW_LOOK_Y = 4;

export const INTRO_RIG = { x: 0, y: -5, z: 92, lookY: -4 };
export const SHOW_RIG = { x: 0, y: 2, z: CAM_Z, lookY: SHOW_LOOK_Y };

export const rig = { ...INTRO_RIG, drift: 0 };

/** Visible width/height of the plane z = 0 when the camera is in show position. */
export function showViewport(aspect) {
  const h = 2 * CAM_Z * Math.tan((FOV * Math.PI) / 360);
  return { w: h * aspect, h };
}
