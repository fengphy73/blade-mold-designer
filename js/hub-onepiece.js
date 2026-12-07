/**
 * 一體輪轂：後圓柱、地板、牆、軸孔、止付在同一件。
 * 棒的位置與 v1.5.0 相同（棒後面離後端 12＋加長量）。沒有前蓋，牆做到前端。
 * 下載的 STL 是列印擺法：前面朝下，只有棒座面要橋接。
 * 分層輪轂仍走 hub.js，這裡不改那條路徑。
 */
import { ROD, initManifold, rodPlanformLocal, extraFor, fileNameForCount } from './integrated-rod.js';
import {
  HUB_FIXED, acrossCorners, hubSpec, hubWarnings, suggestedScrew, fairingManifold,
  placeRodMesh, translateMesh, hubFairingName
} from './hub.js';

/** 棒座標：(半徑, 橫向)。棒沿 +Y 時，橫向是 X。 */
export const ONEPIECE_HOLES = Object.freeze([[17.6, -0.8], [24.2, 2.8]]);
export const M3_HOLE_D = 3.4;
const M3_R = 1.7;
const COL_R = 12;
const POCK_W = 5.8;
const POCK_R0 = 5.4;
const POCK_R1 = 8.1;
const POCK_Z_SHOULDER = 6;
const POCK_Z_PEAK = POCK_Z_SHOULDER + POCK_W / 2;
const SHAFT_DEPTH = 25;

export const M3_HW = Object.freeze({
  washerR: 3.5,
  washerT: 0.5,
  nutAf: 5.5,
  nutT: 2.4,
  nutCircumR: 5.5 / Math.sqrt(3),
  headR: 2.85,
  headT: 1.65,
  length: 25,
  tailR: M3_HOLE_D / 2 - 0.4
});

export const COUPON_NAME = 'hub-onepiece-coupon.stl';
export function hubOnepieceName(n) { return `hub-onepiece-${n}.stl`; }

export function rodHoleMode(c) {
  return c && c.hubOutput && c.hubStyle === 'onepiece' ? 'm3' : 'm4';
}

export function onepieceLayout(extension, floor) {
  const e = Number(extension);
  const t = Number(floor);
  const total = HUB_FIXED.insert + e;
  const zRodBack = 12 + e;
  const zFloor = zRodBack;
  const zFlange0 = zFloor - t;
  return {
    total,
    floor: t,
    zRodBack,
    zRodTop: zRodBack + ROD.barT,
    zRodCenter: zRodBack + ROD.barT / 2,
    zFloor,
    zFlange0,
    wallH: total - zFloor,
    shaftDepth: SHAFT_DEPTH,
    seatClearance: zFloor - SHAFT_DEPTH
  };
}

function round1(v) { return Math.round(v * 10) / 10; }
function round2(v) { return Math.round(v * 100) / 100; }
function round3(v) { return Math.round(v * 1000) / 1000; }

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
  return shoelace(poly) < 0 ? poly.slice().reverse() : poly.slice();
}
function drop(list) {
  for (const o of list) {
    try { o?.delete?.(); } catch { /* 已經釋放 */ }
  }
}
function csOf(api, pts) {
  return new api.CrossSection([ensureCcw(dedupe(pts))]);
}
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
function mapRadial(man, trash) {
  const a = man.rotate(90, 0, 0);
  trash.push(a);
  return a.rotate(0, 0, 90);
}
function cyl(api, h, r, seg = 64) {
  return api.Manifold.cylinder(h, r, r, seg);
}

/** 前面朝下：設計座標的前端面貼到 z=0。 */
export function frontDown(mesh, height) {
  const src = mesh.positions;
  const positions = new Float32Array(src.length);
  for (let i = 0; i < src.length; i += 3) {
    positions[i] = src[i];
    positions[i + 1] = -src[i + 1];
    positions[i + 2] = height - src[i + 2];
  }
  return { positions, indices: mesh.indices };
}

function distPointSeg(p, a, b) {
  const vx = b[0] - a[0], vy = b[1] - a[1];
  const l2 = vx * vx + vy * vy || 1;
  let t = ((p[0] - a[0]) * vx + (p[1] - a[1]) * vy) / l2;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(p[0] - (a[0] + t * vx), p[1] - (a[1] + t * vy));
}
function distToPoly(p, poly) {
  let m = Infinity;
  for (let i = 0; i < poly.length; i++) m = Math.min(m, distPointSeg(p, poly[i], poly[(i + 1) % poly.length]));
  return m;
}

/** 孔心。第 k 片沿用連接棒的擺法：第 0 片朝 +Y，再繞 Z 轉 360°k/N。 */
export function holeCenters(n) {
  const out = [];
  for (let k = 0; k < n; k++) {
    const a = (360 * k / n) * Math.PI / 180;
    const co = Math.cos(a), si = Math.sin(a);
    for (const [rad, lat] of ONEPIECE_HOLES) {
      out.push([co * lat - si * rad, si * lat + co * rad]);
    }
  }
  return out;
}

export function holePitch() {
  const [a, b] = ONEPIECE_HOLES;
  return Math.hypot(a[0] - b[0], a[1] - b[1]);
}

export function analyticalHoles(clearance = 0.2) {
  const poly = rodPlanformLocal();
  const edges = ONEPIECE_HOLES.map(([rad, lat]) => distToPoly([lat, rad], poly) - M3_R);
  const pitch = holePitch();
  const nutD = M3_HW.nutAf * 2 / Math.sqrt(3);
  return {
    pitch,
    holeToRod: Math.min(...edges),
    holeToSlot: Math.min(...edges) + clearance,
    holeToRim: HUB_FIXED.discR - Math.hypot(ONEPIECE_HOLES[1][0], ONEPIECE_HOLES[1][1]) - M3_R,
    washerGap: pitch - M3_HW.washerR * 2,
    nutGap: pitch - nutD,
    nutGapIfAcrossCorners808: pitch - 8.08,
    meat: pitch - M3_HOLE_D,
    washerToColumn: Math.hypot(ONEPIECE_HOLES[0][0], ONEPIECE_HOLES[0][1]) - M3_HW.washerR - COL_R,
    nutAcrossCorners: nutD
  };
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
    pts.push([r * Math.cos(a), -r * Math.sin(a)]);
  }
  pts.push([0, -r * Math.SQRT2]);
  return pts;
}

function makeSetScrew(api) {
  const trash = [];
  const tear = csOf(api, teardropPoints()).translate([0, HUB_FIXED.setZ]);
  trash.push(tear);
  const ext = tear.extrude(14);
  trash.push(ext);
  const ss0 = mapRadial(ext, trash);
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
  const p0 = mapRadial(pext, trash);
  const pocket = p0.translate([POCK_R0, 0, 0]);
  const both = ss.add(pocket);
  ss.delete();
  pocket.delete();
  const cutter = both.rotate([0, 0, HUB_FIXED.setAngle]);
  both.delete();
  drop(trash);
  return cutter;
}

function slotCrossSection(api, clearance) {
  const swapped = rodPlanformLocal().map(([lat, rad]) => [rad, lat]);
  const outline = csOf(api, swapped);
  const grown = outline.offset(clearance, 'Round', 2, 32);
  outline.delete();
  return grown;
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

function neckWidth(api, slot, n) {
  const trash = [];
  const disc = csOf(api, circlePoints(HUB_FIXED.discR, 128)).extrude(1);
  trash.push(disc);
  const pieces = [];
  for (const deg of bladeAngles(n)) {
    const placed = slot.rotate(deg);
    trash.push(placed);
    const solid = placed.extrude(1);
    trash.push(solid);
    const clipped = solid.intersect(disc);
    pieces.push(clipped);
    trash.push(clipped);
  }
  let gap = Infinity;
  for (let i = 0; i < n; i++) gap = Math.min(gap, pieces[i].minGap(pieces[(i + 1) % n], 30));
  drop(trash);
  return gap;
}

function eat(acc, piece) {
  if (!acc) return piece;
  const next = acc.add(piece);
  acc.delete();
  piece.delete();
  return next;
}

function hardwareSolids(api, centers, layout) {
  const h = M3_HW;
  const trash = [];
  let back = null;
  let front = null;
  const washers = [];
  const nuts = [];
  const tails = [];
  for (const [x, y] of centers) {
    const wb = cyl(api, h.washerT, h.washerR, 48).translate([x, y, layout.zFlange0 - h.washerT]);
    const hd = cyl(api, h.headT, h.headR, 32).translate([x, y, layout.zFlange0 - h.washerT - h.headT]);
    const wf = cyl(api, h.washerT, h.washerR, 48).translate([x, y, layout.zRodTop]);
    const nf = cyl(api, h.nutT, h.nutCircumR, 6).translate([x, y, layout.zRodTop + h.washerT]);
    const zEnd = layout.zFlange0 - h.washerT + h.length;
    const zTail = layout.zRodTop + h.washerT + h.nutT;
    const tail = cyl(api, Math.max(0.2, zEnd - zTail), h.tailR, 24).translate([x, y, zTail]);
    back = eat(back, wb.translate([0, 0, 0]));
    back = eat(back, hd.translate([0, 0, 0]));
    front = eat(front, wf.translate([0, 0, 0]));
    front = eat(front, nf.translate([0, 0, 0]));
    front = eat(front, tail.translate([0, 0, 0]));
    wb.delete();
    hd.delete();
    washers.push(wf);
    nuts.push(nf);
    tails.push(tail);
  }
  trash.push(back, front, ...washers, ...nuts, ...tails);
  return { back, front, washers, nuts, tails, trash };
}

function minGapOf(target, pieces, search) {
  let gap = Infinity;
  for (const piece of pieces) gap = Math.min(gap, target.minGap(piece, search));
  return gap;
}

function overlapVol(a, b) {
  const hit = a.intersect(b);
  const v = hit.volume();
  hit.delete();
  return v;
}

/** 朝下且離垂直超過 45° 的面。棒座面算橋接；前端中心孔的孔底是 Ø2.5 小蓋，另外記下。 */
export function seatBridgeStats(mesh, seatZ, pilotZ = null) {
  const p = mesh.positions;
  const idx = mesh.indices;
  let slope = 0;
  let bridge = 0;
  let pilot = 0;
  let other = 0;
  let bed = 0;
  for (let i = 0; i < idx.length; i += 3) {
    const ia = idx[i] * 3, ib = idx[i + 1] * 3, ic = idx[i + 2] * 3;
    const ax = p[ia], ay = p[ia + 1], az = p[ia + 2];
    const bx = p[ib], by = p[ib + 1], bz = p[ib + 2];
    const cx = p[ic], cy = p[ic + 1], cz = p[ic + 2];
    let nx = (by - ay) * (cz - az) - (bz - az) * (cy - ay);
    let ny = (bz - az) * (cx - ax) - (bx - ax) * (cz - az);
    let nz = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
    const mag = Math.hypot(nx, ny, nz);
    if (mag < 1e-10) continue;
    nz /= mag;
    const area = mag / 2;
    const zc = (az + bz + cz) / 3;
    if (nz < -0.99 && zc < 0.35) { bed += area; continue; }
    if (nz >= -0.02) continue;
    const angle = Math.asin(Math.min(1, Math.abs(nz))) * 180 / Math.PI;
    if (angle <= 45.6) {
      if (angle > slope) slope = angle;
      continue;
    }
    const rc = Math.hypot((ax + bx + cx) / 3, (ay + by + cy) / 3);
    if (pilotZ != null && Math.abs(zc - pilotZ) < 0.8 && rc < 2.2) pilot += area;
    else if (Math.abs(zc - seatZ) < 1.2) bridge += area;
    else other += area;
  }
  return { slopeFromVertical: slope, bridgeArea: bridge, pilotCapArea: pilot, otherOverhangArea: other, bedArea: bed };
}

function rimChamfer(api, zFront, radius, size) {
  const tri = csOf(api, [
    [radius - size, zFront + 1],
    [radius + 1, zFront + 1],
    [radius + 1, zFront - size]
  ]);
  const ring = tri.revolve(96, 360);
  tri.delete();
  return ring;
}

function makeCoupon(api, layout, clearance) {
  const trash = [];
  const slot0 = slotCrossSection(api, clearance);
  trash.push(slot0);
  const slot = slot0.rotate(90);
  trash.push(slot);
  const grown = slot.offset(6, 'Round', 2, 24);
  trash.push(grown);
  const disc = csOf(api, circlePoints(HUB_FIXED.discR, 160));
  trash.push(disc);
  const pad = grown.intersect(disc);
  trash.push(pad);
  const wall2d = pad.subtract(slot);
  trash.push(wall2d);
  const floor = pad.extrude(layout.floor);
  const walls = wall2d.extrude(layout.wallH).translate([0, 0, layout.floor]);
  let body = floor.add(walls);
  floor.delete();
  walls.delete();
  for (const [rad, lat] of ONEPIECE_HOLES) {
    const hole = cyl(api, layout.floor + 2, M3_R, 48).translate([lat, rad, -1]);
    const next = body.subtract(hole);
    body.delete();
    hole.delete();
    body = next;
  }
  const chamfer = rimChamfer(api, layout.floor + layout.wallH, HUB_FIXED.discR, 1);
  const chamfered = body.subtract(chamfer);
  body.delete();
  chamfer.delete();
  body = chamfered;
  assertOneSolid(body, '單槽座面試片');
  const mesh = frontDown(meshFromMan(body), layout.floor + layout.wallH);
  const volume = body.volume();
  const bounds = boundsOfMan(body);
  body.delete();
  drop(trash);
  return { mesh, volume, mass: volume * HUB_FIXED.pla / 1000, bounds };
}

function buildBody(api, spec, layout) {
  const trash = [];
  const col = cyl(api, layout.zFlange0 + 0.5, COL_R, 160);
  const flange = cyl(api, layout.floor, HUB_FIXED.discR, 192).translate([0, 0, layout.zFlange0]);
  let body = col.add(flange);
  col.delete();
  flange.delete();
  const slot = slotCrossSection(api, spec.slotClearance);
  trash.push(slot);
  let plate = csOf(api, circlePoints(HUB_FIXED.discR, 192));
  for (const deg of bladeAngles(spec.count)) {
    const placed = slot.rotate(deg);
    const next = plate.subtract(placed);
    plate.delete();
    placed.delete();
    plate = next;
  }
  const walls = plate.extrude(layout.wallH).translate([0, 0, layout.zFloor]);
  plate.delete();
  let joined = body.add(walls);
  body.delete();
  walls.delete();
  body = joined;
  const shaft = csOf(api, hexPoints(spec.bore, 30)).extrude(SHAFT_DEPTH + 1).translate([0, 0, -1]);
  joined = body.subtract(shaft);
  body.delete();
  shaft.delete();
  body = joined;
  if (spec.pilot > 0.05) {
    const pilot = cyl(api, spec.pilot + 0.2, HUB_FIXED.pilotD / 2, 48).translate([0, 0, layout.total - spec.pilot]);
    joined = body.subtract(pilot);
    body.delete();
    pilot.delete();
    body = joined;
  }
  for (const [x, y] of holeCenters(spec.count)) {
    const hole = cyl(api, layout.floor + 2, M3_R, 48).translate([x, y, layout.zFlange0 - 1]);
    joined = body.subtract(hole);
    body.delete();
    hole.delete();
    body = joined;
  }
  const screw = makeSetScrew(api);
  joined = body.subtract(screw);
  body.delete();
  screw.delete();
  body = joined;
  const chamfer = rimChamfer(api, layout.total, HUB_FIXED.discR, 1);
  joined = body.subtract(chamfer);
  body.delete();
  chamfer.delete();
  body = joined;
  assertOneSolid(body, '一體輪轂');
  const neck = neckWidth(api, slot, spec.count);
  drop(trash);
  return { man: body, neck };
}

export async function buildOnepiece(c) {
  const spec = hubSpec(c);
  const layout = onepieceLayout(spec.extension, c.hubFloor);
  if (layout.seatClearance < 2 - 1e-9) {
    throw new Error(`加長量 ${spec.extension} mm 會讓軸孔穿到棒座面下 2 mm 以內（現在只剩 ${layout.seatClearance.toFixed(2)} mm）。請改成 15 mm 以上。`);
  }
  if (layout.zFlange0 < 8) throw new Error('地板太厚或加長量太短，後方圓柱裝不下止付螺絲。');
  const api = await initManifold();
  const warnings = hubWarnings(c);
  warnings.push('一體輪轂前面朝下列印，不用支撐；棒座面要橋接。建議先印單槽座面試片，看橋接平不平。');
  const built = buildBody(api, spec, layout);
  const design = meshFromMan(built.man);
  const volume = built.man.volume();
  const designBounds = boundsOfMan(built.man);
  const bore = boreMeasure(built.man);
  const centers = holeCenters(spec.count);
  const hw = hardwareSolids(api, centers, layout);
  const hardwareOverlapBack = overlapVol(built.man, hw.back);
  const hardwareOverlapFront = overlapVol(built.man, hw.front);
  let fairing = null;
  if (spec.fairing) {
    const fair = await fairingManifold(c);
    const placed = fair.man.translate([0, 0, layout.total]);
    const washer = minGapOf(placed, hw.washers, 8);
    const nut = minGapOf(placed, hw.nuts, 8);
    const tail = minGapOf(placed, hw.tails, 8);
    const hardwareOverlap = overlapVol(placed, hw.front);
    const bodyOverlap = overlapVol(placed, built.man);
    const mesh = meshFromMan(fair.man);
    const bounds = boundsOfMan(fair.man);
    const fairVolume = fair.man.volume();
    if (fair.leanOut > 45 || fair.leanIn > 45) {
      warnings.push(`整流罩錐面最陡 ${round1(Math.max(fair.leanOut, fair.leanIn))}°，超過 45°，列印需要支撐。`);
    }
    if (fair.shrunk) warnings.push('這個高度的錐面較陡，肩部與頭頂圓角已自動縮小，才放得進外形裡。');
    fair.man.delete();
    placed.delete();
    const screw = suggestedScrew(spec.fairingHeight, spec.pilot);
    fairing = {
      mesh,
      volume: fairVolume,
      mass: fairVolume * HUB_FIXED.pla / 1000,
      bounds,
      leanOut: fair.leanOut,
      leanIn: fair.leanIn,
      washer,
      nut,
      tail,
      hardwareOverlap,
      bodyOverlap,
      screw
    };
  }
  built.man.delete();
  drop(hw.trash);
  const coupon = makeCoupon(api, layout, spec.slotClearance);
  const printMesh = frontDown(design, layout.total);
  const seatPrintZ = layout.total - layout.zFloor;
  const overhang = seatBridgeStats(printMesh, seatPrintZ, spec.pilot);
  const math = analyticalHoles(spec.slotClearance);
  const setWall = {
    槽外端到圓柱外面_mm: round2(COL_R - POCK_R1),
    槽外端兩角到圓柱外面_mm: round2(COL_R - Math.hypot(POCK_R1, POCK_W / 2)),
    槽內端到軸孔平面_mm: round2(POCK_R0 - spec.bore / 2),
    水滴尖端到後端面_mm: round2(HUB_FIXED.setZ - M3_R * Math.SQRT2)
  };
  if (setWall.槽內端到軸孔平面_mm < 1.5) {
    warnings.push(`止付螺帽槽內端到軸孔只剩 ${setWall.槽內端到軸孔平面_mm} mm，孔尺寸補償太大。`);
  }
  return {
    style: 'onepiece',
    spec: { ...spec, style: 'onepiece' },
    layout,
    warnings,
    body: {
      mesh: printMesh,
      design,
      volume,
      mass: volume * HUB_FIXED.pla / 1000,
      bounds: designBounds,
      bore,
      overhang
    },
    coupon: {
      ...coupon,
      seatPrintZ: layout.floor + layout.wallH - layout.floor
    },
    fairing,
    measures: {
      ...math,
      neck: built.neck,
      hardwareOverlapBack,
      hardwareOverlapFront,
      setWall,
      seatPrintZ,
      overhang
    }
  };
}

function manOf(api, mesh) {
  return new api.Manifold(new api.Mesh({ numProp: 3, vertProperties: mesh.positions, triVerts: mesh.indices }));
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

/** 連接棒放進一體輪轂：重疊、整流罩距離，以及螺絲是否真的穿過棒孔。 */
export async function measureOnepieceFit(parts, rod) {
  const api = await initManifold();
  const trash = [];
  const layout = parts.layout;
  const rodMan = manOf(api, placeRodMesh(rod.mesh, rod.xr, rod.zr, parts.spec.total, 0));
  const body = manOf(api, parts.body.design);
  trash.push(rodMan, body);
  const overlap = overlapVol(body, rodMan);
  let fairingGap = null;
  let fairingOverlap = 0;
  let fairingAbove = null;
  if (parts.fairing) {
    const fairing = manOf(api, translateMesh(parts.fairing.mesh, 0, 0, layout.total));
    trash.push(fairing);
    fairingGap = fairing.minGap(rodMan, 12);
    fairingOverlap = overlapVol(fairing, rodMan);
    const above = clipAbove(api, rodMan, layout.total);
    trash.push(above);
    fairingAbove = above.volume() > 0 ? fairing.minGap(above, 12) : null;
  }
  const [, outer] = ONEPIECE_HOLES;
  const screw = cyl(api, ROD.barT + 2, M3_R * 0.85, 24).translate([outer[1], outer[0], layout.zRodBack - 1]);
  const mirror = cyl(api, ROD.barT + 2, M3_R * 0.85, 24).translate([-outer[1], outer[0], layout.zRodBack - 1]);
  trash.push(screw, mirror);
  const screwThroughRod = overlapVol(rodMan, screw);
  const mirrorHitsRod = overlapVol(rodMan, mirror);
  drop(trash);
  return { overlap, fairingGap, fairingOverlap, fairingAbove, screwThroughRod, mirrorHitsRod };
}

export function companionOnepieceRods(c) {
  const rows = [];
  for (const n of [3, 4, 5, 6]) {
    const chosen = extraFor(c, n, c.rodExtraMode || 'table');
    rows.push({
      count: n,
      file: fileNameForCount(n <= 5 ? 5 : n, 'm3'),
      extra: chosen.extra,
      source: chosen.source
    });
  }
  return rows;
}

export function makeOnepieceReport(parts, extras = {}) {
  const { spec, layout, body, coupon, fairing, warnings, measures: m } = parts;
  const n = spec.count;
  const screw = fairing ? fairing.screw : suggestedScrew(spec.fairingHeight, spec.pilot);
  const hardware = [
    `M3×${M3_HW.length} 螺絲 ×${2 * n}（每片 2 顆，穿過棒與地板）`,
    `M3 螺帽 ×${2 * n}（對邊 ${M3_HW.nutAf}，對角 ${round2(m.nutAcrossCorners)}）`,
    `M3 墊圈 ×${4 * n}（Ø${M3_HW.washerR * 2}×${M3_HW.washerT}，棒的前後各一）`,
    'M3×10 止付螺絲 ×1',
    'M3 螺帽 ×1（止付螺絲卡槽用）'
  ];
  if (spec.fairing) hardware.push(`M3×${screw.length} 中心螺絲 ×1（穿過整流罩，鎖進輪轂前端）`);
  return {
    說明: '一體輪轂。棒槽是一體連接棒外形每邊外偏，棒用 2 顆 M3。STL 已是列印擺法：前面朝下。',
    版本: 'v1.6.0',
    樣式: '一體',
    片數: n,
    提醒: warnings,
    螺絲: {
      規格: 'M3',
      每片顆數: 2,
      通孔徑_mm: M3_HOLE_D,
      建議長度: `M3×${M3_HW.length}`,
      墊圈: `Ø${M3_HW.washerR * 2}×${M3_HW.washerT}`,
      螺帽對邊_mm: M3_HW.nutAf,
      螺帽對角_mm: round2(m.nutAcrossCorners),
      孔位_半徑_橫向_mm: ONEPIECE_HOLES.map((p) => [p[0], p[1]]),
      孔位說明: '半徑是離輪轂中心，橫向是偏離棒中線。棒沿 +Y 時橫向負值在 −X。棒左右對稱，這組與鏡射那組結構相同，輪轂孔與棒孔用同一套。',
      孔心距_mm: round2(m.pitch),
      墊圈空隙_mm: round2(m.washerGap),
      螺帽空隙_mm: round2(m.nutGap),
      若用對角8_08計算的空隙_mm: round2(m.nutGapIfAcrossCorners808),
      孔間肉厚_mm: round2(m.meat),
      孔邊到棒邊_mm: round2(m.holeToRod),
      孔邊到槽壁_mm: round2(m.holeToSlot),
      孔邊到盤邊_mm: round2(m.holeToRim),
      內孔墊圈內緣到後方圓柱_mm: round2(m.washerToColumn)
    },
    列印擺法: {
      一體輪轂: '前面朝下，牆頂貼床。軸孔、止付螺帽槽、水滴孔朝上。不用支撐，只有棒座面要橋接。',
      單槽試片: '跟整顆一樣前面朝下，用來先看棒座面橋接平不平。',
      整流罩: '開口貼床、尖端朝上。',
      連接棒: '仍是棒後面貼床、曲面朝上。這次是 2 孔 M3 版。'
    },
    列印建議: {
      一體輪轂: 'PLA、100% 填充、牆至少 4 圈。先印單槽試片。',
      單槽試片: '與整顆同一種擺法，印 1 個。',
      整流罩: spec.fairing ? '牆至少 4 圈、填充 15–20%' : '這次沒有輸出'
    },
    固定尺寸: {
      圓盤外徑_mm: HUB_FIXED.discD,
      地板厚_mm: layout.floor,
      棒座面離後端_mm: layout.zFloor,
      棒前面離後端_mm: layout.zRodTop,
      牆頂_總長_mm: layout.total,
      沒有前蓋: true,
      軸孔算法: '孔對邊＝六角棒對邊距＋孔尺寸補償。補償是整個對邊的增加量，不是單邊間隙。與風力齒輪設計室相同。',
      止付螺絲: `M3，離後端 ${HUB_FIXED.setZ} mm，方向 ${HUB_FIXED.setAngle}°，水滴孔尖端朝後端面`,
      主軸插入_mm: HUB_FIXED.insert,
      主軸總長_mm: 100
    },
    一體輪轂: {
      檔名: hubOnepieceName(n),
      印幾個: 1,
      片數: n,
      加長量_mm: spec.extension,
      總長_mm: layout.total,
      外框_mm: body.bounds.extents.map(round2),
      體積_mm3: round1(body.volume),
      實心PLA約重_g: round1(body.mass),
      六角棒對邊距_mm: spec.hexSize,
      孔尺寸補償_mm: spec.compensation,
      軸孔對邊_mm: round3(body.bore?.acrossFlats ?? spec.bore),
      軸孔對角_mm: round2(body.bore?.acrossCorners ?? spec.boreCorner),
      軸孔盲孔深_mm: SHAFT_DEPTH,
      孔底離棒座面_mm: round2(layout.seatClearance),
      前端中心孔徑_mm: HUB_FIXED.pilotD,
      前端中心孔深_mm: round2(spec.pilot),
      棒槽間隙_每邊_mm: spec.slotClearance,
      相鄰槽之間牆最窄_mm: round2(m.neck),
      背面五金與本體重疊_mm3: round3(m.hardwareOverlapBack),
      正面五金與本體重疊_mm3: round3(m.hardwareOverlapFront),
      止付螺帽槽壁厚: m.setWall,
      前面朝下_棒座橋接面積_mm2: round1(m.overhang.bridgeArea),
      前面朝下_中心孔孔底_mm2: round1(m.overhang.pilotCapArea),
      前面朝下_其他懸空面積_mm2: round1(m.overhang.otherOverhangArea),
      前面朝下_床面接觸_mm2: round1(m.overhang.bedArea),
      葉片面離輪轂後端_mm: spec.bladeFaceFromRear
    },
    單槽試片: {
      檔名: COUPON_NAME,
      印幾個: 1,
      內容: '一個棒槽、棒座面、兩個 M3 孔。牆高與地板厚跟整顆一樣。',
      外框_設計座標_mm: coupon.bounds.extents.map(round2),
      體積_mm3: round1(coupon.volume),
      實心PLA約重_g: round1(coupon.mass)
    },
    整流罩: fairing ? {
      檔名: hubFairingName(),
      印幾個: 1,
      外徑_mm: HUB_FIXED.fairingR * 2,
      高度_mm: spec.fairingHeight,
      壁厚_mm: spec.wall,
      外框_mm: fairing.bounds.extents.map(round2),
      體積_mm3: round1(fairing.volume),
      實心PLA約重_g: round1(fairing.mass),
      到墊圈_mm: round2(fairing.washer),
      到螺帽_mm: round2(fairing.nut),
      到螺絲尾端_mm: round2(fairing.tail),
      與五金重疊_mm3: round3(fairing.hardwareOverlap),
      與輪轂本體重疊_mm3: round3(fairing.bodyOverlap),
      建議中心螺絲: `M3×${screw.length}`
    } : { 有輸出: false },
    到連接棒: extras.rodFit || null,
    配套連接棒: extras.companions || companionOnepieceRods({ rodExtraMode: 'table', rodBladeCount: n }),
    五金: hardware,
    各片數: extras.byCount || null
  };
}
