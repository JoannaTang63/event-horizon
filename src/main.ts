import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { blackHoleVert, blackHoleFrag, particleVert, particleFrag } from './shaders';
import { sampleCinematic, sphericalToCartesian, CINE_DURATION } from './cinematic';
import { SpaceAudio } from './audio';

declare global {
  interface Window {
    __EH: {
      tick(dt: number): void;
      params: Params;
      setParam(key: keyof Params, value: number): void;
      camera: THREE.PerspectiveCamera;
      controls: OrbitControls;
      renderer: THREE.WebGLRenderer;
      startCinematic(): void;
      stopCinematic(): void;
      readonly simTime: number;
      readonly cineTime: number;
      readonly cineActive: boolean;
      readonly paused: boolean;
    };
  }
}

// ---------------- 参数 ----------------
interface Params {
  mass: number;
  speed: number;
  tilt: number;    // 度
  lens: number;
  density: number;
  exposure: number;
  bloom: number;
}
const DEFAULTS: Params = { mass: 1.0, speed: 1.0, tilt: 8, lens: 1.0, density: 0.6, exposure: 1.0, bloom: 0.7 };
const params: Params = { ...DEFAULTS };

type Quality = 'low' | 'medium' | 'high';
const QUALITY: Record<Quality, { scale: number; steps: number; particles: number; note: string }> = {
  low:    { scale: 0.50, steps: 64,  particles: 1800, note: '64 STEPS · 0.50× RES · 1800 PTCL' },
  medium: { scale: 0.72, steps: 96,  particles: 3600, note: '96 STEPS · 0.72× RES · 3600 PTCL' },
  high:   { scale: 1.00, steps: 144, particles: 6000, note: '144 STEPS · 1.00× RES · 6000 PTCL' },
};
let quality: Quality = 'medium';
const MAX_PARTICLES = 6000;

// ---------------- 渲染器 ----------------
const canvas = document.getElementById('scene') as HTMLCanvasElement;
let renderer: THREE.WebGLRenderer;
try {
  renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance' });
} catch {
  document.getElementById('loader')!.style.display = 'none';
  document.getElementById('fatal')!.hidden = false;
  throw new Error('WebGL unavailable');
}
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = params.exposure;

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(55, innerWidth / innerHeight, 0.1, 300);
const [cx, cy, cz] = sphericalToCartesian(68, -0.65, 0.34);
camera.position.set(cx, cy, cz);
camera.lookAt(0, 0, 0);

// ---------------- 黑洞全屏着色器 ----------------
const bhUniforms = {
  uRes: { value: new THREE.Vector2(1, 1) },
  uTime: { value: 0 },
  uCamPos: { value: new THREE.Vector3() },
  uCamBasis: { value: new THREE.Matrix3() },
  uTanHalfFov: { value: Math.tan(THREE.MathUtils.degToRad(55) / 2) },
  uRs: { value: params.mass },
  uLens: { value: params.lens },
  uSpeed: { value: params.speed },
  uTilt: { value: THREE.MathUtils.degToRad(params.tilt) },
  uSteps: { value: QUALITY[quality].steps },
};
const bhMat = new THREE.ShaderMaterial({
  vertexShader: blackHoleVert,
  fragmentShader: blackHoleFrag,
  uniforms: bhUniforms,
  depthTest: false,
  depthWrite: false,
});
const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), bhMat);
quad.frustumCulled = false;
quad.renderOrder = -1;
scene.add(quad);

// ---------------- 坠落粒子 ----------------
const pGeo = new THREE.BufferGeometry();
pGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(MAX_PARTICLES * 3), 3));
const seeds = new Float32Array(MAX_PARTICLES * 4);
for (let i = 0; i < seeds.length; i++) seeds[i] = Math.random();
pGeo.setAttribute('aSeed', new THREE.BufferAttribute(seeds, 4));
const pUniforms = {
  uTime: { value: 0 },
  uRs: { value: params.mass },
  uSpeed: { value: params.speed },
  uTilt: { value: THREE.MathUtils.degToRad(params.tilt) },
  uLens: { value: params.lens },
  uPixelRatio: { value: 1 },
  uCamPos: { value: new THREE.Vector3() },
};
const pMat = new THREE.ShaderMaterial({
  vertexShader: particleVert,
  fragmentShader: particleFrag,
  uniforms: pUniforms,
  transparent: true,
  blending: THREE.AdditiveBlending,
  depthTest: false,
  depthWrite: false,
});
const points = new THREE.Points(pGeo, pMat);
points.frustumCulled = false;
points.renderOrder = 1;
scene.add(points);

function applyParticleDensity(): void {
  const n = Math.round(QUALITY[quality].particles * params.density);
  pGeo.setDrawRange(0, n);
}
applyParticleDensity();

// ---------------- 后处理 ----------------
const composer = new EffectComposer(
  renderer,
  new THREE.WebGLRenderTarget(innerWidth, innerHeight, { type: THREE.HalfFloatType })
);
composer.addPass(new RenderPass(scene, camera));
const bloomPass = new UnrealBloomPass(new THREE.Vector2(innerWidth, innerHeight), params.bloom, 0.12, 2.5);
composer.addPass(bloomPass);
composer.addPass(new OutputPass());

// ---------------- 相机控制 ----------------
const controls = new OrbitControls(camera, canvas);
controls.enableDamping = true;
controls.dampingFactor = 0.06;
controls.enablePan = false;
controls.minDistance = params.mass * 3.6;
controls.maxDistance = 85;
controls.target.set(0, 0, 0);
controls.enabled = false;

// ---------------- 状态 ----------------
let simTime = 0;
let paused = false;
let cineActive = true;
let cineTime = 0;
let firstFrame = true;
const audio = new SpaceAudio();

// ---------------- DOM ----------------
const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const elDist = $('t-dist'), elFps = $('t-fps'), elTime = $('t-time'), elRs = $('t-rs'), elStatus = $('t-status');
const elPhase = $('cine-phase'), elProgress = $('cine-progress');
const btnPause = $<HTMLButtonElement>('btn-pause');
const btnAudio = $<HTMLButtonElement>('btn-audio');
const audioLabel = $('audio-label');
const panel = $('panel');

const FORMATS: Record<keyof Params, (v: number) => string> = {
  mass: (v) => v.toFixed(2),
  speed: (v) => v.toFixed(2),
  tilt: (v) => `${v.toFixed(1)}°`,
  lens: (v) => v.toFixed(2),
  density: (v) => `${Math.round(v * 100)}%`,
  exposure: (v) => v.toFixed(2),
  bloom: (v) => v.toFixed(2),
};

function applyParams(): void {
  const rs = params.mass;
  bhUniforms.uRs.value = rs;
  bhUniforms.uLens.value = params.lens;
  bhUniforms.uSpeed.value = params.speed;
  bhUniforms.uTilt.value = THREE.MathUtils.degToRad(params.tilt);
  pUniforms.uRs.value = rs;
  pUniforms.uSpeed.value = params.speed;
  pUniforms.uTilt.value = THREE.MathUtils.degToRad(params.tilt);
  pUniforms.uLens.value = params.lens;
  bloomPass.strength = params.bloom;
  controls.minDistance = rs * 3.6;
  applyParticleDensity();
  audio.update(params.speed);
}

// 滑杆绑定
document.querySelectorAll<HTMLElement>('.param').forEach((row) => {
  const key = row.dataset.key as keyof Params;
  const input = row.querySelector<HTMLInputElement>('input')!;
  const output = row.querySelector<HTMLOutputElement>('output')!;
  const sync = () => {
    output.textContent = FORMATS[key](params[key]);
    const pct = ((params[key] - +input.min) / (+input.max - +input.min)) * 100;
    input.style.setProperty('--fill', `${pct}%`);
  };
  input.addEventListener('input', () => {
    params[key] = +input.value;
    sync();
    applyParams();
  });
  (row as HTMLElement & { __sync?: () => void }).__sync = () => {
    input.value = String(params[key]);
    sync();
  };
  sync();
});

function syncAllSliders(): void {
  document.querySelectorAll<HTMLElement>('.param').forEach((row) => {
    (row as HTMLElement & { __sync?: () => void }).__sync?.();
  });
}

// 画质
const qualityNote = $('quality-note');
function setQuality(q: Quality): void {
  quality = q;
  bhUniforms.uSteps.value = QUALITY[q].steps;
  qualityNote.textContent = QUALITY[q].note;
  document.querySelectorAll('#quality-seg button').forEach((b) => {
    b.classList.toggle('active', (b as HTMLElement).dataset.q === q);
  });
  applyParticleDensity();
  resize();
}
document.querySelectorAll<HTMLButtonElement>('#quality-seg button').forEach((b) => {
  b.addEventListener('click', () => setQuality(b.dataset.q as Quality));
});

// ---------------- 电影模式 ----------------
function startCinematic(): void {
  cineActive = true;
  cineTime = 0;
  controls.enabled = false;
  document.body.classList.add('cine');
}
function stopCinematic(): void {
  if (!cineActive) return;
  cineActive = false;
  document.body.classList.remove('cine');
  controls.enabled = true;
  controls.target.set(0, 0, 0);
  controls.update();
}
$('btn-cine').addEventListener('click', startCinematic);
$('btn-free').addEventListener('click', stopCinematic);
$('btn-skip').addEventListener('click', stopCinematic);

btnPause.addEventListener('click', () => {
  paused = !paused;
  btnPause.innerHTML = paused ? '▶ RESUME' : '❚❚ PAUSE';
  btnPause.classList.toggle('warn', paused);
  elStatus.textContent = paused ? '❚❚ PAUSED' : '● LIVE';
  elStatus.classList.toggle('paused', paused);
});

$('btn-reset').addEventListener('click', () => {
  Object.assign(params, DEFAULTS);
  syncAllSliders();
  applyParams();
  paused = false;
  btnPause.innerHTML = '❚❚ PAUSE';
  btnPause.classList.remove('warn');
  elStatus.textContent = '● LIVE';
  elStatus.classList.remove('paused');
  stopCinematic();
  const [x, y, z] = sphericalToCartesian(26 * params.mass, 0.9, 0.3);
  camera.position.set(x, y, z);
  camera.fov = 55;
  camera.updateProjectionMatrix();
  controls.target.set(0, 0, 0);
  controls.update();
});

// ---------------- 音频 ----------------
function syncAudioUI(): void {
  audioLabel.textContent = audio.muted ? 'AUDIO OFF' : 'AUDIO ON';
  btnAudio.classList.toggle('muted', audio.muted);
}
btnAudio.addEventListener('click', () => {
  audio.ensure();
  audio.setMuted(!audio.muted);
  syncAudioUI();
});
window.addEventListener('pointerdown', () => {
  audio.ensure();
  audio.update(params.speed);
}, { once: true });
syncAudioUI();

// 移动端面板开关
$('btn-panel').addEventListener('click', () => {
  panel.classList.toggle('open');
});

// ---------------- 尺寸 ----------------
function resize(): void {
  const w = innerWidth, h = innerHeight;
  const dpr = Math.min(devicePixelRatio || 1, 1.75) * QUALITY[quality].scale;
  renderer.setPixelRatio(dpr);
  renderer.setSize(w, h, false);
  composer.setPixelRatio(dpr);
  composer.setSize(w, h);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
  renderer.getDrawingBufferSize(bhUniforms.uRes.value);
  pUniforms.uPixelRatio.value = dpr;
}
window.addEventListener('resize', resize);
resize();

// ---------------- 主循环 ----------------
const clock = new THREE.Clock();
let fpsEma = 60;
let teleAcc = 0;
const camBasis = bhUniforms.uCamBasis.value;

function formatTime(t: number): string {
  const m = Math.floor(t / 60);
  const s = t - m * 60;
  return `T+${String(m).padStart(2, '0')}:${s.toFixed(1).padStart(4, '0')}`;
}

function tick(dt: number): void {
  if (!paused) {
    simTime += dt;
    if (cineActive) cineTime += dt;
  }

  const rs = params.mass;
  let expFactor = 1;

  if (cineActive) {
    const s = sampleCinematic(cineTime, rs);
    const [x, y, z] = sphericalToCartesian(s.r, s.az, s.el);
    camera.position.set(x, y, z);
    camera.lookAt(0, 0, 0);
    camera.fov = s.fov;
    camera.updateProjectionMatrix();
    expFactor = s.exp;
    elPhase.textContent = s.phase;
    elProgress.style.width = `${(s.progress * 100).toFixed(1)}%`;
    if (cineTime >= CINE_DURATION) stopCinematic();
  } else {
    controls.update();
  }

  renderer.toneMappingExposure = params.exposure * expFactor;

  camera.updateMatrixWorld();
  camBasis.setFromMatrix4(camera.matrixWorld);
  bhUniforms.uCamPos.value.copy(camera.position);
  bhUniforms.uTime.value = simTime;
  bhUniforms.uTanHalfFov.value = Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2);
  pUniforms.uTime.value = simTime;
  pUniforms.uCamPos.value.copy(camera.position);

  composer.render();

  if (firstFrame) {
    firstFrame = false;
    document.getElementById('loader')!.classList.add('done');
  }

  teleAcc += dt;
  if (teleAcc > 0.25) {
    teleAcc = 0;
    elDist.textContent = (camera.position.length() / rs).toFixed(1);
    elFps.textContent = String(Math.round(fpsEma));
    elTime.textContent = formatTime(simTime);
    elRs.textContent = (rs * 2.95).toFixed(2);
  }
}

function frame(): void {
  requestAnimationFrame(frame);
  const rawDt = clock.getDelta();
  if (rawDt > 0) fpsEma = fpsEma * 0.92 + (1 / rawDt) * 0.08;
  tick(Math.min(rawDt, 0.05));
}

// 控制台 / 自动化 QA 接口
window.__EH = {
  tick,
  params,
  setParam(key: keyof Params, value: number) {
    params[key] = value;
    syncAllSliders();
    applyParams();
  },
  camera,
  controls,
  renderer,
  startCinematic,
  stopCinematic,
  get simTime() { return simTime; },
  get cineTime() { return cineTime; },
  get cineActive() { return cineActive; },
  get paused() { return paused; },
};

applyParams();
startCinematic();
frame();