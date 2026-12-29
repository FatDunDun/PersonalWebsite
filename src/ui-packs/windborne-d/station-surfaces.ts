import * as THREE from 'three';
import { hash2, noise2, RAILWAY, terrainHeight } from './terrain.mjs';

/** Leave the extension's footprint to the railway deck. Its concrete and
 * the quay would otherwise have identical depth within the corridor. */
export function createQuayTerrainGeometry(span: number, segments: number) {
  const half = span / 2;
  const samples = Array.from({ length: segments + 1 }, (_, i) => -half + i * span / segments);
  const align = (edges: number[]) => Array.from(new Set([...samples, ...edges.filter(edge => Math.abs(edge) < half)])).sort((a, b) => a - b);
  const xs = align([-RAILWAY.end, -RAILWAY.start, RAILWAY.start, RAILWAY.end]);
  const zs = align([RAILWAY.minZ, RAILWAY.maxZ]);
  const positions: number[] = [], colors: number[] = [], uvs: number[] = [], indices: number[] = [];
  const wetStone = new THREE.Color('#8c999a'), dryStone = new THREE.Color('#b5b5a9'), color = new THREE.Color();
  for (const z of zs) for (const x of xs) {
    const height = terrainHeight(x, z);
    positions.push(x, height, z);
    uvs.push((x + half) / span, (half - z) / span);
    const wear = noise2(x * .34, z * .34);
    color.copy(wetStone).lerp(dryStone, THREE.MathUtils.smoothstep(height, .1, .86) * (.55 + wear * .36));
    color.multiplyScalar(.96 + hash2(x, z) * .05);
    colors.push(color.r, color.g, color.b);
  }
  const columns = xs.length;
  for (let row = 0; row < zs.length - 1; row++) {
    const z = (zs[row] + zs[row + 1]) / 2;
    for (let column = 0; column < columns - 1; column++) {
      const x = Math.abs((xs[column] + xs[column + 1]) / 2);
      if (x > RAILWAY.start && x < RAILWAY.end && z > RAILWAY.minZ && z < RAILWAY.maxZ) continue;
      const a = row * columns + column;
      indices.push(a, a + columns, a + 1, a + columns, a + columns + 1, a + 1);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}

function surface(width: number, height: number) {
  const canvas = document.createElement('canvas');
  canvas.width = width; canvas.height = height;
  return canvas.getContext('2d')!;
}
function tiled(context: CanvasRenderingContext2D) {
  const texture = new THREE.CanvasTexture(context.canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.anisotropy = 8;
  return texture;
}

/** Staggered fired paving with bevels, fine aggregate and darker mortar. */
export function quayPaving(span: number) {
  const size = 512, context = surface(size, size);
  const image = context.createImageData(size, size);
  const rowHeight = 32, width = 64;
  // Vary the cuts within each course, keeping the ends joined across repeats.
  const courses = Array.from({ length: size / rowHeight }, (_, row) => ({
    offset: (row % 2) * width / 2 + Math.round(hash2(row, 9) * 10),
    joints: Array.from({ length: size / width + 1 }, (_, col) =>
      col * width + (col === 0 || col * width === size ? 0 : Math.round((hash2(col, row) - .5) * 21))),
  }));
  for (let y = 0; y < size; y++) {
    const row = Math.floor(y / rowHeight);
    const { offset, joints } = courses[row];
    let col = 0;
    for (let sx = 0; sx < size; sx++) {
      const x = (sx + offset) % size;
      if (sx >= joints[col + 1]) col++;
      const px = sx - joints[col], py = y % rowHeight;
      const edge = Math.min(px, joints[col + 1] - sx, py, rowHeight - py);
      const grain = hash2(x, y);
      const patina = Math.sin(x / size * Math.PI * 6 + Math.cos(y / size * Math.PI * 4)) * 3;
      const brick = hash2(col + 1, row + 7);
      const value = edge < .35 + grain ? 126 + grain * 16 : 157 + brick * 15 + grain * 14 + patina;
      const bevel = edge < 2.8 && edge > 1 ? (px < 3 || py < 3 ? 6 : -5) : 0;
      const i = (y * size + x) * 4;
      image.data[i] = value + brick * 12 + bevel;
      image.data[i + 1] = value - brick * 5 + bevel;
      image.data[i + 2] = value - 5 - brick * 9 + bevel;
      image.data[i + 3] = 255;
    }
  }
  context.putImageData(image, 0, 0);
  const texture = tiled(context); texture.repeat.setScalar(span / 4.4);
  return new THREE.MeshStandardMaterial({ map: texture, bumpMap: texture, bumpScale: .012, roughness: .89, vertexColors: true });
}

/** Grain runs down the plank's long UV axis. Fasteners are recessed at each end. */
export function pierWood() {
  const width = 384, height = 128, context = surface(width, height);
  const image = context.createImageData(width, height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const w = Math.sin(x * .014 + Math.sin(y * .057)) * .9;
      const fibers = noise2(x * .022, (y + w) * .54);
      const tone = 85 + fibers * 50 + 5 * Math.sin(y * .94 + w) + hash2(x, y) * 6;
      // Filter the joint in the wood texture instead of leaving a subpixel
      // crack through which water flickers as the camera moves.
      const bevel = .42 + .58 * THREE.MathUtils.smoothstep(Math.min(y, height - 1 - y), 0, 5);
      const i = (y * width + x) * 4;
      image.data[i] = (tone + 31) * bevel; image.data[i + 1] = (tone + 9) * bevel; image.data[i + 2] = (tone - 9) * bevel; image.data[i + 3] = 255;
    }
  }
  context.putImageData(image, 0, 0);
  for (const x of [20, width - 20]) for (const y of [25, height - 25]) {
    context.fillStyle = '#514c43'; context.beginPath(); context.ellipse(x, y, 1.4, 2.5, 0, 0, Math.PI * 2); context.fill();
  }
  const texture = tiled(context);
  return new THREE.MeshStandardMaterial({ map: texture, bumpMap: texture, bumpScale: .014, roughness: .83, vertexColors: true });
}

export const landmarkNames: Record<string, string> = {
  journal: '车站手记', gallery: '沿途照片', videos: '旅途影像', recommendations: '海边留言', projects: '灯下作品',
};

export function enamelSign(label: string) {
  const context = surface(512, 224);
  context.fillStyle = '#244946'; context.fillRect(0, 0, 512, 224);
  context.strokeStyle = '#d6c492'; context.lineWidth = 3;
  context.beginPath(); context.roundRect(12, 12, 488, 200, 13); context.stroke();
  context.fillStyle = '#f3e7c8'; context.font = '600 66px "Songti SC", "Noto Serif CJK SC", serif';
  context.textAlign = 'center'; context.textBaseline = 'middle'; context.fillText(label, 256, 113, 432);
  for (const x of [25, 487]) for (const y of [25, 199]) {
    context.fillStyle = '#baac86'; context.beginPath(); context.arc(x, y, 3, 0, Math.PI * 2); context.fill();
  }
  const texture = new THREE.CanvasTexture(context.canvas); texture.colorSpace = THREE.SRGBColorSpace; texture.anisotropy = 8;
  return new THREE.MeshStandardMaterial({ map: texture, roughness: .47, metalness: .12 });
}
