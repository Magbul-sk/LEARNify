// Pick a quality tier once, up front. Phones get fewer drones/stars and a lower
// pixel ratio: fill-rate (pixels x overdraw) is what kills mobile GPUs, not vertex count.
const w = typeof window !== 'undefined' ? window : { innerWidth: 1280, innerHeight: 800 };
const nav = typeof navigator !== 'undefined' ? navigator : {};

const coarse = typeof matchMedia !== 'undefined' && matchMedia('(pointer: coarse)').matches;
const small = Math.min(w.innerWidth, w.innerHeight) < 600;
const cores = nav.hardwareConcurrency || 4;

export const isMobile = coarse || small;
export const lowEnd = cores <= 4 && isMobile;

export const reducedMotion =
  typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches;

export const QUALITY = {
  drones: lowEnd ? 1000 : isMobile ? 1600 : 2800,
  stars: lowEnd ? 900 : isMobile ? 1300 : 2400,
  sparkles: isMobile ? 120 : 220,
  fireworkParticles: lowEnd ? 1400 : isMobile ? 2200 : 4200,
  dpr: lowEnd ? [1, 1.25] : isMobile ? [1, 1.6] : [1, 1.75],
  trails: !lowEnd,
};
