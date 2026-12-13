/**
 * 一體連接棒：連接棒和葉根轉接件合成一個零件。
 * 貼合曲面直接用 model.js 的 station／surfaceZ（跟葉片同一套公式），不把扭角寫死。
 * 內端尖頭沿用核准過的 7 片輪轂角度，所以同一種內端放得進 3–7 片的定位片槽。
 * 立體聯集用 vendor 裡的 manifold-3d，只在這個功能打開時才載入。
 */
import earcut from '../vendor/earcut.esm.js';
import { clamp, smoothstep, station, surfaceZ, bladeSvgStart } from './model.js';

export const ROD = Object.freeze({
  sIn: 12.8,
  rEnd: 72.7,
  rHole: 23.5,
  m4r: 2.15,
  rDisc: 30,
  rJoin: 34,
  rRamp0: 30.3,
  rFull: 38,
  wFull: 21,
  tFull: 17,
  corner: 1.2,
  barW: 15,
  barT: 10,
  fillet: 3,
  /** 內端平頭半寬（mm）。7 片尖頭、R3 圓角，對過核准 STL。 */
  flatHalf: 1.8375,
  tipHalfAngle: Math.PI / 7,
  shift: 25,
  win: 16,
  barR: 40,
  barGw: 6,
  barGt: 3,
  barClr: 0.2,
  minFloor: 2.6,
  slotW: 15.4,
  slotT: 10.4,
  plaGPerCm3: 1.24
});

const DECIDED = { 3: 0, 4: 0, 5: 0, 6: 2, 7: 4.3 };
/** 束帶槽：開在迎風側平面（螺帽壓的那面），不切鞍座、不經過孔、不經過最細的 R30.3。 */
export const STRAP = Object.freeze({ radius: 58, width: 6, depth: 1.5 });
const GROOVE_W = ROD.barGw + 2 * ROD.barClr;
const GROOVE_D = ROD.barGt + ROD.barClr;

let manifoldApi = null;
let manifoldLoading = null;

export async function initManifold() {
  if (manifoldApi) return manifoldApi;
  if (!manifoldLoading) {
    manifoldLoading = (async () => {
      const imported = await import('../vendor/manifold.js');
      const factory = imported.default || imported;
      const api = await factory();
      api.setup();
      manifoldApi = api;
      return api;
    })();
  }
  return manifoldLoading;
}

function linspace(a, b, n) {
  if (n <= 1) return [a];
  const out = new Array(n);
  for (let i = 0; i < n; i++) out[i] = a + (b - a) * i / (n - 1);
  return out;
}

/** 與 numpy.arange(start, stop, step) 相同：不含 stop。 */
function arange(start, stop, step) {
  const out = [];
  const count = Math.floor((stop - start) / step + 1e-9);
  for (let i = 0; i < count; i++) out.push(start + i * step);
  if (out.length && out[out.length - 1] >= stop - 1e-8) out.pop();
  return out;
}

function shoelace(poly) {
  let s = 0;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i], b = poly[(i + 1) % poly.length];
    s += a[0] * b[1] - b[0] * a[1];
  }
  return s / 2;
}

function dedupe(poly) {
  const out = [];
  for (const p of poly) {
    const q = out[out.length - 1];
    if (!q || Math.hypot(p[0] - q[0], p[1] - q[1]) > 1e-6) out.push(p);
  }
  if (out.length > 1 && Math.hypot(out[0][0] - out[out.length - 1][0], out[0][1] - out[out.length - 1][1]) < 1e-6) out.pop();
  return out;
}

function ensureCcw(poly) {
  return shoelace(poly) < 0 ? poly.slice().reverse() : poly;
}

function segSeg(p, q, a, b) {
  const rx = q[0] - p[0], ry = q[1] - p[1];
  const sx = b[0] - a[0], sy = b[1] - a[1];
  const den = rx * sy - ry * sx;
  if (Math.abs(den) < 1e-12) return null;
  const t = ((a[0] - p[0]) * sy - (a[1] - p[1]) * sx) / den;
  const u = ((a[0] - p[0]) * ry - (a[1] - p[1]) * rx) / den;
  if (t < -1e-6 || t > 1 + 1e-6 || u < -1e-6 || u > 1 + 1e-6) return null;
  return [p[0] + t * rx, p[1] + t * ry];
}

function closestHit(p, q, poly) {
  let best = null, bestD = Infinity;
  for (let i = 0; i < poly.length; i++) {
    const hit = segSeg(p, q, poly[i], poly[(i + 1) % poly.length]);
    if (!hit) continue;
    const d = (hit[0] - p[0]) ** 2 + (hit[1] - p[1]) ** 2;
    if (d > 1e-10 && d < bestD) { bestD = d; best = hit; }
  }
  return best;
}

function centroid(poly) {
  let x = 0, y = 0;
  for (const p of poly) { x += p[0]; y += p[1]; }
  return [x / poly.length, y / poly.length];
}

function arc(cx, cy, r, a0, a1, n) {
  const out = [];
  for (let i = 0; i <= n; i++) {
    const a = a0 + (a1 - a0) * i / n;
    out.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]);
  }
  return out;
}

/** 內端平面外形，座標 (橫向, 半徑)，原點在棒中心線。 */
export function rodPlanformLocal() {
  const { fillet: R, flatHalf, tipHalfAngle: alpha, barW, rJoin, sIn } = ROD;
  const half = barW / 2;
  const tipCy = sIn + R;
  const L = (half - R - flatHalf) / Math.sin(alpha);
  const shoulderCy = tipCy + L * Math.cos(alpha);
  const right = [
    ...arc(flatHalf, tipCy, R, -Math.PI / 2, -alpha, 16),
    ...arc(half - R, shoulderCy, R, -alpha, 0, 8).slice(1),
    [half, rJoin]
  ];
  const left = right.map(([x, y]) => [-x, y]).reverse();
  return dedupe([...right, ...left]);
}

function makeBlade(c, extra) {
  const R0 = bladeSvgStart(c);
  const tip = c.stations[c.stations.length - 1].y;
  const chord = (R) => station(c, R).chord;
  const twist = (R) => station(c, R).twist;
  const zu = (R, x) => {
    const ch = chord(R);
    return surfaceZ(c, R, x, ch);
  };
  const world = (R, x, z) => {
    const th = (twist(R) + extra) * Math.PI / 180;
    const xa = chord(R) * c.twistAxis / 100;
    const dx = x - xa;
    const co = Math.cos(th), si = Math.sin(th);
    return [xa + dx * co + z * si, -dx * si + z * co];
  };
  const bottom = (R, x, off = 0) => {
    const h = 0.05;
    const z0 = zu(R, x);
    const dz = (zu(R, x + h) - zu(R, x - h)) / (2 * h);
    let nx = -dz, nz = 1;
    const mag = Math.hypot(nx, nz) || 1;
    nx /= mag; nz /= mag;
    return world(R, x + off * nx, z0 + off * nz);
  };
  const normal = (R, x) => {
    const a = bottom(R, x, 0), b = bottom(R, x, 1);
    return [b[0] - a[0], b[1] - a[1]];
  };
  return { c, extra, R0, tip, chord, twist, zu, world, bottom, normal };
}

function rectDist(p, cx, cz, hw, ht) {
  const adx = Math.abs(p[0] - cx), adz = Math.abs(p[1] - cz);
  if (adx < hw && adz < ht) return -Math.min(hw - adx, ht - adz);
  return Math.hypot(Math.max(adx - hw, 0), Math.max(adz - ht, 0));
}

export function formulaExtra(c, N, gap = 2) {
  const B = makeBlade(c, 0);
  for (let i = 0; i <= 600; i++) {
    const ex = Math.round(i * 0.1 * 10) / 10;
    let ok = true;
    for (let R = B.R0; R <= B.tip + 1e-6; R += 5) {
      const st = station(c, Math.min(R, B.tip));
      const span = 2 * Math.PI * Math.min(R, B.tip) / N - st.chord * Math.cos((st.twist + ex) * Math.PI / 180);
      if (span < gap - 1e-9) { ok = false; break; }
    }
    if (ok) return ex;
  }
  return 60;
}

function negatedTwistConfig(c) {
  return { ...c, stations: c.stations.map((s) => ({ ...s, twist: -Number(s.twist) })) };
}

export function extraFor(c, N, mode = 'table') {
  const count = Math.min(6, Math.max(3, Math.round(N)));
  if (mode === 'gap') return { extra: formulaExtra(c, count), source: '自動（相鄰葉根縫至少 2 mm）', count };
  const B = makeBlade(c, 0);
  const st = station(c, B.R0);
  if (Math.abs(st.twist - 61.9) < 0.1 && Math.abs(st.chord - 73) < 0.1) {
    return { extra: DECIDED[count], source: '預設表（這組葉片用已確認的角度）', count };
  }
  return { extra: formulaExtra(c, count), source: '公式（葉片參數改了，改以葉根縫至少 2 mm 重算）', count };
}

function solveH(B, xF, gx) {
  const rcOf = (h) => {
    const p = B.bottom(B.R0, xF, 0);
    const n = B.normal(B.R0, xF);
    return [p[0] - h * n[0], p[1] - h * n[1]];
  };
  const fm = (h) => {
    const rc = rcOf(h);
    let m = Infinity;
    for (let i = 0; i < 161; i++) {
      const x = gx[0] + (gx[gx.length - 1] - gx[0]) * i / 160;
      const p = B.bottom(ROD.barR, x, -GROOVE_D);
      m = Math.min(m, rectDist(p, rc[0], rc[1], ROD.slotW / 2, ROD.slotT / 2));
    }
    return m;
  };
  let lo = 0, hi = 40;
  for (let i = 0; i < 50; i++) {
    const mid = (lo + hi) / 2;
    if (fm(mid) >= ROD.minFloor) hi = mid;
    else lo = mid;
  }
  return { h: hi, rc: rcOf(hi) };
}

function rrect(x0, x1, z0, z1, r, seg = 5) {
  const rr = Math.min(r, (x1 - x0) / 2 - 1e-4, (z1 - z0) / 2 - 1e-4);
  const corners = [[x1 - rr, z0 + rr, -Math.PI / 2], [x1 - rr, z1 - rr, 0], [x0 + rr, z1 - rr, Math.PI / 2], [x0 + rr, z0 + rr, Math.PI]];
  const pts = [];
  for (const [cx, cz, a0] of corners) {
    for (let i = 0; i < seg; i++) {
      const a = a0 + (Math.PI / 2) * i / seg;
      pts.push([cx + rr * Math.cos(a), cz + rr * Math.sin(a)]);
    }
  }
  return pts;
}

function rampS(R) {
  return smoothstep((R - ROD.rRamp0) / (ROD.rFull - ROD.rRamp0));
}

function rectAt(R, xr, zr, shrink = 0) {
  const s = rampS(R);
  const hw = ROD.barW / 2 + (ROD.wFull / 2 - ROD.barW / 2) * s;
  const th = ROD.barT + (ROD.tFull - ROD.barT) * s;
  const rad = Math.max(ROD.corner - shrink, 0.3);
  return rrect(xr - hw + shrink, xr + hw - shrink, zr - ROD.barT / 2 + shrink, zr - ROD.barT / 2 + th - shrink, rad);
}

export function signedVolume(positions, indices) {
  let v = 0;
  for (let i = 0; i < indices.length; i += 3) {
    const ia = indices[i] * 3, ib = indices[i + 1] * 3, ic = indices[i + 2] * 3;
    const ax = positions[ia], ay = positions[ia + 1], az = positions[ia + 2];
    const bx = positions[ib], by = positions[ib + 1], bz = positions[ib + 2];
    const cx = positions[ic], cy = positions[ic + 1], cz = positions[ic + 2];
    v += ax * (by * cz - bz * cy) + bx * (cy * az - cz * ay) + cx * (ay * bz - az * by);
  }
  return v / 6;
}

function loft(api, sections, ys) {
  const n = sections[0].length;
  for (const s of sections) {
    if (s.length !== n) throw new Error('斷面點數不一致，無法接成實體。');
  }
  const verts = new Float32Array(sections.length * n * 3);
  let p = 0;
  for (let k = 0; k < ys.length; k++) {
    const y = ys[k];
    for (const [x, z] of sections[k]) {
      verts[p++] = x;
      verts[p++] = y;
      verts[p++] = z;
    }
  }
  const faces = [];
  const K = ys.length;
  for (let k = 0; k < K - 1; k++) {
    const a0 = k * n, b0 = (k + 1) * n;
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      faces.push(a0 + i, a0 + j, b0 + j, a0 + i, b0 + j, b0 + i);
    }
  }
  const cap = (section, offset, reverse) => {
    const tris = api.triangulate([section]);
    for (const t of tris) {
      if (reverse) faces.push(offset + t[2], offset + t[1], offset + t[0]);
      else faces.push(offset + t[0], offset + t[1], offset + t[2]);
    }
  };
  cap(sections[0], 0, true);
  cap(sections[K - 1], (K - 1) * n, false);
  let indices = Uint32Array.from(faces);
  if (signedVolume(verts, indices) < 0) {
    const flipped = new Uint32Array(indices.length);
    for (let i = 0; i < indices.length; i += 3) {
      flipped[i] = indices[i];
      flipped[i + 1] = indices[i + 2];
      flipped[i + 2] = indices[i + 1];
    }
    indices = flipped;
  }
  const mesh = new api.Mesh({ numProp: 3, vertProperties: verts, triVerts: indices });
  return new api.Manifold(mesh);
}

function box(api, x0, y0, z0, x1, y1, z1) {
  return api.Manifold.cube([x1 - x0, y1 - y0, z1 - z0]).translate([x0, y0, z0]);
}

function drop(...objs) {
  for (const o of objs) {
    try { o?.delete?.(); } catch { /* already freed */ }
  }
}

export function boundsOf(positions) {
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (let i = 0; i < positions.length; i += 3) {
    const x = positions[i], y = positions[i + 1], z = positions[i + 2];
    if (x < minX) minX = x; if (x > maxX) maxX = x;
    if (y < minY) minY = y; if (y > maxY) maxY = y;
    if (z < minZ) minZ = z; if (z > maxZ) maxZ = z;
  }
  return { minX, maxX, minY, maxY, minZ, maxZ };
}

/** 繞 Y 軸轉 180°（剛體旋轉，不改變左右手性，三角形方向不用反）。 */
export function rotateMeshY180(mesh) {
  const src = mesh.positions;
  const positions = new Float32Array(src.length);
  for (let i = 0; i < src.length; i += 3) {
    positions[i] = -src[i];
    positions[i + 1] = src[i + 1];
    positions[i + 2] = -src[i + 2];
  }
  return { positions, indices: Uint32Array.from(mesh.indices) };
}

function mirrorMeshZ(mesh, z0) {
  const src = mesh.positions;
  const positions = new Float32Array(src.length);
  for (let i = 0; i < src.length; i += 3) {
    positions[i] = src[i];
    positions[i + 1] = src[i + 1];
    positions[i + 2] = 2 * z0 - src[i + 2];
  }
  const indices = new Uint32Array(mesh.indices.length);
  for (let i = 0; i < mesh.indices.length; i += 3) {
    indices[i] = mesh.indices[i];
    indices[i + 1] = mesh.indices[i + 2];
    indices[i + 2] = mesh.indices[i + 1];
  }
  return { positions, indices };
}

export function translateMesh(mesh, dx, dy, dz) {
  const src = mesh.positions;
  const positions = new Float32Array(src.length);
  for (let i = 0; i < src.length; i += 3) {
    positions[i] = src[i] + dx;
    positions[i + 1] = src[i + 1] + dy;
    positions[i + 2] = src[i + 2] + dz;
  }
  return { positions, indices: mesh.indices };
}

export function orientPrint(mesh) {
  // 組裝時平的那面在 +z（迎風）。列印把這面翻到床上，曲面朝上。
  // 用「繞 Y 軸轉 180°」翻面（x、z 都反號），不能只把 z 反號：只反 z 是鏡射，
  // 印出來的棒會變成左右相反的鏡像件，翻回去裝時孔位與曲面都對不上（v1.6.0 的錯誤，v1.6.1 修正）。
  const flipped = rotateMeshY180(mesh);
  const b = boundsOf(flipped.positions);
  const dx = -(b.minX + b.maxX) / 2;
  const dz = -b.minZ;
  return { mesh: translateMesh(flipped, dx, 0, dz), dx, dz, flipped: true };
}

/** 預覽用的葉片網格，跟列印擺法的棒對齊（先沿方條中間面鏡射，再跟棒一起翻到床上）。 */
export function alignBladeToPrintedRod(bladeMesh, zr, printShift) {
  const assembled = mirrorMeshZ(bladeMesh, zr);
  const flipped = rotateMeshY180(assembled);
  return translateMesh(flipped, printShift.dx, 0, printShift.dz);
}

export function manifoldMesh(man) {
  const m = man.getMesh();
  const np = m.numProp || 3;
  const src = m.vertProperties;
  const count = src.length / np;
  const positions = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    positions[i * 3] = src[i * np];
    positions[i * 3 + 1] = src[i * np + 1];
    positions[i * 3 + 2] = src[i * np + 2];
  }
  return { positions, indices: Uint32Array.from(m.triVerts) };
}

function sampleSurface(mesh, n) {
  const { positions, indices } = mesh;
  const areas = [];
  let total = 0;
  for (let i = 0; i < indices.length; i += 3) {
    const ia = indices[i] * 3, ib = indices[i + 1] * 3, ic = indices[i + 2] * 3;
    const ax = positions[ia], ay = positions[ia + 1], az = positions[ia + 2];
    const bx = positions[ib], by = positions[ib + 1], bz = positions[ib + 2];
    const cx = positions[ic], cy = positions[ic + 1], cz = positions[ic + 2];
    const abx = bx - ax, aby = by - ay, abz = bz - az;
    const acx = cx - ax, acy = cy - ay, acz = cz - az;
    const area = 0.5 * Math.hypot(aby * acz - abz * acy, abz * acx - abx * acz, abx * acy - aby * acx);
    areas.push(area);
    total += area;
  }
  const pts = new Float32Array(n * 3);
  for (let s = 0; s < n; s++) {
    let pick = Math.random() * total;
    let tri = areas.length - 1;
    for (let i = 0; i < areas.length; i++) {
      pick -= areas[i];
      if (pick <= 0) { tri = i; break; }
    }
    let u = Math.random(), v = Math.random();
    if (u + v > 1) { u = 1 - u; v = 1 - v; }
    const ia = indices[tri * 3] * 3, ib = indices[tri * 3 + 1] * 3, ic = indices[tri * 3 + 2] * 3;
    const w = 1 - u - v;
    pts[s * 3] = w * positions[ia] + u * positions[ib] + v * positions[ic];
    pts[s * 3 + 1] = w * positions[ia + 1] + u * positions[ib + 1] + v * positions[ic + 1];
    pts[s * 3 + 2] = w * positions[ia + 2] + u * positions[ib + 2] + v * positions[ic + 2];
  }
  return pts;
}

function rotateZ(x, y, z, ang) {
  const co = Math.cos(ang), si = Math.sin(ang);
  return [co * x - si * y, si * x + co * y, z];
}

function minPointDistance(a, b) {
  let best = Infinity;
  for (let i = 0; i < a.length; i += 3) {
    const x = a[i], y = a[i + 1], z = a[i + 2];
    for (let j = 0; j < b.length; j += 3) {
      const dx = x - b[j], dy = y - b[j + 1], dz = z - b[j + 2];
      const d = dx * dx + dy * dy + dz * dz;
      if (d < best) best = d;
    }
  }
  return Math.sqrt(best);
}

/** 零件繞輪轂轉一格之後，兩支棒表面最近的距離（mm）。重疊時回傳負的重疊體積提示由呼叫端另計。 */
export function neighborGap(mesh, xr, zr, count, samples = 8000) {
  const shifted = translateMesh(mesh, -xr, 0, -zr + ROD.barT / 2);
  const pts = sampleSurface(shifted, samples);
  const ang = 2 * Math.PI / count;
  const rot = new Float32Array(pts.length);
  for (let i = 0; i < pts.length; i += 3) {
    const p = rotateZ(pts[i], pts[i + 1], pts[i + 2], ang);
    rot[i] = p[0]; rot[i + 1] = p[1]; rot[i + 2] = p[2];
  }
  return minPointDistance(pts, rot, 1.5);
}

function sectionArea(api, part, radius) {
  const turned = part.rotate(90, 0, 0);
  const slice = turned.slice(radius);
  const polys = slice.toPolygons();
  let area = 0;
  for (const poly of polys) area += Math.abs(shoelace(poly));
  drop(turned, slice);
  return area;
}

function buildSections(B, xr, zr, gx) {
  const ysB = [...arange(ROD.rRamp0, ROD.rEnd, 0.5), ROD.rEnd];
  const block = ysB.map(R => rectAt(R, xr, zr, 0));
  const ysS = [...arange(B.R0, ROD.rEnd, 0.5), ROD.rEnd];
  const saddle = [];
  for (const R of ysS) {
    const cur = gx.map(x => B.bottom(R, x, 0));
    const inner = rectAt(R, xr, zr, 0.5);
    const cen = centroid(inner);
    const q = closestHit(cur[0], cen, inner);
    if (!q) throw new Error('貼合面接不上棒身，請把根部扭角改小一點，或改片數再試。');
    let zLow = zr - ROD.barT / 2 - 2;
    for (const p of cur) zLow = Math.min(zLow, p[1] - 1);
    const poly = dedupe([...cur, [cur[cur.length - 1][0], zLow], [cen[0], zLow], q]);
    if (poly.length < 4) throw new Error('貼合斷面太少，無法做成實體。');
    saddle.push(poly);
  }
  if (shoelace(saddle[0]) < 0) {
    for (let i = 0; i < saddle.length; i++) saddle[i] = saddle[i].slice().reverse();
  }
  const ysC = [ROD.rRamp0 - 1, ...ysS, ROD.rEnd + 0.5];
  const clips = [];
  for (const R of ysC) {
    const Re = Math.min(Math.max(R, B.R0), ROD.rEnd);
    const cur = gx.map(x => B.bottom(Re, x, 0));
    const n0 = B.normal(Re, gx[0]);
    const n1 = B.normal(Re, gx[gx.length - 1]);
    let t0x = cur[1][0] - cur[0][0], t0z = cur[1][1] - cur[0][1];
    let t1x = cur[cur.length - 1][0] - cur[cur.length - 2][0], t1z = cur[cur.length - 1][1] - cur[cur.length - 2][1];
    const m0 = Math.hypot(t0x, t0z) || 1, m1 = Math.hypot(t1x, t1z) || 1;
    t0x /= m0; t0z /= m0; t1x /= m1; t1z /= m1;
    const ext0 = [cur[0][0] - 40 * t0x, cur[0][1] - 40 * t0z];
    const ext1 = [cur[cur.length - 1][0] + 40 * t1x, cur[cur.length - 1][1] + 40 * t1z];
    const poly = dedupe([
      ext0,
      ...cur,
      ext1,
      [ext1[0] - 60 * n1[0], ext1[1] - 60 * n1[1]],
      [ext0[0] - 60 * n0[0], ext0[1] - 60 * n0[1]]
    ]);
    clips.push(poly);
  }
  if (shoelace(clips[0]) < 0) {
    for (let i = 0; i < clips.length; i++) clips[i] = clips[i].slice().reverse();
  }
  return { ysB, block, ysS, saddle, ysC, clips };
}

/**
 * 做出一支連接棒。回傳組裝座標的網格（輪轂中心在原點）和躺著印的網格（棒後面貼在 z=0）。
 */
function mirrorManifoldZ(api, man, z0) {
  const mesh = manifoldMesh(man);
  const mirrored = mirrorMeshZ(mesh, z0);
  return new api.Manifold(new api.Mesh({
    numProp: 3,
    vertProperties: mirrored.positions,
    triVerts: mirrored.indices
  }));
}

export async function buildRod(c, N, mode = 'table', holeMode = 'm4', opts = {}) {
  // opts.forPrintedBlade：給「列印葉片＋連接棒一體」用，不開巴沙木用的橫條槽與束帶槽（翼型會補滿那一帶）。
  const forPrintedBlade = Boolean(opts.forPrintedBlade);
  const api = await initManifold();
  const chosen = extraFor(c, N, mode);
  // 扭角與多斜角取負後照原方式長棒，再沿方條中間面前後鏡射。弦線扭角不變，彎曲方向反過來，凹面改朝迎風。
  const B = makeBlade(negatedTwistConfig(c), -chosen.extra);
  const xF = B.chord(B.R0) * c.twistAxis / 100 + ROD.shift;
  const gx = linspace(xF - ROD.win, xF + ROD.win, 41);
  const { h, rc } = solveH(B, xF, gx);
  const xr = rc[0], zr = rc[1];
  const plan = ensureCcw(rodPlanformLocal().map(([x, y]) => [xr + x, y]));
  let bar = api.Manifold.extrude([plan], ROD.barT).translate([0, 0, zr - ROD.barT / 2]);
  const useM3 = holeMode === 'm3';
  if (useM3) {
    // 一體輪轂：2 個 Ø3.4。座標 (橫向, 半徑)，與棒外形同一套，棒沿 +Y 時橫向 −0.8 在 −X。
    for (const [rad, lat] of [[17.6, -0.8], [24.2, 2.8]]) {
      const hole = api.Manifold.cylinder(ROD.barT + 2, 1.7, 1.7, 64).translate([xr + lat, rad, zr - ROD.barT / 2 - 1]);
      const next = bar.subtract(hole);
      bar.delete();
      hole.delete();
      bar = next;
    }
  } else {
    const hole = api.Manifold.cylinder(ROD.barT + 2, ROD.m4r, ROD.m4r, 64).translate([xr, ROD.rHole, zr - ROD.barT / 2 - 1]);
    const barHoled = bar.subtract(hole);
    drop(bar, hole);
    bar = barHoled;
  }
  const sec = buildSections(B, xr, zr, gx);
  const blk = loft(api, sec.block, sec.ysB);
  const saddle = loft(api, sec.saddle, sec.ysS);
  const clip = loft(api, sec.clips, sec.ysC);
  const keep = box(api, xr - 60, 0, zr - 60, xr + 60, ROD.rRamp0 - 1, zr + 60);
  const united = api.Manifold.union([bar, blk, saddle]);
  const limiter = clip.add(keep);
  let part = united.intersect(limiter);
  drop(bar, blk, saddle, clip, keep, united, limiter);
  const rear = box(api, xr - 100, -5, zr - ROD.barT / 2, xr + 100, ROD.rEnd + 5, zr + 80);
  const trimmed = part.intersect(rear);
  drop(part, rear);
  part = trimmed;
  const gxs = linspace(gx[0] - 8, gx[gx.length - 1] + 8, 61);
  const top = gxs.map(x => B.bottom(ROD.barR, x, 2.5));
  const flo = gxs.map(x => B.bottom(ROD.barR, x, -GROOVE_D));
  let groovePoly = dedupe([...top, ...flo.reverse()]);
  groovePoly = ensureCcw(groovePoly);
  const groove = loft(api, [groovePoly, groovePoly], [ROD.barR - GROOVE_W / 2, ROD.barR + GROOVE_W / 2]);
  if (forPrintedBlade) {
    drop(groove);
  } else {
    const cut = part.subtract(groove);
    drop(part, groove);
    part = cut;
  }
  const areas = {};
  for (const R of [30.3, 33, 35, 40, STRAP.radius]) areas[R] = sectionArea(api, part, R);
  const minShank = Math.min(areas[30.3], areas[33]);
  const mirrored = mirrorManifoldZ(api, part, zr);
  drop(part);
  part = mirrored;
  const strap = box(
    api,
    xr - ROD.wFull / 2 - 1,
    STRAP.radius - STRAP.width / 2,
    zr + ROD.barT / 2 - STRAP.depth,
    xr + ROD.wFull / 2 + 1,
    STRAP.radius + STRAP.width / 2,
    zr + ROD.barT / 2 + 2
  );
  if (forPrintedBlade) {
    drop(strap);
  } else {
    const strapped = part.subtract(strap);
    drop(part, strap);
    part = strapped;
  }
  const assembly = manifoldMesh(part);
  areas[STRAP.radius] = sectionArea(api, part, STRAP.radius);
  drop(part);
  const printed = orientPrint(assembly);
  const b = boundsOf(printed.mesh.positions);
  const volume = Math.abs(signedVolume(assembly.positions, assembly.indices));
  const info = {
    count: chosen.count,
    extra: chosen.extra,
    source: chosen.source,
    h: h,
    xr, zr, xF,
    chordAtRoot: B.chord(B.R0),
    twistAtRoot: makeBlade(c, 0).twist(B.R0),
    twistAtEnd: makeBlade(c, 0).twist(ROD.rEnd),
    fixedPointRatio: xF / B.chord(B.R0) * 100,
    length: ROD.rEnd - ROD.sIn,
    extents: [b.maxX - b.minX, b.maxY - b.minY, b.maxZ - b.minZ],
    volume,
    weight: volume * ROD.plaGPerCm3 / 1000,
    areas,
    minShankArea: minShank,
    yMin: b.minY,
    yMax: b.maxY,
    holeMode: useM3 ? 'm3' : 'm4'
  };
  return { assembly, printed: printed.mesh, printShift: { dx: printed.dx, dz: printed.dz }, info };
}

export function shiftMesh(mesh, dx, dy, dz) {
  return translateMesh(mesh, dx, dy, dz);
}

/** 預覽用的巴沙木片（凹面貼連接棒）。只畫葉根附近，方便看貼合。 */
export function previewBladeMesh(c, extra, y0, y1, step = 2) {
  const B = makeBlade(c, extra);
  const ys = [...arange(y0, y1, step), y1];
  const nx = 28;
  const sections = ys.map(R => {
    const ch = B.chord(R);
    const upper = [];
    const lower = [];
    for (let i = 0; i <= nx; i++) {
      const x = ch * i / nx;
      upper.push(B.world(R, x, B.zu(R, x)));
      lower.push(B.world(R, x, B.zu(R, x) + c.wood));
    }
    return [...upper, ...lower.reverse()];
  });
  const n = sections[0].length;
  const positions = new Float32Array(ys.length * n * 3);
  let p = 0;
  for (let k = 0; k < ys.length; k++) {
    for (const [x, z] of sections[k]) {
      positions[p++] = x;
      positions[p++] = ys[k];
      positions[p++] = z;
    }
  }
  const indices = [];
  for (let k = 0; k < ys.length - 1; k++) {
    const a0 = k * n, b0 = (k + 1) * n;
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      indices.push(a0 + i, a0 + j, b0 + j, a0 + i, b0 + j, b0 + i);
    }
  }
  const cap = (section, offset, reverse) => {
    const flat = [];
    for (const [x, z] of section) flat.push(x, z);
    const tris = earcut(flat);
    for (let i = 0; i < tris.length; i += 3) {
      if (reverse) indices.push(offset + tris[i], offset + tris[i + 2], offset + tris[i + 1]);
      else indices.push(offset + tris[i], offset + tris[i + 1], offset + tris[i + 2]);
    }
  };
  cap(sections[0], 0, shoelace(sections[0]) > 0);
  cap(sections[sections.length - 1], (ys.length - 1) * n, shoelace(sections[sections.length - 1]) < 0);
  return { positions, indices: Uint32Array.from(indices) };
}

/**
 * 凹面朝向與離前板的距離。
 * 凹面法線的軸向分量：正值表示凹面朝迎風（+z，整流罩那側）。
 * 前板假設在輪轂後端面（z=0）：左右 ±50 mm、往下 70 mm、往上 15 mm。
 * 保守取葉片木片背面（凹面再往背風側一個木片厚）在這塊前板範圍裡的最小 z。
 */
/** 一支棒的網格到隔壁葉片貼合面的最近距離（mm）。棒與葉片都放在座面上，第 0 支不轉。 */
export function rodToNeighborBlade(c, count, rod) {
  const chosen = extraFor(c, count, c.rodExtraMode || 'table');
  const B = makeBlade(negatedTwistConfig(c), -chosen.extra);
  const xr = rod.xr;
  const zr = rod.zr;
  const src = rod.mesh.positions;
  const rodPts = [];
  for (let i = 0; i < src.length; i += 9) {
    rodPts.push([src[i] - xr, src[i + 1], src[i + 2] - (zr - ROD.barT / 2)]);
  }
  const blade = [];
  for (let R = B.R0; R <= Math.min(ROD.rEnd, B.tip); R += 3) {
    const ch = B.chord(R);
    for (let i = 0; i <= 12; i++) {
      const p = B.bottom(R, ch * i / 12, 0);
      blade.push([p[0] - xr, R, (2 * zr - p[1]) - (zr - ROD.barT / 2), R]);
    }
  }
  const ang = 2 * Math.PI / count;
  const co = Math.cos(ang);
  const si = Math.sin(ang);
  let best = Infinity;
  for (const p of blade) {
    const x = co * p[0] - si * p[1];
    const y = si * p[0] + co * p[1];
    for (const q of rodPts) {
      const d = (x - q[0]) ** 2 + (y - q[1]) ** 2 + (p[2] - q[2]) ** 2;
      if (d < best) best = d;
    }
  }
  return Math.sqrt(best);
}

export function windClearance(c, extension, count) {
  const chosen = extraFor(c, count, c.rodExtraMode || 'table');
  const B = makeBlade(negatedTwistConfig(c), -chosen.extra);
  const raw = makeBlade(c, chosen.extra);
  const xF = B.chord(B.R0) * c.twistAxis / 100 + ROD.shift;
  const gx = linspace(xF - ROD.win, xF + ROD.win, 21);
  const solved = solveH(B, xF, gx);
  const xr = solved.rc[0];
  const zr = solved.rc[1];
  const total = 25 + extension;
  const placeZ = (z) => (2 * zr - z) - (zr - ROD.barT / 2) + (total - 13);
  const placeX = (x) => x - xr;
  const normals = {};
  for (const R of [40, 225, 450]) {
    const Rr = Math.min(R, raw.tip);
    const x = raw.chord(Rr) * c.twistAxis / 100;
    const n = B.normal(Rr, x);
    normals[R] = n[1];
  }
  let faceAll = Infinity;
  let woodAll = Infinity;
  let facePlate = Infinity;
  let woodPlate = Infinity;
  const wood = Number(c.wood) || 0;
  const rs = [];
  for (let R = B.R0; R <= B.tip + 1e-6; R += 5) rs.push(Math.min(R, B.tip));
  if (rs[rs.length - 1] !== B.tip) rs.push(B.tip);
  for (const R of rs) {
    const ch = B.chord(R);
    for (let i = 0; i <= 16; i++) {
      const x = ch * i / 16;
      const p = B.bottom(R, x, 0);
      const n = B.normal(R, x);
      // 木片背面：從貼合面再沿離開棒的方向一個木片厚。鏡射前離開棒的方向是 +n。
      const zBack = placeZ(p[1] + wood * n[1]);
      const zFace = placeZ(p[1]);
      const x0 = placeX(p[0]);
      faceAll = Math.min(faceAll, zFace);
      woodAll = Math.min(woodAll, zBack);
      for (const ang of [0, 90, 180, 270]) {
        const a = ang * Math.PI / 180;
        const X = x0 * Math.cos(a) - R * Math.sin(a);
        const Y = x0 * Math.sin(a) + R * Math.cos(a);
        if (Math.abs(X) <= 50 && Y >= -70 && Y <= 15) {
          facePlate = Math.min(facePlate, zFace);
          woodPlate = Math.min(woodPlate, zBack);
        }
      }
    }
  }
  let glue = 0;
  const step = 1;
  for (let R = B.R0; R < ROD.rEnd - 1e-6; R += step) {
    const R2 = Math.min(ROD.rEnd, R + step);
    const pts = gx.map((x) => B.bottom(R, x, 0));
    let len = 0;
    for (let k = 0; k < pts.length - 1; k++) len += Math.hypot(pts[k + 1][0] - pts[k][0], pts[k + 1][1] - pts[k][1]);
    glue += len * (R2 - R);
  }
  return {
    normals,
    clearanceFace: faceAll,
    clearanceWood: woodAll,
    clearanceFacePlate: Number.isFinite(facePlate) ? facePlate : null,
    clearanceWoodPlate: Number.isFinite(woodPlate) ? woodPlate : null,
    glue,
    zr,
    xr
  };
}

export function fileNameForCount(count, holeMode = 'm4') {
  const stem = count <= 5 ? 'integrated-rod-3to5' : count === 6 ? 'integrated-rod-6' : 'integrated-rod-7';
  return holeMode === 'm3' ? `${stem}-2xm3.stl` : `${stem}.stl`;
}

export function stlTitleForCount(count, holeMode = 'm4') {
  return fileNameForCount(count, holeMode).replace(/\.stl$/, '');
}

function round1(v) { return Math.round(v * 10) / 10; }
function round2(v) { return Math.round(v * 100) / 100; }
function round0(v) { return Math.round(v); }

export function reportFromBuilds(rows, gaps, holeMode = 'm4') {
  const pack = (row) => ({
    適用片數: row.info.count <= 5 ? '3、4、5' : String(row.info.count),
    整片多斜角_度: row.info.extra,
    多斜角怎麼來的: row.info.source,
    貼合起點扭角_度: round1(row.info.twistAtRoot),
    外端扭角_度: round1(row.info.twistAtEnd),
    棒長_mm: round1(row.info.length),
    外框寬長高_mm: row.info.extents.map(round1),
    棒離葉片_mm: round2(row.info.h),
    固定點離前緣_mm: round2(row.info.xF),
    固定點約占弦長_百分比: round1(row.info.fixedPointRatio),
    體積_mm3: round0(row.info.volume),
    實心PLA約重_g: round1(row.info.weight),
    圓盤外最小截面_mm2: round1(row.info.minShankArea),
    R30_3截面_mm2: round1(row.info.areas[30.3]),
    R35截面_mm2: round1(row.info.areas[35]),
    相鄰棒最近_mm: gaps[row.info.count <= 5 ? '3to5' : String(row.info.count)]
  });
  return {
    說明: '一體連接棒。凹面貼在棒的後側、朝向迎風。平的那面朝前。躺著印：平的那面貼床、曲面朝上。',
    列印建議: 'PLA 實心、100% 填充、牆至少 4 層、平的那面貼床、曲面朝上，不用支撐。先試印再拿去受力。',
    束帶槽: {
      位置: `半徑 ${STRAP.radius} mm 的迎風側平面`,
      寬_mm: STRAP.width,
      深_mm: STRAP.depth,
      說明: '避開鞍座、螺絲孔和 R30.3 最細截面。風把葉片往後拉時，束帶卡在這道槽裡。'
    },
    輪轂介面: holeMode === 'm3' ? {
      內端半徑_mm: ROD.sIn,
      外端半徑_mm: ROD.rEnd,
      槽內棒寬厚_mm: [ROD.barW, ROD.barT],
      離開圓盤後加粗到_mm: [ROD.wFull, ROD.tFull],
      加粗範圍_mm: [ROD.rRamp0, ROD.rFull],
      螺絲: '每片 2 顆 M3，配合一體輪轂',
      孔徑_mm: 3.4,
      孔位_半徑_橫向_mm: [[17.6, -0.8], [24.2, 2.8]],
      孔心距_mm: 7.52,
      圓盤外緣_mm: ROD.rDisc,
      棒槽間隙_每邊_mm: 0.2,
      內端尖頭: '沿用 7 片輪轂的尖頭角（約 51.4 度），外形與 1 孔版相同，只換孔',
      橫條凹槽_mm: [GROOVE_W, GROOVE_D],
      槽底留料至少_mm: ROD.minFloor
    } : {
      內端半徑_mm: ROD.sIn,
      外端半徑_mm: ROD.rEnd,
      槽內棒寬厚_mm: [ROD.barW, ROD.barT],
      離開圓盤後加粗到_mm: [ROD.wFull, ROD.tFull],
      加粗範圍_mm: [ROD.rRamp0, ROD.rFull],
      M4孔徑_mm: ROD.m4r * 2,
      孔心距內端_mm: round1(ROD.rHole - ROD.sIn),
      圓盤外緣_mm: ROD.rDisc,
      定位片槽間隙_mm: 0.2,
      內端尖頭: '沿用 7 片輪轂的尖頭角（約 51.4 度），3 到 6 片的槽比較寬，同一支內端放得進去',
      橫條凹槽_mm: [GROOVE_W, GROOVE_D],
      槽底留料至少_mm: ROD.minFloor
    },
    連接棒: {
      '3到5片': pack(rows[0]),
      '6片': pack(rows[1]),
      '7片': pack(rows[2])
    }
  };
}
