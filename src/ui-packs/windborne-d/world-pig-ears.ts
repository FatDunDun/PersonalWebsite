import * as THREE from 'three';

const rings = 40;
const sides = 32;
const anchor = { x: .210, y: 1.377, z: .430 };
const { clamp, lerp, smoothstep } = THREE.MathUtils;

// Shared stations keep the fleshy rim continuous as the hanging arc unfolds.
const resting = [
  [-.088, -.034, -.142], [.012, -.043, -.069], [.092, -.095, -.036],
  [.189, -.180, -.018], [.281, -.285, .007], [.355, -.405, .032],
  [.401, -.536, .059], [.417, -.679, .076], [.391, -.811, .084],
];
const extended = [
  [-.088, -.034, -.142], [.041, -.019, -.047], [.159, .001, -.014],
  [.284, -.009, .019], [.412, -.038, .046], [.538, -.062, .070],
  [.658, -.061, .087], [.767, -.028, .092], [.854, .034, .087],
];
// Full front-to-back section through the hanging lobe, tapering at the tip.
const halfWidth = [.034, .049, .064, .063, .059, .052, .047, .039, .005];
const halfDepth = [.040, .111, .158, .157, .140, .115, .086, .059, .006];

function sampleCurve(points: number[][]) {
  const curve = new THREE.CatmullRomCurve3(
    points.map(([x, y, z]) => new THREE.Vector3(x, y, z)), false, 'catmullrom', .47,
  );
  return curve.getPoints(rings);
}

/** A closed ear with a recessed cup and a raised, fleshy outer rim. */
export function createPigEars(parent: THREE.Object3D) {
  const geometry = new THREE.BufferGeometry();
  const vertexCount = (rings + 1) * sides + 2;
  const positions = new Float32Array(vertexCount * 3);
  const position = new THREE.BufferAttribute(positions, 3).setUsage(THREE.DynamicDrawUsage);
  geometry.setAttribute('position', position);
  geometry.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(vertexCount * 3), 3).setUsage(THREE.DynamicDrawUsage));
  const colors = new Float32Array(vertexCount * 3);
  const folds = new Float32Array(vertexCount);
  const indices: number[] = [];
  const sin = Array.from({ length: sides }, (_, i) => Math.sin(i / sides * Math.PI * 2));
  const cos = Array.from({ length: sides }, (_, i) => Math.cos(i / sides * Math.PI * 2));
  const cupDepth = sin.map(front => Math.max(0, front) ** 4);
  const cupProfile = Array.from({ length: rings + 1 }, (_, i) => {
    const t = i / rings;
    return lerp(.063, .023, t) * smoothstep(t, .07, .20) * (1 - smoothstep(t, .81, .99));
  });
  const rest = sampleCurve(resting);
  const flight = sampleCurve(extended);
  const profile = sampleCurve(halfWidth.map((width, i) => [width, halfDepth[i], 0]));
  const centers = Array.from({ length: rings + 1 }, () => new THREE.Vector3());
  const tangent = new THREE.Vector3(), across = new THREE.Vector3(), face = new THREE.Vector3();
  const pigment = new THREE.Color();
  const pink = new THREE.Color('#de9185'), rim = new THREE.Color('#f5bba7');
  const inner = new THREE.Color('#8e3c42'), innerLight = new THREE.Color('#bd5a56');
  const back = new THREE.Color('#ce8479');
  const rootCap = vertexCount - 2, tipCap = vertexCount - 1;

  for (let ring = 0; ring <= rings; ring++) for (let side = 0; side < sides; side++) {
    const t = ring / rings, front = sin[side];
    const cup = smoothstep(front, .32, .88)
      * smoothstep(t, .06, .17) * (1 - smoothstep(t, .86, 1));
    const outerRim = smoothstep(cos[side], -.22, .92);
    const wrinkle = Math.sin(41 * t + 4.6 * cos[side]) * Math.sin(67 * t - 3 * cos[side]);
    pigment.copy(pink)
      .lerp(back, .49 * Math.max(0, -front))
      .lerp(rim, outerRim * .87)
      .lerp(innerLight, cup * .76)
      .lerp(inner, cup * lerp(.74, .31, outerRim));
    pigment.multiplyScalar(1 + cup * wrinkle * .035);
    const index = ring * sides + side;
    folds[index] = .0015 * cup * wrinkle * (1 - smoothstep(t, .58, .95));
    pigment.toArray(colors, index * 3);
    const next = ring * sides + (side + 1) % sides;
    if (ring < rings) indices.push(index, next, index + sides, next, next + sides, index + sides);
    if (ring === 0) indices.push(rootCap, next, index);
    if (ring === rings) indices.push(tipCap, index, next);
  }
  pink.toArray(colors, rootCap * 3);
  rim.toArray(colors, tipCap * 3);
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geometry.setIndex(indices);
  geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(.35, -.21, .025), .88);
  const material = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: .76, envMapIntensity: .33 });
  const ears = [-1, 1].map(side => {
    const mesh = new THREE.Mesh(geometry, material);
    mesh.name = side < 0 ? 'pig-left-ear' : 'pig-right-ear';
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    parent.add(mesh);
    return { mesh, side };
  });

  function update(spread: number, phase: number, sway: number) {
    const opening = clamp(spread, 0, 1);
    const motion = clamp(sway, -1, 1);
    // The soft tip changes direction after the root at the ends of each beat.
    const flap = Math.sin(phase) * opening;
    for (let ring = 0; ring <= rings; ring++) {
      const t = ring / rings;
      const point = centers[ring].lerpVectors(rest[ring], flight[ring], opening);
      const stroke = Math.sin(phase - .72 * t * t) * opening;
      const tilt = stroke * (.36 + .28 * t) + motion * .018 * t;
      const x = point.x, y = point.y;
      const sine = Math.sin(tilt), cosine = Math.cos(tilt);
      point.set(x * cosine - y * sine, x * sine + y * cosine, point.z + stroke * .05 * t * t);
    }
    for (let ring = 0; ring <= rings; ring++) {
      const t = ring / rings, center = centers[ring];
      tangent.subVectors(centers[Math.min(ring + 1, rings)], centers[Math.max(0, ring - 1)]).normalize();
      across.set(-tangent.y, tangent.x, 0).normalize();
      const twist = lerp(.29 - .49 * t * t, (.18 + .26 * flap) * t, opening);
      across.applyAxisAngle(tangent, twist);
      face.crossVectors(tangent, across);
      const width = profile[ring].x * lerp(1, 1.25, opening);
      const depth = profile[ring].y * lerp(1, .79, opening);
      for (let side = 0; side < sides; side++) {
        const outward = cos[side] * width;
        const index = ring * sides + side;
        const shellDepth = sin[side] * depth - cupProfile[ring] * cupDepth[side] + folds[index];
        const place = index * 3;
        positions[place] = center.x + across.x * outward + face.x * shellDepth;
        positions[place + 1] = center.y + across.y * outward + face.y * shellDepth;
        positions[place + 2] = center.z + across.z * outward + face.z * shellDepth;
      }
    }
    centers[0].toArray(positions, rootCap * 3);
    centers[rings].toArray(positions, tipCap * 3);
    const restingWeight = 1 - opening;
    for (const { mesh, side } of ears) {
      const pose = side * restingWeight;
      mesh.scale.set(side * (1 - .073 * pose), 1 + .052 * pose, 1);
      mesh.position.set(side * anchor.x - .007 * restingWeight, anchor.y, anchor.z - .014 * pose);
      mesh.rotation.y = motion * .030 * restingWeight;
    }
    position.needsUpdate = true;
    geometry.computeVertexNormals();
  }

  update(0, 0, 0);
  return {
    update,
    dispose() {
      for (const { mesh } of ears) mesh.removeFromParent();
      geometry.dispose();
      material.dispose();
    },
  };
}
