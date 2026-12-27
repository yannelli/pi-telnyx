// The superellipse cuts and speech envelope in brand/render-receiver.py. Z is up.
export const rest = 4.85;
const count = 40;
const pitch = (2 * 3.45 - .12) / count;
const thickness = pitch * .58;
const phase = .438;
const sides = 112;
const bevel = 3;

function smooth(a, b, x) {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}

function section(i) {
  const x = (i + .5 - count / 2) * pitch;
  const u = Math.abs(x) / 3.45;
  const top = 1.02 * Math.sqrt(1 - (u * .985) ** 2.6) - .30;
  let bottom = .02 - .30 * u * u;
  const handle = .44 + .06 * u;
  const cup = Math.sqrt(Math.max(0, 1.03 ** 2 - (Math.abs(x) - 2.42) ** 2));
  if (cup > .05) bottom += (-1.28 - bottom) * smooth(0, Math.abs(x) < 2.42 ? .62 : .5, cup / 1.03);
  const middle = (top + bottom) / 2;
  const points = [];
  const curve = v => Math.sign(v) * Math.abs(v) ** (2 / 3);
  for (let j = 0; j < sides; j++) {
    const a = j * 2 * Math.PI / sides;
    const z = curve(Math.sin(a)) * (top - bottom) / 2;
    const flare = cup > .05 ? 1 - smooth(-1.03, .27, middle + z) : 0;
    const width = handle + (Math.max(cup, handle * .55) - handle) * flare;
    points.push({ y: curve(Math.cos(a)) * width, z });
  }
  const d = (i + .5) / count - phase;
  const voice = Math.exp(-((d / .075) ** 2));
  const swell = 1 + .2 * voice * (.55 + .45 * Math.cos(2 * Math.PI * d / .083));
  const width = cup > .05 ? Math.max(cup, handle * .55) : handle;
  return {
    x, middle, points, swell, amber: smooth(.42, .66, voice),
    bounds: [(top - middle) * swell, middle, handle * swell, width * swell],
  };
}

// Sweep two quarter circles around each cut. Pass adjacent outlines to the
// shader so it can compute contact shadows even as the plates twist.
export function mesh() {
  const plates = Array.from({ length: count }, (_, i) => section(i));
  const rings = 2 * (bevel + 1);
  const vertices = new Float32Array(count * (rings * sides + 2) * 12);
  const indices = new Uint16Array(count * rings * sides * 6);
  const radius = thickness * .2;
  const bounds = new Float32Array(plates.flatMap(plate => plate.bounds));
  let v = 0;
  let k = 0;
  for (const [i, { x, middle, points, swell, amber }] of plates.entries()) {
    const start = v / 12;
    for (const sign of [-1, 1]) {
      vertices.set([sign * thickness / 2, 0, 0, sign, 0, 0, i, x, middle, amber, 0, 0], v);
      v += 12;
    }
    for (let r = 0; r < rings; r++) {
      const sign = r <= bevel ? -1 : 1;
      const angle = (sign < 0 ? bevel - r : r - bevel - 1) * Math.PI / (2 * bevel);
      const inset = radius * (1 - Math.cos(angle));
      const dx = sign * (thickness / 2 - radius * (1 - Math.sin(angle)));
      for (let j = 0; j < sides; j++) {
        const p = points[(j + sides - 1) % sides];
        const q = points[(j + 1) % sides];
        const length = Math.hypot(q.z - p.z, q.y - p.y);
        const ny = (q.z - p.z) / length;
        const nz = (p.y - q.y) / length;
        const y = (points[j].y - ny * inset) * swell;
        const z = (points[j].z - nz * inset) * swell;
        const side = Math.cos(angle) / swell;
        vertices.set([dx, y, z, sign * Math.sin(angle), ny * side, nz * side, i, x, middle, amber, i ? 0 : -y / swell, 1], v);
        const a = v / 12;
        const b = j + 1 === sides ? a + 1 - sides : a + 1;
        if (!r) {
          indices.set([start, b, a], k);
          k += 3;
        } else {
          indices.set([a - sides, b - sides, a, a, b - sides, b], k);
          k += 6;
        }
        if (r === rings - 1) {
          indices.set([start + 1, a, b], k);
          k += 3;
        }
        v += 12;
      }
    }
  }
  return { vertices, indices, bounds };
}

// The band isn't central. Give the longer run more speed, not more time.
const centre = Math.round(count * phase - .5);
const arrivals = Array.from({ length: count }, (_, i) => {
  const path = i < centre ? i / centre : (count - 1 - i) / (count - 1 - centre);
  const side = i < centre ? -1 : 1;
  return {
    time: .24 + 1.85 * path ** .78,
    flight: .85 - .38 * Math.sqrt(path),
    reach: -side * Math.min(i < centre ? 2.0 : 2.8, Math.abs(i - centre) * .16),
  };
});

export function motion() {
  const poses = new Float32Array(count * 4);
  return seconds => {
    for (let i = 0; i < count; i++) {
      const { time, flight, reach } = arrivals[i];
      const travel = Math.max(0, Math.min(1, (time - seconds) / flight));
      const age = Math.max(0, seconds - time);
      const side = i < centre ? -1 : 1;
      let recoil = Math.sin(age * 35) * Math.exp(-age * 15);
      // Pass each impact back through three already seated plates.
      for (let n = 1; n <= Math.min(3, Math.abs(i - centre)); n++) {
        const echo = seconds - arrivals[i - n * side].time - .024 * n;
        if (echo > 0 && echo < .12) recoil += Math.sin(echo * Math.PI / .12) * .42 / n;
      }
      const wave = (seconds - 2.11 - Math.abs(i - centre) * .026) / .088;
      const pulse = Math.exp(-wave * wave);
      poses[4 * i] = travel;
      poses[4 * i + 1] = side * (1.65 * travel - .09 * recoil);
      poses[4 * i + 2] = reach * travel + side * (.048 * recoil + .025 * pulse);
      poses[4 * i + 3] = pulse;
    }
    return poses;
  };
}

export function camera(seconds, yaw, tilt) {
  const close = smooth(.15, 2.18, seconds);
  const lock = smooth(1.9, 2.12, seconds) * (1 - smooth(2.12, 2.42, seconds));
  const drift = Math.sin(Math.PI * smooth(2.15, rest, seconds));
  const approach = 1 - close;
  const reach = Math.sin(Math.PI * close);
  const distance = 12.6 + 7.2 * approach - .13 * lock + .1 * drift;
  const x = (-2 - 5 * reach + 1.25 * drift + tilt) * Math.PI / 180;
  const y = (-18 - 3 * approach - drift) * Math.PI / 180;
  const z = (42 + 2 * approach + 4 * reach + 1.2 * drift + yaw) * Math.PI / 180;
  const { cos, sin } = Math;
  function axis(a, b, c) {
    const i = cos(z) * a - sin(z) * b;
    const j = sin(z) * a + cos(z) * b;
    const k = cos(y) * c - sin(y) * i;
    return [cos(y) * i + sin(y) * c, cos(x) * j - sin(x) * k, sin(x) * j + cos(x) * k];
  }
  return {
    turn: [...axis(1, 0, 0), ...axis(0, 1, 0), ...axis(0, 0, 1)],
    distance, shift: .4 - .31 * approach, wide: 1 - smooth(1.6, 2.38, seconds),
  };
}
