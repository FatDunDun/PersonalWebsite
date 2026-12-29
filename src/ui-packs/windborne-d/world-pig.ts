import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { PIG_SWIM_PITCH } from './world-model.mjs';
import { createPigEars } from './world-pig-ears';

type XYZ = [number, number, number];
type PigState = {
  speed: number;
  grounded: boolean;
  swimming: boolean;
  flying: boolean;
  boosting: boolean;
  heading: number;
  verticalSpeed: number;
};
type Section = [y: number, centerZ: number, halfWidth: number, front: number, back: number];
type Surface = (u: number, v: number) => THREE.Vector3;
type Pigment = (point: THREE.Vector3, color: THREE.Color, index: number) => void;
const { clamp, lerp, smoothstep } = THREE.MathUtils;
const TAU = Math.PI * 2;

function colorGeometry(geometry: THREE.BufferGeometry, base: string, pigment?: Pigment) {
  const position = geometry.getAttribute('position');
  const colors = new Float32Array(position.count * 3);
  const skinUV = new Float32Array(position.count * 2);
  const point = new THREE.Vector3();
  const ground = new THREE.Color(base), color = ground.clone();
  for (let i = 0; i < position.count; i++) {
    point.fromBufferAttribute(position, i);
    color.copy(ground);
    pigment?.(point, color, i);
    color.toArray(colors, i * 3);
    skinUV[i * 2] = 3.4 * (point.x + .54 * point.z);
    skinUV[i * 2 + 1] = 3.4 * (point.y + .13 * point.z);
  }
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geometry.setAttribute('uv', new THREE.BufferAttribute(skinUV, 2));
  return geometry;
}

function makeSkinBump() {
  const size = 128, pitch = 8;
  const heights = new Uint8Array(size * size).fill(128);
  for (let row = 0; row < size / pitch; row++) for (let column = 0; column < size / pitch; column++) {
    const index = row * size / pitch + column;
    const x = column * pitch + 3 + Math.sin(index * 7.113 + 1) * 1.2;
    const y = row * pitch + 3 + Math.sin(index * 11.351 + 2) * 1.2;
    const radius = 1.03 + .44 * Math.sin(index * 3.283 + 3);
    for (let py = row * pitch; py < (row + 1) * pitch; py++) for (let px = column * pitch; px < (column + 1) * pitch; px++) {
      const distance = ((px - x) ** 2 + (py - y) ** 2) / (radius * radius);
      heights[py * size + px] = 128 - 69 * Math.exp(-distance * 1.7);
    }
  }
  const bump = new THREE.DataTexture(heights, size, size, THREE.RedFormat);
  bump.wrapS = bump.wrapT = THREE.RepeatWrapping;
  bump.magFilter = THREE.LinearFilter;
  bump.minFilter = THREE.LinearMipmapLinearFilter;
  bump.generateMipmaps = true;
  bump.needsUpdate = true;
  return bump;
}

// Soft peach fuzz picks up the environment at grazing angles. Use indirect
// light so the rim fades at night and never inherits a hard shadow-map edge.
function softenSkin(material: THREE.MeshStandardMaterial) {
  material.onBeforeCompile = shader => {
    shader.fragmentShader = shader.fragmentShader.replace('#include <opaque_fragment>', `
        float fuzz = pow(1.0 - saturate(dot(normal, geometryViewDir)), 3.0);
        outgoingLight += reflectedLight.indirectDiffuse * fuzz * vec3(.28, .19, .17);
        #include <opaque_fragment>
      `);
  };
  material.customProgramCacheKey = () => 'windborne-pig-skin';
}

function gridGeometry(positions: number[], indices: number[]) {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}

const eyeX = .086, eyeY = 1.340, eyeWidth = .064, eyeHeight = .049;
const noseY = 1.120, noseHeight = .182;
const mouthX = .009, mouthHalfWidth = .109;
const eyeDistance = (x: number, y: number) => {
  const u = (Math.abs(x) - eyeX) / eyeWidth;
  return Math.hypot(u, (y - eyeY + .005 * u) / eyeHeight);
};

function mouthEdges(x: number) {
  const width = Math.max(0, 1 - x * x);
  return { lower: .734 + .028 * width, upper: .734 + .083 * width ** .69 };
}

/** Horizontal sections shape the round cheeks, crown and belly. */
function makeBody() {
  const sections: Section[] = [
    [.038, -.075, 0, 0, 0],
    [.050, -.073, .150, .239, .254],
    [.092, -.080, .323, .459, .398],
    [.147, -.092, .402, .575, .517],
    [.221, -.121, .484, .685, .568],
    [.332, -.139, .551, .812, .613],
    [.458, -.141, .584, .885, .657],
    [.581, -.135, .581, .911, .659],
    [.706, -.103, .545, .878, .642],
    [.824, -.048, .492, .820, .626],
    [.952,  .031, .445, .715, .568],
    [1.072, .110, .393, .608, .487],
    [1.176, .162, .343, .510, .394],
    [1.264, .209, .287, .439, .305],
    [1.338, .240, .237, .394, .242],
    [1.392, .251, .204, .361, .190],
    [1.430, .268, .165, .299, .149],
    [1.460, .286, .104, .187, .106],
    [1.472, .297, 0, 0, 0],
  ];
  const axis = new THREE.CatmullRomCurve3(sections.map(([y, z]) => new THREE.Vector3(y, z, 0)), false, 'catmullrom', .42);
  const cross = new THREE.CatmullRomCurve3(sections.map(([, , x, front, back]) => new THREE.Vector3(x, front, back)), false, 'catmullrom', .42);
  const relief = (x: number, y: number, sculptSocket: boolean) => {
    const eye = eyeDistance(x, y);
    const cavity = .036 * (1 - smoothstep(eye, .74, 1.37));
    const underEye = 1 - smoothstep(y, eyeY - .058, eyeY - .004);
    const rim = .004 * Math.exp(-(((eye - 1.27) / .25) ** 2))
      - underEye * .004 * Math.exp(-(((eye - 1.62) / .25) ** 2));
    const brow = .019 * Math.exp(-(((Math.abs(x) - eyeX) / .085) ** 2 + ((y - 1.420) / .039) ** 2));
    const bridge = .080 * Math.exp(-((x / .163) ** 2 + ((y - 1.115) / .177) ** 2));
    const cheeks = .044 * Math.exp(-(((Math.abs(x) - .224) / .186) ** 2 + ((y - .817) / .257) ** 2));
    const chin = .048 * Math.exp(-((x / .166) ** 2 + ((y - .629 - .89 * x * x) / .088) ** 2));
    const lipX = (x - mouthX) / mouthHalfWidth;
    const { lower, upper } = mouthEdges(lipX);
    const mouth = smoothstep(Math.min(y - lower, upper - y, (1 - Math.abs(lipX)) * mouthHalfWidth), -.013, .023);
    const foldAt = .235 + .91 * x * x;
    const foldWeight = Math.exp(-((x / .414) ** 6));
    const fold = foldWeight * (.019 * Math.exp(-(((y - foldAt) / .028) ** 2))
      + .005 * Math.exp(-(((y - foldAt + .043) / .019) ** 2)));
    return brow + bridge + cheeks + chin - .028 * mouth - fold + (sculptSocket ? rim - cavity : 0);
  };
  const frontZ = (x: number, y: number, center: number, radii: THREE.Vector3, forward: number, sculptSocket = true) => {
    const depth = lerp(radii.z, radii.y, smoothstep(forward, -.49, .49));
    return center + depth * forward + relief(x, y, sculptSocket) * smoothstep(forward, .26, .75);
  };
  const sample = (station: THREE.Vector3, radii: THREE.Vector3, angle: number) => {
    const forward = Math.cos(angle);
    const y = station.x;
    // Two lobes share one skin. A full jaw turns in behind the cheeks before
    // the haunches widen again, leaving the chin round from either side.
    const jaw = Math.exp(-(((y - .683) / .403) ** 4));
    const cheek = (.140 + .093 * Math.tanh((y - .747) * 6)) * Math.exp(-(((forward - .600) / .238) ** 2));
    const waist = .139 * Math.exp(-(((forward - .310) / .200) ** 2));
    const x = radii.x * Math.sin(angle) * (1 + jaw * (cheek - waist) * (1 - smoothstep(forward, .82, .94)));
    return new THREE.Vector3(x, y, frontZ(x, y, station.y, radii, forward));
  };
  function face(x: number, y: number, offset: number, sculptSocket = true) {
    let low = 0, high = 1;
    for (let step = 0; step < 21; step++) {
      const middle = (low + high) / 2;
      if (axis.getPoint(middle).x < y) low = middle;
      else high = middle;
    }
    const t = (low + high) / 2;
    const center = axis.getPoint(t).y, radii = cross.getPoint(t);
    const forward = Math.sqrt(Math.max(0, 1 - (x / radii.x) ** 2));
    return new THREE.Vector3(x, y, frontZ(x, y, center, radii, forward, sculptSocket) + offset);
  }

  const positions: number[] = [], indices: number[] = [];
  const sides = 128;
  // Distribute rings evenly within each spline span. Interleaving grids of
  // different densities produced bands across the mouth, chin and eye sockets.
  const subdivisions = [5, 6, 5, 5, 6, 7, 8, 11, 31, 12, 6, 6, 9, 20, 18, 10, 7, 6];
  const stations = subdivisions.flatMap((count, span) =>
    Array.from({ length: count }, (_, i) => (span + i / count) / subdivisions.length)
  ).slice(1);
  sample(axis.getPoint(0), cross.getPoint(0), 0).toArray(positions, 0);
  for (const t of stations) {
    const station = axis.getPoint(t), radii = cross.getPoint(t);
    for (let side = 0; side < sides; side++) {
      const angle = side / sides * TAU;
      const p = sample(station, radii, angle - .80 * Math.sin(angle));
      positions.push(p.x, p.y, p.z);
    }
  }
  const last = positions.length / 3;
  sample(axis.getPoint(1), cross.getPoint(1), 0).toArray(positions, positions.length);
  for (let side = 0; side < sides; side++) {
    const next = (side + 1) % sides;
    indices.push(0, 1 + next, 1 + side);
    indices.push(last, last - sides + side, last - sides + next);
    for (let ring = 0; ring < stations.length - 1; ring++) {
      const a = 1 + ring * sides + side, b = 1 + ring * sides + next;
      indices.push(a, b, a + sides, b, b + sides, a + sides);
    }
  }
  return { geometry: gridGeometry(positions, indices), face };
}

/** A shallow pigment patch sits on the sculpt at every point of its outline. */
function patch(surface: Surface, steps = 28) {
  const positions: number[] = [], indices: number[] = [];
  const center = surface(0, 0);
  positions.push(center.x, center.y, center.z);
  for (let ring = 1; ring <= 4; ring++) for (let side = 0; side < steps; side++) {
    const angle = side / steps * TAU;
    const point = surface(Math.cos(angle) * ring / 4, Math.sin(angle) * ring / 4);
    positions.push(point.x, point.y, point.z);
  }
  for (let side = 0; side < steps; side++) {
    const next = (side + 1) % steps;
    indices.push(0, 1 + side, 1 + next);
    for (let ring = 0; ring < 3; ring++) {
      const a = 1 + ring * steps + side, b = 1 + ring * steps + next;
      indices.push(a, a + steps, b, b, a + steps, b + steps);
    }
  }
  return gridGeometry(positions, indices);
}

// Two intermediate surfaces follow the eyeball instead of cutting straight
// through it. Build them once, then animate just the shared morph weights.
function makeLids(eye: (u: number, v: number, raised: number) => THREE.Vector3) {
  const columns = 24, rows = 8;
  const indices: number[] = [];
  const poses: number[][] = [[], [], [], []];
  const crease = new THREE.Color('#813e42');
  for (const half of [-1, 1]) {
    for (let r = 0; r <= rows; r++) for (let c = 0; c <= columns; c++) {
      const theta = (c / columns - .5) * Math.PI;
      const u = -half * Math.sin(theta), h = Math.cos(theta);
      const index = poses[0].length / 3;
      poses.forEach((points, pose) => {
        const v = h * lerp(half, -.17, (r / rows) * pose / 3);
        eye(u, v, .010).toArray(points, points.length);
      });
      if (c === columns || r === rows) continue;
      const next = index + columns + 1;
      indices.push(index, index + 1, next, index + 1, next + 1, next);
    }
  }
  const [open, ...targets] = poses.map(points => gridGeometry(points, indices));
  open.morphAttributes.position = targets.map(g => g.getAttribute('position'));
  open.morphAttributes.normal = targets.map(g => g.getAttribute('normal'));
  return colorGeometry(open, '#cb8077', (_, color, i) => {
    const row = Math.floor(i / (columns + 1)) % (rows + 1);
    color.lerp(crease, smoothstep(row, rows - 1.5, rows));
  });
}

/** The nose plate and both hollow nostrils share a single smooth surface. */
function makeMuzzle(face: ReturnType<typeof makeBody>['face'], skinBase: string, paintSkin: Pigment) {
  const halfOutline = [
    [0, .194], [.055, .185], [.112, .148], [.151, .095], [.183, .031],
    [.201, -.044], [.194, -.113], [.163, -.158], [.114, -.186], [.061, -.194], [0, -.195],
  ];
  const outline = [
    ...halfOutline,
    ...halfOutline.slice(1, -1).reverse().map(([x, y]) => [-x, y]),
  ].reverse();
  const edgeCurve = new THREE.CatmullRomCurve3(outline.map(([x, y]) => new THREE.Vector3(x, y, 0)), true);
  const sides = 160, rings = 62, noseX = .018;
  const outlineSamples = Array.from({ length: sides }, (_, i) => edgeCurve.getPointAt(i / sides).multiply(new THREE.Vector3(.955, .94, 1)));
  const positions: number[] = [], indices: number[] = [];
  const cavityProfile: number[] = [], rimProfile: number[] = [], skinBlend: number[] = [];

  function addPoint(radius: number, outlineX: number, outlineY: number) {
    const x = noseX + radius * outlineX, y = noseY + radius * outlineY;
    const height = (y - noseY) / noseHeight;
    const holeY = (y - noseY + .004) / .093;
    const holeCenter = .080 - .006 * clamp(holeY, -1, 1);
    const holeX = (Math.abs(x - noseX) - holeCenter) / (.049 - .004 * clamp(holeY, -1, 1));
    const distance = (Math.abs(holeX) ** 2.36 + Math.abs(holeY) ** 2.36) ** (1 / 2.36);
    const wall = 1 - smoothstep(distance, .64, 1.185);
    const floor = 1 - smoothstep(distance, .15, .8);
    const rim = Math.exp(-(((distance - 1.13) / .18) ** 2));
    const plate = .871 - .033 * height - .016 * height * height - .018 * Math.min(radius, 1) ** 3.4;
    const chamfer = smoothstep(radius, .84, 1.145);
    const septum = Math.exp(-(((x - noseX) / .039) ** 4));
    const bridgeY = height - 10 * (x - noseX) ** 2 + .009 * Math.sin(169 * x);
    const creases = Math.exp(-(((bridgeY - .12) / .018) ** 2)) + .68 * Math.exp(-(((bridgeY + .032) / .020) ** 2))
      + .39 * Math.exp(-(((bridgeY + .11) / .022) ** 2));
    let z = plate + rim * .0012 - wall * .057 - floor * .011 - .00092 * septum * creases;
    if (chamfer > 0) z = lerp(z, face(x, y, -.008).z, chamfer);
    // Roll the perimeter back underneath the plate instead of forming a flat ledge.
    const roll = 1 - .126 * smoothstep(radius, .90, 1.146);
    positions.push(noseX + (x - noseX) * roll, noseY + (y - noseY) * roll, z);
    cavityProfile.push(wall);
    rimProfile.push(rim);
    skinBlend.push(smoothstep(radius, .97, 1.14));
  }

  addPoint(0, 0, 0);
  for (let ring = 1; ring <= rings; ring++) {
    const radius = ring / rings * 1.15;
    for (const { x, y } of outlineSamples) addPoint(radius, x, y);
  }
  const back = positions.length / 3;
  positions.push(noseX, noseY, .490);
  cavityProfile.push(0);
  rimProfile.push(0);
  skinBlend.push(1);
  for (let side = 0; side < sides; side++) {
    const next = (side + 1) % sides;
    indices.push(0, 1 + side, 1 + next);
    indices.push(back, back - sides + next, back - sides + side);
    for (let ring = 0; ring < rings - 1; ring++) {
      const a = 1 + ring * sides + side, b = 1 + ring * sides + next;
      indices.push(a, a + sides, b, b, a + sides, b + sides);
    }
  }

  const skin = new THREE.Color(skinBase), skinSample = skin.clone();
  const highlight = new THREE.Color('#ed939a'), lowerLip = new THREE.Color('#dd8081');
  const innerWall = new THREE.Color('#842b37'), nostril = new THREE.Color('#4d2629');
  return colorGeometry(gridGeometry(positions, indices), '#c5525e', (p, color, i) => {
    const height = p.y - noseY;
    color.lerp(highlight, .17 * smoothstep(height, -.012, .175) + .04 * rimProfile[i]);
    color.lerp(lowerLip, .66 * (1 - smoothstep(height, -.178, .009)));
    color.lerp(innerWall, smoothstep(cavityProfile[i], .01, .29));
    color.lerp(nostril, smoothstep(cavityProfile[i], .10, .57));
    if (skinBlend[i] > 0) {
      skinSample.copy(skin);
      paintSkin(p, skinSample, i);
      color.lerp(skinSample, skinBlend[i]);
    }
  });
}

/** Sculpted traveler with deforming flight ears. */
export function createPig() {
  const group = new THREE.Group();
  group.name = 'windborne-flying-pig';
  const skinBump = makeSkinBump();
  const matte = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: .78, envMapIntensity: .20,
    bumpMap: skinBump, bumpScale: .0031 });
  const satin = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: .63, envMapIntensity: .19,
    bumpMap: skinBump, bumpScale: .0021 });
  softenSkin(matte);
  softenSkin(satin);
  const eyeMaterial = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: .52, envMapIntensity: .18 });
  const skinBase = '#d18379';
  const skinLight = new THREE.Color('#f3b399'), skinShadow = new THREE.Color('#8c4c48');
  const cheek = new THREE.Color('#f19b82'), mouthRim = new THREE.Color('#974348');
  const mouthInterior = new THREE.Color('#291517'), eyelid = new THREE.Color('#a05156');
  const lidShadow = new THREE.Color('#813f45'), freckle = new THREE.Color('#804541');
  const freckles = [[-.146, .419, .008], [-.077, .376, .006], [.109, .409, .006], [.162, .384, .007]];
  const irisRim = new THREE.Color('#38221b');
  const geometries: THREE.BufferGeometry[] = [];

  function joint(parent: THREE.Object3D, [x, y, z]: XYZ, name: string) {
    const node = new THREE.Group();
    node.name = name;
    node.position.set(x, y, z);
    parent.add(node);
    return node;
  }
  function mounted(parent: THREE.Object3D, parts: THREE.BufferGeometry[], material = matte, shadows = true) {
    const geometry = parts.length === 1 ? parts[0] : mergeGeometries(parts);
    if (!geometry) throw new Error('Could not join the piglet meshes');
    if (parts.length > 1) parts.forEach(part => part.dispose());
    const mesh = new THREE.Mesh(geometry, material);
    mesh.castShadow = shadows;
    mesh.receiveShadow = true;
    parent.add(mesh);
    geometries.push(geometry);
    return mesh;
  }
  function stroke(points: THREE.Vector3[], radius: number, color: string, steps: number) {
    return colorGeometry(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(points), steps, radius, 8, false), color);
  }

  const rig = joint(group, [0, 0, 0], 'pig-movement');
  const body = joint(rig, [0, 0, 0], 'pig-body');
  const sculpt = makeBody();
  const paintSkin: Pigment = (p, color) => {
    color.lerp(skinLight, .45 * smoothstep(p.y, .69, 1.41));
    color.lerp(skinShadow, .70 * (1 - smoothstep(p.y, .074, .481)));
    const blush = Math.exp(-(((Math.abs(p.x) - .345) / .20) ** 2 + ((p.y - 1.00) / .30) ** 2 + ((p.z - .65) / .31) ** 2));
    const eye = eyeDistance(p.x, p.y);
    color.lerp(cheek, blush * .44);
    const upperLid = smoothstep(p.y, eyeY - .035, eyeY + .035);
    const eyelidRegion = smoothstep(p.z, .38, .5);
    const socketTone = 1 - smoothstep(eye, 1, lerp(1.63, 2.12, upperLid));
    color.lerp(eyelid, (.50 + .49 * upperLid) * socketTone * eyelidRegion);
    color.lerp(lidShadow, (.62 + .28 * upperLid) * eyelidRegion * (1 - smoothstep(eye, .9, 1.29)));
    const lipX = (p.x - mouthX) / mouthHalfWidth;
    const { lower, upper } = mouthEdges(lipX);
    const mouthEdge = Math.min(p.y - lower, upper - p.y, (1 - Math.abs(lipX)) * mouthHalfWidth);
    const front = smoothstep(p.z, .50, .64);
    color.lerp(mouthRim, .83 * front * smoothstep(mouthEdge, -.020, .005));
    color.lerp(mouthInterior, front * smoothstep(mouthEdge, -.003, .009));
    const chinShadow = Math.exp(-(((p.y - .55 - .89 * p.x * p.x) / .033) ** 2 + (p.x / .165) ** 4));
    const noseShadow = Math.exp(-(((p.y - .935) / .072) ** 2 + ((p.x - .016) / .166) ** 2));
    const jawShadow = Math.exp(-(((p.y - .233 - .91 * p.x * p.x) / .030) ** 2 + (p.x / .365) ** 6));
    const neckShadow = Math.exp(-(((p.z - .155) / .160) ** 2 + ((p.y - .546) / .32) ** 4));
    const underJaw = smoothstep(p.z, -.02, .53) * (1 - smoothstep(p.y - .91 * p.x * p.x, .17, .26));
    color.lerp(skinShadow, front * (.54 * chinShadow + .78 * noseShadow + .50 * jawShadow) + .47 * neckShadow);
    color.multiplyScalar(1 - .31 * underJaw - .13 * (1 - smoothstep(p.y, .26, .97)));
    for (const [x, y, radius] of freckles) {
      const distance = ((p.x - x) ** 2 + (p.y - y) ** 2) / (radius * radius);
      color.lerp(freckle, .42 * front * Math.exp(-distance));
    }
    color.multiplyScalar(.992 + .008 * Math.sin(p.x * 91 + p.y * 70) * Math.sin(p.z * 58 - p.y * 53));
  };
  mounted(body, [colorGeometry(sculpt.geometry, skinBase, paintSkin)]);
  // The nose keeps its soft contact shading without casting a second hard silhouette on the face.
  mounted(body, [makeMuzzle(sculpt.face, skinBase, paintSkin)], satin, false);

  const accents: THREE.BufferGeometry[] = [];
  const eyes: THREE.BufferGeometry[] = [];
  const lids: THREE.BufferGeometry[] = [];
  for (const side of [-1, 1]) {
    const eyeSurface = (u: number, v: number, depth: number) =>
      sculpt.face(side * eyeX + eyeWidth * u, eyeY + eyeHeight * v - .005 * u * side, -depth, false);
    // The lids occlude the sclera at its edge. Even at its centre, the eye
    // stays behind the uninterrupted head surface used to carve the socket.
    const eye = (u: number, v: number, raised = 0) => {
      const arc = Math.max(0, 1 - u * u - v * v);
      return eyeSurface(u, v, .020 - .014 * arc - raised);
    };
    eyes.push(colorGeometry(patch((u, v) => eye(u, v), 40), '#e4dad2', (p, color, i) => {
      const radius = Math.ceil(i / 40) / 4;
      color.multiplyScalar(1 - .27 * smoothstep(radius, .53, 1) - .1 * smoothstep(p.y, eyeY, eyeY + eyeHeight));
    }));
    const gaze = (u: number, v: number, rise: number) => eye(-side * .126 + u * .256, -.062 + v * .324, rise);
    eyes.push(colorGeometry(patch((u, v) => gaze(u, v, .003), 24), '#875236',
      (_, color, i) => color.lerp(irisRim, .90 * smoothstep(Math.ceil(i / 24) / 4, .55, 1))));
    eyes.push(colorGeometry(patch((u, v) => gaze(.63 * u, .60 * v + .081, .0045), 20), '#211718'));
    eyes.push(colorGeometry(patch((u, v) => gaze(-.24 + u * .17, .39 + v * .135, .006), 16), '#f7e9d9'));
    lids.push(makeLids(eye));
    const brow = (u: number, v: number) => {
      const x = side * (.088 + .061 * u);
      return sculpt.face(x, 1.430 + .006 * v - .009 * u - .012 * u * u, .003);
    };
    const browSurface = side < 0 ? (u: number, v: number) => brow(-u, v) : brow;
    accents.push(colorGeometry(patch(browSurface, 32), '#783b40', (_, color, i) =>
      color.lerp(skinLight, .27 * smoothstep(Math.ceil(i / 32) / 4, .45, 1))));
  }
  const tooth = sculpt.face(mouthX + .071, .753, -.007);
  accents.push(colorGeometry(new THREE.SphereGeometry(1, 16, 10).scale(.012, .010, .014)
    .translate(tooth.x, tooth.y, tooth.z), '#6a5c58'));
  mounted(body, accents, matte, false);
  mounted(body, eyes, eyeMaterial, false);
  const eyelids = mounted(body, lids, matte, false);
  const tuft = joint(body, [0, 1.448, .301], 'pig-tuft');
  const locks: THREE.BufferGeometry[] = [];
  for (let i = 0; i < 24; i++) {
    const along = i / 23;
    const bend = Math.sin(i * 2.4);
    const length = lerp(.059, .035, along) + .014 * Math.sin(i * 5.17) - .012 * bend * bend;
    const x = bend * lerp(.052, .029, along), z = -.115 * along + .021 * Math.cos(i * 2.4);
    const base = .013 - .018 * along;
    const curve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(x, base - .016, z), new THREE.Vector3(x + bend * .011, base + length * .33, z - .008),
      new THREE.Vector3(x + bend * .021, base + length * .78, z - .020), new THREE.Vector3(x + bend * .037, base + length, z - .044),
    ]);
    const segments = 10, sides = 5;
    const bristle = new THREE.TubeGeometry(curve, segments, .0029, sides, false);
    const vertices = bristle.getAttribute('position'), point = new THREE.Vector3();
    for (let ring = 0; ring <= segments; ring++) {
      const origin = curve.getPointAt(ring / segments);
      const radius = 1 - .91 * (ring / segments) ** 1.27;
      for (let j = 0; j <= sides; j++) {
        const index = ring * (sides + 1) + j;
        point.fromBufferAttribute(vertices, index).lerp(origin, 1 - radius);
        vertices.setXYZ(index, point.x, point.y, point.z);
      }
    }
    bristle.computeVertexNormals();
    locks.push(colorGeometry(bristle, i % 3 === 0 ? '#7a5a55' : '#4e3837'));
  }
  mounted(tuft, locks);
  const ears = createPigEars(body);

  const sole = new THREE.SplineCurve([
    [0, -.205], [.023, -.205], [.030, -.201], [.033, -.188], [.036, -.163],
    [.044, -.126], [.055, -.083], [.071, -.036], [.083, .027], [.076, .084], [0, .122],
  ].map(([x, y]) => new THREE.Vector2(x, y))).getPoints(24);
  const hoof = new THREE.Color('#6b3b38');
  const legShapes = [-1, 1].map(side => {
    const shape = new THREE.LatheGeometry(sole, 24).scale(1, 1, 1.16);
    const vertices = shape.getAttribute('position');
    for (let i = 0; i < vertices.count; i++) {
      vertices.setX(i, vertices.getX(i) - side * .038 * smoothstep(-vertices.getY(i), 0, .201));
    }
    shape.computeVertexNormals();
    geometries.push(shape);
    return colorGeometry(shape, '#985850', (p, color) => {
      const shade = smoothstep(-p.y, .164, .202);
      const cleft = Math.exp(-(((p.x + side * .038) / .004) ** 2)) * smoothstep(p.z, .010, .032);
      color.lerp(hoof, shade * .49).multiplyScalar(1 - cleft * shade * .74);
    });
  });
  const legs = [true, false].flatMap(front => [-1, 1].map(side => {
    const leg = joint(rig, [side * (front ? .252 : .229), .205, front ? .329 : -.399], 'pig-leg');
    const skin = new THREE.Mesh(legShapes[side < 0 ? 0 : 1], matte);
    skin.castShadow = true;
    skin.receiveShadow = true;
    leg.add(skin);
    return { leg, front, diagonal: (front ? 1 : -1) * side };
  }));

  const tail = joint(body, [0, .649, -.747], 'pig-tail');
  const spiral = [new THREE.Vector3(0, 0, 0), new THREE.Vector3(.014, .031, -.034)];
  for (let i = 0; i <= 22; i++) {
    const t = i / 22, angle = -Math.PI / 2 + 8.7 * t;
    const radius = lerp(.082, .019, t);
    spiral.push(new THREE.Vector3(.020 + Math.cos(angle) * radius, .114 + Math.sin(angle) * radius, -.047 - .086 * t));
  }
  const tip = spiral.at(-1)!;
  const tipGeometry = colorGeometry(new THREE.SphereGeometry(.018, 14, 10).translate(tip.x, tip.y, tip.z), '#dfa49f');
  mounted(tail, [stroke(spiral, .018, '#d99894', 39), tipGeometry]);
  const reducedMotion = typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches;
  let stride = 0, flap = 0, spread = 0, pitch = 0;
  function update(dt: number, time: number, state: PigState) {
    const step = clamp(dt, 0, .12);
    const move = smoothstep(state.speed, .03, .75), run = smoothstep(state.speed, 2.8, 6.5);
    const airborne = !state.grounded && !state.swimming;
    const ambient = reducedMotion ? 0 : time;
    const blend = 1 - Math.exp(-step * 16);
    stride += step * (state.swimming ? 7 : lerp(5, 14, smoothstep(state.speed, 0, 7)));
    flap += step * (state.boosting && !reducedMotion ? 28 : 20);
    spread = state.flying ? lerp(spread, 1, blend) : 0;
    pitch = state.flying ? lerp(pitch, clamp(-state.verticalSpeed * .027, -.095, .055), blend) : 0;
    group.rotation.y = state.heading;
    rig.rotation.x = state.swimming ? PIG_SWIM_PITCH : pitch;
    body.position.y = state.swimming ? .007 * Math.sin(stride) : state.grounded ? .018 * move * Math.abs(Math.sin(stride)) : 0;
    const breath = Math.sin(ambient * 2.4) * (1 - move) * Number(state.grounded);
    body.scale.set(1 - .002 * breath, 1 + .004 * breath, 1 + .002 * breath);
    const blinkTime = ambient % 5.1 - 2.02;
    const blink = smoothstep(blinkTime, -.105, -.014) * (1 - smoothstep(blinkTime, .018, .155));
    eyelids.visible = blink > .003;
    const weights = eyelids.morphTargetInfluences!;
    for (let i = 0; i < weights.length; i++) weights[i] = Math.max(0, 1 - Math.abs(3 * blink - i - 1));
    const sway = reducedMotion ? 0 : Math.sin(ambient * 2.9) * .49 + Math.sin(stride) * move * .32;
    ears.update(spread, flap, sway);
    tuft.rotation.z = sway * .048;
    for (const { leg, front, diagonal } of legs) {
      const phase = stride + (diagonal > 0 ? Math.PI : 0);
      const gait = Math.sin(phase);
      if (state.swimming) {
        leg.position.y = .231;
        leg.rotation.x = gait * .46;
      } else if (airborne) {
        leg.position.y = .264 + .025 * spread;
        leg.rotation.x = (front ? -.55 : .66) + .08 * Math.sin(flap + (front ? 0 : .7));
      } else {
        const angle = gait * move * lerp(.40, .68, run);
        const sin = Math.abs(Math.sin(angle)), cos = Math.cos(angle);
        let lowest = 0;
        for (const point of sole) lowest = Math.min(lowest, point.y * cos - point.x * 1.16 * sin);
        leg.position.y = -lowest + Math.max(0, Math.cos(phase)) * move * lerp(.050, .084, run);
        leg.rotation.x = angle;
      }
    }
    tail.rotation.y = Math.sin(ambient * 3.7) * (.08 + move * .13);
    tail.rotation.z = Math.sin(ambient * 3.1) * .05;
  }
  update(0, 0, { speed: 0, grounded: true, swimming: false, flying: false, boosting: false, heading: Math.PI, verticalSpeed: 0 });
  return {
    group,
    update,
    dispose() {
      ears.dispose();
      geometries.forEach(geometry => geometry.dispose());
      matte.dispose();
      satin.dispose();
      skinBump.dispose();
      eyeMaterial.dispose();
      group.removeFromParent();
    },
  };
}
