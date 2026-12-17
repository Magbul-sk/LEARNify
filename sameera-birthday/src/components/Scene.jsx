import { Canvas, useFrame } from '@react-three/fiber';
import { QUALITY, isMobile, reducedMotion } from '../lib/device.js';
import { FOV, rig, INTRO_RIG } from '../lib/stage.js';
import { Sky, Stars, Moon, Clouds, Landscape, ShootingStar } from './Environment.jsx';
import DroneSwarm from './DroneSwarm.jsx';
import Fireworks from './Fireworks.jsx';

/** Reads the GSAP-tweened rig object every frame and adds a slow, breathing drift
    (like a camera on a tripod head being nudged by the operator). */
function CameraRig() {
  useFrame(({ camera, clock }) => {
    const t = clock.elapsedTime;
    const d = reducedMotion ? 0 : 1;
    camera.position.set(
      rig.x + Math.sin(t * 0.11) * 1.4 * d,
      rig.y + Math.sin(t * 0.07 + 1) * 0.6 * d,
      rig.z,
    );
    camera.lookAt(Math.sin(t * 0.09) * 0.6 * d, rig.lookY, 0);
  });
  return null;
}

export default function Scene({ swarmRef, fireworksRef }) {
  return (
    <Canvas
      className="scene"
      flat
      dpr={QUALITY.dpr}
      camera={{ fov: FOV, near: 0.5, far: 2500, position: [INTRO_RIG.x, INTRO_RIG.y, INTRO_RIG.z] }}
      gl={{ antialias: !isMobile, powerPreference: 'high-performance', alpha: false, stencil: false }}
      onCreated={({ gl }) => gl.setClearColor('#02030a')}
    >
      <CameraRig />
      <Sky />
      <Stars />
      <Moon />
      <Clouds />
      <ShootingStar />
      <Landscape />
      <Fireworks ref={fireworksRef} />
      <DroneSwarm ref={swarmRef} />
    </Canvas>
  );
}
