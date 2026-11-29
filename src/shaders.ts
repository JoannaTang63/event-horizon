// EVENT HORIZON — 核心着色器
// 黑洞视觉：全屏光线偏折积分（艺术化近似，非严格 GR 测地线）
// 吸积盘：程序化旋涡噪声 + 开普勒差速旋转 + 多普勒增亮
// 背景：程序化星场 + 分形星云，经偏折后的出射方向采样

export const blackHoleVert = /* glsl */ `
varying vec2 vNdc;
void main() {
  vNdc = position.xy;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;

export const blackHoleFrag = /* glsl */ `
precision highp float;

varying vec2 vNdc;

uniform vec2  uRes;
uniform float uTime;
uniform vec3  uCamPos;
uniform mat3  uCamBasis;
uniform float uTanHalfFov;
uniform float uRs;      // 史瓦西半径（世界单位）
uniform float uLens;    // 透镜强度倍率
uniform float uSpeed;   // 吸积盘角速度倍率
uniform float uTilt;    // 盘面倾角（弧度）
uniform int   uSteps;   // 积分步数（画质控制）

const float PI = 3.14159265359;

// ---------- 哈希与噪声 ----------
float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}
float hash13(vec3 p3) {
  p3 = fract(p3 * 0.1031);
  p3 += dot(p3, p3.zyx + 31.32);
  return fract((p3.x + p3.y) * p3.z);
}
vec3 hash33(vec3 p3) {
  p3 = fract(p3 * vec3(0.1031, 0.1030, 0.0973));
  p3 += dot(p3, p3.yxz + 33.33);
  return fract((p3.xxy + p3.yxx) * p3.zyx);
}
float vnoise2(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  float a = hash12(i);
  float b = hash12(i + vec2(1.0, 0.0));
  float c = hash12(i + vec2(0.0, 1.0));
  float d = hash12(i + vec2(1.0, 1.0));
  return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}
float fbm2(vec2 p) {
  float s = 0.0, a = 0.5;
  for (int i = 0; i < 4; i++) {
    s += a * vnoise2(p);
    p = p * 2.13 + vec2(17.3, 9.1);
    a *= 0.5;
  }
  return s;
}
float vnoise3(vec3 p) {
  vec3 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  float n000 = hash13(i);
  float n100 = hash13(i + vec3(1.0, 0.0, 0.0));
  float n010 = hash13(i + vec3(0.0, 1.0, 0.0));
  float n110 = hash13(i + vec3(1.0, 1.0, 0.0));
  float n001 = hash13(i + vec3(0.0, 0.0, 1.0));
  float n101 = hash13(i + vec3(1.0, 0.0, 1.0));
  float n011 = hash13(i + vec3(0.0, 1.0, 1.0));
  float n111 = hash13(i + vec3(1.0, 1.0, 1.0));
  return mix(
    mix(mix(n000, n100, f.x), mix(n010, n110, f.x), f.y),
    mix(mix(n001, n101, f.x), mix(n011, n111, f.x), f.y),
    f.z
  );
}
float fbm3(vec3 p) {
  float s = 0.0, a = 0.5;
  for (int i = 0; i < 3; i++) {
    s += a * vnoise3(p);
    p = p * 2.21 + vec3(11.5, 7.3, 5.1);
    a *= 0.5;
  }
  return s;
}

// ---------- 盘面坐标系 ----------
vec3 toDisk(vec3 p) {
  float c = cos(uTilt), s = sin(uTilt);
  return vec3(p.x, c * p.y + s * p.z, -s * p.y + c * p.z);
}

// ---------- 吸积盘温度色带 ----------
vec3 diskColor(float rn) {
  vec3 c = mix(vec3(1.05, 1.12, 1.38), vec3(1.32, 0.72, 0.20), smoothstep(0.02, 0.32, rn));
  c = mix(c, vec3(0.88, 0.22, 0.10), smoothstep(0.32, 0.62, rn));
  c = mix(c, vec3(0.30, 0.07, 0.26), smoothstep(0.62, 1.0, rn));
  return c;
}

// ---------- 吸积盘辐射（程序化旋涡 + 差速旋转 + 多普勒） ----------
vec3 diskEmission(vec3 q, vec3 rdD, float r, float rIn, float rOut, out float alpha) {
  float rn = clamp((r - rIn) / (rOut - rIn), 0.0, 1.0);
  float ang = atan(q.z, q.x);
  float omega = uSpeed * 3.0 * pow(rIn / r, 1.5);   // 开普勒差速：内快外慢
  float a = ang - uTime * omega;
  // 用 cos/sin 映射保证角向无缝；log(r) 项产生旋臂剪切
  float spiral = a + log(r / uRs) * 4.2;
  vec2 sw = vec2(cos(spiral), sin(spiral)) * (3.0 + 5.5 * rn);
  sw += vec2(log(r / uRs) * 2.0, uTime * uSpeed * 0.08);
  float warp = fbm2(sw * 1.6);
  float n = fbm2(sw + warp * 1.35);
  float fil = pow(max(n, 0.0), 3.0);
  float density = smoothstep(0.0, 0.045, rn) * (1.0 - smoothstep(0.55, 1.0, rn));
  density *= 0.25 + 0.90 * n + 1.2 * fil;
  vec3 col = diskColor(rn) * (0.35 + 1.1 * pow(1.0 - rn, 2.0));
  // 相对论性多普勒增亮：接近侧更亮
  vec3 vel = normalize(vec3(-q.z, 0.0, q.x));
  float beta = clamp(0.62 * sqrt(rIn / r), 0.0, 0.85);
  float beam = 1.0 / max(1.0 - beta * dot(vel, -rdD), 0.45);
  col *= pow(beam, 1.6);
  alpha = clamp(density, 0.0, 1.0);
  return col * density;
}

// ---------- 背景星场与星云 ----------
vec2 octa(vec3 n) {
  n /= (abs(n.x) + abs(n.y) + abs(n.z));
  vec2 o = n.xy;
  if (n.z < 0.0) {
    o = (1.0 - abs(o.yx)) * vec2(o.x >= 0.0 ? 1.0 : -1.0, o.y >= 0.0 ? 1.0 : -1.0);
  }
  return o;
}
vec3 starLayer(vec2 uv, float scale, float thr) {
  vec2 p = uv * scale;
  vec2 id = floor(p);
  vec2 f = fract(p) - 0.5;
  vec3 h = hash33(vec3(id, scale));
  if (h.z < thr) return vec3(0.0);
  vec2 off = (h.xy - 0.5) * 0.8;
  float d = length(f - off);
  float tw = 0.78 + 0.22 * sin(uTime * (1.2 + h.x * 2.6) + h.y * 40.0);
  float i = exp(-d * d * (600.0 + 900.0 * h.y)) * tw * (0.35 + 1.7 * h.x * h.x);
  vec3 tint = mix(vec3(0.70, 0.80, 1.0), vec3(1.0, 0.86, 0.62), h.y);
  return tint * i;
}
vec3 background(vec3 d) {
  vec2 uv = octa(d);
  float n1 = fbm3(d * 2.6 + vec3(11.7));
  float n2 = fbm3(d * 5.2 - vec3(4.2));
  vec3 neb = vec3(0.030, 0.055, 0.115) * pow(n1, 1.5) * 2.3
           + vec3(0.105, 0.030, 0.170) * pow(n2, 2.2) * 2.1
           + vec3(0.000, 0.070, 0.090) * pow(n1 * n2, 2.0) * 3.2;
  vec3 s = starLayer(uv, 34.0, 0.55) * 0.9
         + starLayer(uv, 78.0, 0.60) * 0.5
         + starLayer(uv, 160.0, 0.65) * 0.3;
  return neb * 0.20 + s;
}

void main() {
  float aspect = uRes.x / uRes.y;
  vec3 rd = normalize(uCamBasis * vec3(vNdc.x * aspect * uTanHalfFov, vNdc.y * uTanHalfFov, -1.0));

  vec3 p = uCamPos;
  vec3 d = rd;
  vec3 hv = cross(p, d);
  float h2 = dot(hv, hv) * uLens;   // 近似守恒角动量² × 透镜倍率

  float rIn = 3.0 * uRs;            // ISCO
  float rOut = 12.0 * uRs;

  vec3 acc = vec3(0.0);
  float trans = 1.0;
  float glow = 0.0;
  bool captured = false;

  for (int i = 0; i < 160; i++) {
    if (i >= uSteps) break;
    float r = length(p);
    if (r < uRs * 1.02) { captured = true; break; }         // 落入事件视界 → 纯黑
    if (r > 72.0 && dot(p, d) > 0.0) break;                 // 逃逸 → 采样背景

    float dt = clamp(r * 0.10, 0.02, 3.0);
    // 光线偏折近似：a = -1.5 · h² · r̂ / r⁴（弱场零测地线笛卡尔形式）
    vec3 accel = -1.5 * h2 * p / pow(r, 5.0);
    d = normalize(d + accel * dt);
    vec3 np = p + d * dt;

    vec3 q0 = toDisk(p);
    vec3 q1 = toDisk(np);

    // 盘面穿越：锐利薄盘辐射（弯曲光线可多次穿越 → 远侧弧形像）
    if (q0.y * q1.y < 0.0 && trans > 0.02) {
      float t = q0.y / (q0.y - q1.y);
      vec3 hit = mix(q0, q1, t);
      float hr = length(hit.xz);
      if (hr > rIn * 0.98 && hr < rOut) {
        float al;
        vec3 em = diskEmission(hit, toDisk(d), hr, rIn, rOut, al);
        acc += em * trans * 0.55;
        trans *= 1.0 - al * 0.85;
      }
    }

    // 体积雾：盘面立体厚度
    float hr1 = length(q1.xz);
    if (abs(q1.y) < uRs * 1.4 && hr1 > rIn && hr1 < rOut && trans > 0.05) {
      float rn = clamp((hr1 - rIn) / (rOut - rIn), 0.0, 1.0);
      float thick = uRs * (0.10 + 0.45 * rn);
      float vfall = exp(-pow(q1.y / thick, 2.0));
      float om1 = uSpeed * 3.0 * pow(rIn / hr1, 1.5);
      float sp1 = atan(q1.z, q1.x) - uTime * om1 + log(hr1 / uRs) * 4.2;
      vec2 hw = vec2(cos(sp1), sin(sp1)) * (3.0 + 5.5 * rn) + vec2(log(hr1 / uRs) * 2.0, 0.0);
      float n = vnoise2(hw);
      vec3 em = diskColor(rn) * vfall * (0.25 + 0.95 * n) * 0.08;
      acc += em * trans * dt * 0.5;
      trans *= exp(-vfall * dt * 0.10);
    }

    // 光子球辉光（r = 1.5 rₛ 附近缠绕光线的能量沉积）
    glow += exp(-pow((r - 1.5 * uRs) / (0.10 * uRs), 2.0)) * dt;

    p = np;
  }

  vec3 bg = captured ? vec3(0.0) : background(normalize(d));
  vec3 col = acc + bg * trans + vec3(1.0, 0.85, 0.60) * glow * 0.035;

  // 暗角 + 胶片颗粒
  float vig = 1.0 - 0.32 * pow(length(vNdc * vec2(aspect, 1.0)) * 0.62, 2.6);
  col *= max(vig, 0.0);
  col += (hash12(vNdc * uRes + fract(uTime) * 173.0) - 0.5) * 0.012;

  gl_FragColor = vec4(max(col, vec3(0.0)), 1.0);
}
`;

// ---------- 坠落粒子 ----------
export const particleVert = /* glsl */ `
attribute vec4 aSeed;
uniform float uTime;
uniform float uRs;
uniform float uSpeed;
uniform float uTilt;
uniform float uLens;
uniform float uPixelRatio;
uniform vec3 uCamPos;
varying vec3 vColor;
varying float vAlpha;

vec3 fromDisk(vec3 p) {
  float c = cos(uTilt), s = sin(uTilt);
  return vec3(p.x, c * p.y - s * p.z, s * p.y + c * p.z);
}

void main() {
  float rIn = 3.0 * uRs;
  float rOut = 12.0 * uRs;
  float rate = 0.030 * (0.55 + 0.9 * aSeed.w);
  float life = fract(aSeed.x + uTime * rate);
  float r = mix(rOut * 1.12, uRs * 1.02, pow(life, 1.7));   // 加速坠向中心
  float rn = clamp((r - rIn) / (rOut - rIn), 0.0, 1.0);
  float omega = uSpeed * 3.0 * pow(rIn / max(r, rIn * 0.6), 1.5);
  float ang = aSeed.y * 6.28318 + uTime * omega * 0.30 + life * 5.0;
  float thick = uRs * (0.12 + 0.55 * rn);
  float y = (aSeed.z - 0.5) * 2.0 * thick * (1.0 - life * 0.75);
  vec3 pos = fromDisk(vec3(cos(ang) * r, y, sin(ang) * r));

  // 阴影遮挡：表观阴影的临界冲击参数 b_crit ≈ 2.6 rs × √lens（透镜越强阴影越大），
  // 隐藏边界外扩至 2.72 以覆盖环内翼的视觉暗带，保证暗区无粒子点亮；
  // 其外 15% 范围平滑淡出避免闪跳
  vec3 toP = pos - uCamPos;
  float L = length(toP);
  vec3 dn = toP / max(L, 1e-5);
  float tca = -dot(uCamPos, dn);
  float minD = length(uCamPos + dn * max(tca, 0.0));
  float bCrit = uRs * max(1.0, 2.72 * sqrt(uLens));
  float occ = smoothstep(bCrit, bCrit * 1.15, minD);

  float fade = smoothstep(0.0, 0.06, life) * (1.0 - smoothstep(0.90, 1.0, life));
  // 引力红移：坠入阴影边缘前迅速黯淡，保证中心纯黑
  fade *= smoothstep(1.05, 2.4, r / uRs);
  vAlpha = occ * fade * (0.30 + 0.70 * aSeed.w);

  vColor = mix(vec3(0.90, 0.95, 1.25), vec3(1.25, 0.66, 0.20), smoothstep(0.0, 0.4, rn));
  vColor = mix(vColor, vec3(0.72, 0.20, 0.36), smoothstep(0.4, 1.0, rn));

  vec4 mv = modelViewMatrix * vec4(pos, 1.0);
  gl_PointSize = clamp((1.5 + 3.5 * aSeed.w) * uPixelRatio * 42.0 / max(L, 0.5), 1.0, 6.0 * uPixelRatio);
  gl_Position = projectionMatrix * mv;
  if (vAlpha < 0.002) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
}
`;

export const particleFrag = /* glsl */ `
precision highp float;
varying vec3 vColor;
varying float vAlpha;
void main() {
  vec2 c = gl_PointCoord - 0.5;
  float d = length(c);
  float a = exp(-d * d * 14.0) * vAlpha;
  if (a < 0.004) discard;
  gl_FragColor = vec4(vColor * a * 0.5, a);
}
`;