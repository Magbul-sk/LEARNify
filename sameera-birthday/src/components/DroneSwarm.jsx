import { forwardRef, useImperativeHandle, useMemo, useRef, useEffect } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import * as THREE from 'three';
import { QUALITY } from '../lib/device.js';
import { SHOW_LOOK_Y, showViewport } from '../lib/stage.js';
import {
  nameFormation,
  birthdayFormation,
  heartFormation,
  cakeFormation,
  portraitFormation,
  globeFormation,
} from '../lib/formations.js';
import { audio } from '../audio/AudioEngine.js';
import { useShaderMaterial } from '../lib/useShaderMaterial.js';

/*
  How the swarm works
  -------------------
  Every drone owns a little flight plan: from -> ctrl -> to (a quadratic Bezier
  curve), a start delay and a duration. Each frame we evaluate the curve with an
  ease-in-out so the drone accelerates away, cruises and brakes into position.

  We do this on typed arrays in one loop instead of 1,500 GSAP tweens: same maths,
  a fraction of the overhead. GSAP is still used for the *show* timeline (when each
  formation starts, camera moves, text), which is what it's best at.
*/

const N = QUALITY.drones;
const GROUND_Y = -25;
const TRANSIT_WHITE = [0.82, 0.88, 1.0];

const easeInOut = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);

function layoutBox(kind, aspect) {
  const v = showViewport(aspect);
  const portrait = aspect < 0.9;
  const cy = SHOW_LOOK_Y;
  switch (kind) {
    case 'name':
      return { x: 0, y: cy + v.h * 0.06, w: v.w * (portrait ? 0.9 : 0.8), h: v.h * (portrait ? 0.14 : 0.25) };
    case 'birthday':
      return { x: 0, y: cy + v.h * (portrait ? 0.05 : -0.01), w: v.w * (portrait ? 0.9 : 0.8), h: v.h * (portrait ? 0.4 : 0.47) };
    case 'heart':
      return { x: 0, y: cy + v.h * (portrait ? 0.16 : 0.13), w: v.w * 0.8, h: v.h * (portrait ? 0.3 : 0.42) };
    case 'heartSmall':
      return { x: 0, y: cy + v.h * (portrait ? 0.37 : 0.31), w: v.w * 0.5, h: v.h * (portrait ? 0.13 : 0.2) };
    case 'cake':
      return { x: 0, y: cy + v.h * 0.07, w: v.w * 0.75, h: v.h * (portrait ? 0.36 : 0.48) };
    case 'globe':
      return { x: 0, y: cy + v.h * 0.08, w: v.w * (portrait ? 0.8 : 0.6), h: v.h * 0.56 };
    case 'portrait':
      // head and neck, floating fully above the hills
      return { x: 0, y: cy + v.h * (portrait ? 0.1 : 0.07), w: v.w * (portrait ? 0.92 : 0.7), h: v.h * (portrait ? 0.56 : 0.7) };
    default:
      return { x: 0, y: cy, w: v.w * 0.8, h: v.h * 0.4 };
  }
}

function buildFormation(kind, aspect) {
  const box = layoutBox(kind, aspect);
  switch (kind) {
    case 'name':
      return nameFormation(box, Math.floor(N * 0.97));
    case 'birthday':
      return birthdayFormation(box, N, aspect < 0.9);
    case 'heart':
      return heartFormation(box, Math.floor(N * 0.92));
    case 'heartSmall':
      return heartFormation(box, Math.floor(N * 0.5));
    case 'cake':
      return cakeFormation(box, N);
    case 'globe':
      return globeFormation(box, N);
    case 'portrait':
      return portraitFormation(box, N);
    default:
      throw new Error(`Unknown formation ${kind}`);
  }
}

// Point sprite shader: a hot white core plus a soft coloured halo, sized in world
// units so drones further away look smaller (real perspective).
const droneVertex = /* glsl */ `
  uniform float uTime;
  uniform float uScale;   // pixels per world unit at distance 1
  uniform float uSize;    // world-space diameter of the light
  uniform float uHalo;    // glow strength (low for the portrait so features stay crisp)
  uniform float uDisc;    // 0 = soft LED glow, 1 = solid coloured dot (portrait)
  attribute vec3 aColor;
  attribute vec2 aGlow;   // x = brightness, y = arrival flash
  attribute float aPhase;
  varying vec3 vColor;
  varying float vAlpha;
  varying float vFlash;
  varying float vHalo;
  varying float vDisc;
  void main() {
    vHalo = uHalo;
    vDisc = uDisc;
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    gl_Position = projectionMatrix * mv;
    float blink = 0.86 + 0.14 * sin(uTime * (1.6 + aPhase * 1.3) + aPhase * 40.0);
    gl_PointSize = uSize * (1.0 + aGlow.y * 0.9) * uScale / -mv.z;
    vColor = aColor;
    vAlpha = aGlow.x * blink;
    vFlash = aGlow.y;
  }
`;
const droneFragment = /* glsl */ `
  varying vec3 vColor;
  varying float vAlpha;
  varying float vFlash;
  varying float vHalo;
  varying float vDisc;
  void main() {
    vec2 c = gl_PointCoord - 0.5;
    float d2 = dot(c, c);
    float d = sqrt(d2);
    float core = exp(-d2 * 260.0);
    float halo = exp(-d2 * 26.0) * vHalo;
    // portrait style: a crisp disc in the drone's true colour with a lighter centre,
    // so skin tones survive instead of every light blowing out to white
    float disc = smoothstep(0.1, 0.075, d);
    float inner = smoothstep(0.06, 0.04, d);
    float shape = mix(core, disc, vDisc);
    float a = (shape + halo) * vAlpha;
    if (a < 0.004) discard;
    float whiten = mix(core * 0.55, inner * 0.3, vDisc) + vFlash * 0.4;
    vec3 col = mix(vColor, vec3(1.0), whiten);
    gl_FragColor = vec4(col * (1.0 + vFlash), a);
  }
`;

const sparkVertex = /* glsl */ `
  uniform float uTime;
  uniform float uScale;
  uniform float uOn;
  attribute float aPhase;
  varying float vA;
  void main() {
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    gl_Position = projectionMatrix * mv;
    float s = sin(uTime * (0.7 + aPhase) + aPhase * 91.0);
    vA = pow(max(s, 0.0), 24.0) * uOn;
    gl_PointSize = (1.4 + vA * 2.6) * uScale / -mv.z;
  }
`;
const sparkFragment = /* glsl */ `
  varying float vA;
  void main() {
    vec2 c = gl_PointCoord - 0.5;
    // four-point star glint
    float cross = exp(-abs(c.x) * 60.0) * exp(-abs(c.y) * 7.0) + exp(-abs(c.y) * 60.0) * exp(-abs(c.x) * 7.0);
    float a = (cross + exp(-dot(c, c) * 80.0)) * vA;
    if (a < 0.004) discard;
    gl_FragColor = vec4(vec3(1.0, 0.95, 0.85), a);
  }
`;

const DroneSwarm = forwardRef(function DroneSwarm(_, ref) {
  const { size, gl } = useThree();
  const pointsRef = useRef();
  const trailRef = useRef();

  const sim = useMemo(() => {
    const s = {
      pos: new Float32Array(N * 3),
      prev: new Float32Array(N * 3),
      vel: new Float32Array(N * 3),
      from: new Float32Array(N * 3),
      ctrl: new Float32Array(N * 3),
      to: new Float32Array(N * 3),
      colFrom: new Float32Array(N * 3),
      colTo: new Float32Array(N * 3),
      col: new Float32Array(N * 3),
      aFrom: new Float32Array(N),
      aTo: new Float32Array(N),
      glow: new Float32Array(N * 2),
      delay: new Float32Array(N),
      dur: new Float32Array(N),
      arrived: new Uint8Array(N),
      arriveTime: new Float32Array(N),
      phase: new Float32Array(N),
      flag: new Uint8Array(N), // 3 = eyelid drone (portrait): dark except while blinking
      spin: null, // { cx, cy, cz, R } while the globe turns
      spinStart: 0,
      breath: null, // { x, y } pivot for the portrait's breathing
      kindStart: 0,
      halo: 0.42,
      haloTarget: 0.42,
      disc: 0,
      discTarget: 0,
      clock: 0,
      start: 0,
      active: false,
      total: 0,
      kind: null,
      onSettled: null,
      settledFired: true,
      size: 1.2,
      sizeTarget: 1.2,
      sparkOn: 0,
      sparkTarget: 0,
    };
    for (let i = 0; i < N; i++) s.phase[i] = Math.random();
    return s;
  }, []);

  // Launch pad: a grid hidden behind the near hills, like a real show's take-off field.
  const placeOnGround = () => {
    const cols = Math.ceil(Math.sqrt(N * 4));
    sim.vel.fill(0);
    for (let i = 0; i < N; i++) {
      const cx = i % cols;
      const cz = Math.floor(i / cols);
      const x = (cx / (cols - 1) - 0.5) * 90 + (Math.random() - 0.5) * 0.3;
      const z = -14 + cz * 1.4;
      sim.pos.set([x, GROUND_Y, z], i * 3);
      sim.prev.set([x, GROUND_Y, z], i * 3);
      sim.to.set([x, GROUND_Y, z], i * 3);
      sim.arrived[i] = 0;
      sim.col.set(TRANSIT_WHITE, i * 3);
      sim.glow[i * 2] = 0;
      sim.glow[i * 2 + 1] = 0;
      sim.aFrom[i] = sim.aTo[i] = 0;
    }
    sim.active = false;
    sim.kind = null;
    sim.sparkTarget = 0;
    sim.spin = null;
    sim.breath = null;
    sim.flag.fill(0);
  };

  const geometry = useMemo(() => {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(sim.pos, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('aColor', new THREE.BufferAttribute(sim.col, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('aGlow', new THREE.BufferAttribute(sim.glow, 2).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('aPhase', new THREE.BufferAttribute(sim.phase, 1));
    g.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0, 0), 400);
    return g;
  }, [sim]);

  // Motion trails: one line segment per drone, from its head back along its velocity.
  const trail = useMemo(() => {
    const pos = new Float32Array(N * 6);
    const col = new Float32Array(N * 6);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('color', new THREE.BufferAttribute(col, 3).setUsage(THREE.DynamicDrawUsage));
    g.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0, 0), 400);
    return { g, pos, col };
  }, []);

  const sparkles = useMemo(() => {
    const n = QUALITY.sparkles;
    const pos = new Float32Array(n * 3);
    const ph = new Float32Array(n);
    for (let i = 0; i < n; i++) ph[i] = Math.random();
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('aPhase', new THREE.BufferAttribute(ph, 1));
    g.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0, 0), 400);
    return { g, pos, n };
  }, []);

  const droneMat = useShaderMaterial({
    vertexShader: droneVertex,
    fragmentShader: droneFragment,
    uniforms: { uTime: { value: 0 }, uScale: { value: 1 }, uSize: { value: 1.2 }, uHalo: { value: 0.42 }, uDisc: { value: 0 } },
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  const sparkMat = useShaderMaterial({
    vertexShader: sparkVertex,
    fragmentShader: sparkFragment,
    uniforms: { uTime: { value: 0 }, uScale: { value: 1 }, uOn: { value: 0 } },
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  const uniforms = droneMat.uniforms;
  const sparkUniforms = sparkMat.uniforms;

  useEffect(() => {
    placeOnGround();
    return () => {
      geometry.dispose();
      trail.g.dispose();
      sparkles.g.dispose();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Pixel scale for world-sized points: drawingBufferHeight / (2 * tan(fov/2)).
  useEffect(() => {
    const h = gl.getDrawingBufferSize(new THREE.Vector2()).y;
    const s = h / (2 * Math.tan((42 * Math.PI) / 360));
    uniforms.uScale.value = s;
    sparkUniforms.uScale.value = s;
  }, [size, gl, uniforms, sparkUniforms]);

  /** Begin a transition: every drone flies from where it is now to slot[i]. */
  const launch = ({ targets, colors, alphas, delays, durs, arc = 0.22, swoop = 7, onSettled }) => {
    const s = sim;
    s.from.set(s.pos);
    s.colFrom.set(s.col);
    let total = 0;
    for (let i = 0; i < N; i++) {
      const i3 = i * 3;
      const fx = s.pos[i3], fy = s.pos[i3 + 1], fz = s.pos[i3 + 2];
      const tx = targets[i3], ty = targets[i3 + 1], tz = targets[i3 + 2];
      const dx = tx - fx, dy = ty - fy;
      const dist = Math.hypot(dx, dy, tz - fz);
      // Control point: the midpoint pushed sideways/up and swooped in depth, so
      // each drone flies its own gentle curve rather than a straight line.
      const side = (Math.random() - 0.5) * 2 * arc * dist;
      const hd = Math.hypot(dx, dy);
      const inv = hd > 1e-4 ? 1 / hd : 0;
      s.ctrl[i3] = (fx + tx) / 2 - dy * inv * side;
      s.ctrl[i3 + 1] = (fy + ty) / 2 + dx * inv * side + dist * 0.08;
      s.ctrl[i3 + 2] = (fz + tz) / 2 + (Math.random() - 0.5) * swoop;
      s.to[i3] = tx;
      s.to[i3 + 1] = ty;
      s.to[i3 + 2] = tz;
      s.colTo[i3] = colors[i3];
      s.colTo[i3 + 1] = colors[i3 + 1];
      s.colTo[i3 + 2] = colors[i3 + 2];
      s.aFrom[i] = s.glow[i * 2];
      s.aTo[i] = alphas[i];
      s.delay[i] = delays[i];
      s.dur[i] = durs[i];
      s.arrived[i] = 0;
      total = Math.max(total, delays[i] + durs[i]);
    }
    s.start = s.clock;
    s.total = total;
    s.active = true;
    s.onSettled = onSettled || null;
    s.settledFired = false;
    return total;
  };

  const api = useMemo(() => {
    /** Assign drones to formation slots, keeping paths short and mostly parallel. */
    const assign = (form, { duration, stagger }) => {
      const M = Math.min(form.count, N);
      const order = Array.from({ length: N }, (_, i) => i);
      const key = (i) => sim.pos[i * 3] + sim.pos[i * 3 + 1] * 0.001;
      order.sort((a, b) => key(a) - key(b));
      // pick M drones evenly across the x-sorted list; the rest switch their lights off
      const used = new Uint8Array(N);
      const chosen = [];
      for (let k = 0; k < M; k++) {
        const i = order[Math.floor(((k + 0.5) * N) / M)];
        if (!used[i]) {
          used[i] = 1;
          chosen.push(i);
        }
      }
      for (let k = 0; chosen.length < M && k < N; k++) if (!used[order[k]]) (used[order[k]] = 1), chosen.push(order[k]);

      const slots = Array.from({ length: M }, (_, k) => k);
      const sx = (k) => form.positions[k * 3];
      slots.sort((a, b) => sx(a) - sx(b));
      chosen.sort((a, b) => key(a) - key(b));
      // Within narrow columns re-sort by height so drones don't cross vertically.
      const G = 28;
      for (let g = 0; g < M; g += G) {
        const cs = chosen.slice(g, g + G).sort((a, b) => sim.pos[a * 3 + 1] - sim.pos[b * 3 + 1]);
        const ss = slots.slice(g, g + G).sort((a, b) => form.positions[a * 3 + 1] - form.positions[b * 3 + 1]);
        for (let j = 0; j < cs.length; j++) {
          chosen[g + j] = cs[j];
          slots[g + j] = ss[j];
        }
      }

      const targets = new Float32Array(N * 3);
      const colors = new Float32Array(N * 3);
      const alphas = new Float32Array(N);
      const delays = new Float32Array(N);
      const durs = new Float32Array(N);
      const flags = new Uint8Array(N);
      for (let j = 0; j < M; j++) {
        const i = chosen[j];
        const k = slots[j];
        targets.set(form.positions.subarray(k * 3, k * 3 + 3), i * 3);
        colors.set(form.colors.subarray(k * 3, k * 3 + 3), i * 3);
        flags[i] = form.kinds ? form.kinds[k] : 0;
        alphas[i] = flags[i] === 3 ? 0 : 1; // eyelids fly in dark
      }
      for (let i = 0; i < N; i++) {
        if (!used[i]) {
          // Lights off, drift back out of the picture plane and wait.
          targets[i * 3] = sim.pos[i * 3] * 1.05;
          targets[i * 3 + 1] = sim.pos[i * 3 + 1];
          targets[i * 3 + 2] = sim.pos[i * 3 + 2] - 18;
          colors.set(TRANSIT_WHITE, i * 3);
          alphas[i] = 0;
        }
        // stagger left-to-right with randomness: the formation "writes" itself
        const xn = (targets[i * 3] / (showViewport(size.width / size.height).w || 1)) + 0.5;
        delays[i] = Math.max(0, Math.min(1, xn)) * stagger * 0.7 + Math.random() * stagger * 0.3;
        durs[i] = duration * (0.85 + Math.random() * 0.3);
      }
      return { targets, colors, alphas, delays, durs, flags };
    };

    return {
      takeoff() {
        placeOnGround();
        const v = showViewport(size.width / size.height);
        const targets = new Float32Array(N * 3);
        const colors = new Float32Array(N * 3);
        const alphas = new Float32Array(N).fill(0.85);
        const delays = new Float32Array(N);
        const durs = new Float32Array(N);
        for (let i = 0; i < N; i++) {
          targets[i * 3] = (Math.random() - 0.5) * v.w * 0.95;
          targets[i * 3 + 1] = SHOW_LOOK_Y - v.h * 0.12 + Math.random() * v.h * 0.5;
          targets[i * 3 + 2] = -22 + Math.random() * 30;
          colors.set(TRANSIT_WHITE, i * 3);
          // take off in waves, front rows first
          delays[i] = (Math.floor(i / Math.ceil(Math.sqrt(N * 4))) / Math.ceil(N / Math.ceil(Math.sqrt(N * 4)))) * 2.2 + Math.random() * 0.6;
          durs[i] = 3.6 + Math.random() * 1.4;
        }
        sim.kind = 'takeoff';
        // ctrl point straight above the pad: drones climb vertically, then drift out
        const total = launch({ targets, colors, alphas, delays, durs, arc: 0, swoop: 0 });
        for (let i = 0; i < N; i++) {
          sim.ctrl[i * 3] = sim.from[i * 3];
          sim.ctrl[i * 3 + 1] = targets[i * 3 + 1] - 2;
          sim.ctrl[i * 3 + 2] = sim.from[i * 3 + 2];
        }
        return total;
      },
      form(kind, { duration = 4.5, stagger = 1.4, onSettled } = {}) {
        const aspect = size.width / size.height;
        const form = buildFormation(kind, aspect);
        const plan = assign(form, { duration, stagger });
        sim.flag.set(plan.flags);
        sim.kind = kind;
        sim.kindStart = sim.clock;
        // Per-formation look: the portrait wants small crisp dots (like real drone
        // portraits); lettering and shapes want bigger, glowier lights.
        const isPortrait = kind === 'portrait';
        sim.sizeTarget = isPortrait
          ? THREE.MathUtils.clamp(form.spacing * 4.4, 0.4, 2.4)
          : THREE.MathUtils.clamp(form.spacing * 2.6, 0.55, 1.9);
        sim.haloTarget = isPortrait ? 0.06 : kind === 'globe' ? 0.3 : 0.42;
        sim.discTarget = isPortrait ? 1 : 0;
        sim.spin = form.spin || null;
        sim.spinStart = sim.clock;
        if (isPortrait) {
          const box = layoutBox(kind, aspect);
          sim.breath = { x: box.x, y: box.y - box.h * 0.1 };
        } else sim.breath = null;
        sim.sparkTarget = 0;
        // sparkles scattered around the formation's lit slots
        for (let j = 0; j < sparkles.n; j++) {
          const k = Math.floor(Math.random() * form.count) * 3;
          sparkles.pos[j * 3] = form.positions[k] + (Math.random() - 0.5) * 3;
          sparkles.pos[j * 3 + 1] = form.positions[k + 1] + (Math.random() - 0.5) * 3;
          sparkles.pos[j * 3 + 2] = form.positions[k + 2] + 1.5;
        }
        sparkles.g.attributes.position.needsUpdate = true;
        return launch({
          ...plan,
          onSettled: () => {
            sim.sparkTarget = kind === 'portrait' ? 0 : 1;
            onSettled?.();
          },
        });
      },
      relayout() {
        if (!sim.kind || sim.kind === 'takeoff') return;
        this.form(sim.kind, { duration: 1.4, stagger: 0.3 });
      },
      reset: placeOnGround,
      get kind() {
        return sim.kind;
      },
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [size]);

  useImperativeHandle(ref, () => api, [api]);

  // Re-flow the current formation after resize/rotation (debounced).
  const firstSize = useRef(true);
  useEffect(() => {
    if (firstSize.current) {
      firstSize.current = false;
      return;
    }
    const id = setTimeout(() => api.relayout(), 350);
    return () => clearTimeout(id);
  }, [size.width, size.height, api]);

  useFrame((state, delta) => {
    // clamp: stays in sync with the (real-time) GSAP timeline down to ~4 fps, but
    // avoids a giant leap after the tab was in the background
    const dt = Math.min(delta, 0.25);
    const s = sim;
    s.clock += dt;
    const now = s.clock;
    const t = now - s.start;
    let arrivedCount = 0;
    let speedSum = 0;
    // globe spin: one slow turn every ~7 s about the vertical axis
    const spin = s.spin;
    const ang = spin ? (now - s.spinStart) * ((Math.PI * 2) / 7) : 0;
    const ca = Math.cos(ang), sa = Math.sin(ang);
    // portrait: gentle breathing (scale ~0.6%) and eye blinks
    const br = s.breath;
    const breathK = br ? 1 + 0.006 * Math.sin((now * Math.PI * 2) / 4.8) : 1;
    let blink = 0;
    if (br) {
      const bt = (now - s.kindStart) % 6.4;
      for (const at of [2.2, 4.6, 4.95]) {
        const u = (bt - at) / 0.26;
        if (u > 0 && u < 1) blink = Math.pow(Math.sin(Math.PI * u), 0.7);
      }
    }

    for (let i = 0; i < N; i++) {
      const i3 = i * 3;
      const i2 = i * 2;
      let lt = 1;
      if (s.active) {
        lt = (t - s.delay[i]) / s.dur[i];
        lt = lt < 0 ? 0 : lt > 1 ? 1 : lt;
      }
      const e = easeInOut(lt);
      const ph = s.phase[i];
      // GPS-hold hover: tiny drift, bigger while flying (wind, attitude corrections)
      const wob = 0.06 + 0.22 * Math.sin(Math.PI * lt);
      const hx = Math.sin(now * (0.6 + ph) + ph * 30) * wob;
      const hy = Math.sin(now * (0.8 + ph * 0.7) + ph * 17) * wob;
      const hz = Math.cos(now * (0.5 + ph * 0.5) + ph * 9) * wob;

      let tx = s.to[i3], ty = s.to[i3 + 1], tz = s.to[i3 + 2];
      let depthLight = 1;
      if (spin) {
        const rx = tx - spin.cx, rz = tz - spin.cz;
        tx = spin.cx + rx * ca + rz * sa;
        tz = spin.cz - rx * sa + rz * ca;
        depthLight = 0.35 + 0.65 * ((tz - spin.cz) / spin.R + 1) / 2; // far side dimmer
      }
      if (br) {
        tx = br.x + (tx - br.x) * breathK;
        ty = br.y + (ty - br.y) * breathK;
      }

      if (s.active) {
        const u = 1 - e;
        const a = u * u, b = 2 * u * e, c = e * e;
        s.pos[i3] = a * s.from[i3] + b * s.ctrl[i3] + c * tx + hx;
        s.pos[i3 + 1] = a * s.from[i3 + 1] + b * s.ctrl[i3 + 1] + c * ty + hy;
        s.pos[i3 + 2] = a * s.from[i3 + 2] + b * s.ctrl[i3 + 2] + c * tz + hz;

        // colour: dim cool-white in transit, ignite to the target colour on approach
        const k = lt < 0.6 ? 0 : (lt - 0.6) / 0.4;
        const kk = k * k * (3 - 2 * k);
        const lift = lt < 0.15 ? lt / 0.15 : 1;
        for (let ch = 0; ch < 3; ch++) {
          const transit = s.colFrom[i3 + ch] + (TRANSIT_WHITE[ch] - s.colFrom[i3 + ch]) * lift;
          s.col[i3 + ch] = transit + (s.colTo[i3 + ch] - transit) * kk;
        }
        const dip = 1 - 0.35 * Math.sin(Math.PI * lt);
        s.glow[i2] = (s.aFrom[i] + (s.aTo[i] - s.aFrom[i]) * e) * dip * (spin ? 1 - e + e * depthLight : 1);

        if (lt >= 1) {
          if (!s.arrived[i]) {
            s.arrived[i] = 1;
            s.arriveTime[i] = now;
          }
          arrivedCount++;
        }
      } else {
        // holding: portrait drones hover less, so the face stays sharp
        const hk = br ? 0.35 : 1;
        s.pos[i3] = tx + hx * hk;
        s.pos[i3 + 1] = ty + hy * hk;
        s.pos[i3 + 2] = tz + hz * hk;
        if (spin) s.glow[i2] = s.aTo[i] * depthLight;
      }
      if (br && s.flag[i] === 3 && lt >= 1) s.glow[i2] = blink; // eyelids close over the eye gaps
      // arrival flash: a quick bright pop as each drone locks into its slot
      const since = now - s.arriveTime[i];
      s.glow[i2 + 1] = s.arrived[i] && s.aTo[i] > 0 && since < 1.2 ? Math.exp(-since * 4) * 0.9 : 0;

      // smoothed velocity (for trails + engine sound)
      const inv = 1 / Math.max(dt, 1e-3);
      for (let ch = 0; ch < 3; ch++) {
        const v = (s.pos[i3 + ch] - s.prev[i3 + ch]) * inv;
        s.vel[i3 + ch] += (v - s.vel[i3 + ch]) * 0.25;
        s.prev[i3 + ch] = s.pos[i3 + ch];
      }
      speedSum += Math.abs(s.vel[i3]) + Math.abs(s.vel[i3 + 1]);
    }

    if (s.active && !s.settledFired && arrivedCount >= N * 0.93) {
      s.settledFired = true;
      s.onSettled?.();
    }
    if (s.active && t > s.total) {
      s.active = false;
      s.from.set(s.to);
    }

    // trails
    if (QUALITY.trails && trailRef.current) {
      const tp = trail.pos;
      const tc = trail.col;
      for (let i = 0; i < N; i++) {
        const i3 = i * 3;
        const i6 = i * 6;
        const vx = s.vel[i3], vy = s.vel[i3 + 1], vz = s.vel[i3 + 2];
        const sp = Math.hypot(vx, vy, vz);
        const len = Math.min(0.16, 2.6 / Math.max(sp, 1e-3));
        tp[i6] = s.pos[i3];
        tp[i6 + 1] = s.pos[i3 + 1];
        tp[i6 + 2] = s.pos[i3 + 2];
        tp[i6 + 3] = s.pos[i3] - vx * len;
        tp[i6 + 4] = s.pos[i3 + 1] - vy * len;
        tp[i6 + 5] = s.pos[i3 + 2] - vz * len;
        const br = Math.min(1, sp / 9) * s.glow[i * 2] * 0.55;
        tc[i6] = s.col[i3] * br;
        tc[i6 + 1] = s.col[i3 + 1] * br;
        tc[i6 + 2] = s.col[i3 + 2] * br;
        // tail vertex colour stays 0 -> fades out under additive blending
      }
      trail.g.attributes.position.needsUpdate = true;
      trail.g.attributes.color.needsUpdate = true;
    }

    geometry.attributes.position.needsUpdate = true;
    geometry.attributes.aColor.needsUpdate = true;
    geometry.attributes.aGlow.needsUpdate = true;

    s.size += (s.sizeTarget - s.size) * Math.min(1, dt * 1.5);
    s.halo += (s.haloTarget - s.halo) * Math.min(1, dt * 1.5);
    uniforms.uHalo.value = s.halo;
    s.disc += (s.discTarget - s.disc) * Math.min(1, dt * 1.5);
    uniforms.uDisc.value = s.disc;
    s.sparkOn += (s.sparkTarget - s.sparkOn) * Math.min(1, dt * 0.8);
    uniforms.uTime.value = now;
    uniforms.uSize.value = s.size;
    sparkUniforms.uTime.value = now;
    sparkUniforms.uOn.value = s.sparkOn;

    audio.setDroneIntensity(Math.min(1, speedSum / N / 10));
  });

  return (
    <group>
      {QUALITY.trails && (
        <lineSegments ref={trailRef} geometry={trail.g} frustumCulled={false} renderOrder={2}>
          <lineBasicMaterial vertexColors transparent depthWrite={false} blending={THREE.AdditiveBlending} />
        </lineSegments>
      )}
      <points ref={pointsRef} geometry={geometry} material={droneMat} frustumCulled={false} renderOrder={3} />
      <points geometry={sparkles.g} material={sparkMat} frustumCulled={false} renderOrder={4} />
    </group>
  );
});

export default DroneSwarm;
