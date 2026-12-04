import * as THREE from 'three';

// -----------------------------------------------------------------------------
// A lightweight procedural environment map. It gives car paint, glass and
// metal believable reflections without shipping a large HDRI.
// -----------------------------------------------------------------------------

export function createEnvironment(renderer) {
  const envScene = new THREE.Scene();
  const geo = new THREE.SphereGeometry(100, 32, 20);
  const uniforms = {
    uZenith: { value: new THREE.Color(0x2f74d0) },
    uHorizon: { value: new THREE.Color(0xd8eaf6) },
    uGround: { value: new THREE.Color(0x4c4a3e) },
    uSunDir: { value: new THREE.Vector3(0.4, 0.7, 0.3).normalize() },
    uSunColor: { value: new THREE.Color(0xfffaf0) },
  };
  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    uniforms,
    vertexShader: /* glsl */`
      varying vec3 vDir;
      void main() {
        vDir = normalize(position);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */`
      uniform vec3 uZenith;
      uniform vec3 uHorizon;
      uniform vec3 uGround;
      uniform vec3 uSunDir;
      uniform vec3 uSunColor;
      varying vec3 vDir;
      void main() {
        vec3 d = normalize(vDir);
        float up = clamp(d.y, 0.0, 1.0);
        vec3 col = mix(uHorizon, uZenith, pow(up, 0.55));
        col = mix(col, uGround, smoothstep(0.02, -0.35, d.y));
        float sd = max(dot(d, normalize(uSunDir)), 0.0);
        col += uSunColor * pow(sd, 16.0) * 0.85;
        col += uSunColor * smoothstep(0.997, 0.9995, sd) * 4.0;
        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });
  envScene.add(new THREE.Mesh(geo, mat));

  const pmrem = new THREE.PMREMGenerator(renderer);
  pmrem.compileEquirectangularShader();
  const target = pmrem.fromScene(envScene, 0.03, 0.1, 200);
  pmrem.dispose();
  geo.dispose();
  mat.dispose();
  return target.texture;
}
