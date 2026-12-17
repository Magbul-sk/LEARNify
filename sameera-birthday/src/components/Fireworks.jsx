import { forwardRef, useImperativeHandle, useMemo, useRef } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import * as THREE from 'three';
import { QUALITY } from '../lib/device.js';
import { showViewport } from '../lib/stage.js';
import { audio } from '../audio/AudioEngine.js';
import { useShaderMaterial } from '../lib/useShaderMaterial.js';

/*
  Fireworks: a fixed-size particle pool (no allocations per frame).
  Rockets are particles too; when one reaches its apex it is recycled into a burst.
  Physics per particle: gravity + air drag + flickering fade ("crackle").
*/

const MAX = QUALITY.fireworkParticles;
const PALETTES = [
  [[1, 0.78, 0.35], [1, 0.95, 0.75]], // gold
  [[1, 0.42, 0.7], [1, 0.8, 0.92]], // rose
  [[0.55, 0.75, 1], [0.9, 0.95, 1]], // ice blue
  [[0.75, 0.55, 1], [1, 0.85, 1]], // violet
  [[0.5, 1, 0.75], [0.9, 1, 0.95]], // mint
];

const Fireworks = forwardRef(function Fireworks(_, ref) {
  const { size, gl } = useThree();
  const p = useMemo(
    () => ({
      pos: new Float32Array(MAX * 3),
      vel: new Float32Array(MAX * 3),
      col: new Float32Array(MAX * 3),
      base: new Float32Array(MAX * 3),
      life: new Float32Array(MAX),
      max: new Float32Array(MAX),
      alpha: new Float32Array(MAX),
      size: new Float32Array(MAX),
      kind: new Uint8Array(MAX), // 0 dead, 1 rocket, 2 spark, 3 trail ember
      burst: new Uint8Array(MAX), // rocket: burst shape
      dist: new Float32Array(MAX),
      free: [],
      ambient: false,
      avoidCenter: false,
      rate: 1,
      nextAmbient: 0,
      clock: 0,
    }),
    [],
  );
  if (p.free.length === 0 && !p._init) {
    for (let i = MAX - 1; i >= 0; i--) p.free.push(i);
    p._init = true;
  }

  const geometry = useMemo(() => {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(p.pos, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('aColor', new THREE.BufferAttribute(p.col, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('aAlpha', new THREE.BufferAttribute(p.alpha, 1).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('aSize', new THREE.BufferAttribute(p.size, 1).setUsage(THREE.DynamicDrawUsage));
    return g;
  }, [p]);
  const material = useShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    uniforms: { uScale: { value: 1 } },
    vertexShader: /* glsl */ `
          uniform float uScale;
          attribute vec3 aColor;
          attribute float aAlpha, aSize;
          varying vec3 vColor;
          varying float vA;
          void main() {
            vec4 mv = modelViewMatrix * vec4(position, 1.0);
            gl_Position = projectionMatrix * mv;
            gl_PointSize = aAlpha > 0.0 ? max(1.5, aSize * uScale / -mv.z) : 0.0;
            vColor = aColor;
            vA = aAlpha;
          }
        `,
    fragmentShader: /* glsl */ `
          varying vec3 vColor;
          varying float vA;
          void main() {
            vec2 c = gl_PointCoord - 0.5;
            float d2 = dot(c, c);
            float a = (exp(-d2 * 60.0) + exp(-d2 * 10.0) * 0.35) * vA;
            if (a < 0.004) discard;
            gl_FragColor = vec4(mix(vColor, vec3(1.0), exp(-d2 * 120.0) * 0.5), a);
          }
        `,
  });
  const uniforms = material.uniforms;

  const spawn = () => (p.free.length ? p.free.pop() : -1);
  const kill = (i) => {
    p.kind[i] = 0;
    p.alpha[i] = 0;
    p.free.push(i);
  };

  const launch = (x, z, height, shape, dist) => {
    const i = spawn();
    if (i < 0) return;
    const groundY = z < -100 ? -48 : -36; // below the hill line, so rockets rise from behind it
    p.pos.set([x, groundY, z], i * 3);
    // v = sqrt(2 g h): rocket coasts to the requested apex height
    const vy = Math.sqrt(2 * 14 * (height - groundY));
    p.vel.set([(Math.random() - 0.5) * 3, vy, 0], i * 3);
    p.col.set([1, 0.85, 0.6], i * 3);
    p.kind[i] = 1;
    p.burst[i] = shape;
    p.dist[i] = dist;
    p.life[i] = 0;
    p.max[i] = 10;
    p.size[i] = 1.1;
    p.alpha[i] = 1;
  };

  const explode = (r) => {
    const x = p.pos[r * 3], y = p.pos[r * 3 + 1], z = p.pos[r * 3 + 2];
    const shape = p.burst[r];
    const pal = PALETTES[Math.floor(Math.random() * PALETTES.length)];
    const far = z < -100;
    const count = Math.floor((far ? 70 : 130) * (QUALITY.fireworkParticles / 4200) + 40);
    const speed = (far ? 18 : 22) * (0.85 + Math.random() * 0.3);
    for (let k = 0; k < count; k++) {
      const i = spawn();
      if (i < 0) break;
      let vx, vy, vz;
      if (shape === 1) {
        // ring
        const a = (k / count) * Math.PI * 2;
        vx = Math.cos(a);
        vy = Math.sin(a);
        vz = (Math.random() - 0.5) * 0.15;
      } else if (shape === 2) {
        // heart
        const t = (k / count) * Math.PI * 2;
        vx = (16 * Math.sin(t) ** 3) / 17;
        vy = (13 * Math.cos(t) - 5 * Math.cos(2 * t) - 2 * Math.cos(3 * t) - Math.cos(4 * t)) / 17;
        vz = (Math.random() - 0.5) * 0.1;
      } else {
        // peony: uniform sphere
        const u = Math.random() * 2 - 1;
        const a = Math.random() * Math.PI * 2;
        const s = Math.sqrt(1 - u * u);
        vx = s * Math.cos(a);
        vy = u;
        vz = s * Math.sin(a);
      }
      const sp = speed * (shape ? 1 : 0.75 + Math.random() * 0.25);
      p.pos.set([x, y, z], i * 3);
      p.vel.set([vx * sp, vy * sp, vz * sp], i * 3);
      const c = Math.random() < 0.7 ? pal[0] : pal[1];
      p.base.set(c, i * 3);
      p.col.set(c, i * 3);
      p.kind[i] = 2;
      p.life[i] = 0;
      p.max[i] = 1.6 + Math.random() * 1.2;
      p.size[i] = far ? 1.3 : 1.0;
      p.alpha[i] = 1;
    }
    // bright flash at the core
    const f = spawn();
    if (f >= 0) {
      p.pos.set([x, y, z], f * 3);
      p.vel.set([0, 0, 0], f * 3);
      p.base.set([1, 0.95, 0.85], f * 3);
      p.col.set([1, 0.95, 0.85], f * 3);
      p.kind[f] = 3;
      p.life[f] = 0;
      p.max[f] = 0.35;
      p.size[f] = far ? 14 : 18;
      p.alpha[f] = 1;
    }
    audio.playFirework(p.dist[r]);
  };

  // Pick a launch x in world units. With avoidCenter, keep the burst's on-screen
  // position out of the middle band where the portrait is.
  const pickX = (z, spread, avoidCenter) => {
    const v = showViewport(size.width / size.height);
    const persp = (80 + Math.abs(z)) / 80; // world width grows with distance
    if (avoidCenter) {
      const side = Math.random() < 0.5 ? -1 : 1;
      const portrait = size.width < size.height;
      const lo = portrait ? 0.3 : 0.27;
      return side * (lo + Math.random() * (0.48 - lo)) * v.w * persp;
    }
    return (Math.random() - 0.5) * v.w * spread * persp;
  };

  const randomLaunch = (near, avoidCenter = p.avoidCenter) => {
    if (near) {
      const z = -40 - Math.random() * 30;
      launch(pickX(z, 0.9, avoidCenter), z, 8 + Math.random() * 22, Math.floor(Math.random() * 3), 0.4);
    } else {
      const z = -160 - Math.random() * 60;
      launch(pickX(z, 0.95, avoidCenter), z, 20 + Math.random() * 30, Math.random() < 0.3 ? 1 : 0, 1.4);
    }
  };

  useImperativeHandle(ref, () => ({
    startAmbient({ avoidCenter = false, rate = 1 } = {}) {
      p.ambient = true;
      p.avoidCenter = avoidCenter;
      p.rate = rate;
      p.nextAmbient = p.clock + 0.6;
    },
    stopAmbient() {
      p.ambient = false;
    },
    finale() {
      // ~7 seconds of escalating bursts
      for (let k = 0; k < 16; k++) setTimeout(() => randomLaunch(true), k * 380 + Math.random() * 250);
      for (let k = 0; k < 8; k++) setTimeout(() => randomLaunch(false), k * 700 + Math.random() * 300);
    },
    clear() {
      for (let i = 0; i < MAX; i++) if (p.kind[i]) kill(i);
    },
  }));

  useFrame((_, delta) => {
    const dt = Math.min(delta, 0.05);
    p.clock += dt;
    const h = gl.getDrawingBufferSize(new THREE.Vector2()).y;
    uniforms.uScale.value = h / (2 * Math.tan((42 * Math.PI) / 360));

    if (p.ambient && p.clock > p.nextAmbient) {
      randomLaunch(false);
      p.nextAmbient = p.clock + (2.2 + Math.random() * 3) / (p.rate || 1);
    }

    const g = 14;
    for (let i = 0; i < MAX; i++) {
      const k = p.kind[i];
      if (!k) continue;
      const i3 = i * 3;
      p.life[i] += dt;
      const lt = p.life[i] / p.max[i];
      if (k === 1) {
        p.vel[i3 + 1] -= g * dt;
        // ember trail behind the rocket
        if (Math.random() < 0.6) {
          const e = spawn();
          if (e >= 0) {
            p.pos.set([p.pos[i3], p.pos[i3 + 1], p.pos[i3 + 2]], e * 3);
            p.vel.set([(Math.random() - 0.5) * 1.5, -2 - Math.random() * 2, 0], e * 3);
            p.base.set([1, 0.7, 0.4], e * 3);
            p.col.set([1, 0.7, 0.4], e * 3);
            p.kind[e] = 3;
            p.life[e] = 0;
            p.max[e] = 0.5 + Math.random() * 0.4;
            p.size[e] = 0.6;
            p.alpha[e] = 0.8;
          }
        }
        if (p.vel[i3 + 1] <= 2) {
          explode(i);
          kill(i);
          continue;
        }
      } else {
        const drag = k === 2 ? 1 - 1.6 * dt : 1 - 0.5 * dt;
        p.vel[i3] *= drag;
        p.vel[i3 + 1] = p.vel[i3 + 1] * drag - (k === 2 ? g * 0.35 : 2) * dt;
        p.vel[i3 + 2] *= drag;
        if (lt >= 1) {
          kill(i);
          continue;
        }
        const fade = 1 - lt * lt;
        // late-life crackle flicker; colour cools toward warm orange as it burns out
        const flick = lt > 0.55 && k === 2 ? (Math.random() < 0.35 ? 0.15 : 1) : 1;
        p.alpha[i] = fade * flick;
        const warm = lt * 0.5;
        p.col[i3] = p.base[i3];
        p.col[i3 + 1] = p.base[i3 + 1] * (1 - warm * 0.4);
        p.col[i3 + 2] = p.base[i3 + 2] * (1 - warm);
      }
      p.pos[i3] += p.vel[i3] * dt;
      p.pos[i3 + 1] += p.vel[i3 + 1] * dt;
      p.pos[i3 + 2] += p.vel[i3 + 2] * dt;
    }
    const a = geometry.attributes;
    a.position.needsUpdate = a.aColor.needsUpdate = a.aAlpha.needsUpdate = a.aSize.needsUpdate = true;
  });

  return (
    <points geometry={geometry} material={material} frustumCulled={false} renderOrder={0} />
  );
});

export default Fireworks;
