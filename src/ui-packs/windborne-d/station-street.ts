import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

const vec = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
const up = vec(0, 1, 0);
const tau = Math.PI * 2;

/** Street furniture shares the station's metre scale and world coordinates. */
export function createStreetDetails() {
  const street = new THREE.Group();
  street.name = 'lantern-street';
  const matte = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: .87, side: THREE.DoubleSide });
  const enamel = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: .34, metalness: .46 });
  const paper = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: .95, emissive: '#ff9b53', emissiveIntensity: .62 });
  const batches = new Map<THREE.Material, THREE.BufferGeometry[]>();
  const proxyMaterial = new THREE.MeshBasicMaterial();
  const tint = new THREE.Color();
  const castIron = '#3c4645', nickel = '#a6b4ac', cedar = '#896a51', brass = '#bc965f';

  function add(geometry: THREE.BufferGeometry, color: string, material: THREE.Material = matte, frame?: THREE.Matrix4) {
    if (frame) geometry.applyMatrix4(frame);
    geometry.deleteAttribute('uv');
    if (!geometry.getAttribute('normal')) geometry.computeVertexNormals();
    const buffer = geometry.index ? geometry.toNonIndexed() : geometry;
    if (buffer !== geometry) geometry.dispose();
    const colors = new Float32Array(buffer.getAttribute('position').count * 3);
    tint.set(color);
    for (let i = 0; i < colors.length; i += 3) tint.toArray(colors, i);
    buffer.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    const batch = batches.get(material) ?? [];
    batch.push(buffer);
    batches.set(material, batch);
  }
  function box(x: number, y: number, z: number, width: number, height: number, depth: number, color: string, material = matte) {
    add(new THREE.BoxGeometry(width, height, depth).translate(x, y, z), color, material);
  }
  function collision(geometry: THREE.BufferGeometry) {
    const mesh = new THREE.Mesh(geometry, proxyMaterial);
    // The collision builder traverses all layers. The camera and lights render layer zero.
    mesh.layers.set(2);
    street.add(mesh);
  }
  function rod(from: THREE.Vector3, to: THREE.Vector3, radius: number, color: string, sides = 8, material = matte, frame?: THREE.Matrix4) {
    const delta = to.clone().sub(from);
    const geometry = new THREE.CylinderGeometry(radius, radius, delta.length(), sides);
    geometry.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(up, delta.normalize()));
    geometry.translate((from.x + to.x) / 2, (from.y + to.y) / 2, (from.z + to.z) / 2);
    add(geometry, color, material, frame);
  }
  function tube(points: THREE.Vector3[], radius: number, color: string, material = matte, frame?: THREE.Matrix4) {
    const curve = new THREE.CatmullRomCurve3(points);
    add(new THREE.TubeGeometry(curve, Math.max(6, points.length * 3), radius, 6, false), color, material, frame);
  }
  function ring(x: number, y: number, z: number, radius: number, thickness: number, color: string, material = matte) {
    add(new THREE.TorusGeometry(radius, thickness, 3, 22).rotateX(Math.PI / 2).translate(x, y, z), color, material);
  }
  const groundY = .9;
  const cableZ = 19.55;
  const cableY = (x: number) => 5.9 - .75 * Math.sin(Math.PI * (x + 10.8) / 22.5);
  const lanternPoles = [-10.8, 11.7];
  for (const x of lanternPoles) {
    const top = cableY(x);
    const shaft = new THREE.CylinderGeometry(.069, .106, top - groundY + .17, 10).translate(x, (top + groundY + .17) / 2, cableZ);
    collision(shaft.clone()); add(shaft, cedar);
    add(new THREE.CylinderGeometry(.119, .127, .39, 12).translate(x, groundY + .195, cableZ), castIron, enamel);
    ring(x, groundY + .32, cableZ, .119, .015, nickel, enamel);
    for (let i = 0; i < 4; i++) ring(x, top - .09 + i * .037, cableZ, .08, .015, i % 2 ? '#ad936f' : '#cfb38b');
    ring(x, top + .11, cableZ, .073, .012, castIron, enamel);
  }
  const cablePoints = Array.from({ length: 11 }, (_, i) => {
    const x = lanternPoles[0] + i * 2.25;
    return vec(x, cableY(x), cableZ);
  });
  tube(cablePoints, .014, '#373e3e');

  const lanternCenters: THREE.Vector3[] = [];
  for (let i = 0; i < 8; i++) {
    const x = -9.3 + i * 2.78;
    const hanger = .19 + (i % 3) * .055;
    const y = cableY(x) - hanger - .34;
    const z = cableZ;
    lanternCenters.push(vec(x, y, z));
    rod(vec(x, cableY(x), z), vec(x, y + .34, z), .011, castIron, 6);
    const radius = (t: number) => .155 + .17 * Math.pow(Math.sin(Math.PI * t), .75);
    const profile = Array.from({ length: 35 }, (_, j) => {
      const t = j / 34;
      const paperRidge = (j % 2 ? .011 : -.002) * Math.sin(Math.PI * t);
      return new THREE.Vector2(radius(t) + paperRidge, (t - .5) * .64);
    });
    const warmRed = i % 3 === 1;
    add(new THREE.LatheGeometry(profile, 26).translate(x, y, z), warmRed ? '#dc765a' : '#fff0bc', paper);
    for (let j = 1; j <= 8; j++) {
      const t = j / 9;
      ring(x, y + (t - .5) * .64, z, radius(t) + .006, .0045, warmRed ? '#a85b44' : '#c1a172');
    }
    for (const sign of [-1, 1]) {
      add(new THREE.CylinderGeometry(.166, .166, .05, 24).translate(x, y + sign * .335, z), '#514c40', enamel);
      ring(x, y + sign * .32, z, .167, .009, brass, enamel);
    }
    if (i % 2 === 0) {
      rod(vec(x, y - .355, z), vec(x + .014, y - .45, z + .008), .009, '#9d6047', 6);
      add(new THREE.ConeGeometry(.026, .09, 10).translate(x + .014, y - .475, z + .008), '#af604b');
    }
  }

  // Short cloth markers share the cable, with a rolled hem and a stitched lower stripe.
  for (let i = 0; i < 7; i++) {
    const x = -7.91 + i * 2.78, y = cableY(x);
    const strip = (top: number, bottom: number, color: string) => {
      const vertices: number[] = [];
      const sample = (u: number, t: number) => [x + .37 * u + .065 * t, y - .51 * t + .021 * Math.sin(u * Math.PI), cableZ + .055 * Math.sin(u * 3.8 + t) + t * .07];
      for (let s = 0; s < 6; s++) {
        const a = s / 6 - .5, b = (s + 1) / 6 - .5;
        vertices.push(...sample(a, top), ...sample(a, bottom), ...sample(b, top), ...sample(b, top), ...sample(a, bottom), ...sample(b, bottom));
      }
      const geometry = new THREE.BufferGeometry(); geometry.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3)); add(geometry, color);
    };
    const color = i % 2 ? '#839591' : '#486f77';
    strip(0, .77, color); strip(.77, .85, '#d3c9ad'); strip(.85, 1, color);
  }

  let seed = 16293;
  function random() { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296; }
  const foliage = ['#466951', '#63815b', '#527b68', '#839769'];
  function leaf(base: THREE.Vector3, angle: number, length: number) {
    const rows = 9, vertices: number[] = [], indices: number[] = [];
    const rotate = new THREE.Matrix4().makeRotationY(angle).setPosition(base);
    for (let i = 0; i <= rows; i++) {
      const t = i / rows, arch = Math.sin(t * Math.PI);
      const width = Math.pow(arch, .83) * length * (.29 + .032 * (i % 2));
      const y = arch * length * .24 + t * length * .09;
      vertices.push(length * t, y - width * .27, -width, length * t, y, 0, length * t, y - width * .27, width);
    }
    for (let i = 0; i < rows; i++) {
      const n = i * 3;
      indices.push(n, n + 3, n + 1, n + 1, n + 3, n + 4, n + 1, n + 4, n + 2, n + 2, n + 4, n + 5);
    }
    const geometry = new THREE.BufferGeometry(); geometry.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3)); geometry.setIndex(indices);
    add(geometry, foliage[Math.floor(random() * foliage.length)], matte, rotate);
  }
  function hydrangea(base: THREE.Vector3, height: number, radius: number, petals: string[]) {
    const bloom = base.clone().add(vec((random() - .5) * .14, height, (random() - .5) * .1));
    rod(base, bloom, .014, '#52705b', 6);
    const phase = random() * tau;
    for (let i = 0; i < 7; i++) leaf(base.clone().lerp(bloom, .18 + .09 * i), phase + i * 2.4, .27 + random() * .13);
    // Four lightly cupped sepals wrap a small ochre centre. Each floret faces out from the flower head.
    for (let i = 0; i < 21; i++) {
      const incline = .1 + i / 22 * .89;
      const normal = vec(Math.cos(i * 2.4 + phase) * Math.sqrt(1 - incline * incline), incline, Math.sin(i * 2.4 + phase) * Math.sqrt(1 - incline * incline));
      const center = bloom.clone().addScaledVector(normal, radius * (.83 + random() * .12));
      const frame = new THREE.Matrix4().compose(center, new THREE.Quaternion().setFromUnitVectors(up, normal), vec(1, 1, 1));
      const petalsColor = petals[Math.floor(random() * petals.length)], twist = random() * tau;
      for (let j = 0; j < 4; j++) {
        const outline = [0, .008, 0, .027, .013, -.015, .058, .008, -.013, .07, .012, 0, .053, .013, .024, .029, .011, .021, .04, 0, .002];
        const petal = new THREE.BufferGeometry(); petal.setAttribute('position', new THREE.Float32BufferAttribute(outline, 3));
        petal.setIndex([0,6,1,1,6,2,2,6,3,3,6,4,4,6,5,5,6,0]); petal.rotateY(twist + j * Math.PI / 2);
        add(petal, petalsColor, matte, frame);
      }
      add(new THREE.OctahedronGeometry(.012).translate(0, .007, 0), '#dfcda4', matte, frame);
    }
  }
  function planter(x: number, z: number, width: number, petals: string[]) {
    const bottom = groundY + .08, depth = .69, height = .49;
    const timber = ['#806854', '#967a60', '#88705c'];
    for (const side of [-1, 1]) {
      const postX = x + side * (width / 2 - .09);
      for (const front of [-1, 1]) box(postX, bottom + height / 2 - .045, z + front * (depth / 2 - .05), .105, height + .1, .10, '#645b4b');
      for (let row = 0; row < 3; row++) {
        const y = bottom + .078 + row * .162;
        box(x, y, z + side * depth / 2, width, .148, .065, timber[row]);
        box(x + side * (width / 2 - .034), y, z, .064, .148, depth, timber[2 - row]);
        for (const end of [-1, 1]) {
          const nail = new THREE.CylinderGeometry(.013, .013, .008, 6).rotateX(Math.PI / 2);
          add(nail.translate(x + end * (width / 2 - .09), y, z + side * (depth / 2 + .035)), castIron, enamel);
        }
      }
    }
    box(x, bottom + height - .095, z, width - .09, .08, depth - .07, '#45463a');
    collision(new THREE.BoxGeometry(width, .57, depth + .05).translate(x, groundY + .285, z));
    const stems = Math.ceil(width / .28);
    for (let i = 0; i < stems; i++) {
      const px = x + ((i + .5) / stems - .5) * (width - .1);
      hydrangea(vec(px, bottom + height - .06, z + (i % 2 - .5) * .25), .32 + .26 * random(), .135 + random() * .04, petals);
    }
  }
  planter(-12.2, 18.85, 2.05, ['#8794bb', '#a2a6cb', '#b4b3d1', '#a3adcb']);
  planter(12.4, 19.10, 1.8, ['#ad92a3', '#c1a6b6', '#bbb0c4', '#d1bdc2']);

  // Local bicycle coordinates keep the rear rack, mudguards and fork centred on the same axles.
  const bikeFrame = new THREE.Matrix4().makeRotationY(-.08).multiply(new THREE.Matrix4().makeRotationX(.105));
  bikeFrame.setPosition(-12.2, groundY, 19.47);
  const bikeTube = (points: THREE.Vector3[], radius: number, color: string, material = enamel) => tube(points, radius, color, material, bikeFrame);
  const bikeRod = (a: THREE.Vector3, b: THREE.Vector3, radius: number, color: string, material = enamel) => rod(a, b, radius, color, 7, material, bikeFrame);
  const paint = '#457776', tire = '#3d4441', leather = '#795944';
  const wheelY = .373, wheelR = .345;
  for (const x of [-.60, .61]) {
    add(new THREE.TorusGeometry(wheelR, .029, 7, 42).translate(x, wheelY, 0), tire, matte, bikeFrame);
    for (const side of [-1, 1]) add(new THREE.TorusGeometry(wheelR, .01, 5, 42).translate(x, wheelY, side * .023), '#c7bda1', matte, bikeFrame);
    add(new THREE.TorusGeometry(.322, .012, 7, 42).translate(x, wheelY, 0), nickel, enamel, bikeFrame);
    for (let j = 0; j < 28; j++) {
      const a = tau * j / 28;
      bikeRod(vec(x + .04 * Math.cos(a + .84), wheelY + .04 * Math.sin(a + .84), (j % 2 - .5) * .105), vec(x + .321 * Math.cos(a), wheelY + .321 * Math.sin(a), 0), .0035, nickel);
    }
    bikeRod(vec(x, wheelY, -.061), vec(x, wheelY, .061), .033, nickel);
    const arcStart = x < 0 ? .05 : .22;
    const guard = Array.from({length: 11}, (_, i) => { const a = arcStart + i * .30; return vec(x + .388 * Math.cos(a), wheelY + .388 * Math.sin(a), 0); });
    bikeTube(guard, .019, paint);
  }
  const crank = vec(-.09, .37, 0), saddleStem = vec(-.25, .89, 0), steerer = vec(.40, .85, 0);
  bikeRod(crank, saddleStem, .025, paint);
  bikeTube([vec(-.21, .73, 0), vec(-.13, .56, 0), vec(.03, .51, 0), vec(.26, .62, 0), steerer], .026, paint);
  bikeTube([crank, vec(.09, .42, 0), vec(.28, .57, 0), vec(.44, .78, 0)], .03, paint);
  for (const side of [-1, 1]) {
    bikeRod(vec(-.60, wheelY, side * .054), vec(-.24, .79, side * .025), .013, paint);
    bikeRod(vec(-.60, wheelY, side * .054), vec(-.09, .37, side * .038), .014, paint);
    bikeTube([vec(.61, wheelY, side * .051), vec(.52, .48, side * .052), vec(.445, .73, side * .04)], .017, paint);
    bikeRod(vec(-.60, wheelY, side * .069), vec(-.75, .80, side * .071), .009, nickel);
    bikeRod(vec(-.85, .80, side * .071), vec(-.39, .80, side * .071), .009, nickel);
  }
  for (let i = 0; i < 5; i++) bikeRod(vec(-.83 + .103 * i, .80, -.07), vec(-.83 + .103 * i, .80, .07), .006, nickel);
  bikeRod(vec(-.25, .86, 0), vec(-.28, 1, 0), .018, nickel);
  add(new THREE.SphereGeometry(1, 14, 8).scale(.137, .042, .079).translate(-.276, 1.014, 0), leather, matte, bikeFrame);
  bikeRod(steerer, vec(.35, 1.03, 0), .019, nickel);
  for (const side of [-1, 1]) {
    bikeTube([vec(.35, 1.03, 0), vec(.43, 1.04, side * .08), vec(.398, 1.08, side * .17), vec(.32, 1.08, side * .25)], .013, nickel);
    bikeRod(vec(.366, 1.08, side * .207), vec(.28, 1.08, side * .264), .02, leather, matte);
    bikeRod(vec(-.09, .37, side * .065), vec(-.09 + side * .095, .37 + side * .065, side * .065), .011, nickel);
    add(new THREE.BoxGeometry(.095, .022, .07).translate(-.09 + side * .095, .37 + side * .065, side * .098), castIron, enamel, bikeFrame);
  }
  add(new THREE.TorusGeometry(.092, .009, 6, 24).translate(-.09, .37, .056), nickel, enamel, bikeFrame);
  bikeTube([vec(-.60, .409, .058), vec(-.32,.44,.06), vec(-.09,.461,.059)], .006, tire);
  bikeTube([vec(-.60, .336, .058), vec(-.32,.31,.06), vec(-.09,.28,.059)], .006, tire);
  // The basket is an open weave, allowing the front wheel and handlebar to show through.
  for (let row = 0; row < 4; row++) {
    const t = row / 3, y = .79 + t * .24, w = .137 + .029 * t, d = .105 + .03 * t;
    const corners = [vec(.65-d,y,-w), vec(.65+d,y,-w), vec(.65+d,y,w), vec(.65-d,y,w)];
    for (let i = 0; i < 4; i++) bikeRod(corners[i], corners[(i + 1) % 4], row === 3 ? .007 : .004, brass);
  }
  for (const side of [-1, 1]) for (let j = -2; j <= 2; j++) {
    bikeRod(vec(.65 + j * .049, .79, side * .137), vec(.65 + j * .063,1.03,side * .166), .004, brass);
    bikeRod(vec(.65 + side * .105, .79, j * .065), vec(.65 + side * .135,1.03,j * .081), .004, brass);
  }
  bikeRod(vec(-.09, .37, -.055), vec(-.21, .012, -.17), .009, nickel);
  collision(new THREE.BoxGeometry(1.92, 1.08, .24).translate(0, .54, 0).applyMatrix4(bikeFrame));

  for (const [material, geometries] of batches) {
    const mesh = new THREE.Mesh(mergeGeometries(geometries)!, material);
    mesh.userData.stationCollision = false;
    mesh.castShadow = true; mesh.receiveShadow = true;
    street.add(mesh);
    geometries.forEach(geometry => geometry.dispose());
  }
  return {
    group: street,
    lanternCenters,
    setLanternLevel(level: number) { paper.emissiveIntensity = level * (.62 + .64 * level); },
  };
}
