import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";

type XYZ = [number, number, number];
const vector = (p: XYZ) => new THREE.Vector3(...p);

// Paint separate cloth gores on a ribbed envelope. The keel, rigging and cabin
// are closed geometry so the silhouette also works from the sea and highlands.
export function createAirmail() {
  const hull = new THREE.Group();
  hull.name = "coastal-mail-airship";
  const paint = (color: string) => new THREE.MeshStandardMaterial({ color, roughness: .89 });
  const ivory = paint("#ffde98"), red = paint("#c94c35");
  const teal = paint("#183f49"), brass = paint("#d8a552"), timber = paint("#925832");
  const glass = paint("#86c9c9"), rope = paint("#654d3a");
  // Paint the actual UV skin. Both broadsides carry the postal seal, piping
  // and gore stitching in their own orientation, including the reverse view.
  const clothCanvas = document.createElement("canvas");
  clothCanvas.width = 1536;
  clothCanvas.height = 768;
  const ctx = clothCanvas.getContext("2d")!;
  ctx.fillStyle = "#f6dfa0";
  ctx.fillRect(0, 0, 1536, 768);
  const pigment = ctx.createLinearGradient(0, 0, 0, 768);
  for (let n = 0; n <= 4; n++) {
    pigment.addColorStop(n / 4, n % 2 ? "#e9c17f" : "#fae6ad");
  }
  ctx.fillStyle = pigment;
  ctx.fillRect(0, 0, 1536, 768);
  for (const [x, w] of [[0, 130], [224, 31], [272, 9], [1008, 128], [1155, 14], [1398, 138]]) {
    ctx.fillStyle = "#b84c37";
    ctx.fillRect(x, 0, w, 768);
    ctx.fillStyle = "#f5cc77";
    ctx.fillRect(x + w, 0, 6, 768);
  }
  for (let n = 1; n < 28; n++) {
    const x = n * 1536 / 28;
    ctx.fillStyle = "#795d432e";
    ctx.fillRect(x, 0, 2, 768);
    ctx.fillStyle = "#fff5c84d";
    ctx.fillRect(x + 3, 0, 2, 768);
  }
  for (let n = 0; n < 24; n++) {
    const y = n * 32;
    ctx.fillStyle = "#80654635";
    ctx.fillRect(0, y, 1536, 2);
    ctx.fillStyle = "#ffffd64c";
    ctx.fillRect(0, y + 2, 1536, 2);
  }
  for (const y of [192, 576]) {
    ctx.save();
    ctx.translate(657, y);
    if (y === 192)
      ctx.rotate(Math.PI);
    ctx.scale(1, 1.2);
    ctx.fillStyle = "#365b5a";
    ctx.strokeStyle = "#365b5a";
    ctx.lineWidth = 6;
    ctx.beginPath();
    ctx.arc(0, 0, 45, 0, Math.PI * 2);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(-24, -15);
    ctx.lineTo(24, -15);
    ctx.lineTo(24, 15);
    ctx.lineTo(-24, 15);
    ctx.closePath();
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(-23, -14);
    ctx.lineTo(0, 2);
    ctx.lineTo(23, -14);
    ctx.stroke();
    for (const side of [-1, 1]) {
      ctx.save();
      ctx.scale(side, 1);
      for (let j = 0; j < 3; j++) {
        ctx.beginPath();
        ctx.moveTo(49, -13 + j * 11);
        ctx.lineTo(129 - j * 18, -32 + j * 15);
        ctx.lineTo(116 - j * 17, -21 + j * 15);
        ctx.lineTo(49, -7 + j * 11);
        ctx.fill();
      }
      ctx.restore();
    }
    ctx.restore();
  }
  const livery = new THREE.CanvasTexture(clothCanvas);
  livery.colorSpace = THREE.SRGBColorSpace;
  livery.wrapT = THREE.RepeatWrapping;
  livery.anisotropy = 4;
  const fabric = new THREE.MeshStandardMaterial({ map: livery, roughness: 1 });
  const colors = [ivory, red, teal, brass, timber, glass, rope];
  const propeller = new THREE.Group();
  const parts = new Map<THREE.Material, THREE.BufferGeometry[]>();
  function part(g: THREE.BufferGeometry, m: THREE.Material, p: XYZ = [0, 0, 0], scale: XYZ = [1, 1, 1], rotation = new THREE.Quaternion()) {
    g.applyMatrix4(new THREE.Matrix4().compose(vector(p), rotation, vector(scale)));
    let list = parts.get(m);
    if (!list) {
      list = [];
      parts.set(m, list);
    }
    const bare = g.index ? g.toNonIndexed() : g;
    for (const key of Object.keys(bare.attributes))
      if (key !== "position" && key !== "normal")
        bare.deleteAttribute(key);
    list.push(bare);
    if (g !== bare)
      g.dispose();
  }
  function spar(a: XYZ, b: XYZ, r: number, m: THREE.Material) {
    const d = vector(b).sub(vector(a));
    part(new THREE.CylinderGeometry(r, r, d.length(), 6), m, vector(a).lerp(vector(b), .5).toArray(), [1, 1, 1], new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize()));
  }
  const rings = 30, panels = 24, subdivisions = 3;
  const point = (row: number, angle: number, extra = 0): XYZ => {
    const phi = row / rings * Math.PI;
    const bulge = Math.pow(Math.max(0, Math.sin(phi)), .81);
    const radius = bulge * (1 + .006 * (1 - Math.cos(angle * panels))) + extra;
    return [-15.7 * Math.cos(phi), Math.sin(angle) * radius * 5.5, Math.cos(angle) * radius * 5.85];
  };
  const positions: number[] = [], normals: number[] = [], uv: number[] = [], faces: number[] = [];
  const columns = panels * subdivisions;
  for (let row = 0; row <= rings; row++)
    for (let col = 0; col <= columns; col++) {
      const angle = col / columns * Math.PI * 2, phi = row / rings * Math.PI, p = point(row, angle);
      positions.push(...p);
      const normal = new THREE.Vector3(-Math.cos(phi) * .36, Math.sin(angle) * Math.sin(phi), Math.cos(angle) * Math.sin(phi)).normalize();
      normals.push(...normal.toArray());
      // The first visible broadside is local +Z. Put the insignia on both sides.
      uv.push(row / rings, col / columns + .25);
      if (row === rings || col === columns)
        continue;
      const i = row * (columns + 1) + col;
      faces.push(i, i + columns + 1, i + 1, i + 1, i + columns + 1, i + columns + 2);
    }
  const skin = new THREE.BufferGeometry();
  skin.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  skin.setAttribute("normal", new THREE.Float32BufferAttribute(normals, 3));
  skin.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  skin.setIndex(faces);
  hull.add(new THREE.Mesh(skin, fabric));
  // Brass tension bands, longitudinal sheer strakes and the exterior catwalk.
  for (const row of [4, 10, 19, 25]) {
    const hoops: THREE.Vector3[] = [];
    for (let j = 0; j < 40; j++)
      hoops.push(vector(point(row, j * Math.PI / 20, .035)));
    part(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(hoops, true), 48, .042, 5, true), brass);
  }
  for (const angle of [-.69, Math.PI + .69]) {
    const rail = Array.from({ length: 27 }, (_, i) => vector(point(2 + i, angle, .06)));
    part(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(rail), 36, .065, 5, false), brass);
  }
  // Steam-launch gondola, with a windowed pilot house and a brass rubbing rail.
  part(new THREE.SphereGeometry(1, 24, 12), teal, [.4, -7.45, 0], [5.1, 1.13, 1.42]);
  part(new THREE.BoxGeometry(7.5, 1.12, 2.25), timber, [.5, -6.85, 0]);
  part(new THREE.BoxGeometry(7.9, .16, 2.55), ivory, [.5, -6.20, 0]);
  for (const side of [-1, 1]) {
    spar([-3.8, -7.45, side * 1.05], [4.6, -7.45, side * 1.05], .092, brass);
    for (let i = 0; i < 6; i++)
      part(new THREE.BoxGeometry(.78, .71, .08), glass, [i * 1.09 - 2.23, -6.83, side * 1.145]);
    for (const x of [-6, -2, 2, 6])
      spar([x, -3.5, side * 4.65], [x * .57, -6.26, side * 1.16], .056, rope);
    spar([-6, -3.5, side * 4.65], [2, -6.26, side * 1.16], .032, rope);
    spar([6, -3.5, side * 4.65], [-2, -6.26, side * 1.16], .032, rope);
  }
  for (const side of [-1, 1]) {
    part(new THREE.SphereGeometry(1, 16, 9), teal, [3.9, -6.6, side * 2.25], [1.23, .43, .46]);
    spar([1.9, -7.22, side * 1.09], [3.9, -6.6, side * 2.25], .1, brass);
    for (let j = 0; j < 4; j++)
      spar([-.9 + j * .59, -7.16, side * 1.71], [-.9 + j * .59, -6.52, side * 1.71], .041, brass);
    spar([-.96, -6.52, side * 1.71], [.95, -6.52, side * 1.71], .038, brass);
  }
  // Sewn fins extend beyond the gasbag. Extrusion keeps their edge legible.
  for (const angle of [0, Math.PI / 2, Math.PI, -Math.PI / 2]) {
    const shape = new THREE.Shape();
    shape.moveTo(9.2, 2.7);
    shape.quadraticCurveTo(12.2, 4.6, 15.6, 6.1);
    shape.lineTo(17, 6.1);
    shape.lineTo(15.4, 2.5);
    shape.lineTo(11.5, 1);
    shape.closePath();
    part(new THREE.ExtrudeGeometry(shape, { depth: .19, bevelEnabled: false, curveSegments: 7 }), red, [0, 0, 0], [1, 1, 1], new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), angle));
  }
  for (const [m, geos] of parts) {
    const geometry = mergeGeometries(geos)!;
    const mesh = new THREE.Mesh(geometry, m);
    mesh.castShadow = true;
    hull.add(mesh);
    geos.forEach(g => g.dispose());
  }
  propeller.position.set(5.6, -7.4, 0);
  const blade = new THREE.SphereGeometry(1, 10, 6);
  for (let i = 0; i < 3; i++) {
    const arm = new THREE.Mesh(blade, brass), angle = i * Math.PI * 2 / 3;
    arm.rotation.x = angle;
    arm.position.set(0, Math.cos(angle) * .87, Math.sin(angle) * .87);
    arm.scale.set(.09, 1.06, .21);
    propeller.add(arm);
  }
  hull.add(propeller);
  // Air route stays above offshore water, clear of buildings and the hill path.
  return { group: hull, update(time: number) {
      hull.position.set(-54 + Math.sin(time * .017) * 2, 31 + Math.sin(time * .28) * .45, -27 + Math.sin(time * .021) * 2);
      hull.rotation.set(Math.sin(time * .17) * .023, .35 + Math.sin(time * .043) * .07, Math.sin(time * .21) * .018);
      propeller.rotation.x = time * 6;
    }, dispose() {
      for (const mesh of hull.children)
        if (mesh instanceof THREE.Mesh)
          mesh.geometry.dispose();
      blade.dispose();
      livery.dispose();
      fabric.dispose();
      colors.forEach(m => m.dispose());
    } };
}
