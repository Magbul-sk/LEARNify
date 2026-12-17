import { useMemo, useRef } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import * as THREE from 'three';
import { QUALITY } from '../lib/device.js';
import { useShaderMaterial } from '../lib/useShaderMaterial.js';

const MOON_DIST = 520;
const moonWorld = new THREE.Vector3();
const tmp = new THREE.Vector3();

// Shared value-noise / fbm GLSL used by the sky and clouds.
const NOISE = /* glsl */ `
  float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
  float noise(vec2 p) {
    vec2 i = floor(p), f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash(i), hash(i + vec2(1, 0)), u.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), u.x), u.y);
  }
  float fbm(vec2 p) {
    float v = 0.0, a = 0.5;
    for (int i = 0; i < 4; i++) { v += a * noise(p); p = p * 2.03 + 17.0; a *= 0.5; }
    return v;
  }
`;

/* ───────────────────────────── Sky ─────────────────────────────
   A full-screen quad drawn behind everything: deep navy gradient, a faint
   Milky Way band, the moon's atmospheric halo, and dithering to kill banding. */
export function Sky() {
  const { size } = useThree();
  const material = useShaderMaterial({
    depthWrite: false,
    depthTest: false,
    uniforms: {
      uTime: { value: 0 },
      uMoon: { value: new THREE.Vector2(0.75, 0.8) },
      uAspect: { value: 1 },
      uTilt: { value: 0 },
    },
    vertexShader: /* glsl */ `
          varying vec2 vUv;
          void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }
        `,
    fragmentShader: /* glsl */ `
          uniform float uTime, uAspect, uTilt;
          uniform vec2 uMoon;
          varying vec2 vUv;
          ${NOISE}
          void main() {
            float y = vUv.y + uTilt * 1.6;
            vec3 zenith = vec3(0.006, 0.010, 0.035);
            vec3 mid = vec3(0.020, 0.040, 0.110);
            vec3 horizon = vec3(0.090, 0.090, 0.200);
            vec3 col = mix(horizon, mid, smoothstep(0.05, 0.45, y));
            col = mix(col, zenith, smoothstep(0.45, 1.05, y));
            // faint warm-violet dusk residue right on the horizon
            col += vec3(0.07, 0.03, 0.08) * (1.0 - smoothstep(0.0, 0.25, y));

            // Milky Way: a diagonal band of soft fbm dust
            vec2 p = vec2(vUv.x * uAspect, vUv.y);
            float band = exp(-pow((p.y - 0.25 - p.x * 0.35) * 3.2, 2.0));
            float dust = fbm(p * 5.0 + vec2(uTime * 0.002, 0.0));
            col += vec3(0.05, 0.06, 0.11) * band * smoothstep(0.35, 0.9, dust) * smoothstep(0.1, 0.5, y);

            // moon halo
            vec2 m = (vUv - uMoon) * vec2(uAspect, 1.0);
            float d = length(m);
            col += vec3(0.55, 0.62, 0.85) * (exp(-d * 9.0) * 0.22 + exp(-d * 2.4) * 0.06);

            // dithering (prevents visible banding in dark gradients)
            col += (hash(gl_FragCoord.xy + fract(uTime)) - 0.5) / 255.0;
            gl_FragColor = vec4(col, 1.0);
          }
        `,
  });
  const uniforms = material.uniforms;
  useFrame(({ camera, clock }) => {
    uniforms.uTime.value = clock.elapsedTime;
    uniforms.uAspect.value = size.width / size.height;
    tmp.copy(moonWorld).project(camera);
    uniforms.uMoon.value.set(tmp.x * 0.5 + 0.5, tmp.y * 0.5 + 0.5);
    // shift the horizon glow with camera pitch so the sky feels attached to the world
    const dir = camera.getWorldDirection(tmp);
    uniforms.uTilt.value = dir.y;
  });
  return (
    <mesh frustumCulled={false} renderOrder={-10} material={material}>
      <planeGeometry args={[2, 2]} />
    </mesh>
  );
}

/* ───────────────────────────── Stars ───────────────────────────── */
export function Stars() {
  const ref = useRef();
  const { gl } = useThree();
  const geometry = useMemo(() => {
    const n = QUALITY.stars;
    const pos = new Float32Array(n * 3);
    const col = new Float32Array(n * 3);
    const size = new Float32Array(n);
    const phase = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      // upper hemisphere, biased toward the visible sky in front of the camera
      const theta = (Math.random() - 0.5) * Math.PI * 1.3;
      const phi = Math.acos(1 - Math.random() * 1.15);
      const r = 700;
      pos[i * 3] = r * Math.sin(phi) * Math.sin(theta);
      pos[i * 3 + 1] = r * Math.cos(phi) - 120;
      pos[i * 3 + 2] = -r * Math.sin(phi) * Math.cos(theta);
      // star colours from cool blue-white to warm amber
      const t = Math.random();
      const c = t < 0.15 ? [1.0, 0.82, 0.62] : t < 0.4 ? [0.75, 0.84, 1.0] : [1, 0.97, 0.94];
      col.set(c, i * 3);
      const bright = Math.random();
      size[i] = bright > 0.985 ? 3.6 : bright > 0.9 ? 2.3 : 1.1 + Math.random() * 0.9;
      phase[i] = Math.random() * 100;
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('aColor', new THREE.BufferAttribute(col, 3));
    g.setAttribute('aSize', new THREE.BufferAttribute(size, 1));
    g.setAttribute('aPhase', new THREE.BufferAttribute(phase, 1));
    return g;
  }, []);
  const material = useShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    uniforms: { uTime: { value: 0 }, uDpr: { value: 1 } },
    vertexShader: /* glsl */ `
          uniform float uTime, uDpr;
          attribute vec3 aColor;
          attribute float aSize, aPhase;
          varying vec3 vColor;
          varying float vA;
          void main() {
            gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
            float tw = 0.65 + 0.35 * sin(uTime * (0.8 + fract(aPhase) * 2.5) + aPhase);
            vA = tw * smoothstep(-160.0, 40.0, position.y);
            vColor = aColor;
            gl_PointSize = aSize * uDpr * (aSize > 3.0 ? 2.2 : 1.6);
          }
        `,
    fragmentShader: /* glsl */ `
          varying vec3 vColor;
          varying float vA;
          void main() {
            vec2 c = gl_PointCoord - 0.5;
            float d2 = dot(c, c);
            float a = (exp(-d2 * 40.0) + exp(-d2 * 8.0) * 0.15) * vA;
            if (a < 0.01) discard;
            gl_FragColor = vec4(vColor, a);
          }
        `,
  });
  const uniforms = material.uniforms;
  useFrame(({ clock }, dt) => {
    uniforms.uTime.value = clock.elapsedTime;
    uniforms.uDpr.value = gl.getPixelRatio();
    ref.current.rotation.z += dt * 0.0012; // slow sidereal drift
  });
  return (
    <points ref={ref} geometry={geometry} material={material} frustumCulled={false} renderOrder={-9} />
  );
}

/* ───────────────────────────── Moon ─────────────────────────────
   Texture painted procedurally on a canvas: limb darkening, maria, craters. */
function moonTexture() {
  const s = 512;
  const c = document.createElement('canvas');
  c.width = c.height = s;
  const g = c.getContext('2d');
  const r = s * 0.46;
  const base = g.createRadialGradient(s * 0.44, s * 0.42, r * 0.1, s / 2, s / 2, r);
  base.addColorStop(0, '#fffdf3');
  base.addColorStop(0.7, '#efe9da');
  base.addColorStop(1, '#bdb6a6');
  g.fillStyle = base;
  g.beginPath();
  g.arc(s / 2, s / 2, r, 0, Math.PI * 2);
  g.fill();
  g.save();
  g.clip();
  // maria (the darker "seas")
  const maria = [
    [0.38, 0.36, 0.16], [0.55, 0.3, 0.12], [0.6, 0.48, 0.14], [0.42, 0.58, 0.1], [0.32, 0.5, 0.08], [0.66, 0.62, 0.07],
  ];
  maria.forEach(([x, y, rr]) => {
    const m = g.createRadialGradient(x * s, y * s, 0, x * s, y * s, rr * s);
    m.addColorStop(0, 'rgba(120,118,125,0.45)');
    m.addColorStop(1, 'rgba(120,118,125,0)');
    g.fillStyle = m;
    g.fillRect(0, 0, s, s);
  });
  // craters
  for (let i = 0; i < 70; i++) {
    const x = s / 2 + (Math.random() - 0.5) * r * 1.8;
    const y = s / 2 + (Math.random() - 0.5) * r * 1.8;
    const cr = Math.random() ** 2 * 18 + 2;
    g.fillStyle = `rgba(90,88,95,${0.08 + Math.random() * 0.14})`;
    g.beginPath();
    g.arc(x, y, cr, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = 'rgba(255,255,250,0.10)';
    g.beginPath();
    g.arc(x - cr * 0.25, y - cr * 0.25, cr * 0.6, 0, Math.PI * 2);
    g.fill();
  }
  g.restore();
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function glowTexture() {
  const s = 256;
  const c = document.createElement('canvas');
  c.width = c.height = s;
  const g = c.getContext('2d');
  const grd = g.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2);
  grd.addColorStop(0, 'rgba(230,236,255,0.9)');
  grd.addColorStop(0.2, 'rgba(190,205,255,0.35)');
  grd.addColorStop(0.5, 'rgba(150,170,240,0.08)');
  grd.addColorStop(1, 'rgba(150,170,240,0)');
  g.fillStyle = grd;
  g.fillRect(0, 0, s, s);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

export function Moon() {
  const group = useRef();
  const { size, camera } = useThree();
  const [tex, glow] = useMemo(() => [moonTexture(), glowTexture()], []);
  useFrame(() => {
    // Keep the moon in the upper-right of the frame on any aspect ratio.
    const aspect = size.width / size.height;
    const halfH = Math.tan((camera.fov * Math.PI) / 360) * MOON_DIST;
    const halfW = halfH * aspect;
    const portrait = aspect < 0.9;
    // on tall phone screens tuck it into the top corner, clear of the portrait's head
    const x = halfW * (portrait ? 0.7 : 0.62);
    const y = portrait ? halfH * 0.86 : halfH * 0.55 + 30;
    group.current.position.set(x, y, camera.position.z - MOON_DIST);
    group.current.scale.setScalar(portrait ? 0.75 : 1);
    moonWorld.copy(group.current.position);
  });
  return (
    <group ref={group}>
      <sprite scale={[150, 150, 1]} renderOrder={-8}>
        <spriteMaterial map={glow} transparent depthWrite={false} blending={THREE.AdditiveBlending} opacity={0.55} />
      </sprite>
      <sprite scale={[36, 36, 1]} renderOrder={-7}>
        <spriteMaterial map={tex} transparent depthWrite={false} />
      </sprite>
    </group>
  );
}

/* ───────────────────────────── Clouds ─────────────────────────────
   Thin, moonlit wisps: fbm noise on large transparent planes, drifting slowly. */
function CloudLayer({ position, scale, speed, opacity, seed }) {
  const material = useShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: { uTime: { value: 0 }, uSeed: { value: seed }, uOpacity: { value: opacity } },
    vertexShader: /* glsl */ `
          varying vec2 vUv;
          void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }
        `,
    fragmentShader: /* glsl */ `
          uniform float uTime, uSeed, uOpacity;
          varying vec2 vUv;
          ${NOISE}
          void main() {
            vec2 p = vUv * vec2(6.0, 1.6) + vec2(uTime + uSeed, uSeed * 0.3);
            float n = fbm(p + fbm(p * 0.7) * 0.8);
            float edge = smoothstep(0.0, 0.25, vUv.x) * smoothstep(1.0, 0.75, vUv.x)
                       * smoothstep(0.0, 0.35, vUv.y) * smoothstep(1.0, 0.6, vUv.y);
            float a = smoothstep(0.48, 0.78, n) * edge * uOpacity;
            vec3 col = mix(vec3(0.07, 0.09, 0.18), vec3(0.42, 0.47, 0.66), smoothstep(0.6, 0.9, n));
            gl_FragColor = vec4(col, a);
          }
        `,
  });
  const uniforms = material.uniforms;
  useFrame(({ clock }) => (uniforms.uTime.value = clock.elapsedTime * speed));
  return (
    <mesh position={position} scale={scale} renderOrder={-6} material={material}>
      <planeGeometry args={[1, 1]} />
    </mesh>
  );
}

export function Clouds() {
  return (
    <>
      <CloudLayer position={[-60, 95, -380]} scale={[900, 170, 1]} speed={0.006} opacity={0.55} seed={3.1} />
      <CloudLayer position={[120, 25, -330]} scale={[700, 110, 1]} speed={0.009} opacity={0.4} seed={11.7} />
    </>
  );
}

/* ───────────────────────────── Landscape ─────────────────────────────
   Three layered silhouettes for depth (far mountains, mid hills with a few warm
   village lights, a dark near ridge with pines that hides the drone launch pad). */
function ridge({ base, amp, seed, wave = 120, z, color, haze, trees = 0, width = 1400 }) {
  // Height = a few octaves of sines with wavelengths in WORLD units, so peaks are
  // visible at any screen width (wave ~ distance between major peaks).
  const h = (x) => {
    const u = x / wave;
    const ridgeSharp = 1 - Math.abs(Math.sin(u * 0.9 + seed)); // pointy peaks
    return (
      base +
      amp * (0.55 * ridgeSharp + 0.3 * Math.sin(u * 2.3 + seed * 2.1) + 0.12 * Math.sin(u * 5.7 + seed * 3.3) + 0.05 * Math.sin(u * 13 + seed))
    );
  };
  const steps = 420;
  const top = [];
  for (let i = 0; i <= steps; i++) {
    const x = -width + (2 * width * i) / steps;
    top.push([x, h(x)]);
  }
  // Triangle strip from ridge line down to a deep base, with a vertical colour
  // gradient: lighter (moonlit haze) at the crest, darker toward the ground.
  const bottom = base - amp - 260;
  const pos = [];
  const col = [];
  const cTop = new THREE.Color(haze);
  const cBot = new THREE.Color(color);
  const fade = (y) => cBot.clone().lerp(cTop, Math.max(0, Math.min(1, (y - (base - amp * 0.6)) / (amp * 1.6))));
  for (let i = 0; i < steps; i++) {
    const [x0, y0] = top[i];
    const [x1, y1] = top[i + 1];
    const quad = [
      [x0, y0], [x0, bottom], [x1, y1],
      [x1, y1], [x0, bottom], [x1, bottom],
    ];
    for (const [x, y] of quad) {
      pos.push(x, y, 0);
      const c = y === bottom ? cBot : fade(y);
      col.push(c.r, c.g, c.b);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));

  // pine silhouettes along the ridge, merged into ONE geometry (one draw call)
  let treeGeo = null;
  if (trees) {
    const tri = new Float32Array(trees * 2 * 9);
    let o = 0;
    for (let i = 0; i < trees; i++) {
      const x = -width * 0.35 + Math.random() * width * 0.7;
      const y = h(x) - 0.3;
      const th = 1.6 + Math.random() * 3.2;
      for (const [y0, hh, ww] of [[y, th * 0.65, th * 0.3], [y + th * 0.35, th * 0.65, th * 0.22]]) {
        tri.set([x - ww, y0, 0, x + ww, y0, 0, x, y0 + hh, 0], o);
        o += 9;
      }
    }
    treeGeo = new THREE.BufferGeometry();
    treeGeo.setAttribute('position', new THREE.BufferAttribute(tri, 3));
  }
  return { geo, treeGeo, h, z, color };
}

export function Landscape() {
  const layers = useMemo(() => {
    const far = ridge({ base: -44, amp: 34, wave: 70, seed: 1.3, z: -300, color: '#070b22', haze: '#1a2350' });
    const mid = ridge({ base: -44, amp: 10, wave: 55, seed: 4.2, z: -150, color: '#03050f', haze: '#0b1130', width: 900 });
    const near = ridge({ base: -14.5, amp: 3, wave: 14, seed: 7.7, z: 22, color: '#010207', haze: '#03050c', trees: 140, width: 400 });
    // village lights on the mid hills
    const n = 70;
    const pos = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      const cluster = [-120, -40, 70, 150][i % 4];
      const x = cluster + (Math.random() - 0.5) * 50;
      pos[i * 3] = x;
      pos[i * 3 + 1] = mid.h(x) - 1.5 - Math.random() * 6;
      pos[i * 3 + 2] = -149;
    }
    const lights = new THREE.BufferGeometry();
    lights.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    return { far, mid, near, lights };
  }, []);

  const { far, mid, near, lights } = layers;
  return (
    <group>
      <mesh geometry={far.geo} position-z={far.z} renderOrder={-5}>
        <meshBasicMaterial vertexColors />
      </mesh>
      <mesh geometry={mid.geo} position-z={mid.z} renderOrder={-4}>
        <meshBasicMaterial vertexColors />
      </mesh>
      <points geometry={lights} renderOrder={-3}>
        <pointsMaterial color="#ffc27a" size={1.6} sizeAttenuation transparent opacity={0.8} depthWrite={false} />
      </points>
      <mesh geometry={near.geo} position-z={near.z} renderOrder={1}>
        <meshBasicMaterial vertexColors />
      </mesh>
      <mesh geometry={near.treeGeo} position-z={near.z + 0.1} renderOrder={1}>
        <meshBasicMaterial color={near.color} side={THREE.DoubleSide} />
      </mesh>
    </group>
  );
}

/* ───────────────────────────── Shooting stars ───────────────────────────── */
export function ShootingStar() {
  const ref = useRef();
  const st = useRef({ next: 6, t: -1, from: new THREE.Vector3(), dir: new THREE.Vector3() });
  useFrame(({ clock }, dt) => {
    const s = st.current;
    const m = ref.current;
    const now = clock.elapsedTime;
    if (s.t < 0 && now > s.next) {
      s.t = 0;
      s.from.set(-200 + Math.random() * 400, 160 + Math.random() * 80, -450);
      s.dir.set(Math.random() < 0.5 ? -1 : 1, -0.45, 0).normalize();
      m.rotation.z = Math.atan2(s.dir.y, s.dir.x);
    }
    if (s.t >= 0) {
      s.t += dt;
      const k = s.t / 0.9;
      m.position.copy(s.from).addScaledVector(s.dir, k * 260);
      m.material.opacity = Math.sin(Math.min(k, 1) * Math.PI) * 0.9;
      if (k >= 1) {
        s.t = -1;
        s.next = now + 9 + Math.random() * 14;
        m.material.opacity = 0;
      }
    }
  });
  const tex = useMemo(() => {
    const c = document.createElement('canvas');
    c.width = 256;
    c.height = 8;
    const g = c.getContext('2d');
    const grd = g.createLinearGradient(0, 0, 256, 0);
    grd.addColorStop(0, 'rgba(255,255,255,0)');
    grd.addColorStop(0.9, 'rgba(220,230,255,0.9)');
    grd.addColorStop(1, 'rgba(255,255,255,1)');
    g.fillStyle = grd;
    g.fillRect(0, 2, 256, 4);
    return new THREE.CanvasTexture(c);
  }, []);
  return (
    <mesh ref={ref} renderOrder={-6}>
      <planeGeometry args={[60, 1]} />
      <meshBasicMaterial map={tex} transparent opacity={0} depthWrite={false} blending={THREE.AdditiveBlending} />
    </mesh>
  );
}
