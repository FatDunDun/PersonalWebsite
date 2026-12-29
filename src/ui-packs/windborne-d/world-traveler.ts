import * as THREE from "three";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";

export type TravelerState = {
  /** Horizontal velocity in metres per second: 5.2 walking, 9.4 running. */
  speed: number;
  grounded: boolean;
  swimming: boolean;
  /** World heading in radians; local +Z is the traveller's front. */
  heading: number;
  waterDepth?: number;
  solids?: readonly { shape?: string; x: number; z: number; radius: number; halfX?: number; halfZ?: number; rotation?: number; minY?: number; maxY?: number }[];
};

type Profile = [y: number, radiusX: number, radiusZ: number, centerZ?: number][];

/** A small, fully volumetric traveller. Its resting soles sit at local y = 0. */
export function createTraveler() {
  const group = new THREE.Group();
  group.name = "windborne-traveler-3d";
  const geometries = new Set<THREE.BufferGeometry>();
  const materials = new Set<THREE.Material>();
  const own = <T extends THREE.BufferGeometry>(geometry: T): T => { geometries.add(geometry); return geometry; };
  const cloth = (color: string, options: THREE.MeshStandardMaterialParameters = {}) => {
    const material = new THREE.MeshStandardMaterial({ color, roughness: 1, metalness: 0, vertexColors: true, ...options });
    materials.add(material);
    return material;
  };
  const cream = cloth("#2a777b");
  const creamLight = cloth("#8ab1a3");
  const creamFold = cloth("#22595c");
  const shirt = cloth("#eee9d6");
  const skin = cloth("#e7b991", { roughness: .92 });
  const skinWarm = cloth("#ce9879");
  const cheek = cloth("#dcaa8b");
  const trousers = cloth("#2a4051");
  const trouserCuff = cloth("#637482");
  const trouserSeam = cloth("#304758");
  const hair = cloth("#3e3027");
  const hairLight = cloth("#49372b");
  const hairShadow = cloth("#332922");
  const leather = cloth("#765234");
  const leatherLight = cloth("#8d6643");
  const sole = cloth("#41372b");
  const canvas = cloth("#485f63");
  const canvasLight = cloth("#708789");
  const strap = cloth("#695a3c");
  const stitching = cloth("#c7b88c");
  const brass = cloth("#ad9254", { roughness: .73, metalness: .3 });
  const red = cloth("#c54936");
  const redLight = cloth("#df714b");
  const eyeWhite = cloth("#f5e9d6");
  const ink = cloth("#382e29");
  const sphere = own(new THREE.SphereGeometry(1, 20, 14));
  const smallSphere = own(new THREE.SphereGeometry(1, 12, 8));

  const mesh = (geometry: THREE.BufferGeometry, material: THREE.Material, parent: THREE.Object3D, position: [number, number, number] = [0, 0, 0]) => {
    if (!geometry.hasAttribute("color")) {
      geometry.computeBoundingBox();
      const bounds = geometry.boundingBox!;
      const height = Math.max(bounds.max.y - bounds.min.y, .0001);
      const points = geometry.getAttribute("position");
      const colors = new Float32Array(points.count * 3);
      for (let i = 0; i < points.count; i++) {
        const y = (points.getY(i) - bounds.min.y) / height;
        // A restrained painted value range adds soft, coloured cloth shadows.
        // It belongs to the mesh, so it stays stable as the character turns.
        const brush = Math.sin(points.getX(i) * 43 + points.getY(i) * 29 + points.getZ(i) * 37) * .006;
        colors[i * 3] = .918 + y * .082 + brush;
        colors[i * 3 + 1] = .934 + y * .060 + brush;
        colors[i * 3 + 2] = .945 + y * .033 + brush;
      }
      geometry.setAttribute("color", new THREE.BufferAttribute(colors, 3));
    }
    const object = new THREE.Mesh(geometry, material);
    object.position.set(...position);
    object.castShadow = true;
    object.receiveShadow = true;
    parent.add(object);
    return object;
  };
  const ellipsoid = (parent: THREE.Object3D, material: THREE.Material, position: [number, number, number], scale: [number, number, number], detail = false) => {
    const object = mesh(detail ? smallSphere : sphere, material, parent, position);
    object.scale.set(...scale);
    return object;
  };
  const box = (width: number, height: number, depth: number, radius: number) => own(new RoundedBoxGeometry(width, height, depth, 3, radius));
  const pivot = (parent: THREE.Object3D, position: [number, number, number]) => {
    const object = new THREE.Group();
    object.position.set(...position);
    parent.add(object);
    return object;
  };
  // Elliptical rings give shirts and trouser legs a tailored silhouette instead of cylinders.
  const profile = (rings: Profile, sides = 20) => {
    const vertices: number[] = [];
    const indices: number[] = [];
    rings.forEach(([y, rx, rz, z = 0]) => {
      for (let i = 0; i < sides; i++) {
        const angle = i / sides * Math.PI * 2;
        vertices.push(Math.cos(angle) * rx, y, z + Math.sin(angle) * rz);
      }
    });
    for (let r = 0; r < rings.length - 1; r++) {
      for (let i = 0; i < sides; i++) {
        const a = r * sides + i, next = r * sides + (i + 1) % sides;
        indices.push(a, next, a + sides, a + sides, next, next + sides);
      }
    }
    // Cap both ends. Ring ordering is top to bottom, or bottom to top consistently.
    const firstCenter = vertices.length / 3;
    const last = rings.length - 1;
    vertices.push(0, rings[0][0], rings[0][3] ?? 0, 0, rings[last][0], rings[last][3] ?? 0);
    for (let i = 0; i < sides; i++) {
      const next = (i + 1) % sides;
      indices.push(firstCenter, next, i, firstCenter + 1, last * sides + i, last * sides + next);
    }
    // The same helper accepts both vertical directions.
    if (rings[0][0] < rings[rings.length - 1][0]) {
      for (let i = 0; i < indices.length; i += 3) [indices[i + 1], indices[i + 2]] = [indices[i + 2], indices[i + 1]];
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.Float32BufferAttribute(vertices, 3));
    geometry.setIndex(indices);
    geometry.computeVertexNormals();
    return own(geometry);
  };
  const curve = (parent: THREE.Object3D, points: [number, number, number][], radius: number, material: THREE.Material, segments = 16) => {
    const path = new THREE.CatmullRomCurve3(points.map((point) => new THREE.Vector3(...point)));
    return mesh(own(new THREE.TubeGeometry(path, segments, radius, 5, false)), material, parent);
  };

  // Move and tilt around the pelvis, keeping the public root at the feet.
  const motion = pivot(group, [0, .9, 0]);
  const rig = pivot(motion, [0, -.9, 0]);
  const pelvis = pivot(rig, [0, .9, 0]);
  ellipsoid(pelvis, trousers, [0, .017, 0], [.174, .124, .118]);
  const belt = mesh(profile([[-.002, .178, .121], [.035, .178, .121]]), leather, pelvis);
  belt.name = "soft-leather-belt";
  mesh(box(.032, .034, .013, .006), brass, pelvis, [0, .017, .126]);

  const thighGeometry = profile([[.02, .091, .093], [-.06, .102, .101], [-.23, .087, .087], [-.37, .075, .074], [-.415, .072, .071]]);
  const shinGeometry = profile([[.025, .073, .072], [-.045, .079, .076], [-.17, .074, .073], [-.28, .063, .065], [-.345, .065, .063]]);
  const cuffGeometry = profile([[-.317, .068, .067], [-.354, .068, .067]]);
  const soleGeometry = box(.165, .039, .29, .018);
  const bootShaftGeometry = profile([[.088, .060, .061], [.052, .063, .064], [-.03, .066, .072], [-.075, .066, .078]]);
  const legs = [-1, 1].map((side) => {
    const hip = pivot(pelvis, [side * .094, -.004, 0]);
    mesh(thighGeometry, trousers, hip);
    const knee = pivot(hip, [0, -.405, 0]);
    mesh(shinGeometry, trousers, knee);
    mesh(cuffGeometry, trouserCuff, knee);
    // A quiet side seam and a stitched pocket stay legible when orbiting close.
    curve(hip, [[side * .084, -.04, -.035], [side * .089, -.18, -.03], [side * .073, -.36, -.026]], .0022, trouserSeam);
    curve(hip, [[side * .074, -.042, .055], [side * .066, -.102, .076], [side * .047, -.135, .078]], .0028, trouserSeam, 9);
    curve(knee, [[-.039, -.06, .065], [0, -.072, .079], [.035, -.053, .067]], .0022, trouserCuff, 9);
    const ankle = pivot(knee, [0, -.365, 0]);
    mesh(soleGeometry, sole, ankle, [0, -.106, .064]);
    mesh(box(.158, .010, .281, .006), leatherLight, ankle, [0, -.084, .064]);
    mesh(bootShaftGeometry, leather, ankle);
    ellipsoid(ankle, leatherLight, [0, -.057, .098], [.078, .056, .135]);
    ellipsoid(ankle, leather, [0, -.057, -.032], [.067, .065, .059]);
    // Laces lie on the boot's instep, with small brass eyelets.
    for (let i = 0; i < 3; i++) {
      const y = .025 - i * .023;
      const z = .064 + i * .018;
      curve(ankle, [[-.034, y, z], [0, y + .004, z + .004], [.034, y, z]], .0026, sole, 5);
      for (const x of [-.039, .039]) ellipsoid(ankle, brass, [x, y, z], [.004, .004, .003], true);
    }
    curve(ankle, [[-.064, -.045, .125], [-.05, -.029, .170], [0, -.025, .193], [.05, -.029, .170], [.064, -.045, .125]], .002, leather, 13);
    mesh(box(.028, .046, .009, .004), leatherLight, ankle, [0, .059, -.067]);
    return { hip, knee, ankle };
  });

  const chest = pivot(rig, [0, .93, 0]);
  const shirtGeometry = profile([[-.022, .157, .112], [.02, .174, .121], [.10, .171, .121], [.23, .187, .123], [.34, .224, .112], [.405, .218, .094], [.452, .139, .076], [.475, .083, .065]]);
  mesh(shirtGeometry, shirt, chest);
  // A lined jacket wraps around the shirt in one piece. The gap widens at
  // the collar and waist, and the turned edges roll away from the chest.
  const jacketRings = [
    [.468, .098, .087, .74], [.440, .176, .106, .70], [.401, .237, .122, .63],
    [.345, .243, .139, .54], [.275, .224, .151, .39], [.18, .197, .150, .21],
    [.082, .193, .148, .16], [.024, .202, .154, .24], [-.042, .216, .158, .32],
  ];
  const jacketSegments = 40;
  const jacketVertices: number[] = [], jacketColors: number[] = [], jacketIndices: number[] = [];
  const jacketIndex = (layer: number, row: number, column: number) => (layer * jacketRings.length + row) * (jacketSegments + 1) + column;
  const quad = (indices: number[], a: number, b: number, c: number, d: number) => indices.push(a, b, c, a, c, d);
  for (let layer = 0; layer < 2; layer++) {
    for (const [y, rx, rz, gap] of jacketRings) for (let col = 0; col <= jacketSegments; col++) {
      const angle = gap + (2 * Math.PI - 2 * gap) * col / jacketSegments;
      const nearOpening = Math.exp(-Math.min(col, jacketSegments - col) * .9);
      const hem = THREE.MathUtils.clamp((.16 - y) / .2, 0, 1);
      const fold = .006 * Math.cos(angle * 5 + y * 6) * (.3 + hem * .7);
      const turn = nearOpening * THREE.MathUtils.smoothstep(y, .22, .43);
      const inset = layer * .012;
      jacketVertices.push(Math.sin(angle) * (rx + fold - inset),
        y + hem * (.011 * Math.cos(angle * 3) + .008 * Math.sin(angle)),
        Math.cos(angle) * (rz + fold + turn * .024 - inset));
      const value = layer ? .66 : .88 + turn * .10 + y * .20 + fold * 2;
      jacketColors.push(value, value * (layer ? .91 : .98), value * (layer ? .81 : .94));
    }
  }
  for (let r = 0; r < jacketRings.length - 1; r++) for (let i = 0; i < jacketSegments; i++) {
    const a = jacketIndex(0, r, i), b = jacketIndex(0, r + 1, i);
    const c = jacketIndex(1, r, i), d = jacketIndex(1, r + 1, i);
    quad(jacketIndices, a, b, b + 1, a + 1);
    quad(jacketIndices, c + 1, d + 1, d, c);
    if (i === 0) quad(jacketIndices, a, c, d, b);
    if (i === jacketSegments - 1) quad(jacketIndices, a + 1, b + 1, d + 1, c + 1);
    if (r === 0) quad(jacketIndices, a, a + 1, c + 1, c);
    if (r === jacketRings.length - 2) quad(jacketIndices, b, d, d + 1, b + 1);
  }
  const jacket = own(new THREE.BufferGeometry());
  jacket.setAttribute("position", new THREE.Float32BufferAttribute(jacketVertices, 3));
  jacket.setAttribute("color", new THREE.Float32BufferAttribute(jacketColors, 3));
  jacket.setIndex(jacketIndices); jacket.computeVertexNormals();
  mesh(jacket, cream, chest).name = "lined-field-jacket";
  curve(chest, [[0, .024, .122], [.001, .18, .125], [0, .365, .112]], .003, creamLight);
  for (const [y, z] of [[.075, .121], [.17, .123], [.26, .122], [.345, .112]])
    ellipsoid(chest, creamFold, [0, y, z], [.0052, .0052, .0035], true);
  mesh(profile([[.435, .060, .054], [.53, .058, .051]]), skin, chest);

  const sleeveGeometry = profile([[.008, .075, .075], [-.05, .083, .082], [-.16, .072, .073], [-.235, .064, .064]]);
  const rolledSleeveGeometry = profile([[-.207, .069, .071], [-.25, .069, .071]]);
  const forearmGeometry = profile([[.015, .046, .045], [-.05, .047, .043], [-.15, .036, .034], [-.215, .031, .031]]);
  const arms = [-1, 1].map((side) => {
    const shoulder = pivot(chest, [side * .224, .386, 0]);
    mesh(sleeveGeometry, cream, shoulder);
    mesh(rolledSleeveGeometry, creamLight, shoulder);
    curve(shoulder, [[-.047, -.225, .043], [0, -.228, .071], [.047, -.225, .043]], .002, creamFold, 10);
    curve(shoulder, [[side * .067, -.07, .013], [side * .069, -.13, .029], [side * .058, -.193, .037]], .0023, creamFold);
    const elbow = pivot(shoulder, [0, -.237, 0]);
    mesh(forearmGeometry, skin, elbow);
    ellipsoid(elbow, skin, [0, -.232, .005], [.034, .050, .024]);
    ellipsoid(elbow, skinWarm, [-side * .025, -.222, .023], [.014, .026, .016], true);
    // Thumb, palm and a single delicate finger crease remain natural at a small scale.
    curve(elbow, [[-.017, -.254, .023], [0, -.257, .027], [.016, -.255, .022]], .0017, skinWarm, 6);
    return { shoulder, elbow };
  });

  const head = pivot(chest, [0, .665, 0]);
  const face = mesh(profile([
    [.165, .035, .032, -.013], [.144, .090, .084, -.010], [.098, .133, .125, -.006],
    [.045, .147, .131], [-.008, .145, .131, .002], [-.055, .132, .116, .010],
    [-.100, .105, .094, .017], [-.137, .070, .061, .026], [-.158, .025, .026, .032],
  ], 32), skin, head);
  face.name = "volumetric-face";
  ellipsoid(head, skin, [0, -.002, .128], [.019, .024, .027], true);
  ellipsoid(head, skinWarm, [0, -.014, .145], [.012, .009, .012], true);
  for (const side of [-1, 1]) {
    ellipsoid(head, skin, [side * .142, -.009, -.008], [.026, .043, .025], true);
    ellipsoid(head, skinWarm, [side * .156, -.01, .004], [.011, .026, .015], true);
    const blush = ellipsoid(head, cheek, [side * .083, -.036, .104], [.022, .014, .006], true);
    blush.rotation.y = side * .53;
  }
  const eyes: THREE.Group[] = [];
  for (const side of [-1, 1]) {
    const eye = pivot(head, [side * .052, .027, .121]);
    eye.rotation.y = side * .34;
    ellipsoid(eye, eyeWhite, [0, 0, 0], [.021, .016, .007], true);
    ellipsoid(eye, ink, [0, .0005, .005], [.010, .014, .004], true);
    ellipsoid(eye, eyeWhite, [-.002, .006, .008], [.002, .0025, .0012], true);
    eyes.push(eye);
    curve(head, [[side * .075, .056, .107], [side * .055, .061, .120], [side * .036, .058, .123]], .003, hairShadow, 7);
  }
  curve(head, [[-.023, -.065, .120], [0, -.070, .125], [.023, -.065, .120]], .0025, skinWarm, 9);

  // The cap's hairline rises at the forehead and drops at the nape.
  const hairVertices: number[] = [0, .20, 0];
  const hairIndices: number[] = [];
  const hairSides = 28;
  const hairRows = 12;
  for (let row = 1; row <= hairRows; row++) {
    for (let i = 0; i < hairSides; i++) {
      const phi = i / hairSides * Math.PI * 2;
      const front = (Math.sin(phi) + 1) / 2;
      const theta = row / hairRows * THREE.MathUtils.lerp(2.03, 1.22, Math.pow(front, 1.45));
      const uneven = 1 + .023 * Math.sin(phi * 5 + row * .71);
      hairVertices.push(Math.cos(phi) * Math.sin(theta) * .155 * uneven, .019 + Math.cos(theta) * .181, Math.sin(phi) * Math.sin(theta) * .144 * uneven);
    }
  }
  const napeCenter = hairVertices.length / 3;
  hairVertices.push(0, .035, -.012);
  for (let i = 0; i < hairSides; i++) {
    const next = (i + 1) % hairSides;
    hairIndices.push(0, 1 + next, 1 + i);
    const end = 1 + (hairRows - 1) * hairSides;
    hairIndices.push(napeCenter, end + i, end + next);
  }
  for (let row = 0; row < hairRows - 1; row++) {
    for (let i = 0; i < hairSides; i++) {
      const a = 1 + row * hairSides + i, next = 1 + row * hairSides + (i + 1) % hairSides;
      hairIndices.push(a, next, a + hairSides, next, next + hairSides, a + hairSides);
    }
  }
  const capGeometry = own(new THREE.BufferGeometry());
  capGeometry.setAttribute("position", new THREE.Float32BufferAttribute(hairVertices, 3));
  capGeometry.setIndex(hairIndices);
  capGeometry.computeVertexNormals();
  mesh(capGeometry, hair, head);
  // Swept, tapered locks keep an organic silhouette from every camera angle.
  const hairLock = (points: [number, number, number][], radius: number, material: THREE.Material) => {
    const path = new THREE.CatmullRomCurve3(points.map((point) => new THREE.Vector3(...point)));
    const frames = path.computeFrenetFrames(7, false);
    const vertices: number[] = [];
    const indices: number[] = [];
    for (let r = 0; r <= 7; r++) {
      const p = path.getPointAt(r / 7);
      const taper = radius * (.98 - .95 * Math.pow(r / 7, 1.5));
      for (let i = 0; i < 8; i++) {
        const angle = i / 8 * Math.PI * 2;
        const vertex = p.clone().addScaledVector(frames.normals[r], Math.cos(angle) * taper).addScaledVector(frames.binormals[r], Math.sin(angle) * taper * .62);
        vertices.push(vertex.x, vertex.y, vertex.z);
      }
    }
    for (let r = 0; r < 7; r++) for (let i = 0; i < 8; i++) {
      const a = r * 8 + i, next = r * 8 + (i + 1) % 8;
      indices.push(a, next, a + 8, next, next + 8, a + 8);
    }
    const ends = vertices.length / 3;
    vertices.push(...points[0], ...points[points.length - 1]);
    for (let i = 0; i < 8; i++) {
      const next = (i + 1) % 8;
      indices.push(ends, next, i, ends + 1, 56 + i, 56 + next);
    }
    const geometry = own(new THREE.BufferGeometry());
    geometry.setAttribute("position", new THREE.Float32BufferAttribute(vertices, 3));
    geometry.setIndex(indices);
    geometry.computeVertexNormals();
    return mesh(geometry, material, head);
  };
  for (let i = 0; i < 7; i++) {
    const x = (i - 3) * .036;
    const bias = Math.sin(i * 2.4) * .015;
    hairLock([[x * .72, .149, .064], [x, .107, .127], [x + .014, .048 + bias, .137 - Math.abs(x) * .26]], .026, i % 3 === 0 ? hairLight : hair);
  }
  for (let i = 0; i < 13; i++) {
    const phi = i / 13 * Math.PI * 2;
    if (Math.sin(phi) > .6) continue;
    const x = Math.cos(phi);
    const z = Math.sin(phi);
    hairLock([[x * .105, .127, z * .106], [x * .153, .058, z * .146], [x * .148 + .011, -.045 + Math.max(0, z) * .055, z * .143]], .033, i % 4 === 0 ? hairLight : hair);
  }
  hairLock([[-.02, .169, .002], [.018, .204, .025], [.077, .193, .009]], .023, hairLight);
  hairLock([[.03, .151, -.065], [.083, .184, -.075], [.127, .153, -.109]], .025, hair);

  // The post runner's sailcloth cape has a scalloped hem and a warm lining.
  const cape = pivot(chest,[0,.455,-.007]);
  const capeRings: Profile = [[.035,.10,.095],[-.038,.233,.153],[-.14,.304,.189],[-.27,.31,.207],[-.37,.297,.215]];
  const capeGeo=profile(capeRings,40);
  const cp=capeGeo.getAttribute("position");
  for(let i=0;i<cp.count;i++){
    const x=cp.getX(i),y=cp.getY(i),z=cp.getZ(i),a=Math.atan2(z,x);
    const hem=THREE.MathUtils.smoothstep(-y,.04,.37);
    const fold=1+.061*Math.cos(a*8)*hem;
    cp.setXYZ(i,x*fold,y+hem*(.033*Math.cos(a*8)+.068*Math.sin(a)),z*fold-.055*hem);
  }
  capeGeo.computeVertexNormals();mesh(capeGeo,red,cape);
  // The cream selvedge follows the folded hem around the body.
  const hemPoints: THREE.Vector3[]=[];
  const hemOffset=(capeRings.length-1)*40;
  for(let i=0;i<40;i++) hemPoints.push(new THREE.Vector3().fromBufferAttribute(cp,hemOffset+i));
  const hemPath=new THREE.CatmullRomCurve3(hemPoints,true);
  mesh(own(new THREE.TubeGeometry(hemPath,66,.006,5,true)),stitching,cape);
  // A wide woven hat makes the figure recognisable even against a busy field.
  const straw=cloth("#e2bf76"), rim=cloth("#a67541"), ribbon=cloth("#275e63");
  const hat=pivot(head,[0,.109,-.004]); hat.rotation.z=-.046;
  mesh(profile([[-.020,.180,.165],[-.026,.265,.242],[-.013,.278,.253],[.002,.270,.246],[.035,.158,.146],[.114,.147,.137],[.151,.109,.108],[.157,.055,.059]],48),straw,hat);
  mesh(profile([[.031,.160,.149],[.058,.155,.145]],48),ribbon,hat);
  const edgeLoop=mesh(own(new THREE.TorusGeometry(.268,.005,5,56)),rim,hat,[0,-.015,0]);
  edgeLoop.rotation.x=Math.PI/2;edgeLoop.scale.y=.93;
  for(let i=0;i<3;i++){
    const loop=mesh(own(new THREE.TorusGeometry(.188+i*.022,.0022,4,48)),rim,hat,[0,.013-i*.009,0]);
    loop.rotation.x=Math.PI/2;loop.scale.y=.92;
  }

  const scarf = pivot(chest, [0, .478, 0]);
  const neckWrap = mesh(own(new THREE.TorusGeometry(.088, .033, 8, 28)), red, scarf, [0, .005, 0]);
  neckWrap.rotation.x = Math.PI / 2;
  neckWrap.scale.set(1.06, .88, 1);
  ellipsoid(scarf, redLight, [.077, -.006, -.059], [.044, .036, .039]);
  // Closed strips have fabric thickness, so their edges also read as cloth when orbiting.
  const makeTail = (length: number, width: number, start: THREE.Vector3, phase: number, material: THREE.Material) => {
    const segments = 18;
    const columns = 9;
    const ringSize = columns * 2;
    const geometry = own(new THREE.BufferGeometry());
    const positions = new Float32Array((segments + 1) * ringSize * 3);
    const colors = new Float32Array(positions.length);
    const indices: number[] = [];
    for (let r = 0; r <= segments; r++) for (let layer = 0; layer < 2; layer++) for (let c = 0; c < columns; c++) {
      const across = c / (columns - 1);
      const shade = .91 + Math.sin(across * Math.PI) * .075 + (c === 0 || c === columns - 1 ? .065 : 0);
      const at = (r * ringSize + layer * columns + c) * 3;
      colors[at] = shade;
      colors[at + 1] = shade * .98;
      colors[at + 2] = shade * .96;
    }
    for (let r = 0; r < segments; r++) {
      for (let layer = 0; layer < 2; layer++) for (let c = 0; c < columns - 1; c++) {
        const a = r * ringSize + layer * columns + c;
        const b = a + ringSize;
        if (layer === 0) indices.push(a, a + 1, b, a + 1, b + 1, b);
        else indices.push(a, b, a + 1, a + 1, b, b + 1);
      }
      for (const c of [0, columns - 1]) {
        const a = r * ringSize + c;
        const b = a + columns;
        if (c === 0) indices.push(a, a + ringSize, b, b, a + ringSize, b + ringSize);
        else indices.push(a, b, a + ringSize, b, b + ringSize, a + ringSize);
      }
    }
    for (const r of [0, segments]) for (let c = 0; c < columns - 1; c++) {
      const a = r * ringSize + c;
      const b = a + columns;
      if (r === 0) indices.push(a, b, a + 1, a + 1, b, b + 1);
      else indices.push(a, a + 1, b, a + 1, b + 1, b);
    }
    geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3).setUsage(THREE.DynamicDrawUsage));
    geometry.setAttribute("color", new THREE.BufferAttribute(colors, 3));
    geometry.setIndex(indices);
    mesh(geometry, material, scarf);
    return { geometry, positions, segments, columns, ringSize, length, width, start, phase };
  };
  const tails = [
    makeTail(.33, .092, new THREE.Vector3(.084, -.004, -.070), 0, red),
    makeTail(.23, .067, new THREE.Vector3(.091, -.019, -.060), 1.3, redLight),
  ];

  // Closed webbing follows the shoulder, outer coat and both bag attachments.
  const strapPath = new THREE.CatmullRomCurve3([
    [.158, .430, .060], [.093, .297, .144], [-.018, .161, .154], [-.150, .056, .114],
    [-.209, .028, .020], [-.194, .038, -.093], [-.190, .046, -.158],
    [-.016, .050, -.169], [.027, .192, -.156], [.095, .319, -.138],
    [.148, .416, -.085], [.158, .449, -.008],
  ].map(([x,y,z]) => new THREE.Vector3(x,y,z)), true);
  const strapVertices: number[] = [], strapIndices: number[] = [];
  const strapRings = 64, strapSides = 8;
  for (let r = 0; r < strapRings; r++) {
    const point = strapPath.getPointAt(r / strapRings), direction = strapPath.getTangentAt(r / strapRings);
    const outward = new THREE.Vector3(point.x, 0, point.z * 1.5).normalize();
    outward.lerp(new THREE.Vector3(0, 1, 0), THREE.MathUtils.smoothstep(point.y, .367, .443));
    const across = outward.clone().cross(direction).normalize();
    outward.crossVectors(direction, across).normalize();
    for (let s = 0; s < strapSides; s++) {
      const a = s * Math.PI * 2 / strapSides;
      const vertex = point.clone().addScaledVector(across, Math.cos(a) * .019).addScaledVector(outward, Math.sin(a) * .004);
      strapVertices.push(vertex.x, vertex.y, vertex.z);
      const i = r * strapSides, next = ((r + 1) % strapRings) * strapSides, side = (s + 1) % strapSides;
      quad(strapIndices, i + s, i + side, next + side, next + s);
    }
  }
  const webbing = own(new THREE.BufferGeometry());
  webbing.setAttribute("position", new THREE.Float32BufferAttribute(strapVertices, 3));
  webbing.setIndex(strapIndices); webbing.computeVertexNormals();
  mesh(webbing, strap, chest).name = "satchel-webbing";
  const bag = pivot(chest, [-.099, -.037, -.162]);
  bag.rotation.set(-.05, Math.PI + .12, -.09);
  bag.scale.set(.90, .86, 1.08);
  mesh(box(.232, .262, .105, .032), canvas, bag);
  mesh(box(.226, .124, .021, .021), canvasLight, bag, [0, .069, .058]);
  mesh(box(.033, .155, .011, .006), strap, bag, [.031, -.025, .069]);
  const clasp = mesh(own(new THREE.TorusGeometry(.017, .0035, 6, 12)), brass, bag, [.031, -.024, .077]);
  clasp.scale.y = 1.22;
  curve(bag, [[-.094, .103, .071], [-.095, .022, .075], [-.080, .007, .075], [.077, .007, .075], [.095, .023, .073], [.094, .102, .071]], .0019, stitching, 20);
  curve(bag, [[-.105, .025, .047], [-.111, -.092, .048], [-.087, -.114, .049], [.087, -.114, .049], [.111, -.092, .048], [.105, .025, .047]], .0021, leatherLight, 20);
  mesh(box(.023, .052, .010, .005), leatherLight, bag, [-.082, .091, .074]);
  ellipsoid(bag, brass, [-.082, .088, .082], [.004, .004, .002], true);
  mesh(box(.025, .120, .017, .005), strap, bag, [.127, -.012, .009]);
  ellipsoid(bag, canvasLight, [-.082, -.084, .031], [.030, .018, .030], true);

  let phase = 0;
  let gait = 0;
  let running = 0;
  let airborne = 0;
  let swimming = 0;
  let disposed = false;
  const damp = (current: number, target: number, smoothing: number, dt: number) => THREE.MathUtils.lerp(current, target, 1 - Math.exp(-smoothing * dt));
  const tailCenter = new THREE.Vector3();
  const tailWidth = new THREE.Vector3();
  const tailThickness = new THREE.Vector3();
  const tangent = new THREE.Vector3();

  // Batch the static pieces within each joint. Animated joints and cloth remain independent.
  const batchStaticMeshes = (parent: THREE.Object3D) => {
    for (const child of [...parent.children]) if (!(child instanceof THREE.Mesh)) batchStaticMeshes(child);
    if (parent === scarf) return;
    const batches = new Map<THREE.Material, THREE.Mesh[]>();
    for (const child of parent.children) {
      if (!(child instanceof THREE.Mesh) || Array.isArray(child.material)) continue;
      const members = batches.get(child.material) || [];
      members.push(child);
      batches.set(child.material, members);
    }
    for (const [material, members] of batches) {
      if (members.length < 2) continue;
      const pieces = members.map((member) => {
        member.updateMatrix();
        let piece = member.geometry.clone().applyMatrix4(member.matrix);
        if (piece.index) {
          const expanded = piece.toNonIndexed();
          piece.dispose();
          piece = expanded;
        }
        // Keep the soft painted colours while unifying lathe, tube and box sources.
        for (const attribute of Object.keys(piece.attributes)) {
          if (attribute !== "position" && attribute !== "normal" && attribute !== "color") piece.deleteAttribute(attribute);
        }
        piece.clearGroups();
        return piece;
      });
      const combined = mergeGeometries(pieces, false);
      for (const piece of pieces) piece.dispose();
      if (!combined) continue;
      for (const member of members) parent.remove(member);
      mesh(own(combined), material, parent);
    }
  };
  batchStaticMeshes(group);

  // The planted boot constrains the root pose. The support function is the
  // underside of the rounded outsole in its current orientation.
  function outsoleBottom(ankle: THREE.Object3D) {
    ankle.updateWorldMatrix(true, false);
    const e = ankle.matrixWorld.elements;
    const centerY = e[13] - .106 * e[5] + .064 * e[9];
    return centerY - .0645 * Math.abs(e[1]) - .0015 * Math.abs(e[5]) - .127 * Math.abs(e[9]) - .018;
  }
  function roomToSwim(state: TravelerState) {
    let reach = THREE.MathUtils.smoothstep(state.waterDepth ?? 2, .94, 1.8);
    for (const solid of state.solids ?? []) {
      if (reach === 0) break;
      if ((solid.minY ?? -Infinity) > group.position.y + .67 || (solid.maxY ?? Infinity) < group.position.y - .6) continue;
      const dx = group.position.x - solid.x, dz = group.position.z - solid.z;
      let distance = Math.hypot(dx, dz) - solid.radius;
      if (distance >= 1.85) continue;
      if (solid.shape === "box") {
        const angle = solid.rotation ?? 0, cos = Math.cos(angle), sin = Math.sin(angle);
        const x = Math.max(0, Math.abs(dx * cos - dz * sin) - (solid.halfX ?? 0));
        const z = Math.max(0, Math.abs(dx * sin + dz * cos) - (solid.halfZ ?? 0));
        distance = Math.hypot(x, z);
      }
      reach = Math.min(reach, THREE.MathUtils.smoothstep(distance, .42, 1.85));
    }
    return reach;
  }
  function update(dt: number, time: number, state: TravelerState) {
    if (disposed) return;
    const delta = Math.min(Math.max(dt, 0), .075);
    const speed = Number.isFinite(state.speed) ? Math.max(0, state.speed) : 0;
    gait = damp(gait, Math.min(speed / 2.1, 1), 10, delta);
    running = damp(running, THREE.MathUtils.smoothstep(speed, 5.5, 8.8), 7, delta);
    swimming = damp(swimming, state.swimming ? 1 : 0, 8, delta);
    airborne = damp(airborne, !state.grounded && !state.swimming ? 1 : 0, 12, delta);
    if (Number.isFinite(state.heading)) {
      const angle = Math.atan2(Math.sin(state.heading - group.rotation.y), Math.cos(state.heading - group.rotation.y));
      group.rotation.y += angle * (1 - Math.exp(-13 * delta));
    }
    phase += delta * (6.7 + Math.min(speed, 10) * .46) * Math.max(gait, .05);
    const step = Math.sin(phase);
    const step2 = Math.sin(phase * 2);
    const landGait = gait * (1 - airborne) * (1 - swimming);
    const swimReach = swimming > .0001 && state.swimming ? roomToSwim(state) : 0;
    const crawl = swimming * swimReach, tread = swimming - crawl;
    // Lower the hip at full extension, with alternating swing/stance feet.
    // Solving to ankle targets avoids both feet lifting as the knees bend.
    motion.position.y = .9 - crawl * .62 - tread * 1.18 - landGait * (.016 + running * .019 + step * step * (.024 + running * .015));
    motion.rotation.x = crawl * 1.34 + tread * .09;
    motion.rotation.z = step * .013 * swimming;
    pelvis.rotation.z = step * .023 * landGait;
    pelvis.rotation.y = step * .035 * landGait;
    chest.rotation.x = .025 + running * .105 * landGait + airborne * .10;
    chest.rotation.z = -step * .018 * landGait;
    chest.rotation.y = -step * .04 * landGait;
    chest.position.y = .93 + Math.sin(time * 1.7) * .0035 * (1 - gait);
    cape.rotation.x = -.035 - running*.12*landGait + Math.sin(time*2)*.023;
    head.rotation.x = -.017 - running * .035 * landGait + Math.sin(time * 1.3) * .016 * (1 - gait);
    head.rotation.y = Math.sin(time * .53) * .045 * (1 - gait);
    for (let i = 0; i < 2; i++) {
      const side = i === 0 ? -1 : 1;
      const swing = step * side;
      const leg = legs[i];
      const lift = Math.max(0, Math.cos(phase) * side);
      const ankleZ = (swing * (.175 + running * .032) - .052 - running * .019) * landGait;
      const ankleDrop = motion.position.y - .004 - .126 - lift * lift * (.089 + .075 * running) * landGait;
      const thigh = .405, shin = .365;
      const kneeFlex = Math.acos(THREE.MathUtils.clamp((ankleDrop * ankleDrop + ankleZ * ankleZ - thigh * thigh - shin * shin) / (2 * thigh * shin), -1, 1));
      const hipAngle = -Math.atan2(ankleZ, ankleDrop) - Math.atan2(shin * Math.sin(kneeFlex), thigh + shin * Math.cos(kneeFlex));
      const jumpHip = i === 0 ? -.42 : .13;
      leg.hip.rotation.x = hipAngle * landGait + airborne * jumpHip + crawl * swing * .25 * gait - tread * (.65 + swing * .04);
      leg.hip.rotation.z = side * (.023 + crawl * .04);
      leg.knee.rotation.x = .035 * (1 - landGait) + kneeFlex * landGait + airborne * (i === 0 ? .76 : .43) + crawl * .17 + tread * 2.63;
      leg.ankle.rotation.x = -(leg.hip.rotation.x + leg.knee.rotation.x) * (1 - crawl) + lift * landGait * .12 + crawl * .19;
      const arm = arms[i];
      arm.shoulder.rotation.x = swing * (.29 + running * .067) * landGait - airborne * .24 + crawl * (-1.7 + swing * .6 * gait) - tread * (.08 + swing * .14);
      arm.shoulder.rotation.z = side * (.071 + airborne * .018 + crawl * .30 + tread * .021);
      arm.elbow.rotation.x = -.10 - running * .28 * landGait - airborne * .42 - crawl * .43 - tread * (.43 + .04 * swing);
      arm.elbow.rotation.z = side * .025;
    }
    if (state.grounded && !state.swimming) {
      const support = Math.min(outsoleBottom(legs[0].ankle), outsoleBottom(legs[1].ankle));
      motion.position.y += group.matrixWorld.elements[13] - support;
    }
    bag.rotation.x = -.05 + step2 * .035 * landGait;
    bag.rotation.z = -.10 - step * .035 * landGait;
    const blinkTime = (time + .7) % 4.7;
    const blink = blinkTime < .13 ? .13 + .87 * Math.abs(blinkTime / .065 - 1) : 1;
    for (const eye of eyes) eye.scale.y = blink;
    // Wind and gait affect real cloth vertices. The strips are closed solids, not billboards.
    for (const tail of tails) {
      for (let r = 0; r <= tail.segments; r++) {
        const t = r / tail.segments;
        const wave = Math.sin(time * (3.5 + running) - t * 6.1 + tail.phase);
        const short = tail.phase !== 0;
        const sideSweep = short ? .117 : .106;
        const fall = short ? .136 : .12;
        tailCenter.set(
          tail.start.x + t * (2 - t) * sideSweep + Math.sin(time * 2.2 - t * 4 + tail.phase) * .008 * t,
          tail.start.y - t * fall + wave * t * (.012 + gait * .012),
          tail.start.z - t * tail.length * .69 - gait * .01 * t,
        );
        tangent.set(2 * (1 - t) * sideSweep, -fall, -tail.length * .69).normalize();
        const twist = wave * .17 * t + .08;
        tailWidth.set(Math.sin(twist), Math.cos(twist), Math.sin(twist) * .18);
        tailWidth.addScaledVector(tangent, -tailWidth.dot(tangent)).normalize();
        tailThickness.crossVectors(tangent, tailWidth).normalize();
        const halfWidth = tail.width * (1 - t * .18) * .5;
        for (let layer = 0; layer < 2; layer++) for (let c = 0; c < tail.columns; c++) {
          const across = c / (tail.columns - 1);
          const w = (across * 2 - 1) * halfWidth;
          // A shallow S-shaped cross section catches the light like soft woven fabric.
          const fold = Math.sin(across * Math.PI * 2 + t * .7) * .006 * (.3 + t * .7);
          const thickness = (layer === 0 ? -.0018 : .0018) + fold;
          const index = (r * tail.ringSize + layer * tail.columns + c) * 3;
          tail.positions[index] = tailCenter.x + tailWidth.x * w + tailThickness.x * thickness;
          tail.positions[index + 1] = tailCenter.y + tailWidth.y * w + tailThickness.y * thickness;
          tail.positions[index + 2] = tailCenter.z + tailWidth.z * w + tailThickness.z * thickness;
        }
      }
      tail.geometry.attributes.position.needsUpdate = true;
      tail.geometry.computeVertexNormals();
      tail.geometry.computeBoundingSphere();
    }
  }

  // Populate the deformable scarf before the first render and start in a relaxed pose.
  update(1 / 60, 0, { speed: 0, grounded: true, swimming: false, heading: 0 });
  const restBounds = new THREE.Box3().setFromObject(group, true);
  group.userData.height = restBounds.max.y - restBounds.min.y;
  group.userData.forward = "+Z";
  group.userData.kind = "volumetric-traveler";

  return {
    group,
    update,
    dispose() {
      if (disposed) return;
      disposed = true;
      group.removeFromParent();
      group.clear();
      for (const geometry of geometries) geometry.dispose();
      for (const material of materials) material.dispose();
      geometries.clear();
      materials.clear();
    },
  };
}
