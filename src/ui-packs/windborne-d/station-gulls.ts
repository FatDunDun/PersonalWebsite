import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { CoastClimate } from './world-climate';

/** Three gulls bank above the western channel. One shared mesh, no shadow pass. */
export function createGulls(reducedMotion: boolean) {
  const parts: THREE.BufferGeometry[] = [];
  const tint = new THREE.Color();
  const add = (geometry: THREE.BufferGeometry, color: string) => {
    const g = geometry.index ? geometry.toNonIndexed() : geometry;
    if (geometry !== g) geometry.dispose();
    const count = g.getAttribute('position').count;
    const colors = new Float32Array(3 * count);
    tint.set(color);
    for (let i = 0; i < count; i++) tint.toArray(colors, i * 3);
    g.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    g.deleteAttribute('normal');
    g.deleteAttribute('uv');
    parts.push(g);
  };
  const ivory = '#fff7e4';
  add(new THREE.SphereGeometry(1, 12, 8).scale(.112, .115, .34), ivory);
  add(new THREE.SphereGeometry(.098, 10, 6).translate(0, .066, .278), ivory);
  add(new THREE.ConeGeometry(.036, .175, 6).rotateX(Math.PI / 2).translate(0, .06, .42), '#edac4a');
  add(new THREE.CylinderGeometry(.07, .14, .28, 7).scale(1, 1, .15).rotateX(Math.PI / 2).translate(0, .014, -.34), '#d2dde2');
  // Span, arch, leading and trailing edges. The outer primaries sweep back.
  const sections = [[.04, .02, .13, -.22], [.3, .17, .19, -.16], [.54, .22, .17, -.11],
    [.72, .19, .08, -.15], [.91, .09, -.08, -.21], [1.05, -.025, -.3, -.3]];
  for (const side of [-1, 1]) {
    for (let i = 1; i < sections.length; i++) {
      const [x, y, f, b] = sections[i - 1], [u, v, a, c] = sections[i];
      const strip = new THREE.BufferGeometry();
      strip.setAttribute('position', new THREE.Float32BufferAttribute([
        x * side, y, f, u * side, v, a, u * side, v, c,
        x * side, y, f, u * side, v, c, x * side, y, b,
      ], 3));
      add(strip, i === 5 ? '#364c5a' : i === 4 ? '#a3bac6' : '#eaf0ee');
    }
  }
  const geometry = mergeGeometries(parts)!;
  parts.forEach(part => part.dispose());
  const material = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide, vertexColors: true });
  const mesh = new THREE.InstancedMesh(geometry, material, 3);
  mesh.name = 'channel-gulls';
  // A fixed sphere encloses the entire flight path, even on a paused frame.
  mesh.boundingSphere = new THREE.Sphere(new THREE.Vector3(-37, 23, 32), 32);
  const transform = new THREE.Object3D();
  let phase = 0;
  return {
    mesh,
    update(dt: number, climate: CoastClimate) {
      const light = THREE.MathUtils.smoothstep(climate.daylight, .08, .9);
      mesh.visible = light > 0 && climate.rain < .58 && climate.snow < .57;
      if (!mesh.visible) return;
      material.color.setScalar(.08 + light * .94);
      if (!reducedMotion) phase += dt * (.17 + climate.wind * .053);
      for (let i = 0; i < mesh.count; i++) {
        const angle = phase + i * .32;
        const radius = 14 + i * 2.2;
        transform.position.set(-37 + radius * Math.cos(angle), 23 - i * 1.6 + Math.sin(angle * 2 + i), 32 + radius * Math.sin(angle));
        transform.rotation.set(-.11 * Math.cos(angle * 2 + i), -angle, .22 + .24 * Math.sin(angle * 3 + i), 'YXZ');
        transform.updateMatrix();
        mesh.setMatrixAt(i, transform.matrix);
      }
      mesh.instanceMatrix.needsUpdate = true;
    },
  };
}
