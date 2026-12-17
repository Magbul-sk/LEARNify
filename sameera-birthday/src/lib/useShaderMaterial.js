import { useEffect, useMemo } from 'react';
import * as THREE from 'three';

/**
 * Build a ShaderMaterial ourselves and hand it to R3F via `material={...}`.
 * Declaring <shaderMaterial uniforms={u}/> in JSX left the live material holding a
 * different uniforms object than `u`, so per-frame updates to `u` never reached the GPU.
 * Owning the instance guarantees `material.uniforms` is exactly the object we mutate.
 */
export function useShaderMaterial(params) {
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const material = useMemo(() => new THREE.ShaderMaterial(params), []);
  useEffect(() => () => material.dispose(), [material]);
  return material;
}
