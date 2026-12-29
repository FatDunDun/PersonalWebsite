import { LANDMARKS, REGIONS, SEA_LEVEL, PIER_START, PIER_END, PIER_WIDTH, RAILWAY, hash2, shoreDistance } from "./terrain.mjs";
import { landmarkNames } from "./station-surfaces";

type Point = { x: number; z: number };
type Box = { x: number; y: number; w: number; h: number };
type AtlasOptions = {
  harborName: string;
  highlandName: string;
  availablePanels: string[];
  heightAt: (x: number, z: number) => number;
  onSelect: (point: Point) => void;
};

const ink = "#174d50";
const paper = "#fff9e9";
const copper = "#bb542e";
const sans = '"PingFang SC", "Microsoft YaHei", system-ui, sans-serif';
const serif = '"Songti SC", "Noto Serif CJK SC", serif';
const clamp = (value: number, low: number, high: number) => Math.max(low, Math.min(high, value));
const valid = (point: Point) => Number.isFinite(point.x) && Number.isFinite(point.z);
const niceDistance = (value: number) => {
  const power = 10 ** Math.floor(Math.log10(value));
  const ratio = value / power;
  return (ratio >= 5 ? 5 : ratio >= 2 ? 2 : 1) * power;
};

/** A north-up atlas of the same height field used by the 3D ground mesh. */
export function createAtlas(canvas: HTMLCanvasElement, opts: AtlasOptions) {
  const context = canvas.getContext("2d", { alpha: false });
  if (!context) throw new Error("World atlas requires a 2D canvas context");
  const ctx = context;
  const base = document.createElement("canvas");
  const baseContext = base.getContext("2d", { alpha: false });
  if (!baseContext) throw new Error("World atlas requires an offscreen canvas context");
  const baseCtx = baseContext;
  const sites = LANDMARKS.filter(site => opts.availablePanels.includes(site.panel));

  let mapCenter: Point = { x: 9, z: 13 };
  let zoom = 1;
  let position: Point = { ...REGIONS.harbor };
  let heading = Math.PI;
  let selected: Point | undefined;
  let dirty = true;
  let disposed = false;
  let width = 0, height = 0;
  let span = 155;
  const targets: (Box & { point: Point })[] = [];
  const screen = (point: Point) => ({
    x: width * (0.5 + (point.x - mapCenter.x) / span),
    y: height * 0.5 + width * (point.z - mapCenter.z) / span,
  });

  function paintTerrain() {
    const w = Math.min(560, canvas.width);
    const h = Math.max(1, Math.round(w * height / width));
    base.width = w;
    base.height = h;
    const pixels = baseCtx.createImageData(w, h);
    const step = span / w;
    const left = mapCenter.x - span / 2;
    const top = mapCenter.z - step * h / 2;
    // Cache one extra row and column to shade contours with just one height query per sample.
    const elevations = new Float32Array((w + 1) * (h + 1));
    for (let py = 0; py <= h; py++) {
      const z = top + (py + .5) * step;
      for (let px = 0; px <= w; px++) {
        elevations[py * (w + 1) + px] = opts.heightAt(left + (px + .5) * step, z);
      }
    }
    for (let py = 0; py < h; py++) {
      const z = top + (py + .5) * step;
      for (let px = 0; px < w; px++) {
        const x = left + (px + .5) * step;
        const index = py * (w + 1) + px;
        const elevation = elevations[index];
        const east = elevations[index + 1], south = elevations[index + w + 1];
        const offset = (py * w + px) * 4;
        const grain = hash2(px, py) * 4 - 2;
        if (elevation < SEA_LEVEL) {
          const shore = Math.max(shoreDistance(x, z), elevation * 4);
          const shallows = clamp(1 + shore / 12, 0, 1);
          const tint = grain + Math.sin(z * .08 + Math.sin(x * .12)) * 3 + shallows * 12;
          pixels.data[offset] = 111 + tint + 53 * shallows;
          pixels.data[offset + 1] = 178 + tint + 20 * shallows;
          pixels.data[offset + 2] = 181 + tint + 9 * shallows;
        } else {
          const slope = clamp((east + south - 2 * elevation) / step, -1, 1);
          const contour = elevation > 3 && (Math.floor(elevation / 4) !== Math.floor(east / 4) || Math.floor(elevation / 4) !== Math.floor(south / 4));
          const shade = grain + slope * 15 - (contour ? 18 : 0);
          const greens = clamp((elevation - 1) / 15, 0, 1);
          pixels.data[offset] = 236 + shade - greens * 125;
          pixels.data[offset + 1] = 225 + shade - greens * 67;
          pixels.data[offset + 2] = 189 + shade - greens * 62;
        }
        pixels.data[offset + 3] = 255;
      }
    }
    baseCtx.putImageData(pixels, 0, 0);
    dirty = false;
  }

  function paintWater() {
    const interval = niceDistance(span / 3) * width / span;
    const origin = screen({ x: 0, z: 0 });
    ctx.save();
    ctx.strokeStyle = "rgba(22, 87, 91, .18)";
    ctx.lineWidth = .75;
    ctx.setLineDash([2, 5]);
    ctx.beginPath();
    for (let x = origin.x % interval; x < width; x += interval) {
      ctx.moveTo(x, 0);
      ctx.lineTo(x, height);
    }
    for (let y = origin.y % interval; y < height; y += interval) {
      ctx.moveTo(0, y);
      ctx.lineTo(width, y);
    }
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.strokeStyle = "rgba(244, 255, 235, .37)";
    ctx.lineCap = "round";
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    for (let i = 0; i < width * height / 2300; i++) {
      const x = width * hash2(i, 13);
      const y = height * hash2(i, 84);
      const sx = mapCenter.x + (x - width / 2) * span / width;
      const sz = mapCenter.z + (y - height / 2) * span / width;
      if (opts.heightAt(sx, sz) >= SEA_LEVEL) continue;
      const length = 4 + hash2(i, 31) * 9;
      ctx.moveTo(x, y);
      ctx.lineTo(x + length, y);
      if (i % 3 === 0) {
        ctx.moveTo(x - 2, y + 3);
        ctx.lineTo(x + length * .4, y + 3);
      }
    }
    ctx.stroke();
    ctx.restore();
  }

  function paintStation() {
    // Draw in world metres so rail, buildings and boardwalk stay registered at every zoom.
    const origin = screen({ x: 0, z: 0 });
    const scale = width / span;
    ctx.save();
    ctx.translate(origin.x, origin.y);
    ctx.scale(scale, scale);
    const line = (start: Point, end: Point, color: string, size: number) => {
      ctx.strokeStyle = color;
      ctx.lineWidth = size;
      ctx.beginPath();
      ctx.moveTo(start.x, start.z);
      ctx.lineTo(end.x, end.z);
      ctx.stroke();
    };
    ctx.beginPath();
    ctx.roundRect(-25, -25, 50, 50, 5);
    ctx.fillStyle = "#e8dcbc";
    ctx.fill();
    ctx.lineWidth = 1.2;
    ctx.strokeStyle = "#ecf1d9";
    ctx.stroke();
    ctx.lineWidth = .3;
    ctx.strokeStyle = "#739990";
    ctx.stroke();

    const west = { x: -RAILWAY.end, z: RAILWAY.centerZ };
    const east = { x: RAILWAY.end, z: RAILWAY.centerZ };
    line(west, east, "#dfd3b7", RAILWAY.maxZ - RAILWAY.minZ);
    line(west, east, "#516b68", Math.max(1 / scale, 1.9));
    ctx.setLineDash([1.5, 1.5]);
    line(west, east, "#f8efd5", 1.05);
    ctx.setLineDash([]);
    line(PIER_START, PIER_END, "#9f7958", PIER_WIDTH);
    line(PIER_START, PIER_END, "#eed1a4", PIER_WIDTH - .55);
    ctx.fillStyle = "#eed1a4";
    ctx.fillRect(44.5, 44, 9, 8);
    ctx.fillRect(46, 52, 2.2, 3.04);
    if (scale > 1.3) {
      ctx.setLineDash([.12, .64]);
      line(PIER_START, PIER_END, "#b88d68", PIER_WIDTH - .55);
      ctx.setLineDash([]);
      // Simplified plan of the station model's central block, shopfronts and parked train.
      ctx.strokeStyle = "#fff6dc";
      ctx.lineWidth = 2.4;
      ctx.beginPath();
      ctx.roundRect(-15, -10, 33, 29, 2.2);
      ctx.stroke();
      for (const [x, z, w, h, color] of [
        [-10, -2, 4, 6, "#77958b"], [-5, -8, 10, 13, "#a9ad90"], [6, -9.5, 9.5, 7, "#829994"],
        [-8.5, 6, 10, 9, "#69968f"], [5.5, 5, 10, 10, "#cb7856"], [5, -16.7, 12.5, 4.6, "#d9a953"],
      ] as const) {
        ctx.fillStyle = "rgba(95, 87, 67, .23)";
        ctx.fillRect(x + .8, z + .8, w, h);
        ctx.fillStyle = color;
        ctx.fillRect(x, z, w, h);
        ctx.fillStyle = "rgba(255, 249, 226, .28)";
        ctx.fillRect(x, z, w, h * .5);
        ctx.strokeStyle = "rgba(64, 83, 76, .64)";
        ctx.lineWidth = .2;
        ctx.strokeRect(x, z, w, h);
      }
    }
    ctx.restore();
  }

  function paintRegions() {
    const player = screen(position);
    const small = width < 500;
    const size = small ? 12 : 14;
    const occupied: Box[] = [
      { x: 0, y: 0, w: 49, h: 66 },
      { x: width - 138, y: 0, w: 138, h: 54 },
      { x: 0, y: height - 49, w: width * .2 + 22, h: 49 },
      { x: player.x - 15, y: player.y - 15, w: 30, h: 30 },
    ];
    const fits = (box: Box) => box.x >= 6 && box.y >= 5 && box.x + box.w <= width - 6 && box.y + box.h <= height - 5 &&
      !occupied.some(b => b.x < box.x + box.w + 3 && b.x + b.w + 3 > box.x && b.y < box.y + box.h + 3 && b.y + b.h + 3 > box.y);
    targets.length = 0;
    ctx.save();
    ctx.textBaseline = "middle";
    ctx.textAlign = "center";
    ctx.lineJoin = "round";

    const drawLabel = (title: string, point: Point, alignLeft: boolean, region = false) => {
      const { x, y } = screen(point);
      if (x < 0 || x > width || y < 0 || y > height) return;
      const gap = region ? 0 : 19;
      ctx.font = region ? `600 ${size + 4}px ${serif}` : `500 ${size}px ${sans}`;
      const w = Math.min(ctx.measureText(title).width + 14, width * .48);
      const h = size + 12;
      const left = x - gap - w, right = x + gap;
      const centered = clamp(x - w / 2, 6, width - w - 6);
      const choices = region ? [
        [centered, y - h / 2], [centered, y + 14], [left - w * .6, y - h / 2], [centered, y - h - 14],
      ] : [
        [alignLeft ? left : right, y - h / 2], [alignLeft ? right : left, y - h / 2],
        [centered, y - h - gap], [centered, y + gap],
      ];
      for (const [bx, by] of choices) {
        const box = { x: bx, y: by, w, h };
        if (!fits(box)) continue;
        occupied.push(box);
        if (region) {
          ctx.lineWidth = 3;
          ctx.strokeStyle = "rgba(255, 249, 230, .91)";
          ctx.strokeText(title, bx + w / 2, by + h / 2, w - 14);
        } else {
          ctx.fillStyle = "rgba(255, 249, 233, .94)";
          ctx.beginPath();
          ctx.roundRect(bx, by, w, h, 5);
          ctx.fill();
          targets.push({ ...box, point });
        }
        ctx.fillStyle = ink;
        ctx.fillText(title, bx + w / 2, by + h / 2, w - 14);
        return;
      }
    };

    const markers = sites.map(site => ({ site, ...screen(site) }));
    for (const { site, x, y } of markers) {
      if (x < 0 || x > width || y < 0 || y > height) continue;
      occupied.push({ x: x - 8, y: y - 8, w: 16, h: 16 });
      targets.push({ x: x - 12, y: y - 12, w: 24, h: 24, point: site });
      ctx.beginPath();
      ctx.arc(x, y, 5.5, 0, 2 * Math.PI);
      ctx.fillStyle = ink;
      ctx.fill();
      ctx.strokeStyle = paper;
      ctx.lineWidth = 2;
      ctx.stroke();
    }
    for (const { site } of markers) drawLabel(landmarkNames[site.id] ?? site.label, site, site.id === "gallery" || site.id === "journal" && !small);
    drawLabel(opts.harborName, { x: 0, z: -21 }, false, true);
    drawLabel(opts.highlandName, { x: REGIONS.highland.x - 11, z: REGIONS.highland.z + 5 }, false, true);
    drawLabel("海岬灯塔", { x: -108, z: -70 }, false, true);
    ctx.restore();
  }

  function paintCompassAndScale() {
    ctx.save();
    ctx.textAlign = "center";
    ctx.font = `600 12px ${sans}`;
    ctx.fillStyle = ink;
    ctx.fillText("N", 25, 23);
    ctx.beginPath();
    ctx.moveTo(25, 27);
    ctx.lineTo(32, 49);
    ctx.lineTo(25, 44);
    ctx.lineTo(18, 49);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = paper;
    ctx.beginPath();
    ctx.moveTo(25, 30);
    ctx.lineTo(25, 43);
    ctx.lineTo(19.5, 47);
    ctx.fill();
    const distance = niceDistance(span * .17);
    const length = distance / span * width;
    const y = height - 18;
    ctx.strokeStyle = ink;
    ctx.fillStyle = ink;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(16, y - 4);
    ctx.lineTo(16, y);
    ctx.lineTo(16 + length, y);
    ctx.lineTo(16 + length, y - 4);
    ctx.stroke();
    ctx.fillText(distance >= 1000 ? `${distance / 1000} km` : `${distance} m`, 16 + length / 2, y - 8);
    ctx.restore();
  }

  function paint() {
    if (disposed) return;
    if (dirty) paintTerrain();
    ctx.drawImage(base, 0, 0, width, height);
    paintWater();
    paintStation();
    paintRegions();
    if (selected) {
      const point = screen(selected);
      ctx.beginPath();
      ctx.arc(point.x, point.y, 8, 0, Math.PI * 2);
      ctx.strokeStyle = copper;
      ctx.lineWidth = 2;
      ctx.stroke();
    }
    const player = screen(position);
    ctx.save();
    ctx.translate(player.x, player.y);
    ctx.beginPath();
    ctx.arc(0, 0, 13, 0, Math.PI * 2);
    ctx.fillStyle = paper;
    ctx.fill();
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = copper;
    ctx.stroke();
    // heading=0 faces +Z, which is down on this north-up map.
    ctx.rotate(Math.PI - heading);
    ctx.beginPath();
    ctx.moveTo(0, -9);
    ctx.lineTo(7, 7);
    ctx.lineTo(0, 4);
    ctx.lineTo(-7, 7);
    ctx.closePath();
    ctx.fillStyle = copper;
    ctx.fill();
    ctx.restore();
    paintCompassAndScale();
  }

  function draw(nextPosition: Point, nextHeading: number) {
    if (disposed || !valid(nextPosition)) return;
    position = { ...nextPosition };
    if (Number.isFinite(nextHeading)) heading = nextHeading;
    // The dialog is normally hidden when draw() first runs. The observer paints it on opening.
    const w = canvas.clientWidth;
    if (!w) return;
    const h = Math.round(w < 500 ? Math.max(315, w * .94) : w * 420 / 720);
    const density = clamp(window.devicePixelRatio, 1, 2);
    const pixelWidth = Math.round(w * density), pixelHeight = Math.round(h * density);
    if (width !== w || height !== h || canvas.width !== pixelWidth || canvas.height !== pixelHeight) {
      width = w;
      height = h;
      canvas.width = pixelWidth;
      canvas.height = pixelHeight;
      ctx.setTransform(pixelWidth / w, 0, 0, pixelHeight / h, 0, 0);
      dirty = true;
    }
    span = clamp((width < 500 ? 105 : 155) * zoom, 55, 2400);
    const halfHeight = span * height / width / 2;
    if (Math.abs(position.x - mapCenter.x) > span * .45 || Math.abs(position.z - mapCenter.z) > halfHeight * .9) {
      mapCenter = { ...position };
      dirty = true;
    }
    paint();
  }

  function onClick(event: MouseEvent) {
    if (disposed || !width || !height) return;
    const rect = canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const x = (event.clientX - rect.left) * width / rect.width;
    const y = (event.clientY - rect.top) * height / rect.height;
    if (x < 0 || x > width || y < 0 || y > height) return;
    const hit = targets.find(box => x >= box.x && x <= box.x + box.w && y >= box.y && y <= box.y + box.h);
    selected = hit?.point ?? {
      x: mapCenter.x + (x - width / 2) * span / width,
      z: mapCenter.z + (y - height / 2) * span / width,
    };
    paint();
    opts.onSelect({ x: selected.x, z: selected.z });
  }
  const resize = new ResizeObserver(() => draw(position, heading));
  resize.observe(canvas);
  canvas.addEventListener("click", onClick);

  return {
    draw,
    zoom(factor: number) {
      if (disposed || !Number.isFinite(factor) || factor <= 0) return;
      const initialSpan = width < 500 ? 105 : 155;
      zoom = clamp(span * factor, 55, 2400) / initialSpan;
      dirty = true;
      draw(position, heading);
    },
    center(nextPosition: Point) {
      if (disposed || !valid(nextPosition)) return;
      mapCenter = { ...nextPosition };
      dirty = true;
      draw(nextPosition, heading);
    },
    dispose() {
      disposed = true;
      resize.disconnect();
      canvas.removeEventListener("click", onClick);
      base.width = 0;
      base.height = 0;
    },
  };
}
