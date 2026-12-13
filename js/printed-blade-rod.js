/**
 * 列印葉片＋連接棒一體成型（v1.7.0）。
 *
 * 給「完整翼型葉片（直接列印）」用，只配一體輪轂（2 顆 M3）。
 * 第 1 段 = 一體連接棒（插進輪轂的方條、2 個 Ø3.4 孔、貼合塊，跟 integrated-rod.js 同一份幾何）
 *          ∪ 從 R(葉根平面段＋過渡段結束處) 起的完整 NACA 2412 翼型，到第 1 個接縫為止（含鳩尾凸舌）。
 * 第 2 段以後 = 同一支翼型，鳩尾凹槽接在起始端。
 *
 * 座標：全部放在跟連接棒相同的「組裝位置」（棒平面朝迎風 +z，葉片凹面朝迎風）。
 * buildBlade 是用原本的扭角正負做的；這裡把它每個頂點拆回弦向局部座標，
 * 再用連接棒那一套（扭角取負＋多斜角，然後沿方條中間面前後鏡射）放回去，所以翼型會剛好貼著棒的曲面。
 */
import { rawStation, bladeSvgStart, printableSegments } from './model.js';
import { buildBlade, bladePlans, unrotateBlade } from './blade.js';
import {
  ROD, initManifold, buildRod, orientPrint, manifoldMesh, boundsOf, signedVolume, translateMesh, neighborGap
} from './integrated-rod.js';

export const PRINTED_ROD_PLA = 1.24;

/** 把 buildBlade 的頂點換到連接棒的組裝座標。行列式為 −1，所以三角形要反向。 */
export function bladeToAssembly(c, mesh, extra, zr) {
  const src = mesh.positions;
  const out = new Float32Array(src.length);
  const zShift = mesh.zShift || 0;
  for (let i = 0; i < src.length; i += 3) {
    const y = src[i + 1];
    const local = unrotateBlade(c, y, src[i], src[i + 2] + zShift);
    const st = rawStation(c, y);
    const phi = (st.twist + extra) * Math.PI / 180;
    const xa = st.chord * c.twistAxis / 100;
    const dx = local.xLocal - xa;
    const co = Math.cos(phi), si = Math.sin(phi);
    out[i] = xa + dx * co - local.zLocal * si;
    out[i + 1] = y;
    out[i + 2] = 2 * zr - (dx * si + local.zLocal * co);
  }
  const idx = new Uint32Array(mesh.indices.length);
  for (let i = 0; i < idx.length; i += 3) {
    idx[i] = mesh.indices[i];
    idx[i + 1] = mesh.indices[i + 2];
    idx[i + 2] = mesh.indices[i + 1];
  }
  return { positions: out, indices: idx };
}

function manOf(api, mesh) {
  return new api.Manifold(new api.Mesh({ numProp: 3, vertProperties: mesh.positions, triVerts: mesh.indices }));
}

/** 直立擺法：葉片長度方向朝上（繞 X 轉 +90°，剛體旋轉），接縫面貼床。 */
export function standUp(mesh) {
  const src = mesh.positions;
  const pos = new Float32Array(src.length);
  for (let i = 0; i < src.length; i += 3) {
    pos[i] = src[i];
    pos[i + 1] = -src[i + 2];
    pos[i + 2] = src[i + 1];
  }
  const b = boundsOf(pos);
  return translateMesh({ positions: pos, indices: mesh.indices }, -(b.minX + b.maxX) / 2, -(b.minY + b.maxY) / 2, -b.minZ);
}

/** 翼型起點：葉根平面段＋過渡段結束處（預設 R35），跟巴沙木葉片的起點一樣。 */
export function airfoilStart(c) {
  return Math.max(bladeSvgStart(c), ROD.rJoin);
}

/**
 * 做一套 N 片用的一體葉片。回傳每一段的列印網格、組裝網格與資料。
 * 第 1 段長度（棒內端到接縫，加鳩尾凸舌）不可超過列印機可用長度。
 */
export async function buildPrintedBladeRod(c, N, mode = 'table') {
  const api = await initManifold();
  const rod = await buildRod(c, N, mode, 'm3', { forPrintedBlade: true });
  const { xr, zr, extra } = rod.info;
  // 一體件從棒內端 R12.8 開始，R0–12.8 不用印。分段時把這段算進可用長度，
  // 例如葉尖 R260 時第 1 段 12.8–260（約 247 mm）放得進 250 mm 印表機，不必切兩段。
  const cs = { ...c, printer: c.printer + ROD.sIn };
  cs.printableSegments = printableSegments(cs);
  c = cs;
  const plans = bladePlans(c);
  const r0 = airfoilStart(c);
  const parts = [];
  for (let i = 0; i < plans.length; i++) {
    const blade = buildBlade(c, i);
    const asm = bladeToAssembly(c, blade, extra, zr);
    let assembly;
    if (i === 0) {
      const foil = manOf(api, asm);
      const keep = api.Manifold.cube([400, 1000, 400]).translate([xr - 200, r0, zr - 200]);
      const clipped = foil.intersect(keep);
      const rodMan = manOf(api, rod.assembly);
      const united = api.Manifold.union([rodMan, clipped]);
      assembly = manifoldMesh(united);
      for (const m of [foil, keep, clipped, rodMan, united]) m.delete();
    } else {
      const m = manOf(api, asm);
      assembly = manifoldMesh(m);
      m.delete();
    }
    const printed = i === 0 ? orientPrint(assembly) : { mesh: standUp(assembly), dx: 0, dz: 0 };
    const pb = boundsOf(printed.mesh.positions);
    const ab = boundsOf(assembly.positions);
    const volume = Math.abs(signedVolume(assembly.positions, assembly.indices));
    parts.push({
      index: i,
      start: i === 0 ? ROD.sIn : plans[i].start,
      end: plans[i].end,
      length: ab.maxY - ab.minY,
      assembly,
      printed: printed.mesh,
      printShift: i === 0 ? { dx: printed.dx, dz: printed.dz } : null,
      extents: [pb.maxX - pb.minX, pb.maxY - pb.minY, pb.maxZ - pb.minZ],
      volume,
      solidGrams: volume * PRINTED_ROD_PLA / 1000,
      warnings: blade.warnings
    });
  }
  const printer = c.printer - ROD.sIn;
  const tooLong = parts.filter(p => Math.max(...p.extents) > printer + 1e-6);
  return {
    count: rod.info.count,
    extra,
    source: rod.info.source,
    xr, zr,
    rodInfo: rod.info,
    airfoilStart: r0,
    parts,
    warnings: tooLong.map(p => `第 ${p.index + 1} 段最長 ${Math.max(...p.extents).toFixed(1)} mm，超過列印機可用長度 ${printer} mm，請把列印長度調小讓它多切一段。`)
  };
}

/** 第 1 段跟相鄰那一片的最近距離（整片繞 Z 轉 360°/N）。 */
export function printedNeighborGap(set, samples = 8000) {
  return neighborGap(set.parts[0].assembly, set.xr, set.zr, set.count, samples);
}

/** 檔名帶葉尖半徑，大葉輪和博覽會小葉輪的檔案不會搞混，例如 printed-blade-rod-R260-3to5-01.stl。 */
export function printedFileName(count, index, tip) {
  const n = count <= 5 ? '3to5' : String(count);
  const r = Number.isFinite(tip) ? `R${Math.round(tip)}-` : '';
  return `printed-blade-rod-${r}${n}-${String(index + 1).padStart(2, '0')}.stl`;
}
