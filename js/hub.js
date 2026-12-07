/**
 * 輪轂、定位片、圓盤、整流罩。
 * 定位片的槽直接用一體連接棒的外形再外偏，棒改了槽就跟著改。
 * 軸孔：孔對邊＝六角棒對邊距＋孔尺寸補償（整個對邊的增加量，不是單邊），算法同風力齒輪設計室。
 * 下載的 STL 已經是列印擺法：輪轂直立、定位片與圓盤平放、整流罩開口貼床。
 */
import {
  ROD, initManifold, rodPlanformLocal, extraFor, fileNameForCount
} from './integrated-rod.js';

export const HUB_FIXED = Object.freeze({
  discD: 60,
  discR: 30,
  discT: 3,
  spiderT: 10,
  stackH: 16,
  hexDiag: 18,
  baseD: 24,
  insert: 25,
  skirt: 8,
  fairingR: 30.5,
  m4d: 4.3,
  m4orbit: 23.5,
  setZ: 4.5,
  setAngle: 60,
  pilotD: 2.5,
  pilotMax: 10,
  washerR: 4.5,
  washerT: 0.8,
  nutAf: 7,
  nutT: 3.2,
  nutCircumR: 4.04,
  tailR: 2,
  tailEnd: 8.2,
  pla: 1.24
});

const HUB_AF = HUB_FIXED.hexDiag * Math.sqrt(3) / 2;
const M3_R = 1.7;
const POCK_W = 5.8;
const POCK_R0 = 5.4;
const POCK_R1 = 8.1;
const POCK_Z_SHOULDER = 6;
const POCK_Z_PEAK = POCK_Z_SHOULDER + POCK_W / 2;

/** 預覽把各零件分開排時用的位移。下載的 STL 不含這段位移。 */
export const PRINT_LAYOUT = Object.freeze({
  body: [72, 0, 0],
  spider: [148, 0, 0],
  disc: [224, 0, 0],
  fairing: [308, 0, 0]
});

export const acrossCorners = (acrossFlats) => acrossFlats * 2 / Math.sqrt(3);

/** 加長量 16 以上孔深 10；再短就改成「加長量−6」，讓孔底到軸孔頂留 6 mm。 */
export function pilotDepth(extension) {
  return Math.max(0, Math.min(HUB_FIXED.pilotMax, extension - 6));
}

export function hubSpec(c) {
  const extension = Number(c.hubExtension);
  const total = HUB_FIXED.insert + extension;
  const advanced = Boolean(c.hubAdvanced);
  const hexSize = Number(c.hubHexSize);
  const compensation = Number(c.hubHexCompensation);
  const bore = hexSize + compensation;
  const height = Number(c.hubFairingHeight);
  const wall = Number(c.hubFairingWall);
  return {
    extension,
    total,
    advanced,
    hexClearance: advanced ? Number(c.hubHexClearance) : 0.15,
    slotClearance: advanced ? Number(c.hubSlotClearance) : 0.2,
    hexSize,
    compensation,
    bore,
    boreCorner: acrossCorners(bore),
    barCorner: acrossCorners(hexSize),
    pilot: pilotDepth(extension),
    fairing: Boolean(c.hubFairing),
    fairingHeight: height,
    wall,
    count: Math.min(7, Math.max(3, Math.round(Number(c.rodBladeCount) || 5))),
    bladeFaceFromRear: 17 + extension
  };
}

export function suggestedScrew(height, pilot) {
  const bite = Math.min(7, Math.max(pilot, 0));
  const needed = height - 3.2 + (pilot > 0 ? bite : 0);
  const stock = [12, 16, 20, 25, 30, 35, 40, 45, 50, 60, 70, 80];
  const length = stock.find((n) => n + 0.05 >= needed) || stock[stock.length - 1];
  return { needed, length };
}

export function hubWarnings(c) {
  const spec = hubSpec(c);
  const out = [];
  if (spec.extension < 12) {
    out.push(`輪轂加長量 ${trim(spec.extension)} mm 低於 12 mm：葉片會往後退，離前板的空隙變少（前板尺寸仍是假設值）。`);
  }
  if (spec.pilot <= 0.05) {
    out.push('加長量不到 6 mm，前端中心螺絲孔不會開，孔底到軸孔頂要留 6 mm 實心。整流罩的中心螺絲就沒有牙可以咬。');
  } else if (spec.pilot + 1e-9 < HUB_FIXED.pilotMax) {
    out.push(`加長量少於 16 mm，前端中心螺絲孔深改為 ${trim(spec.pilot)} mm，孔底到軸孔頂留 6 mm 實心。`);
  }
  if (spec.fairing && spec.fairingHeight < 31) {
    out.push(`整流罩高度 ${trim(spec.fairingHeight)} mm 低於 31 mm：錐面可能超過 45°，列印需要支撐。`);
  }
  return out;
}

export function hubBodyName() { return 'hub-body.stl'; }
export function hubSpiderName(n) { return `hub-spider-${n}.stl`; }
export function hubDiscName(n) { return `hub-disc-${n}.stl`; }
export function hubFairingName() { return 'hub-fairing.stl'; }
export const HUB_REPORT_NAME = 'hub-report.json';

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

export function rotateMeshZ(mesh, deg) {
  const rad = deg * Math.PI / 180;
  const co = Math.cos(rad);
  const si = Math.sin(rad);
  const src = mesh.positions;
  const positions = new Float32Array(src.length);
  for (let i = 0; i < src.length; i += 3) {
    const x = src[i];
    const y = src[i + 1];
    positions[i] = co * x - si * y;
    positions[i + 1] = si * x + co * y;
    positions[i + 2] = src[i + 2];
  }
  return { positions, indices: mesh.indices };
}

/** 把連接棒組裝座標搬到輪轂上：棒後面對齊定位片底面，中心線過軸心，第 0 片朝 +Y。 */
export function placeRodMesh(mesh, xr, zr, total, deg = 0) {
  const lifted = translateMesh(mesh, -xr, 0, -(zr - ROD.barT / 2) + (total - 13));
  return deg ? rotateMeshZ(lifted, deg) : lifted;
}

function trim(v) {
  const n = Math.round(v * 1000) / 1000;
  return String(n);
}

function round1(v) { return Math.round(v * 10) / 10; }
function round2(v) { return Math.round(v * 100) / 100; }
function round3(v) { return Math.round(v * 1000) / 1000; }

function shoelace(poly) {
  let s = 0;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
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
  return shoelace(poly) < 0 ? poly.slice().reverse() : poly.slice();
}

function mod(a, b) { return ((a % b) + b) % b; }

function hexPoints(af, rotDeg) {
  const r = af / Math.sqrt(3);
  const rot = rotDeg * Math.PI / 180;
  const pts = [];
  for (let i = 0; i < 6; i++) {
    const a = rot + i * Math.PI / 3;
    pts.push([r * Math.cos(a), r * Math.sin(a)]);
  }
  return pts;
}

function circlePoints(r, n) {
  const pts = [];
  for (let i = 0; i < n; i++) {
    const a = 2 * Math.PI * i / n;
    pts.push([r * Math.cos(a), r * Math.sin(a)]);
  }
  return pts;
}

function bladeAngles(n) {
  const out = [];
  for (let k = 0; k < n; k++) out.push(90 + 360 * k / n);
  return out;
}

function drop(list) {
  for (const o of list) {
    try { o?.delete?.(); } catch { /* 已經釋放 */ }
  }
}

function meshFromMan(man) {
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

function boundsOfMan(man) {
  const b = man.boundingBox();
  return {
    min: b.min.slice(),
    max: b.max.slice(),
    extents: [b.max[0] - b.min[0], b.max[1] - b.min[1], b.max[2] - b.min[2]]
  };
}

function assertOneSolid(man, name) {
  const status = man.status();
  if (status !== 'NoError') throw new Error(`${name}沒有做成封閉實體（${status}）。`);
  const pieces = man.decompose();
  const n = pieces.length;
  drop(pieces);
  if (n !== 1) throw new Error(`${name}分成了 ${n} 塊，不是單一實體。`);
  if (!(man.volume() > 0)) throw new Error(`${name}的體積不是正的。`);
}

function csOf(api, pts) {
  return new api.CrossSection([ensureCcw(dedupe(pts))]);
}

/** 局部 (x,y,z)＝(u,v,w) 改成世界 (w,u,v)，讓水滴的尖端朝上、擠出方向沿徑向。 */
function mapRadial(man) {
  return man.rotate(90, 0, 0).rotate(0, 0, 90);
}

function teardropPoints() {
  const r = M3_R;
  const a0 = Math.PI / 4;
  const a1 = Math.PI * 3 / 4;
  const sweep = Math.PI * 2 - (a1 - a0);
  const steps = 144;
  const pts = [];
  for (let i = 0; i <= steps; i++) {
    const a = a1 + sweep * i / steps;
    pts.push([r * Math.cos(a), r * Math.sin(a)]);
  }
  pts.push([0, r * Math.SQRT2]);
  return pts;
}

function makeSetScrew(api) {
  const trash = [];
  const tear = csOf(api, teardropPoints()).translate([0, HUB_FIXED.setZ]);
  trash.push(tear);
  const ext = tear.extrude(14);
  trash.push(ext);
  const ss0 = mapRadial(ext);
  trash.push(ss0);
  const ss = ss0.translate([1, 0, 0]);
  const pocketPoly = csOf(api, [
    [-POCK_W / 2, -1],
    [POCK_W / 2, -1],
    [POCK_W / 2, POCK_Z_SHOULDER],
    [0, POCK_Z_PEAK],
    [-POCK_W / 2, POCK_Z_SHOULDER]
  ]);
  trash.push(pocketPoly);
  const pext = pocketPoly.extrude(POCK_R1 - POCK_R0);
  trash.push(pext);
  const p0 = mapRadial(pext);
  trash.push(p0);
  const pocket = p0.translate([POCK_R0, 0, 0]);
  const both = ss.add(pocket);
  ss.delete();
  pocket.delete();
  const cutter = both.rotate([0, 0, HUB_FIXED.setAngle]);
  both.delete();
  drop(trash);
  return cutter;
}

function fillet(prev, v, nxt, r, n = 24) {
  const sub = (a, b) => [a[0] - b[0], a[1] - b[1]];
  const unit = (p) => {
    const m = Math.hypot(p[0], p[1]) || 1;
    return [p[0] / m, p[1] / m];
  };
  const u1 = unit(sub(prev, v));
  const u2 = unit(sub(nxt, v));
  const dot = Math.min(1, Math.max(-1, u1[0] * u2[0] + u1[1] * u2[1]));
  const th = Math.acos(dot);
  if (!(th > 0.05 && th < Math.PI - 0.05)) return null;
  const t = r / Math.tan(th / 2);
  const len1 = Math.hypot(prev[0] - v[0], prev[1] - v[1]);
  const len2 = Math.hypot(nxt[0] - v[0], nxt[1] - v[1]);
  if (t > len1 * 0.92 || t > len2 * 0.92) return null;
  const T1 = [v[0] + u1[0] * t, v[1] + u1[1] * t];
  const T2 = [v[0] + u2[0] * t, v[1] + u2[1] * t];
  const bis = unit([u1[0] + u2[0], u1[1] + u2[1]]);
  const c = [v[0] + bis[0] * r / Math.sin(th / 2), v[1] + bis[1] * r / Math.sin(th / 2)];
  const a1 = Math.atan2(T1[1] - c[1], T1[0] - c[0]);
  const a2 = Math.atan2(T2[1] - c[1], T2[0] - c[0]);
  const d = mod(a2 - a1 + Math.PI, Math.PI * 2) - Math.PI;
  const pts = [];
  for (let k = 0; k <= n; k++) {
    const a = a1 + d * k / n;
    pts.push([c[0] + r * Math.cos(a), c[1] + r * Math.sin(a)]);
  }
  return pts;
}

function outerPoints(p) {
  const A = [p.R, -30];
  const B = [p.R, p.Hs];
  const C = [p.rTop, p.Hf];
  const D = [0, p.Hf];
  const shoulder = fillet(A, B, C, p.rhoSh);
  const tip = fillet(B, C, D, p.rhoTip);
  if (!shoulder || !tip) return null;
  return dedupe([[0, -30], A, ...shoulder, ...tip, D]);
}

function fairingParams(spec) {
  return {
    R: HUB_FIXED.fairingR,
    wall: spec.wall,
    Hs: HUB_FIXED.skirt,
    Hf: spec.fairingHeight,
    rTop: 7,
    rhoSh: 8,
    rhoTip: 2,
    tubeROut: 4.5,
    tubeRHole: 1.7,
    cbR: 3.1,
    cbD: 3.2
  };
}

/** 高度不夠、圓角放不下時，把肩與頭頂的圓角縮小到放得下。 */
function fitOuter(p) {
  let rhoSh = p.rhoSh;
  let rhoTip = p.rhoTip;
  for (let i = 0; i < 8; i++) {
    const pts = outerPoints({ ...p, rhoSh, rhoTip });
    if (pts) return { pts, rhoSh, rhoTip, shrunk: rhoSh < p.rhoSh - 1e-6 || rhoTip < p.rhoTip - 1e-6 };
    rhoSh *= 0.7;
    rhoTip *= 0.7;
  }
  return null;
}

function maxLean(polys, zTop) {
  let max = 0;
  for (const poly of polys) {
    for (let i = 0; i < poly.length; i++) {
      const a = poly[i];
      const b = poly[(i + 1) % poly.length];
      const dr = b[0] - a[0];
      const dz = b[1] - a[1];
      if (Math.hypot(dr, dz) < 1e-6) continue;
      if (dr * dz < -1e-9 && Math.max(a[1], b[1]) < zTop - 2.6) {
        max = Math.max(max, Math.atan2(Math.abs(dr), Math.abs(dz)) * 180 / Math.PI);
      }
    }
  }
  return max;
}

function makeHubManifold(api, spec) {
  const trash = [];
  const baseH = 9 + spec.extension;
  const base = api.Manifold.cylinder(baseH, HUB_FIXED.baseD / 2, HUB_FIXED.baseD / 2, 160);
  const hex = csOf(api, hexPoints(HUB_AF, 0)).extrude(HUB_FIXED.stackH + 0.5).translate([0, 0, baseH - 0.5]);
  let hub = base.add(hex);
  base.delete();
  hex.delete();
  const shaft = csOf(api, hexPoints(spec.bore, 30)).extrude(HUB_FIXED.insert + 1).translate([0, 0, -1]);
  let cut = hub.subtract(shaft);
  hub.delete();
  shaft.delete();
  hub = cut;
  const screw = makeSetScrew(api);
  cut = hub.subtract(screw);
  hub.delete();
  screw.delete();
  hub = cut;
  const volumeBeforePilot = hub.volume();
  if (spec.pilot > 0.05) {
    const pilot = api.Manifold.cylinder(spec.pilot + 0.2, HUB_FIXED.pilotD / 2, HUB_FIXED.pilotD / 2, 64)
      .translate([0, 0, spec.total - spec.pilot]);
    cut = hub.subtract(pilot);
    hub.delete();
    pilot.delete();
    hub = cut;
  }
  drop(trash);
  assertOneSolid(hub, '輪轂本體');
  return { man: hub, volumeBeforePilot };
}

function rodOutlineCS(api) {
  const swapped = rodPlanformLocal().map(([lat, rad]) => [rad, lat]);
  return csOf(api, swapped);
}

function slotCS(api, clearance) {
  const outline = rodOutlineCS(api);
  const grown = outline.offset(clearance, 'Round', 2, 32);
  outline.delete();
  return grown;
}

function makePlate(api, spec, kind) {
  const trash = [];
  let plate = csOf(api, circlePoints(HUB_FIXED.discR, 192));
  const hex = csOf(api, hexPoints(HUB_AF + 2 * spec.hexClearance, 0));
  let next = plate.subtract(hex);
  plate.delete();
  hex.delete();
  plate = next;
  const angles = bladeAngles(spec.count);
  if (kind === 'disc') {
    for (const deg of angles) {
      const rad = deg * Math.PI / 180;
      const hole = csOf(api, circlePoints(ROD.m4r, 96))
        .translate([HUB_FIXED.m4orbit * Math.cos(rad), HUB_FIXED.m4orbit * Math.sin(rad)]);
      next = plate.subtract(hole);
      plate.delete();
      hole.delete();
      plate = next;
    }
  } else {
    const slot = slotCS(api, spec.slotClearance);
    trash.push(slot);
    for (const deg of angles) {
      const placed = slot.rotate(deg);
      next = plate.subtract(placed);
      plate.delete();
      placed.delete();
      plate = next;
    }
  }
  const height = kind === 'disc' ? HUB_FIXED.discT : HUB_FIXED.spiderT;
  const solid = plate.extrude(height);
  plate.delete();
  drop(trash);
  assertOneSolid(solid, kind === 'disc' ? '圓盤' : '定位片');
  return solid;
}

function makeFairingManifold(api, spec) {
  const p0 = fairingParams(spec);
  const fitted = fitOuter(p0);
  if (!fitted) throw new Error('這個整流罩高度放不下圓角，請把高度調高一點。');
  const p = { ...p0, rhoSh: fitted.rhoSh, rhoTip: fitted.rhoTip };
  const trash = [];
  const full = csOf(api, fitted.pts);
  trash.push(full);
  const clip = new api.CrossSection([[[0, 0], [p.R + 1, 0], [p.R + 1, p.Hf + 1], [0, p.Hf + 1]]]);
  trash.push(clip);
  const outer = full.intersect(clip);
  trash.push(outer);
  const eroded = full.offset(-p.wall, 'Round', 2, 48);
  trash.push(eroded);
  const clipIn = new api.CrossSection([[[0, -1], [p.R, -1], [p.R, p.Hf], [0, p.Hf]]]);
  trash.push(clipIn);
  const inner = eroded.intersect(clipIn);
  trash.push(inner);
  const shell = outer.subtract(inner);
  const tubeBox = new api.CrossSection([
    [p.tubeRHole, 0],
    [p.tubeROut, 0],
    [p.tubeROut, p.Hf - 1],
    [p.tubeRHole, p.Hf - 1]
  ]);
  trash.push(tubeBox);
  const tube = tubeBox.intersect(outer);
  const wallAndTube = shell.add(tube);
  shell.delete();
  tube.delete();
  const revolved = wallAndTube.revolve(128, 360);
  wallAndTube.delete();
  const hole = api.Manifold.cylinder(p.Hf + 2, p.tubeRHole, p.tubeRHole, 64).translate([0, 0, -1]);
  let cut = revolved.subtract(hole);
  revolved.delete();
  hole.delete();
  const cb = api.Manifold.cylinder(p.cbD + 0.4, p.cbR, p.cbR, 64).translate([0, 0, p.Hf - p.cbD]);
  const fairing = cut.subtract(cb);
  cut.delete();
  cb.delete();
  const leanOut = maxLean(outer.toPolygons(), p.Hf);
  const leanIn = maxLean(inner.toPolygons(), p.Hf - p.wall);
  drop(trash);
  assertOneSolid(fairing, '整流罩');
  return { man: fairing, leanOut, leanIn, shrunk: fitted.shrunk, rhoSh: p.rhoSh, rhoTip: p.rhoTip };
}

/** 整流罩實體，幾何與分層輪轂用的是同一個。呼叫端負責 delete man。 */
export async function fairingManifold(c) {
  const spec = hubSpec(c);
  const api = await initManifold();
  const built = makeFairingManifold(api, spec);
  return { api, spec, man: built.man, leanOut: built.leanOut, leanIn: built.leanIn, shrunk: built.shrunk };
}

function boreMeasure(man) {
  const sec = man.slice(10);
  const polys = sec.toPolygons();
  sec.delete();
  let hole = null;
  let best = Infinity;
  for (const poly of polys) {
    if (poly.length < 3) continue;
    let r = 0;
    for (const q of poly) r += Math.hypot(q[0], q[1]);
    r /= poly.length;
    if (r > 0.4 && r < best) { best = r; hole = poly; }
  }
  if (!hole) return null;
  let maxR = 0;
  for (const q of hole) maxR = Math.max(maxR, Math.hypot(q[0], q[1]));
  return { acrossCorners: maxR * 2, acrossFlats: maxR * Math.sqrt(3) };
}

function hardwareGap(api, fairing) {
  const items = {
    washer: [HUB_FIXED.washerR, 0, HUB_FIXED.washerT],
    nut: [HUB_FIXED.nutCircumR, HUB_FIXED.washerT, HUB_FIXED.washerT + HUB_FIXED.nutT],
    tail: [HUB_FIXED.tailR, HUB_FIXED.washerT + HUB_FIXED.nutT, HUB_FIXED.tailEnd]
  };
  const out = {};
  let overlap = 0;
  for (const [name, [r, z0, z1]] of Object.entries(items)) {
    const piece = api.Manifold.cylinder(z1 - z0, r, r, 64).translate([HUB_FIXED.m4orbit, 0, z0]);
    out[name] = fairing.minGap(piece, 8);
    overlap += fairing.intersect(piece).volume();
    piece.delete();
  }
  return { ...out, overlap };
}

function slotFit(api, spec, spider) {
  const outline = rodOutlineCS(api);
  // 槽的第 0 片在 90°（+Y）。棒外形先沿著 +X，再轉到同一條槽。
  const alongX = outline.extrude(HUB_FIXED.spiderT);
  outline.delete();
  const rod = alongX.rotate(0, 0, 90);
  alongX.delete();
  const gap = spider.minGap(rod, 3);
  const hit = spider.intersect(rod);
  const overlap = hit.volume();
  hit.delete();
  rod.delete();
  return { gap, overlap };
}

/**
 * 做出目前片數的輪轂零件（列印擺法）。整流罩沒勾就不會做。
 */
export async function buildHubParts(c) {
  const spec = hubSpec(c);
  const api = await initManifold();
  const warnings = hubWarnings(c);
  const hubBuilt = makeHubManifold(api, spec);
  const bore = boreMeasure(hubBuilt.man);
  const bodyBounds = boundsOfMan(hubBuilt.man);
  const bodyMesh = meshFromMan(hubBuilt.man);
  const bodyVolume = hubBuilt.man.volume();
  hubBuilt.man.delete();

  const spiderMan = makePlate(api, spec, 'spider');
  const fit = slotFit(api, spec, spiderMan);
  const spiderBounds = boundsOfMan(spiderMan);
  const spiderVolume = spiderMan.volume();
  const spiderMesh = meshFromMan(spiderMan);
  spiderMan.delete();

  const discMan = makePlate(api, spec, 'disc');
  const discBounds = boundsOfMan(discMan);
  const discVolume = discMan.volume();
  const discMesh = meshFromMan(discMan);
  discMan.delete();

  let fairing = null;
  if (spec.fairing) {
    const built = makeFairingManifold(api, spec);
    const gaps = hardwareGap(api, built.man);
    const bounds = boundsOfMan(built.man);
    const volume = built.man.volume();
    const mesh = meshFromMan(built.man);
    built.man.delete();
    const screw = suggestedScrew(spec.fairingHeight, spec.pilot);
    if (built.leanOut > 45 || built.leanIn > 45) {
      warnings.push(`整流罩錐面最陡 ${round1(Math.max(built.leanOut, built.leanIn))}°，超過 45°，列印需要支撐。`);
    }
    if (built.shrunk) {
      warnings.push('這個高度的錐面較陡，肩部與頭頂圓角已自動縮小，才放得進外形裡。');
    }
    fairing = {
      mesh,
      volume,
      mass: volume * HUB_FIXED.pla / 1000,
      bounds,
      leanOut: built.leanOut,
      leanIn: built.leanIn,
      washer: gaps.washer,
      nut: gaps.nut,
      tail: gaps.tail,
      hardwareOverlap: gaps.overlap,
      screw
    };
  }

  return {
    spec,
    warnings,
    body: {
      mesh: bodyMesh,
      volume: bodyVolume,
      volumeBeforePilot: hubBuilt.volumeBeforePilot,
      mass: bodyVolume * HUB_FIXED.pla / 1000,
      bounds: bodyBounds,
      bore
    },
    spider: {
      mesh: spiderMesh,
      volume: spiderVolume,
      mass: spiderVolume * HUB_FIXED.pla / 1000,
      bounds: spiderBounds,
      slotGap: fit.gap,
      overlap: fit.overlap
    },
    disc: {
      mesh: discMesh,
      volume: discVolume,
      mass: discVolume * HUB_FIXED.pla / 1000,
      bounds: discBounds,
      holeEdge: HUB_FIXED.discR - HUB_FIXED.m4orbit - ROD.m4r
    },
    fairing
  };
}

/** 用已經算好的連接棒網格，量它和整流罩、定位片、圓盤、輪轂本體的距離。 */
export async function measureRodFit(spec, parts, rod) {
  const api = await initManifold();
  const manOf = (mesh) => new api.Manifold(new api.Mesh({
    numProp: 3,
    vertProperties: mesh.positions,
    triVerts: mesh.indices
  }));
  const trash = [];
  const rodMan = manOf(placeRodMesh(rod.mesh, rod.xr, rod.zr, spec.total, 0));
  trash.push(rodMan);
  const spider = manOf(translateMesh(parts.spider.mesh, 0, 0, spec.total - 13));
  const discRear = manOf(translateMesh(parts.disc.mesh, 0, 0, spec.total - 16));
  const discFront = manOf(translateMesh(parts.disc.mesh, 0, 0, spec.total - 3));
  const body = manOf(parts.body.mesh);
  trash.push(spider, discRear, discFront, body);
  const overlap = {
    spider: spider.intersect(rodMan).volume(),
    discRear: discRear.intersect(rodMan).volume(),
    discFront: discFront.intersect(rodMan).volume(),
    body: body.intersect(rodMan).volume()
  };
  const slotGap = spider.minGap(rodMan, 4);
  let fairingGap = null;
  let fairingOverlap = 0;
  let fairingAbove = null;
  if (parts.fairing) {
    const fairing = manOf(translateMesh(parts.fairing.mesh, 0, 0, spec.total));
    trash.push(fairing);
    fairingGap = fairing.minGap(rodMan, 12);
    fairingOverlap = fairing.intersect(rodMan).volume();
    const above = clipAbove(api, rodMan, spec.total);
    if (above) {
      trash.push(above);
      fairingAbove = above.volume() > 0 ? fairing.minGap(above, 12) : null;
    }
  }
  drop(trash);
  return { overlap, slotGap, fairingGap, fairingOverlap, fairingAbove };
}

function clipAbove(api, rodMan, z) {
  const b = rodMan.boundingBox();
  const hx = Math.max(80, b.max[0] - b.min[0]);
  const hy = Math.max(80, b.max[1] - b.min[1]);
  const top = api.Manifold.cube([hx * 2, hy * 2, 80], true).translate([0, 0, z + 40]);
  const cut = rodMan.intersect(top);
  top.delete();
  return cut;
}

export function companionRods(c) {
  const rows = [];
  for (const n of [3, 4, 5, 6, 7]) {
    const chosen = extraFor(c, n, c.rodExtraMode || 'table');
    rows.push({
      count: n,
      file: fileNameForCount(n),
      extra: chosen.extra,
      source: chosen.source
    });
  }
  return rows;
}

export function makeHubReport(parts, extras = {}) {
  const { spec, body, spider, disc, fairing, warnings } = parts;
  const n = spec.count;
  const screw = fairing ? fairing.screw : suggestedScrew(spec.fairingHeight, spec.pilot);
  const hardware = [
    `M4×25 螺絲 ×${n}`,
    `M4 螺帽 ×${n}`,
    `M4 墊圈 ×${2 * n}（Ø9×0.8）`,
    'M3×10 止付螺絲 ×1',
    'M3 螺帽 ×1（止付螺絲卡槽用）'
  ];
  if (spec.fairing) hardware.push(`M3×${screw.length} 中心螺絲 ×1（穿過整流罩，鎖進輪轂前端）`);
  return {
    說明: '分層輪轂。定位片槽用一體連接棒外形外偏，片數與多斜角跟連接棒同一個欄位。幾何與 v1.5.0 相同。STL 已是列印擺法。',
    版本: 'v1.6.0',
    樣式: '分層',
    螺絲: {
      規格: 'M4',
      每片顆數: 1,
      通孔徑_mm: ROD.m4r * 2,
      孔心半徑_mm: HUB_FIXED.m4orbit,
      墊圈: 'Ø9×0.8',
      螺帽對邊_mm: HUB_FIXED.nutAf,
      螺帽對角_mm: round2(HUB_FIXED.nutCircumR * 2)
    },
    片數: n,
    提醒: warnings,
    列印擺法: {
      輪轂本體: '直立，Ø24 後端面貼床。軸孔直立，止付螺絲孔是水滴形，螺帽卡槽屋頂 45°。建議象腳補償 0.15–0.2 mm。',
      定位片: '平放。',
      圓盤: '平放。這個檔要印 2 片，前後各一片。',
      整流罩: '開口貼床、尖端朝上。中心柱直立，錐面不超過 45° 就不用支撐；頂端柱子到罩壁只剩約 1.5 mm 要橋接。'
    },
    列印建議: {
      輪轂本體: 'PLA、100% 填充、牆至少 4 圈',
      定位片: '牆至少 4 圈、填充至少 50%',
      圓盤: '100% 填充，印 2 片',
      整流罩: spec.fairing ? '牆至少 4 圈、填充 15–20%' : '這次沒有輸出'
    },
    固定尺寸: {
      圓盤外徑_mm: HUB_FIXED.discD,
      圓盤厚_mm: HUB_FIXED.discT,
      定位片厚_mm: HUB_FIXED.spiderT,
      輪轂外六角對角_mm: HUB_FIXED.hexDiag,
      輪轂外六角對邊_mm: round3(HUB_AF),
      六角疊層孔間隙_每邊_mm: spec.hexClearance,
      疊層六角孔對邊_mm: round3(HUB_AF + 2 * spec.hexClearance),
      M4孔徑_mm: ROD.m4r * 2,
      M4孔心半徑_mm: HUB_FIXED.m4orbit,
      孔邊到盤邊_mm: round2(disc.holeEdge),
      定位片槽間隙_每邊_mm: spec.slotClearance,
      止付螺絲: `M3，離後端 ${HUB_FIXED.setZ} mm，方向 ${HUB_FIXED.setAngle}°，不在葉片方向上`,
      主軸插入_mm: HUB_FIXED.insert,
      主軸總長_mm: 100
    },
    輪轂本體: {
      檔名: hubBodyName(),
      印幾個: 1,
      適用片數: '3–7 片同一個',
      加長量_mm: spec.extension,
      總長_mm: spec.total,
      外框_mm: body.bounds.extents.map(round2),
      體積_mm3: round1(body.volume),
      實心PLA約重_g: round1(body.mass),
      未開前端中心孔的體積_mm3: round1(body.volumeBeforePilot),
      六角棒對邊距_mm: spec.hexSize,
      六角棒對角_mm: round2(spec.barCorner),
      孔尺寸補償_mm: spec.compensation,
      補償算法: '孔對邊＝六角棒對邊距＋孔尺寸補償。補償是整個對邊的增加量，不是單邊間隙。',
      軸孔對邊_mm: round3(body.bore?.acrossFlats ?? spec.bore),
      軸孔對角_mm: round2(body.bore?.acrossCorners ?? spec.boreCorner),
      軸孔盲孔深_mm: HUB_FIXED.insert,
      前端中心孔徑_mm: HUB_FIXED.pilotD,
      前端中心孔深_mm: round2(spec.pilot),
      葉片面離輪轂後端_mm: spec.bladeFaceFromRear
    },
    定位片: {
      檔名: hubSpiderName(n),
      印幾個: 1,
      片數: n,
      厚_mm: HUB_FIXED.spiderT,
      外框_mm: spider.bounds.extents.map(round2),
      體積_mm3: round1(spider.volume),
      實心PLA約重_g: round1(spider.mass),
      槽到棒外形_mm: round3(spider.slotGap),
      與棒外形重疊_mm3: round3(spider.overlap)
    },
    圓盤: {
      檔名: hubDiscName(n),
      印幾個: 2,
      片數: n,
      厚_mm: HUB_FIXED.discT,
      外徑_mm: HUB_FIXED.discD,
      外框_mm: disc.bounds.extents.map(round2),
      體積_mm3: round1(disc.volume),
      實心PLA約重_g: round1(disc.mass),
      M4孔數: n,
      孔邊到盤邊_mm: round2(disc.holeEdge)
    },
    整流罩: fairing ? {
      檔名: hubFairingName(),
      印幾個: 1,
      適用片數: '3–7 片同一個，不用對位置',
      外徑_mm: HUB_FIXED.fairingR * 2,
      高度_mm: spec.fairingHeight,
      壁厚_mm: spec.wall,
      裙高_mm: HUB_FIXED.skirt,
      外框_mm: fairing.bounds.extents.map(round2),
      體積_mm3: round1(fairing.volume),
      實心PLA約重_g: round1(fairing.mass),
      外面最陡_離垂直_度: round1(fairing.leanOut),
      內面最陡_離垂直_度: round1(fairing.leanIn),
      到墊圈_mm: round2(fairing.washer),
      到螺帽外接圓_mm: round2(fairing.nut),
      到M4螺絲尾端_mm: round2(fairing.tail),
      與五金重疊_mm3: round3(fairing.hardwareOverlap),
      建議中心螺絲: `M3×${screw.length}（螺桿約需 ${round1(screw.needed)} mm，含約 7 mm 咬進輪轂）`,
      固定: '中心一支 M3 螺絲，螺絲頭藏在頂端沉頭孔，鎖進輪轂前端中心孔'
    } : { 有輸出: false },
    到連接棒: extras.rodFit || null,
    配套連接棒: extras.companions || null,
    五金: hardware,
    組裝: {
      疊層: '後圓盤 3 mm＋定位片 10 mm＋前圓盤 3 mm。疊好後前圓盤表面和輪轂前端齊平。',
      整流罩: '分開印，從前端蓋上。圓盤和定位片要先從前端套進去，所以罩不能跟輪轂做成一件。',
      葉片面離輪轂後端_mm: spec.bladeFaceFromRear
    }
  };
}

/** 懸空角：朝下的斜面離垂直幾度。貼床的底面與近乎水平的橋接面另外記。 */
export function overhangStats(mesh) {
  const p = mesh.positions;
  const idx = mesh.indices;
  let slope = 0;
  let bridge = 0;
  let slopeAt = null;
  for (let i = 0; i < idx.length; i += 3) {
    const ia = idx[i] * 3;
    const ib = idx[i + 1] * 3;
    const ic = idx[i + 2] * 3;
    const ax = p[ia], ay = p[ia + 1], az = p[ia + 2];
    const bx = p[ib], by = p[ib + 1], bz = p[ib + 2];
    const cx = p[ic], cy = p[ic + 1], cz = p[ic + 2];
    let nx = (by - ay) * (cz - az) - (bz - az) * (cy - ay);
    let ny = (bz - az) * (cx - ax) - (bx - ax) * (cz - az);
    let nz = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
    const mag = Math.hypot(nx, ny, nz);
    if (mag < 1e-10) continue;
    nz /= mag;
    if (nz >= -0.02) continue;
    const zc = (az + bz + cz) / 3;
    if (zc < 0.35) continue;
    const angle = Math.asin(Math.min(1, Math.abs(nz))) * 180 / Math.PI;
    if (angle >= 80) bridge = Math.max(bridge, angle);
    else if (angle > slope) {
      slope = angle;
      slopeAt = zc;
    }
  }
  return { slopeFromVertical: slope, slopeAtZ: slopeAt, bridgeFromVertical: bridge };
}
