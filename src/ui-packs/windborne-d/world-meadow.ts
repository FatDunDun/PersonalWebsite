import * as THREE from "three";
import { hash2, noise2 } from "./terrain.mjs";

// A jittered grid with extra detail around the observer, as in Folio 2025's
// Grass.js. Here cells are cached world tiles and every blade has a fixed 3D
// orientation, so a turn of the camera never turns the field with it.
export function createMeadow(mobile: boolean, sample: (x: number, z: number) => number, allowed: (x: number, z: number) => boolean) {
  const group = new THREE.Group(), tiles = new Map<string, THREE.Mesh>();
  const time = { value: 0 };
  const mat = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide });
  mat.onBeforeCompile = shader => {
    shader.uniforms.fieldTime = time;
    // Both faces of a blade sample skylight from the upper hemisphere.
    shader.fragmentShader = shader.fragmentShader.replace('#include <normal_fragment_begin>', '#include <normal_fragment_begin>\n if (!gl_FrontFacing) normal = -normal;');
    shader.vertexShader = 'uniform float fieldTime; attribute float tip;\n' + shader.vertexShader;
    shader.vertexShader = shader.vertexShader.replace('#include <begin_vertex>', `
   #include <begin_vertex>
   float gust=sin(position.x*.23+position.z*.14-fieldTime*1.65);
   transformed.x += tip*(.075+.085*gust);
   transformed.z += tip*.04*sin(position.z*.7-fieldTime);
  `);
  };
  const shade = new THREE.Color("#507e52"), sun = new THREE.Color("#c4cf68"), flower = new THREE.Color("#fff1cd");
  const poppy = new THREE.Color("#f77754"), pollen = new THREE.Color("#b97532");
  const yellow = new THREE.Color("#f0bf51"), tint = new THREE.Color();
  const size = 12, cells = mobile ? 17 : 24, radius = mobile ? 2 : 3;
  let lastX = Infinity, lastZ = Infinity;
  function tile(cx: number, cz: number) {
    const pos: number[] = [], rgb: number[] = [], tips: number[] = [], idx: number[] = [];
    const vertex = (x: number, y: number, z: number, t: number, c: THREE.Color, k: number) => {
      pos.push(x, y, z);
      rgb.push(c.r * k, c.g * k, c.b * k);
      tips.push(t);
    };
    for (let i = 0; i < cells * cells; i++) {
      const sx = cx * cells + i % cells, sz = cz * cells + Math.floor(i / cells);
      const x = (sx + hash2(sx, sz)) * (size / cells), z = (sz + hash2(sz + 3, sx)) * (size / cells);
      if (!allowed(x, z))
        continue;
      const y = sample(x, z) - .024, seed = hash2(sz + 23, sx), patch = noise2(x * .12, z * .12);
      const height = (.11 + .24 * seed) * (.7 + patch), width = .018 + seed * .017;
      tint.copy(shade).lerp(sun, .28 + patch * .48);
      for (let j = 0; j < 3; j++) {
        const angle = seed * 6.28 + j * 2.4, dx = Math.cos(angle), dz = Math.sin(angle), base = pos.length / 3;
        const px = x + dx * .09, pz = z + dz * .09;
        vertex(px - dz * width, y, pz + dx * width, 0, tint, .70);
        vertex(px + dz * width, y, pz - dx * width, 0, tint, .81);
        vertex(px + dx * .05 - dz * width * .55, y + height * .56, pz + dz * .05 + dx * width * .55, .35, tint, 1.01);
        vertex(px + dx * .05 + dz * width * .55, y + height * .56, pz + dz * .05 - dx * width * .55, .35, tint, 1.06);
        vertex(px + dx * (.11 + seed * .08), y + height, pz + dz * .11, 1, tint, 1.23);
        idx.push(base, base + 2, base + 1, base + 1, base + 2, base + 3, base + 2, base + 4, base + 3);
      }
      if (seed > .82 && patch > .41) {
        const warm = patch > .58 && seed > .87, petal = warm ? poppy : flower;
        const base = pos.length / 3, h = y + height * (warm ? 1.55 : 1.12) + .035;
        vertex(x - .007, y, z, 0, shade, .9);
        vertex(x + .007, y, z, 0, shade, .9);
        vertex(x + .014, h, z + .011, 1, sun, .97);
        idx.push(base, base + 2, base + 1);
        const center = pos.length / 3;
        vertex(x + .014, h + .008, z + .011, 1, warm ? pollen : yellow, 1);
        for (let j = 0; j < 10; j++) {
          const a = j * Math.PI / 5, r = (j % 2 ? .036 : .081) * (warm ? 1.35 : 1);
          vertex(x + .014 + Math.cos(a) * r, h + (j % 2 ? 0 : .034) + Math.sin(a) * .024, z + .011 + Math.sin(a) * r, 1, petal, 1.22);
          idx.push(center, center + 1 + (j + 1) % 10, center + 1 + j);
        }
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(rgb, 3));
    g.setAttribute('tip', new THREE.Float32BufferAttribute(tips, 1));
    const normals = new Float32Array(pos.length);
    for (let i = 1; i < normals.length; i += 3)
      normals[i] = 1;
    g.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
    g.setIndex(idx);
    const mesh = new THREE.Mesh(g, mat);
    mesh.receiveShadow = true;
    group.add(mesh);
    return mesh;
  }
  return { group, update(t: number, x: number, z: number) {
      time.value = t;
      const cx = Math.floor(x / size), cz = Math.floor(z / size);
      if (cx === lastX && cz === lastZ)
        return;
      lastX = cx;
      lastZ = cz;
      const needed = new Set<string>();
      for (let dx = -radius; dx <= radius; dx++)
        for (let dz = -radius; dz <= radius; dz++) {
          const key = (cx + dx) + ',' + (cz + dz);
          needed.add(key);
          if (!tiles.has(key))
            tiles.set(key, tile(cx + dx, cz + dz));
        }
      for (const [key, m] of tiles)
        if (!needed.has(key)) {
          group.remove(m);
          m.geometry.dispose();
          tiles.delete(key);
        }
    }, dispose() { for (const m of tiles.values())
      m.geometry.dispose(); tiles.clear(); group.clear(); mat.dispose(); } };
}
