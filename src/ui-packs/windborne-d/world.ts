import * as THREE from "three";
import { createStation } from "./world-station";
import { createPig } from "./world-pig";
import { cameraArmLimit, createCameraFollow } from "./world-camera.mjs";
import { createAtlas } from "./world-atlas";
import { createMovementState, PIG_SWIM_IMMERSION, movementStep, restoreLanding } from "./world-model.mjs";
import { LANDMARKS, REGIONS, SPAWN, SEA_LEVEL, terrainHeight } from "./terrain.mjs";
import { climateReadout, createCoastClimate, type ClimatePreset } from "./world-climate";
import { MAIN_VIEW_DETAIL_LAYER, createRenderQuality } from "./world-render-quality";

type WorldCopy = { harborName: string; highlandName: string; availablePanels: string[] };
type Point = { x: number; z: number };
const climateLookout = { x: 50.5, z: 51.72 };

export async function startWorld() {
  const root = document.querySelector<HTMLElement>("[data-world]");
  if (!root || root.dataset.initialized) return;
  root.dataset.initialized = "true";
  root.dataset.dimension = "3d";
  const get = <T extends Element = HTMLElement>(selector: string) => root.querySelector<T>(selector)!;
  const all = <T extends Element = HTMLElement>(selector: string) => Array.from(root.querySelectorAll<T>(selector));
  const copy: WorldCopy = JSON.parse(document.getElementById("wb-world-data")!.textContent!);
  const availableLandmarks = LANDMARKS.filter(landmark => copy.availablePanels.includes(landmark.panel));
  const canvas = get<HTMLCanvasElement>("[data-world-canvas]");
  const map = get<HTMLDialogElement>("[data-world-map]");
  const content = get<HTMLDialogElement>("[data-world-content]");
  const climateDialog = get<HTMLDialogElement>("[data-world-climate]");
  const prompt = get<HTMLButtonElement>("[data-world-interact]");
  const promptLabel = get("[data-interact-label]");
  const compassArrow = get("[data-compass-arrow]");
  const toastNode = get("[data-world-toast]");
  const audioButton = get<HTMLButtonElement>("[data-world-audio]");
  const jumpButton = get<HTMLButtonElement>("[data-world-jump]");
  const boostButton = get<HTMLButtonElement>("[data-world-boost]");
  const sprintButton = get<HTMLButtonElement>("[data-world-sprint]");
  const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const mobile = matchMedia("(max-width: 700px), (pointer: coarse)").matches;
  const clamp = THREE.MathUtils.clamp;
  const keyDirections: Record<string, string> = { w: "up", s: "down", a: "left", d: "right", ArrowUp: "up", ArrowDown: "down", ArrowLeft: "left", ArrowRight: "right" };
  const keys = new Set<string>();
  const taps = new Map<string, number>();
  const storageKey = "windborne:station-journey:v2";
  const weather = createCoastClimate(reducedMotion);
  let savedLanding: number | undefined;
  let state = createMovementState(SPAWN.x, SPAWN.z, terrainHeight);
  const arrivalYaw = .68;
  // Face visitors while waiting on the platform. Movement and saved journeys
  // still use the player's own heading, independent of this opening shot.
  const greetingHeading = arrivalYaw + .048;
  state.heading = greetingHeading;
  const cameraFollow = createCameraFollow();
  let yaw = arrivalYaw, pitch = .24, distance = mobile ? 6.8 : 7.8;
  // A fresh departure starts at face height. Keep the saved orbit independent
  // of the one-time framing so resuming a trip never repeats the pullback.
  let greetingTime = 1;
  const greetingDistance = mobile ? 5.15 : 5.55;
  const greetingWeight = () => 1 - THREE.MathUtils.smoothstep(greetingTime, 0, 1);
  const takeOrbit = () => {
    pitch = THREE.MathUtils.lerp(pitch, -.05, greetingWeight());
    distance = THREE.MathUtils.lerp(distance, greetingDistance, greetingWeight());
    greetingTime = 1;
  };
  const resetOrbit = () => {
    greetingTime = 1;
    yaw = state.heading - Math.PI;
    pitch = .24;
  };
  let resume: {x:number;z:number;grounded:boolean;y:number;heading:number;yaw:number;pitch:number;distance:number} | null = null;
  let arrival = true;
  let depart: (resumeJourney?: boolean) => void = () => {};
  let autoTarget: Point | null = null;
  let sprint = false, jumpQueued = false, dragging = false, suspended = false;
  const flightPointers = new Map<"fly" | "boost", number>();
  let lastFocus: HTMLElement | null = null;
  let nearby: typeof LANDMARKS[number] | null = null;
  let toastTimer: ReturnType<typeof setTimeout>, regionTimer: ReturnType<typeof setTimeout>;
  let audioContext: AudioContext | null = null;
  let audioEnabled = false;
  let windVolume: GainNode | null = null, rainVolume: GainNode | null = null;
  let renderer: THREE.WebGLRenderer | null = null;
  let lastRegion = "";
  let atlas: ReturnType<typeof createAtlas> | null = null;
  try {
    const saved = JSON.parse(sessionStorage.getItem(storageKey) || "null");
    if (saved && Number.isFinite(saved.x) && Number.isFinite(saved.z) && Math.max(Math.abs(saved.x), Math.abs(saved.z)) < 1e6) {
      resume = saved;
      get("[data-resume]").hidden = false;
      if (sessionStorage.getItem("windborne:station:playing")==="true") {
        arrival = false;
        state = createMovementState(saved.x, saved.z, terrainHeight);
        if (saved.grounded && Number.isFinite(saved.y)) savedLanding = saved.y;
        state.heading = Number.isFinite(saved.heading) ? saved.heading : Math.PI;
        yaw = Number.isFinite(saved.yaw) ? saved.yaw : arrivalYaw;
        pitch = Number.isFinite(saved.pitch) ? clamp(saved.pitch, -.05, 1.05) : .24;
        distance = Number.isFinite(saved.distance) ? clamp(saved.distance, 3.2, 23) : distance;
      }
    }
  } catch { /* The world also works without browser storage. */ }
  root.dataset.mode = arrival ? "arrival" : "playing";
  const save = () => {
    try {
      if (!arrival) sessionStorage.setItem(storageKey, JSON.stringify({ x: state.x, y: state.y, z: state.z, grounded: state.grounded, heading: state.heading, yaw, pitch, distance }));
    } catch { /* optional */ }
  };
  const modalOpen = () => map.open || content.open || climateDialog.open;
  const clearControls = () => { keys.clear(); taps.clear(); jumpQueued = false; flightPointers.clear(); };
  const stop = () => { clearControls(); autoTarget = null; };
  const toast = (message: string) => {
    clearTimeout(toastTimer); toastNode.textContent = message; toastNode.hidden = false;
    toastTimer = setTimeout(() => { toastNode.hidden = true; }, 3200);
  };
  const openDialog = (dialog: HTMLDialogElement) => {
    stop(); lastFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    if (!dialog.open) dialog.showModal(); prompt.hidden = true;
  };
  const openPanel = (name: string) => {
    const panel = root.querySelector<HTMLElement>(`[data-world-panel="${name}"]`);
    if (!panel) return;
    all("[data-world-panel]").forEach((item) => { item.hidden = item !== panel; });
    const heading = panel.querySelector("h2");
    if (heading) { heading.id = `wb-panel-${name}`; content.setAttribute("aria-labelledby", heading.id); }
    openDialog(content); content.scrollTop = 0;
  };
  const openMap = () => {
    if (!atlas || modalOpen()) return;
    openDialog(map);
    atlas.draw(state, state.heading);
  };
  all<HTMLButtonElement>("[data-open-panel]").forEach((button) => button.addEventListener("click", () => openPanel(button.dataset.openPanel!)));
  all<HTMLButtonElement>("[data-open-map]").forEach((button) => button.addEventListener("click", openMap));
  all<HTMLButtonElement>("[data-open-climate]").forEach((button) => button.addEventListener("click", () => {
    if (root.dataset.ready === "true" && root.dataset.mode !== "fallback" && !modalOpen()) openDialog(climateDialog);
  }));
  all<HTMLButtonElement>("[data-close-dialog]").forEach((button) => button.addEventListener("click", () => button.closest("dialog")!.close()));
  [map, content, climateDialog].forEach((dialog) => {
    dialog.addEventListener("close", () => { clearControls(); lastFocus?.focus({ preventScroll: true }); });
    dialog.addEventListener("click", (event) => {
      if (event.target !== dialog) return;
      const r = dialog.getBoundingClientRect();
      if (event.clientX < r.left || event.clientX > r.right || event.clientY < r.top || event.clientY > r.bottom) dialog.close();
    });
  });
  all<HTMLButtonElement>("[data-map-zoom]").forEach((button) => button.addEventListener("click", () => atlas?.zoom(button.dataset.mapZoom === "in" ? .7 : 1.4)));
  get<HTMLButtonElement>("[data-map-center]").addEventListener("click", () => atlas?.center(state));
  const activate = () => { if (nearby && !modalOpen()) openPanel(nearby.panel); };
  prompt.addEventListener("click", activate);
  get<HTMLButtonElement>("[data-reset-camera]").addEventListener("click", resetOrbit);
  const queueJump = (boost = false) => {
    if (arrival) depart();
    if (boost) autoTarget = null;
    jumpQueued = true;
  };
  for (const [mode, button] of [["fly", jumpButton], ["boost", boostButton]] as const) {
    button.addEventListener("pointerdown", (event) => {
      if (event.button !== 0 || flightPointers.has(mode) || modalOpen()) return;
      event.preventDefault();
      button.setPointerCapture(event.pointerId);
      flightPointers.set(mode, event.pointerId);
      queueJump(mode === "boost");
    });
    const release = (event: PointerEvent) => {
      if (flightPointers.get(mode) === event.pointerId) flightPointers.delete(mode);
    };
    button.addEventListener("pointerup", release);
    button.addEventListener("pointercancel", release);
    button.addEventListener("lostpointercapture", release);
  }
  jumpButton.addEventListener("click", (event) => {
    if (event.detail === 0 && !modalOpen()) queueJump();
  });
  sprintButton.addEventListener("click", () => { sprint = !sprint; sprintButton.setAttribute("aria-pressed", String(sprint)); });
  const setDirection = (key: string, down: boolean) => {
    if (down) { if (arrival) depart(); keys.add(key); taps.set(key, performance.now() + 85); autoTarget = null; }
    else keys.delete(key);
  };
  all<HTMLButtonElement>("[data-move]").forEach((button) => {
    button.addEventListener("pointerdown", (event) => { event.preventDefault(); button.setPointerCapture(event.pointerId); setDirection(button.dataset.move!, true); });
    ["pointerup", "pointercancel", "lostpointercapture"].forEach((name) => button.addEventListener(name, () => setDirection(button.dataset.move!, false)));
  });
  const typing = (target: EventTarget | null) => target instanceof Element && target.closest("input, textarea, select, [contenteditable='true']");
  window.addEventListener("keydown", (event) => {
    if (typing(event.target) || event.ctrlKey || event.metaKey || event.altKey || modalOpen()) return;
    const key = event.key.length === 1 ? event.key.toLowerCase() : event.key;
    if (arrival && event.target instanceof HTMLButtonElement && (key === " " || key === "Enter")) return;
    if (keyDirections[key]) { event.preventDefault(); setDirection(keyDirections[key], true); }
    else if (key === "Shift") keys.add("sprint");
    else if (key === " " || key === "f") {
      if (key === " " && event.target instanceof Element && event.target !== jumpButton && event.target !== boostButton && event.target.closest("button, a")) return;
      event.preventDefault();
      if (!event.repeat) {
        const control = key === "f" ? "boost" : event.target === boostButton ? "boost-space" : "fly";
        keys.add(control);
        queueJump(control !== "fly");
      }
    }
    else if (key === "e" && !event.repeat) { event.preventDefault(); activate(); }
    else if (key === "m" && !event.repeat) { event.preventDefault(); openMap(); }
    else if (key === "c" && !event.repeat) resetOrbit();
    else if (key === "q" || key === "r") {
      const turn = key === "q" ? .15 : -.15;
      yaw += turn;
      cameraFollow.takeControl(performance.now());
    }
  });
  window.addEventListener("keyup", (event) => {
    const key = event.key.length === 1 ? event.key.toLowerCase() : event.key;
    if (keyDirections[key]) keys.delete(keyDirections[key]);
    if (key === "Shift") keys.delete("sprint");
    if (key === " ") { keys.delete("fly"); keys.delete("boost-space"); }
    if (key === "f") keys.delete("boost");
  });
  window.addEventListener("blur", clearControls);
  document.addEventListener("visibilitychange", () => { clearControls(); save(); });

  const setAudio = (enabled: boolean) => {
    audioEnabled = enabled; audioButton.setAttribute("aria-pressed", String(enabled));
    audioButton.setAttribute("aria-label", enabled ? "关闭环境声" : "开启环境声");
    audioButton.querySelector("i")!.className = `ph ph-speaker-${enabled ? "high" : "slash"}`;
  };
  audioButton.addEventListener("click", async () => {
    if (audioEnabled) { await audioContext?.suspend(); setAudio(false); return; }
    try {
      if (!audioContext || audioContext.state === "closed") {
        audioContext = new AudioContext();
        const buffer = audioContext.createBuffer(1, audioContext.sampleRate * 3, audioContext.sampleRate);
        const samples = buffer.getChannelData(0); let last = 0;
        for (let i = 0; i < samples.length; i++) { last = (last + (Math.random() * 2 - 1) * .015) / 1.015; samples[i] = last * 6; }
        const wind = audioContext.createBufferSource(); wind.buffer = buffer; wind.loop = true;
        const filter = audioContext.createBiquadFilter(); filter.type = "lowpass"; filter.frequency.value = 700;
        windVolume = audioContext.createGain(); windVolume.gain.value = .025 + weather.climate.wind * .22;
        wind.connect(filter).connect(windVolume).connect(audioContext.destination); wind.start();
        const rainBuffer = audioContext.createBuffer(1, audioContext.sampleRate * 4, audioContext.sampleRate);
        const rainSamples = rainBuffer.getChannelData(0);
        for (let i = 0; i < rainSamples.length; i++) rainSamples[i] = Math.random() * 2 - 1;
        const rain = audioContext.createBufferSource(); rain.buffer = rainBuffer; rain.loop = true;
        const rainFilter = audioContext.createBiquadFilter(); rainFilter.type = "bandpass"; rainFilter.frequency.value = 1400; rainFilter.Q.value = .45;
        rainVolume = audioContext.createGain(); rainVolume.gain.value = weather.climate.rain * .085;
        rain.connect(rainFilter).connect(rainVolume).connect(audioContext.destination); rain.start();
      }
      await audioContext.resume(); setAudio(true);
    } catch { setAudio(false); toast("当前浏览器暂时无法播放环境声。"); }
  });

  try {
    // A dense drawing buffer already supersamples the display. Keep hardware
    // MSAA on standard-density screens where it makes the biggest difference.
    renderer = new THREE.WebGLRenderer({ canvas, antialias: (window.devicePixelRatio || 1) < 1.65, alpha: false, powerPreference: "high-performance" });
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.0;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFShadowMap;
    const gl = renderer.getContext();
    const maxBuffer = gl.getParameter(gl.MAX_RENDERBUFFER_SIZE) as number;
    const [maxViewportWidth, maxViewportHeight] = gl.getParameter(gl.MAX_VIEWPORT_DIMS) as Int32Array;
    root.dataset.renderer = gl.getParameter(gl.VERSION);
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(mobile ? 58 : 51, 1, .15, 700);
    camera.layers.enable(MAIN_VIEW_DETAIL_LAYER);
    const environment = await createStation(scene, renderer, { mobile, reducedMotion, highlandName: copy.highlandName, availablePanels: copy.availablePanels });
    const traveler = createPig();
    scene.add(traveler.group);
    root.dataset.character = "flying-pig";
    renderer.info.autoReset=false;
    const playerPosition = new THREE.Vector3(state.x, state.y, state.z);
    const placePlayer = (point: Point, heading: number, landing?: number) => {
      greetingTime = 1;
      cameraFollow.reset();
      const ground = (x: number, z: number) => environment.walkSurfaceHeight(x, z, terrainHeight(x, z));
      const standingAt = (x: number, z: number) => {
        const base = createMovementState(x, z, ground);
        const support = (sx: number, sz: number) => environment.walkSurfaceHeight(sx, sz, landing);
        return { ...restoreLanding(base, landing, support, environment.obstacles({ x, z })), heading };
      };
      const placed = environment.placePlayer(standingAt(point.x, point.z), standingAt);
      state = placed ?? { ...createMovementState(SPAWN.x, SPAWN.z, ground), heading: Math.PI };
      playerPosition.set(state.x, state.y, state.z);
      environment.update(0, performance.now() / 1000, playerPosition, weather.climate, state.heading);
    };
    placePlayer(state, state.heading, savedLanding);
    const focus = playerPosition.clone().add(new THREE.Vector3(0, 1.1, 0));
    const desiredCamera = new THREE.Vector3();
    const armDirection = new THREE.Vector3();
    const torso = new THREE.Vector3();
    const up = new THREE.Vector3(0, 1, 0);
    const raisedDirection = new THREE.Vector3();
    let extraPitch = 0;
    let armLength = 0;
    const projected = new THREE.Vector3();
    const raycaster = new THREE.Raycaster();
    const pointer = new THREE.Vector2();
    const destination = new THREE.Mesh(new THREE.RingGeometry(.23, .33, 32), new THREE.MeshBasicMaterial({ color: 0xfff3bc, side: THREE.DoubleSide, transparent: true, opacity: .8, depthWrite: false }));
    destination.rotation.x = -Math.PI / 2; destination.visible = false; scene.add(destination);
    let lastTime = performance.now(), frame = 0, hudTime = 0, stuckTime = 0, frameAverage = 16;
    let firstCamera = true;
    const pointWorld = (x: number, y: number): Point | null => {
      const rect = canvas.getBoundingClientRect();
      pointer.set((x - rect.left) / rect.width * 2 - 1, -(y - rect.top) / rect.height * 2 + 1);
      raycaster.setFromCamera(pointer, camera);
      const ray = raycaster.ray;
      // Intersect the same continuous height function used by streamed meshes.
      let previous = 0;
      for (let t = .5; t < 450; t += Math.max(.4, t * .018)) {
        const p = ray.at(t, new THREE.Vector3());
        if (p.y <= Math.max(SEA_LEVEL, environment.walkSurfaceHeight(p.x, p.z))) {
          let lo = previous, hi = t;
          for (let i = 0; i < 12; i++) {
            const mid = (lo + hi) / 2, q = ray.at(mid, new THREE.Vector3());
            if (q.y > Math.max(SEA_LEVEL, environment.walkSurfaceHeight(q.x, q.z))) lo = mid; else hi = mid;
          }
          const q = ray.at((lo + hi) / 2, new THREE.Vector3()); return { x: q.x, z: q.z };
        }
        previous = t;
      }
      return null;
    };
    const markDestination = (point: Point) => { autoTarget = point; stuckTime = 0; };
    atlas = createAtlas(get<HTMLCanvasElement>("[data-world-atlas]"), {
      ...copy,
      heightAt: environment.atlasHeight,
      onSelect: (point) => { lastFocus = canvas; map.close(); depart(); markDestination(point); },
    });
    let drag: { id: number; x: number; y: number; lastX: number; lastY: number; moved: boolean } | null = null;
    canvas.addEventListener("contextmenu", (event) => event.preventDefault());
    canvas.addEventListener("pointerdown", (event) => {
      if (drag || modalOpen()) return;
      if (arrival) depart();
      canvas.focus({ preventScroll: true }); canvas.setPointerCapture(event.pointerId);
      drag = { id: event.pointerId, x: event.clientX, y: event.clientY, lastX: event.clientX, lastY: event.clientY, moved: false };
      dragging = true;
    });
    canvas.addEventListener("pointermove", (event) => {
      if (!drag || drag.id !== event.pointerId) return;
      if (Math.hypot(event.clientX - drag.x, event.clientY - drag.y) > 5) drag.moved = true;
      if (drag.moved) {
        if (greetingTime < 1) takeOrbit();
        yaw -= (event.clientX - drag.lastX) * .006;
        pitch = clamp(pitch + (event.clientY - drag.lastY) * .004, -.05, 1.05);
      }
      drag.lastX = event.clientX; drag.lastY = event.clientY;
    });
    const finishDrag = (event: PointerEvent) => {
      if (!drag || drag.id !== event.pointerId) return;
      if (drag.moved) cameraFollow.takeControl(performance.now());
      else if (event.type === "pointerup" && event.button === 0) {
        const point = pointWorld(event.clientX, event.clientY);
        if (point) markDestination(point);
      }
      drag = null; dragging = false;
    };
    canvas.addEventListener("pointerup", finishDrag);
    canvas.addEventListener("pointercancel", finishDrag);
    canvas.addEventListener("lostpointercapture", finishDrag);
    canvas.addEventListener("wheel", (event) => {
      event.preventDefault();
      if (greetingTime < 1) takeOrbit();
      distance = clamp(distance * Math.exp(event.deltaY * .001), 3.2, 23);
    }, { passive: false });
    canvas.addEventListener("webglcontextlost", (event) => { event.preventDefault(); suspended = true; clearControls(); toast("风景正在恢复，请稍等片刻。"); });
    canvas.addEventListener("webglcontextrestored", () => { suspended = false; });
    const hud = get("[data-screen-hud]");
    const viewport = window.visualViewport;
    const fitHud = () => {
      if (!viewport) return;
      // During pinch zoom the canvas still spans the layout viewport. Keep
      // screen-space labels and controls within the portion the player sees.
      const bounds = root.getBoundingClientRect();
      const left = Math.max(0, viewport.offsetLeft - bounds.left);
      const top = Math.max(0, viewport.offsetTop - bounds.top);
      const right = Math.max(0, bounds.right - viewport.offsetLeft - viewport.width);
      const bottom = Math.max(0, bounds.bottom - viewport.offsetTop - viewport.height);
      hud.style.inset = `${top}px ${right}px ${bottom}px ${left}px`;
    };
    viewport?.addEventListener("resize", fitHud);
    viewport?.addEventListener("scroll", fitHud);
    const renderQuality = createRenderQuality(mobile);
    const stationView = new THREE.Vector3();
    const stationTarget = new THREE.Vector3();
    let lastWidth = 0, lastHeight = 0, lastDensity = 0, lastRatio = 0;
    const updateDrawingBuffer = () => {
      const ratio = Math.min(renderQuality.ratio(lastWidth, lastHeight, lastDensity),
        Math.min(maxBuffer, maxViewportWidth) / lastWidth, Math.min(maxBuffer, maxViewportHeight) / lastHeight);
      if (ratio === lastRatio && canvas.width === Math.floor(lastWidth * ratio) &&
          canvas.height === Math.floor(lastHeight * ratio)) return;
      lastRatio = ratio;
      renderer!.setDrawingBufferSize(lastWidth, lastHeight, ratio);
      environment.resize(gl.drawingBufferWidth, gl.drawingBufferHeight);
    };
    const resize = () => {
      fitHud();
      const w = Math.max(1, root.clientWidth), h = Math.max(1, root.clientHeight);
      const density = window.devicePixelRatio || 1;
      if (w !== lastWidth || h !== lastHeight || density !== lastDensity) {
        lastWidth = w;
        lastHeight = h;
        lastDensity = density;
        renderQuality.resetSamples();
        updateDrawingBuffer();
      }
      camera.aspect = w / h;
      camera.fov = mobile ? 58 : 51;
      camera.clearViewOffset();
      if (arrival) {
        // Keep the station above the ticket on a phone, and to its right on
        // a wide screen. Derive the framing from the live canvas, even on rotation.
        const wide = THREE.MathUtils.smoothstep(camera.aspect, .85, 1.5);
        const pullBack = Math.max(0, .67 / camera.aspect - 1);
        const headroom = clamp((820 - h) / 480, 0, 1);
        camera.fov = 54 - 3 * wide;
        stationView.set(29 + 4 * wide + 19 * pullBack, 10 - 1.8 * wide, 62 - 12 * wide + 40 * pullBack + 4 * headroom);
        stationTarget.set(3 - 3.4 * wide, 11.3 + 1.45 * wide, 9);
        const offsetY = .094 * (1 - wide) - .03 * wide * headroom;
        camera.setViewOffset(w, h, -w * .13 * wide, h * offsetY, w, h);
      }
      camera.updateProjectionMatrix();
    };
    const resizeObserver = new ResizeObserver(resize);
    resizeObserver.observe(root); resize();
    depart = (resumeJourney = false) => {
      if (!arrival) return;
      arrival = false; root.dataset.mode = "playing";
      get("[data-arrival]").hidden=true;
      try {sessionStorage.setItem("windborne:station:playing","true");} catch { /* optional */ }
      if (resumeJourney && resume) {
        placePlayer(resume,Number.isFinite(resume.heading)?resume.heading:Math.PI,resume.grounded?resume.y:undefined);
        if(Number.isFinite(resume.yaw)) yaw=resume.yaw;
        if(Number.isFinite(resume.pitch)) pitch=clamp(resume.pitch,-.05,1.05);
        if(Number.isFinite(resume.distance)) distance=clamp(resume.distance,3.2,23);
      } else if (!reducedMotion) greetingTime = 0;
      resize(); firstCamera=true; canvas.focus({preventScroll:true}); save();
    };
    get("[data-depart]").addEventListener("click",()=>depart());
    get("[data-resume]").addEventListener("click",()=>depart(true));
    get<HTMLAnchorElement>(".wb-brand").addEventListener("click", event => {
      if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return;
      event.preventDefault();
      if (arrival) return;
      stop(); save();
      resume = {x: state.x, y: state.y, z: state.z, grounded: state.grounded, heading: state.heading, yaw, pitch, distance};
      try { sessionStorage.removeItem("windborne:station:playing"); } catch { /* optional */ }
      placePlayer(SPAWN, greetingHeading);
      yaw=arrivalYaw; pitch=.24; distance=mobile?6.8:7.8; firstCamera=true;
      arrival=true;root.dataset.mode="arrival";
      get("[data-arrival]").hidden=false;get("[data-resume]").hidden=false;
      resize();get("[data-depart]").focus({preventScroll:true});
    });
    const showRegion = (region: "harbor" | "highland" | "wilderness" | "sea") => {
      if (region === lastRegion) return;
      lastRegion = region; clearTimeout(regionTimer);
      const name = region === "harbor" ? copy.harborName : region === "highland" ? copy.highlandName : region === "sea" ? "海风深处" : "旷野之间";
      get("[data-region-label]").textContent = name;
      get("[data-map-location]").textContent = `你在${name}`;
      get("[data-region-caption]").textContent = region === "harbor" ? "晚风抵达，故事亮着灯。" : region === "highland" ? "沿着灯火，走到潮声里。" : "脚步之外，总还有新的风景。";
      get("[data-world-region]").classList.add("is-visible");
      travelButtons.forEach(button => {
        const current = button.dataset.travel === region;
        button.dataset.current = String(current);
        button.setAttribute("aria-current", current ? "location" : "false");
      });
      regionTimer = setTimeout(() => get("[data-world-region]").classList.remove("is-visible"), 3600);
    };
    const travel = (point: Point) => {
      lastFocus = canvas;
      depart(); stop(); map.close(); content.close();
      yaw = point === REGIONS.highland ? -2.35 : arrivalYaw;
      placePlayer(point, yaw + Math.PI); pitch = .24; firstCamera = true; save();
    };
    const travelButtons = all<HTMLButtonElement>("[data-travel]");
    travelButtons.forEach((button) => button.addEventListener("click", () => {
      const id = button.dataset.travel as keyof typeof REGIONS;
      travel(REGIONS[id]);
    }));
    get<HTMLButtonElement>("[data-reset-journey]").addEventListener("click", () => travel(SPAWN));
    const climateChoices = all<HTMLButtonElement>("[data-climate-preset]");
    const climateTriggers = all<HTMLButtonElement>("[data-open-climate]");
    const climateTimes = all("[data-climate-time]");
    const climateConditions = all("[data-climate-condition]");
    const climateIcons = all("[data-climate-icon]");
    const frameLookout = () => {
      yaw = weather.viewDirection();
      pitch = -.045;
      distance = mobile ? 7.3 : 8.9;
      firstCamera = true;
    };
    climateChoices.forEach(button => button.addEventListener("click", () => {
      const preset = button.dataset.climatePreset as ClimatePreset;
      weather.select(preset);
      climateChoices.forEach(choice => choice.setAttribute("aria-pressed", String(choice === button)));
      if (!arrival && Math.hypot(state.x - climateLookout.x, state.z - climateLookout.z) < 1.4 && (preset === "dawn" || preset === "dusk")) frameLookout();
    }));
    get<HTMLButtonElement>("[data-climate-view]").addEventListener("click", () => {
      depart();
      stop();
      lastFocus = canvas;
      climateDialog.close();
      placePlayer(climateLookout, weather.viewDirection() + Math.PI);
      frameLookout();
      save();
    });
    let lastClimateTime = "", lastClimateCondition = "", lastCompassYaw = NaN;
    const tick = (time: number) => {
      const frameDuration = Math.max(0, time - lastTime);
      frameAverage += (frameDuration - frameAverage) * .04;
      const dt = Math.min(frameDuration / 1000, .06); lastTime = time;
      const climateDt = Math.min(frameDuration / 1000, .22);
      if (!document.hidden && !suspended) {
        // Moving a window between monitors can change DPR without a CSS resize.
        if (lastDensity !== (window.devicePixelRatio || 1)) resize();
        else if (root.dataset.ready === "true" && renderQuality.record(frameDuration)) updateDrawingBuffer();
        const active = !modalOpen();
        const down = (key: string) => keys.has(key) || (taps.get(key) || 0) > time;
        let forward = active ? Number(down("up")) - Number(down("down")) : 0;
        let right = active ? Number(down("right")) - Number(down("left")) : 0;
        const movementYaw = cameraFollow.movementYaw(yaw, forward, right);
        if (active && autoTarget && !forward && !right && !dragging) {
          const dx = autoTarget.x - state.x, dz = autoTarget.z - state.z, length = Math.hypot(dx, dz);
          if (length < .7) autoTarget = null;
          else {
            const vx = dx / length, vz = dz / length;
            forward = -vx * Math.sin(movementYaw) - vz * Math.cos(movementYaw);
            right = vx * Math.cos(movementYaw) - vz * Math.sin(movementYaw);
          }
        }
        const previousState = state;
        const obstacles = environment.obstacles(state);
        const boostHeld = active && (keys.has("boost") || keys.has("boost-space") || flightPointers.has("boost"));
        state = movementStep(state, {
          forward, right, cameraYaw: movementYaw,
          sprint: active && (sprint || keys.has("sprint")),
          jump: active && jumpQueued,
          fly: active && (boostHeld || keys.has("fly") || flightPointers.has("fly")),
          boost: boostHeld,
        }, dt, environment.walkSurfaceHeight, obstacles);
        state = environment.resolvePlayer(state, previousState);
        const boosting = boostHeld && state.flying;
        const traveled = Math.hypot(state.x - previousState.x, state.z - previousState.z);
        if (greetingTime < 1 && active && (greetingTime > 0 || traveled > 0 || jumpQueued || state.flying)) {
          greetingTime = Math.min(1, greetingTime + dt / 1.28);
        }
        if (active && !arrival && !dragging && traveled > dt * .15) {
          yaw = cameraFollow.updateYaw(yaw, state.heading, dt, time, state.flying);
        } else cameraFollow.pause();
        jumpQueued = false;
        if (autoTarget) {
          stuckTime = traveled < dt * .2 ? stuckTime + dt : 0;
          if (stuckTime > 1.2) { autoTarget = null; toast("换个方向，绕过去看看。"); }
        }
        playerPosition.set(state.x, state.y, state.z);
        traveler.group.position.copy(playerPosition);
        traveler.group.position.y = state.swimming ? SEA_LEVEL - PIG_SWIM_IMMERSION : state.y;
        const speed = Math.hypot(state.vx, state.vz);
        traveler.update(dt, time / 1000, {
          speed, grounded: state.grounded, swimming: state.swimming, flying: state.flying, boosting, heading: state.heading,
          verticalSpeed: state.vy,
        });
        const climate = weather.update(climateDt);
        environment.update(dt, time / 1000, playerPosition, climate, state.heading);
        // The pivot stays inside the player's collision footprint when rounding a corner.
        focus.x = state.x;
        focus.z = state.z;
        const eyeHeight = state.swimming ? SEA_LEVEL + .55 : state.y + 1.15;
        // A sphere enclosing the whole near plane also protects its corners at wide aspect ratios.
        const halfHeight = Math.tan(THREE.MathUtils.degToRad(camera.fov * .5)) * camera.near;
        const clearance = .035 + Math.hypot(camera.near, halfHeight, halfHeight * camera.aspect);
        const greeting = greetingWeight();
        const orbitDistance = THREE.MathUtils.lerp(distance, greetingDistance, greeting);
        const orbitPitch = THREE.MathUtils.lerp(pitch, -.05, greeting);
        const cameraMeshes = environment.collisionMeshes(playerPosition, orbitDistance + clearance);
        const limitArm = (origin: THREE.Vector3, direction: THREE.Vector3, length: number) => Math.min(
          cameraArmLimit(origin, direction, length, clearance, cameraMeshes),
          environment.cameraLimit(origin, direction, length, clearance),
        );
        const easedY = THREE.MathUtils.lerp(focus.y, eyeHeight, firstCamera ? 1 : 1 - Math.exp(-dt * 14));
        const preferredY = clamp(easedY, eyeHeight - .14, eyeHeight + .14);
        // Start the orbit inside the body, then sweep up to eye height. A low
        // overhang can otherwise put the start of the boom inside the rock.
        torso.set(state.x, Math.max(SEA_LEVEL + clearance, (state.swimming ? SEA_LEVEL - PIG_SWIM_IMMERSION : state.y) + .62), state.z);
        focus.y = torso.y + limitArm(torso, up, Math.max(0, preferredY - torso.y));
        desiredCamera.set(Math.sin(yaw) * Math.cos(orbitPitch) * orbitDistance, Math.sin(orbitPitch) * orbitDistance + .45, Math.cos(yaw) * Math.cos(orbitPitch) * orbitDistance).add(focus);
        desiredCamera.y = Math.max(desiredCamera.y, SEA_LEVEL + .8);
        const samples = Math.ceil(orbitDistance / .5);
        for (let i = 1; i <= samples; i++) {
          const t = i / samples;
          const x = focus.x + (desiredCamera.x - focus.x) * t, z = focus.z + (desiredCamera.z - focus.z) * t;
          desiredCamera.y = Math.max(desiredCamera.y, focus.y + (environment.walkSurfaceHeight(x, z) + clearance - focus.y) / t);
        }
        armDirection.subVectors(desiredCamera, focus);
        const wantedLength = armDirection.length();
        armDirection.normalize();
        let safeLength = limitArm(focus, armDirection, wantedLength);
        // If a low shelf would collapse the view into the character, look over it
        // from the same compass bearing. Each candidate starts at the same
        // checked focus, so it cannot jump through a ceiling to reach open air.
        const elevation = Math.asin(clamp(armDirection.y, -1, 1));
        const maxLift = Math.max(0, 1.40 - elevation);
        const framingDistance = Math.min(2.4, wantedLength);
        let lift = 0;
        if (safeLength < framingDistance && maxLift > .01) {
          let best = safeLength;
          for (let i = 1; i <= 4; i++) {
            const candidate = maxLift * i / 4;
            raisedDirection.setFromSphericalCoords(1, Math.PI / 2 - elevation - candidate, yaw);
            const available = limitArm(focus, raisedDirection, framingDistance);
            if (available > best + .03) { best = available; lift = candidate; }
            if (available >= framingDistance) break;
          }
        }
        extraPitch = firstCamera || reducedMotion ? lift : Math.max(lift, extraPitch * Math.exp(-dt * 8));
        if (extraPitch > .005 && maxLift > 0) {
          armDirection.setFromSphericalCoords(1, Math.PI / 2 - elevation - Math.min(extraPitch, maxLift), yaw);
          safeLength = limitArm(focus, armDirection, wantedLength);
        }
        // Retract immediately. Ease only extension along this frame's checked segment.
        armLength = firstCamera || reducedMotion || safeLength <= armLength ? safeLength : THREE.MathUtils.lerp(armLength, safeLength, 1 - Math.exp(-dt * 7));
        camera.position.copy(focus).addScaledVector(armDirection, Math.max(.001, armLength));
        camera.lookAt(focus);
        if (arrival) {
          const drift = reducedMotion ? 0 : Math.sin(time * .000055) * .7;
          camera.position.copy(stationView);
          camera.position.x += drift;
          camera.lookAt(stationTarget);
        }
        camera.updateMatrixWorld();
        firstCamera = false;
        // Inside the body's silhouette, use an unobstructed close view until there is room again.
        traveler.group.visible = armLength > (traveler.group.visible ? 1.05 : 1.25);
        destination.visible = Boolean(autoTarget) && active;
        if (autoTarget) { destination.position.set(autoTarget.x, Math.max(SEA_LEVEL + .05, environment.walkSurfaceHeight(autoTarget.x, autoTarget.z) + .03), autoTarget.z); destination.scale.setScalar(1 + Math.sin(time * .004) * .12); }
        let closest: typeof nearby = null;
        let closestDistance = Infinity;
        for (const landmark of availableLandmarks) {
          const distance = (state.x - landmark.x) ** 2 + (state.z - landmark.z) ** 2;
          if (distance < landmark.radius ** 2 && distance < closestDistance) {
            closest = landmark;
            closestDistance = distance;
          }
        }
        if (closest && closest !== nearby) promptLabel.textContent = closest.label;
        nearby = closest;
        const hidePrompt = arrival || !nearby || !active;
        if (prompt.hidden !== hidePrompt) prompt.hidden = hidePrompt;
        if (nearby && !hidePrompt && lastWidth > 700) {
          projected.set(nearby.x, environment.atlasHeight(nearby.x, nearby.z) + 2.6, nearby.z).project(camera);
          prompt.style.left = `${clamp((projected.x + 1) / 2 * lastWidth, 120, lastWidth - 120)}px`;
          prompt.style.top = `${clamp((1 - projected.y) / 2 * lastHeight, 125, lastHeight - 100)}px`;
        }
        if (yaw !== lastCompassYaw) {
          compassArrow.style.transform = `rotate(${-yaw}rad)`;
          lastCompassYaw = yaw;
        }
        const region = Math.hypot(state.x - REGIONS.harbor.x, state.z - REGIONS.harbor.z) < 31 ? "harbor" : Math.hypot(state.x - REGIONS.highland.x, state.z - REGIONS.highland.z) < 26 ? "highland" : "wilderness";
        showRegion(region === "wilderness" && state.swimming ? "sea" : region);
        if (time - hudTime > 120) {
          hudTime = time; root.dataset.scene = region; root.dataset.playerX = state.x.toFixed(2); root.dataset.playerY = state.y.toFixed(2); root.dataset.playerZ = state.z.toFixed(2); root.dataset.moving = String(speed > .15); root.dataset.grounded = String(state.grounded); root.dataset.swimming = String(state.swimming); root.dataset.cameraYaw = yaw.toFixed(3); root.dataset.chunks = String(environment.stats().chunks); root.dataset.fps = (1000 / frameAverage).toFixed(1); root.dataset.drawCalls = String(renderer!.info.render.calls); root.dataset.triangles = String(renderer!.info.render.triangles);
          root.dataset.cameraPitch = orbitPitch.toFixed(3);
          root.dataset.cameraDistance = armLength.toFixed(2);
          root.dataset.cameraBlocked = String(safeLength < wantedLength - .01);
          root.dataset.flying = String(Boolean(state.flying));
          root.dataset.boosting = String(boosting);
          const readout = climateReadout(climate);
          root.dataset.climatePreset = weather.selected;
          root.dataset.climateHour = (climate.minute / 60).toFixed(2);
          if (readout.time !== lastClimateTime || readout.label !== lastClimateCondition) {
            climateTriggers.forEach(button => button.setAttribute("aria-label", `时间与天气，${readout.time}，${readout.label}`));
          }
          if (readout.time !== lastClimateTime) {
            lastClimateTime = readout.time;
            climateTimes.forEach(node => {
              node.textContent = readout.time;
              if (node instanceof HTMLTimeElement) node.dateTime = readout.time;
            });
          }
          if (readout.label !== lastClimateCondition) {
            lastClimateCondition = readout.label;
            climateConditions.forEach(node => { node.textContent = readout.label; });
            climateIcons.forEach(node => { node.className = `ph ph-${readout.icon}`; });
          }
          if (audioContext && audioEnabled) {
            windVolume?.gain.setTargetAtTime(.025 + climate.wind * .22, audioContext.currentTime, .24);
            rainVolume?.gain.setTargetAtTime(climate.rain * .085, audioContext.currentTime, .28);
          }
          if (nearby) root.dataset.nearby = nearby.id; else delete root.dataset.nearby;
        }
        renderer!.info.reset();
        environment.beforeRender(camera, climateDt, climate);
        renderer!.render(scene,camera);
        if (root.dataset.ready !== "true") root.dataset.ready = "true";
      }
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    window.addEventListener("pagehide", (event) => {
      save(); cancelAnimationFrame(frame); void audioContext?.suspend(); setAudio(false);
      renderQuality.resetSamples();
      if (!event.persisted) {
        viewport?.removeEventListener("resize", fitHud);
        viewport?.removeEventListener("scroll", fitHud);
        resizeObserver.disconnect(); environment.dispose(); traveler.dispose(); atlas?.dispose();
        destination.geometry.dispose(); (destination.material as THREE.Material).dispose();
        renderer!.dispose(); renderer!.forceContextLoss(); void audioContext?.close();
      }
    });
    window.addEventListener("pageshow", (event) => { if (event.persisted) { lastTime = performance.now(); frame = requestAnimationFrame(tick); } });
  } catch (error) {
    console.error("Windborne 3D scene could not start", error);
    renderer?.dispose(); root.dataset.ready = "true"; root.dataset.renderer = "unavailable"; root.dataset.mode="fallback";
    get("[data-world-fallback]").hidden = false;
  }
}
