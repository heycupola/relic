/**
 * The Relic mark as an object, ray marched in one fragment shader.
 *
 * A round seal split by an r-shaped seam: one half dark metal, the other violet glass with
 * ciphertext inside. Warm light shows only in the seam. `uSeam` parts the halves and `uTilt`
 * turns them.
 */
export const VERTEX_SHADER = `#version 300 es
in vec2 position;
void main() { gl_Position = vec4(position, 0.0, 1.0); }`;

export const FRAGMENT_SHADER = `#version 300 es
precision highp float;

out vec4 color;
uniform vec2 uResolution;
uniform vec2 uTilt;
uniform float uSeam;
uniform float uFov;
uniform sampler2D uText; // ciphertext, in the red channel

const float IOR = 1.47;
const vec3 VIOLET = vec3(0.27, 0.13, 0.80);
const vec3 CIPHER = vec3(0.50, 0.38, 0.90);
const vec3 EMBER = vec3(1.0, 0.34, 0.07);
const vec3 ABSORB = vec3(0.62, 0.74, 0.30);

mat2 rotate(float a) { float c = cos(a), s = sin(a); return mat2(c, -s, s, c); }

// A quadrant with a rounded corner: the r-shaped cut of the mark, at 1 unit = 36 of its units.
float corner(vec2 p, vec2 at, float r) {
  vec2 q = at + r * vec2(1.0, -1.0) - p;
  q.y = -q.y;
  return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r;
}
float outerCut(vec2 p) { return corner(p, vec2(-0.3889, 0.4722), 0.6111); }
float innerCut(vec2 p) { return corner(p, vec2(-0.1667, 0.25), 0.3889); }

float slab(float d, float z, float h, float r) {
  vec2 w = vec2(d, abs(z) - h) + r;
  return min(max(w.x, w.y), 0.0) + length(max(w, 0.0)) - r;
}
float smax(float a, float b, float k) { float h = max(k - abs(a - b), 0.0); return max(a, b) + h * h / (4.0 * k); }

float glass(vec3 p) {
  p.xy -= uSeam * vec2(0.5, -0.5);
  return slab(smax(length(p.xy) - 1.0, innerCut(p.xy), 0.05), p.z, 0.30, 0.085);
}
float metal(vec3 p) {
  p.xy += uSeam * vec2(0.5, -0.5);
  return slab(smax(length(p.xy) - 1.0, -outerCut(p.xy), 0.05), p.z, 0.30, 0.07);
}

// Distances from the two walls of the open seam, both positive inside it.
vec2 walls(vec2 p) {
  vec2 shift = uSeam * vec2(0.5, -0.5);
  return vec2(-outerCut(p + shift), innerCut(p - shift));
}

// A lit plate set back in the seam.
float ember(vec3 p) {
  vec2 w = walls(p.xy);
  return max(max(length(p.xy) - 0.95, -min(w.x, w.y) - 0.01), abs(p.z + 0.14) - 0.04);
}

const vec2 E = vec2(0.0012, -0.0012);
vec3 glassNormal(vec3 p) {
  return normalize(E.xyy * glass(p + E.xyy) + E.yyx * glass(p + E.yyx)
    + E.yxy * glass(p + E.yxy) + E.xxx * glass(p + E.xxx));
}
vec3 metalNormal(vec3 p) {
  return normalize(E.xyy * metal(p + E.xyy) + E.yyx * metal(p + E.yyx)
    + E.yxy * metal(p + E.yxy) + E.xxx * metal(p + E.xxx));
}

// One softbox of the studio.
float softbox(vec3 d, vec3 center, vec2 size, float blur) {
  vec3 c = normalize(center);
  float k = dot(d, c);
  if (k <= 0.0) return 0.0;
  vec3 u = normalize(cross(vec3(0.0, 1.0, 0.001), c));
  vec3 q = d / k - c;
  vec2 a = abs(vec2(dot(q, u), dot(q, cross(c, u)))) - size;
  return smoothstep(blur, -blur, max(a.x, a.y));
}

vec3 studio(vec3 d) {
  vec3 light = mix(vec3(0.004, 0.004, 0.008), vec3(0.035, 0.033, 0.055),
    smoothstep(0.2, 1.0, d.y * 0.5 + 0.5));
  light += 3.2 * softbox(d, vec3(-0.75, 0.75, 0.6), vec2(0.42, 0.55), 0.10);
  light += vec3(0.92, 0.93, 1.0) * 1.5 * softbox(d, vec3(1.0, 0.35, 0.15), vec2(0.10, 0.9), 0.05);
  light += VIOLET * 1.5 * softbox(d, vec3(0.5, -0.8, -0.5), vec2(0.8, 0.5), 0.35);
  light += vec3(0.8, 0.85, 1.0) * 0.7 * softbox(d, vec3(-1.0, 0.1, -0.7), vec2(0.18, 1.2), 0.12);
  return light;
}

// Ciphertext is brightest next to the seam and fades into the glass.
float lettering(vec3 p) {
  float ink = texture(uText, vec2(p.x, -p.y) * 0.5 + 0.5).r;
  return ink * (0.4 + 0.75 * exp(-max(-innerCut(p.xy), 0.0) * 2.4)) * smoothstep(0.98, 0.86, length(p.xy));
}

vec3 shadeMetal(vec3 p, vec3 rd) {
  vec3 n = metalNormal(p);
  vec3 r = reflect(rd, n);
  // Turned on a lathe: fine rings spread the reflection along the radius.
  float ring = fract(sin(floor(length(p.xy) * 420.0) * 12.9898) * 43758.5453) - 0.5;
  vec3 rough = normalize(r + n * 0.35 + ring * 0.05);
  float rim = pow(1.0 - max(dot(-rd, n), 0.0), 5.0);
  vec3 c = studio(r) * mix(vec3(0.17, 0.16, 0.21), vec3(1.0), rim * 0.8);
  c += vec3(0.25, 0.24, 0.31) * studio(rough);
  c += vec3(0.020, 0.018, 0.032) * smoothstep(-0.9, 0.9, p.y - p.x);
  float edge = max(outerCut(p.xy + uSeam * vec2(0.5, -0.5)), 0.0);
  float wall = 1.0 - max(n.z, 0.0);
  return c + EMBER * exp(-edge * 10.0) * (0.12 + 0.85 * wall * wall);
}

vec3 shadeGlass(vec3 p, vec3 rd) {
  vec3 n = glassNormal(p);
  float fresnel = 0.04 + 0.96 * pow(1.0 - max(dot(-rd, n), 0.0), 5.0);
  vec3 inside = vec3(0.0);
  vec3 dir = refract(rd, n, 1.0 / IOR);
  float through = 1.0;
  float travelled = 0.0;
  vec3 from = p;

  for (int bounce = 0; bounce < 3; bounce++) {
    float s = 0.03;
    for (int i = 0; i < 34; i++) {
      float d = -glass(from + dir * s);
      if (d < 0.0008) break;
      s += max(d * 0.95, 0.002);
      if (s > 4.0) break;
    }

    // Two sheets of text; the far one is a faint echo that gives the block depth.
    for (int sheet = 0; sheet < 2; sheet++) {
      float t = ((sheet == 0 ? 0.05 : -0.16) - from.z) / dir.z;
      if (t <= 0.0 || t >= s) continue;
      vec3 x = from + dir * t;
      float ink = lettering(sheet == 0 ? x : vec3(x.x * 0.98 + 0.03, x.y + 0.07, x.z));
      float alpha = clamp(ink * (sheet == 0 ? 1.0 : 0.12), 0.0, 1.0) * through;
      inside += CIPHER * alpha * 1.6 * exp(-ABSORB * travelled * 0.5);
      through *= 1.0 - alpha * 0.9;
    }

    vec3 middle = from + dir * s * 0.5;
    float depth = max(-innerCut(middle.xy - uSeam * vec2(0.5, -0.5)), 0.0);
    inside += VIOLET * 0.34 * exp(-depth * 0.9) * s * through;
    inside += EMBER * 0.75 * exp(-depth * 8.0) * s * through;

    from += dir * s;
    travelled += s;
    vec3 wall = -glassNormal(from);
    vec3 exit = refract(dir, wall, IOR);
    if (dot(exit, exit) > 0.01) {
      float mirror = 0.04 + 0.96 * pow(1.0 - max(dot(-dir, wall), 0.0), 5.0);
      vec3 split = vec3(studio(normalize(exit + wall * 0.03)).r, studio(exit).g,
        studio(normalize(exit - wall * 0.03)).b);
      inside += split * exp(-ABSORB * travelled) * through * (1.0 - mirror) * 0.9;
      through *= mirror;
      if (through < 0.06) break;
    }
    dir = reflect(dir, wall);
    from += dir * 0.01;
  }
  return studio(reflect(rd, n)) * fresnel * 1.25 + inside * (1.0 - fresnel);
}

void main() {
  vec2 uv = (gl_FragCoord.xy * 2.0 - uResolution) / uResolution.y;
  vec3 ro = vec3(0.0, 0.0, 5.2);
  vec3 rd = normalize(vec3(uv * uFov, -1.0));
  ro.yz *= rotate(uTilt.y); rd.yz *= rotate(uTilt.y);
  ro.xz *= rotate(uTilt.x); rd.xz *= rotate(uTilt.x);
  

  // Skip rays that miss the seal's bounding sphere.
  float b = dot(ro, rd);
  float disc = b * b - dot(ro, ro) + 1.4;
  color = vec4(0.0);
  if (disc < 0.0) return;

  float t = max(-b - sqrt(disc), 0.0);
  int part = -1;
  for (int i = 0; i < 90; i++) {
    vec3 p = ro + rd * t;
    float g = glass(p), m = metal(p), e = ember(p);
    float d = min(min(g, m), e);
    if (d < 0.0006) { part = d == e ? 2 : d == g ? 0 : 1; break; }
    t += d * 0.85;
    if (t > 8.0) break;
  }
  if (part < 0) return;

  vec3 p = ro + rd * t;
  vec3 c;
  if (part == 2) {
    // The plate is a light, so it skips the tone curve and keeps the brand's ember.
    vec2 w = max(walls(p.xy), 0.0);
    float core = min(w.x, w.y) / max(w.x + w.y, 0.001) * 2.0;
    c = mix(vec3(0.62, 0.27, 0.07), vec3(1.0, 0.63, 0.25), smoothstep(0.0, 0.55, core));
    c = mix(c, vec3(1.0, 0.87, 0.67), 0.75 * smoothstep(0.6, 1.0, core));
    c *= 0.45 + 0.55 * smoothstep(1.0, 0.6, length(p.xy));
  } else {
    c = part == 0 ? shadeGlass(p, rd) : shadeMetal(p, rd);
    c = clamp((c * (2.51 * c + 0.03)) / (c * (2.43 * c + 0.59) + 0.14), 0.0, 1.0);
    c = pow(c, vec3(1.0 / 1.5));
  }
  c += (fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453) - 0.5) * 0.012;
  color = vec4(c, 1.0);
}`;
