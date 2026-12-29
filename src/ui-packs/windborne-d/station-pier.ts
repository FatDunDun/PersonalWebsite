import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

/** An open waiting shelter on the existing deck. Coordinates are in metres. */
export function createPierShelter(highlandName: string, availablePanels: string[]) {
  const root = new THREE.Group();
  root.name = 'pier-waiting-shelter';
  root.position.set(49, .93, 48);
  const decoration = new THREE.Group();
  decoration.userData.stationCollision = false;
  root.add(decoration);
  const batches = new Map<THREE.Material, THREE.BufferGeometry[]>();
  const matrix = new THREE.Matrix4();
  const quaternion = new THREE.Quaternion();
  const up = new THREE.Vector3(0, 1, 0);
  const colliderMaterial = new THREE.MeshBasicMaterial({ visible: false });
  const random = (value: number) => {
    const seed = Math.sin(value * 127.1 + 19.7) * 43758.5453;
    return seed - Math.floor(seed);
  };

  function texture(width: number, height: number, paint: (ctx: CanvasRenderingContext2D) => void) {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext('2d');
    if (!context) throw new Error('The pier signs require a canvas context');
    paint(context);
    const map = new THREE.CanvasTexture(canvas);
    map.colorSpace = THREE.SRGBColorSpace;
    map.anisotropy = 4;
    return map;
  }

  const cedarGrain = texture(256, 512, ctx => {
    ctx.fillStyle = '#a49b86';
    ctx.fillRect(0, 0, 256, 512);
    for (let i = 0; i < 320; i++) {
      const x = random(i) * 256;
      ctx.strokeStyle = `rgba(65, 54, 42, ${.025 + random(i + 300) * .1})`;
      ctx.lineWidth = .4 + random(i + 600) * 1.2;
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.bezierCurveTo(x + 4, 165, x - 5, 340, x + 1, 512);
      ctx.stroke();
    }
    for (let i = 0; i < 5; i++) {
      const x = 24 + random(i + 1000) * 208;
      const y = random(i + 1200) * 512;
      ctx.strokeStyle = '#625b4638';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.ellipse(x, y, 4, 15, .06, 0, Math.PI * 2);
      ctx.stroke();
    }
  });
  cedarGrain.wrapS = cedarGrain.wrapT = THREE.RepeatWrapping;
  const zincPatina = texture(256, 256, ctx => {
    ctx.fillStyle = '#72888a';
    ctx.fillRect(0, 0, 256, 256);
    for (let i = 0; i < 2400; i++) {
      ctx.fillStyle = `rgba(197, 204, 188, ${random(i + 1900) * .13})`;
      ctx.fillRect(random(i + 1700) * 256, random(i + 1800) * 256, 1 + random(i + 2000) * 5, 1);
    }
    ctx.strokeStyle = '#445b5b33';
    ctx.lineWidth = .8;
    for (let i = 0; i < 35; i++) {
      const x = random(i + 2500) * 256;
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x + random(i + 2800) * 2, 256);
      ctx.stroke();
    }
  });
  zincPatina.wrapS = zincPatina.wrapT = THREE.RepeatWrapping;
  const cedar = new THREE.MeshStandardMaterial({ color: '#9b876f', map: cedarGrain, roughness: .93 });
  const endGrain = new THREE.MeshStandardMaterial({ color: '#82745e', roughness: .94 });
  const paint = new THREE.MeshStandardMaterial({ color: '#526f69', map: cedarGrain, roughness: .84 });
  const zinc = new THREE.MeshStandardMaterial({ color: '#839b9d', map: zincPatina, roughness: .64, metalness: .42, side: THREE.DoubleSide });
  const roofEdge = new THREE.MeshStandardMaterial({ color: '#607a7a', roughness: .57, metalness: .5 });
  const iron = new THREE.MeshStandardMaterial({ color: '#414b49', roughness: .65, metalness: .62 });
  const brass = new THREE.MeshStandardMaterial({ color: '#998569', roughness: .52, metalness: .7 });
  const paper = new THREE.MeshStandardMaterial({ color: '#ede3cb', roughness: .96 });
  const lampEnamel = new THREE.MeshStandardMaterial({ color: '#68867a', roughness: .37, metalness: .28, side: THREE.DoubleSide });
  const lampGlass = new THREE.MeshStandardMaterial({ color: '#fff2d1', emissive: '#ffcb82', emissiveIntensity: 1.8, roughness: .4 });

  function add(geometry: THREE.BufferGeometry, material: THREE.Material, position: THREE.Vector3, rotation = new THREE.Quaternion()) {
    matrix.compose(position, rotation, new THREE.Vector3(1, 1, 1));
    geometry.applyMatrix4(matrix);
    const batch = batches.get(material) ?? [];
    batch.push(geometry);
    batches.set(material, batch);
  }

  function box(x: number, y: number, z: number, width: number, height: number, depth: number, material: THREE.Material, solid = false) {
    const geometry = new THREE.BoxGeometry(width, height, depth);
    add(geometry, material, new THREE.Vector3(x, y, z));
    if (solid) {
      const collider = new THREE.Mesh(new THREE.BoxGeometry(width, height, depth), colliderMaterial);
      collider.name = 'shelter-collision';
      collider.position.set(x, y, z);
      root.add(collider);
    }
  }

  function beam(start: THREE.Vector3, end: THREE.Vector3, width: number, depth: number, material: THREE.Material) {
    const direction = end.clone().sub(start);
    const center = start.clone().add(end).multiplyScalar(.5);
    quaternion.setFromUnitVectors(up, direction.clone().normalize());
    add(new THREE.BoxGeometry(width, direction.length(), depth), material, center, quaternion);
  }

  function bolt(x: number, y: number, z: number, axis: 'x' | 'z') {
    const rotation = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(axis === 'x' ? 0 : 1, 0, axis === 'x' ? 1 : 0), Math.PI / 2);
    add(new THREE.CylinderGeometry(.035, .035, .018, 6), brass, new THREE.Vector3(x, y, z), rotation);
  }

  // The corner posts leave the existing path, content marker and bench clear.
  for (const x of [-3.2, 3.2]) {
    for (const z of [-2.3, 2.3]) {
      box(x, 1.64, z, .22, 3.28, .22, cedar, true);
      box(x, .14, z, .255, .28, .255, iron);
      box(x, .025, z, .43, .05, .43, iron);
      box(x, 2.97, z, .26, .36, .26, paint);
      for (const side of [-1, 1]) {
        bolt(x + side * .142, .16, z, 'x');
        bolt(x, 2.96, z + side * .145, 'z');
      }
      beam(new THREE.Vector3(x, 2.48, z), new THREE.Vector3(x - Math.sign(x) * .68, 3.12, z), .13, .16, cedar);
      beam(new THREE.Vector3(x, 2.48, z), new THREE.Vector3(x, 3.12, z - Math.sign(z) * .66), .14, .15, cedar);
    }
  }
  for (const z of [-2.3, 2.3]) {
    box(0, 3.18, z, 7.05, .24, .22, cedar, true);
    box(0, 3.32, z, 7.18, .055, .29, endGrain);
  }
  for (const x of [-3.2, 3.2]) box(x, 3.22, 0, .23, .22, 5.15, cedar, true);

  const roofY = (x: number) => {
    const t = Math.abs(x) / 3.78;
    return 4.28 - 1.02 * t - .12 * Math.sin(t * Math.PI) + .13 * t ** 5;
  };
  const roofSegments = 30;
  const roofGeometry = new THREE.PlaneGeometry(7.56, 6.1, roofSegments, 1);
  const roofPositions = roofGeometry.getAttribute('position');
  for (let index = 0; index < roofPositions.count; index++) {
    const x = roofPositions.getX(index);
    const z = roofPositions.getY(index);
    roofPositions.setXYZ(index, x, roofY(x), z);
  }
  roofGeometry.computeVertexNormals();
  add(roofGeometry, zinc, new THREE.Vector3());

  // The ridge and shallow curved seams give the zinc roof a clear silhouette.
  for (let seam = 0; seam <= 12; seam++) {
    const z = -3.03 + seam * .505;
    const points = Array.from({ length: 31 }, (_, index) => {
      const x = -3.78 + index * 7.56 / 30;
      return new THREE.Vector3(x, roofY(x) + .016, z);
    });
    add(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(points), 40, .019, 4, false), roofEdge, new THREE.Vector3());
  }
  box(0, 4.31, 0, .16, .065, 6.2, roofEdge);
  for (const x of [-3.78, 3.78]) box(x, roofY(x) - .035, 0, .09, .13, 6.15, roofEdge);
  for (const z of [-3.04, 3.04]) {
    const points = Array.from({ length: 31 }, (_, index) => {
      const x = -3.78 + index * 7.56 / 30;
      return new THREE.Vector3(x, roofY(x) - .06, z);
    });
    add(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(points), 30, .065, 4, false), cedar, new THREE.Vector3());
  }
  for (const x of [-2.6, -1.35, 0, 1.35, 2.6]) box(x, roofY(x) - .12, 0, .115, .16, 5.9, cedar);
  for (const z of [-2.3, 0, 2.3]) {
    for (const side of [-1, 1]) {
      beam(new THREE.Vector3(0, 4.02, z), new THREE.Vector3(side * 3.55, roofY(3.55) - .25, z), .14, .15, cedar);
    }
  }

  // Short sloping slabs follow the visible roof without indexing decorative seams.
  for (let index = 0; index < 16; index++) {
    const x0 = -3.78 + index * 7.56 / 16;
    const x1 = -3.78 + (index + 1) * 7.56 / 16;
    const dy = roofY(x1) - roofY(x0);
    const collider = new THREE.Mesh(new THREE.BoxGeometry(Math.hypot(x1 - x0, dy), .1, 6.1), colliderMaterial);
    collider.position.set((x0 + x1) / 2, (roofY(x0) + roofY(x1)) / 2 - .04, 0);
    collider.rotation.z = Math.atan2(dy, x1 - x0);
    root.add(collider);
  }

  const destinationMap = texture(1024, 320, ctx => {
    ctx.fillStyle = '#eee7d5';
    ctx.fillRect(0, 0, 1024, 320);
    ctx.fillStyle = '#315b52';
    ctx.fillRect(0, 223, 1024, 97);
    ctx.strokeStyle = '#315b52';
    ctx.lineWidth = 3;
    ctx.strokeRect(13, 13, 998, 294);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = '600 91px "Songti SC", "Noto Serif CJK SC", serif';
    ctx.fillText(highlandName || '潮间步道', 512, 125, 900);
    ctx.fillStyle = '#f4edd9';
    ctx.font = '34px "PingFang SC", sans-serif';
    ctx.fillText('海岸候车亭', 512, 270);
  });
  const signMaterial = new THREE.MeshStandardMaterial({ map: destinationMap, roughness: .76 });
  for (const x of [-1.31, 1.31]) box(x, 2.92, -2.33, .027, .52, .027, iron);
  box(0, 2.46, -2.33, 3.36, 1.06, .12, paint, true);
  add(new THREE.PlaneGeometry(3.2, 1), signMaterial, new THREE.Vector3(0, 2.46, -2.397), new THREE.Quaternion().setFromAxisAngle(up, Math.PI));
  for (const x of [-1.59, 1.59]) bolt(x, 2.46, -2.41, 'z');

  // A framed notice board sits beside the bench, with a tangible timber back.
  box(-2.01, 1.82, 2.24, 1.63, 1.53, .15, paint, true);
  box(-2.01, 1.82, 2.14, 1.45, 1.34, .06, cedar);
  const noticeMap = texture(768, 720, ctx => {
    ctx.fillStyle = '#c4b390';
    ctx.fillRect(0, 0, 768, 720);
    ctx.fillStyle = '#ede5cf';
    ctx.fillRect(47, 44, 674, 619);
    ctx.fillStyle = '#315d55';
    ctx.fillRect(47, 44, 674, 13);
    ctx.textAlign = 'center';
    ctx.font = '600 74px "Songti SC", serif';
    ctx.fillText(availablePanels.includes('projects') ? '灯下的作品集' : '沿海步道', 384, 182);
    ctx.strokeStyle = '#a9ab95';
    ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(110, 221); ctx.lineTo(658, 221); ctx.stroke();
    ctx.fillStyle = '#52675d';
    ctx.font = '35px "PingFang SC", sans-serif';
    ctx.fillText(availablePanels.includes('projects') ? '走近路牌，翻阅作品' : '沿着木栈道，步行至车站', 384, 310);
    ctx.font = '31px "PingFang SC", sans-serif';
    ctx.fillText('车站方向　↖', 384, 488);
    ctx.fillStyle = '#9f7756';
    ctx.beginPath(); ctx.arc(384, 78, 9, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#b5a98d';
    ctx.fillRect(100, 589, 568, 2);
  });
  const noticeMaterial = new THREE.MeshStandardMaterial({ map: noticeMap, roughness: .96 });
  add(new THREE.PlaneGeometry(1.4, 1.31), noticeMaterial, new THREE.Vector3(-2.01, 1.82, 2.104), new THREE.Quaternion().setFromAxisAngle(up, Math.PI));
  for (const x of [-2.5, -1.52]) box(x, .53, 2.24, .12, 1.06, .12, cedar, true);

  // A shaded enamel pendant illuminates the reading space beneath the roof.
  box(.38, 3.59, .15, .025, 1.16, .025, iron);
  const lampProfile = [new THREE.Vector2(.065, .23), new THREE.Vector2(.085, .2), new THREE.Vector2(.105, .1), new THREE.Vector2(.24, .02), new THREE.Vector2(.37, -.06), new THREE.Vector2(.39, -.1)];
  add(new THREE.LatheGeometry(lampProfile, 24), lampEnamel, new THREE.Vector3(.38, 3, .15));
  add(new THREE.CylinderGeometry(.37, .37, .025, 24), paper, new THREE.Vector3(.38, 2.9, .15));
  add(new THREE.SphereGeometry(.1, 12, 8), lampGlass, new THREE.Vector3(.38, 2.83, .15));
  const light = new THREE.PointLight('#ffcd87', 5, 6, 2);
  light.position.set(.38, 2.77, .15);
  decoration.add(light);

  for (const [material, geometries] of batches) {
    const geometry = mergeGeometries(geometries, false);
    if (!geometry) throw new Error('Unable to combine pier shelter geometry');
    const mesh = new THREE.Mesh(geometry, material);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    decoration.add(mesh);
    geometries.forEach(source => source.dispose());
  }
  return {
    group: root,
    setLampLevel(emissive: number, illumination: number) {
      light.visible = illumination > 0;
      light.intensity = 5 * illumination;
      lampGlass.emissiveIntensity = 1.8 * emissive;
    },
  };
}
