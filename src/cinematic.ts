// 18 秒五阶段电影镜头：球坐标关键帧 + 分段缓动
export interface CineFrame {
  t: number;
  r: number;      // 相机距离（世界单位，默认 rs=1）
  az: number;     // 方位角
  el: number;     // 仰角（弧度）
  exp: number;    // 曝光
  fov: number;
}

export const CINE_DURATION = 18;

export const CINE_PHASES = [
  { until: 4.0, label: '01 · DEEP APPROACH 深空接近' },
  { until: 8.0, label: '02 · DISK PLANE 盘面掠影' },
  { until: 11.5, label: '03 · GRAVITY DIVE 引力俯冲' },
  { until: 14.5, label: '04 · HORIZON SKIM 视界边缘' },
  { until: 18.0, label: '05 · FULL REVEAL 全貌回览' },
];

// 关键帧随质量缩放（r 乘以 rs）
const KEYS: CineFrame[] = [
  { t: 0.0,  r: 68,  az: -0.65, el: 0.34, exp: 0.55, fov: 50 },
  { t: 4.0,  r: 30,  az: 0.15,  el: 0.19, exp: 0.90, fov: 55 },
  { t: 8.0,  r: 17,  az: 0.95,  el: 0.045, exp: 1.00, fov: 58 },
  { t: 11.5, r: 7.4, az: 1.95,  el: 0.11, exp: 1.15, fov: 68 },
  { t: 14.5, r: 6.2, az: 3.65,  el: 0.06, exp: 1.20, fov: 66 },
  { t: 18.0, r: 26,  az: 4.35,  el: 0.30, exp: 1.00, fov: 55 },
];

function easeInOutCubic(x: number): number {
  return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

export interface CineSample {
  r: number;
  az: number;
  el: number;
  exp: number;
  fov: number;
  phase: string;
  progress: number;
}

export function sampleCinematic(t: number, rs: number): CineSample {
  const tc = Math.min(Math.max(t, 0), CINE_DURATION);
  let i = 0;
  while (i < KEYS.length - 2 && tc > KEYS[i + 1].t) i++;
  const a = KEYS[i];
  const b = KEYS[i + 1];
  const local = easeInOutCubic((tc - a.t) / (b.t - a.t));
  const phase = CINE_PHASES.find((p) => tc <= p.until) ?? CINE_PHASES[CINE_PHASES.length - 1];
  return {
    r: lerp(a.r, b.r, local) * rs,
    az: lerp(a.az, b.az, local),
    el: lerp(a.el, b.el, local),
    exp: lerp(a.exp, b.exp, local),
    fov: lerp(a.fov, b.fov, local),
    phase: phase.label,
    progress: tc / CINE_DURATION,
  };
}

export function sphericalToCartesian(r: number, az: number, el: number): [number, number, number] {
  const ce = Math.cos(el);
  return [r * ce * Math.cos(az), r * Math.sin(el), r * ce * Math.sin(az)];
}