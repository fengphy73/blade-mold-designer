import { clamp, interp, smoothstep, upperY, upperSurfaceLengthRatio } from './airfoil.js';
import { effectiveJoint, jointDepthMm } from './joint.js';

export { upperY, upperSurfaceLengthRatio, clamp, interp, smoothstep };

export const DEFAULT_STATIONS = [
  { y: 0, chord: 73, twist: 0 },
  { y: 30, chord: 73, twist: 64.4 },
  { y: 75, chord: 73, twist: 41.9 },
  { y: 150, chord: 73, twist: 23.1 },
  { y: 225, chord: 68, twist: 14.6 },
  { y: 300, chord: 63, twist: 9.9 },
  { y: 375, chord: 58, twist: 7 },
  { y: 450, chord: 53, twist: 5.1 }
];

/**
 * 葉片預設（v1.8.0）。
 * large：比賽／教學大葉輪，葉尖 R450（直徑 90 cm），就是 DEFAULT_STATIONS。
 * expo：科學博覽會小葉輪，葉尖 R250（直徑 50 cm），5 片、設計葉尖速比約 2.5（多片慢轉）。
 *   扭角照 Schmitz 最佳入流角 φ=(2/3)·atan(1/λr) 減攻角 5°；弦長照 Schmitz 弦長（CL≈0.8）取整後略收，
 *   葉根 R30 扭角加大到 55°，讓 5 片在 R35 的葉根之間還留得下空隙（連接棒自動多斜角維持 0°）。
 *   跟連接棒一體時第 1 段從 R12.8 到 R250（約 237 mm），25 cm 印表機一次印完、沒有接縫。
 */
export const EXPO_STATIONS = [
  { y: 0, chord: 55, twist: 0 },
  { y: 30, chord: 55, twist: 55 },
  { y: 60, chord: 72, twist: 34.4 },
  { y: 90, chord: 75, twist: 27 },
  { y: 125, chord: 71, twist: 20.8 },
  { y: 165, chord: 63, twist: 15.8 },
  { y: 205, chord: 55, twist: 12.3 },
  { y: 250, chord: 47, twist: 9.5 }
];

export const BLADE_PRESETS = Object.freeze({
  large: { label: '大葉輪（比賽／教學，R450）', stations: DEFAULT_STATIONS, bladeCount: 5 },
  expo: { label: '博覽會小葉輪（R250、5 片、慢轉）', stations: EXPO_STATIONS, bladeCount: 5 }
});

export function defaultConfig() {
  return {
    wood: 2,
    clearance: 0.2,
    printer: 500,
    jointClearance: 0.1,
    jointWidth: 55,
    jointDepth: 16,
    jointAngle: 60,
    rootPadLength: 30,
    rootBlendLength: 5,
    rootBarWidth: 6,
    rootBarThickness: 3,
    rootBarPosition: 15,
    rootBarClearance: 0.2,
    moldMargin: 8,
    moldBackThickness: 5,
    stopHeight: 1.5,
    cornerRadius: 2,
    slitLength: 6,
    slitPitch1: 8,
    slitPitch2: 10,
    slitGap: 3,
    twistPerRow: 1,
    minSlitPitch: 5,
    slitPitchScale: 1,
    twistAxis: 25,
    slitAngle: 12,
    slitStagger: 50,
    chordSlitPitch: 9,
    slitRootKeep: 0,
    slitEdgeKeep: 3,
    // 翼肋欄位：v1.7.0 已刪除雷切翼肋模，只留預設值讓參數檔跟以前逐位元相同，程式不再使用。
    ribStockThickness: 3,
    ribSpacing: 10,
    ribTabWidth: 8,
    ribSlotClearance: 0.2,
    ribSheetWidth: 600,
    ribSheetHeight: 400,
    rootPadEnabled: true,
    clampEnabled: false,
    locatorEnabled: true,
    jointManual: false,
    autoSlitDensity: true,
    slitPattern1: 'staggered',
    slitPattern2: 'staggered',
    rootSlitMode: 'off',
    rootSlitTheta1: 23,
    rootSlitTheta2: 42,
    rootSlitBand: 15,
    teMinThickness: 1.2,
    stations: DEFAULT_STATIONS.map(s => ({ ...s }))
  };
}

/**
 * Equal pieces, then add pieces until every piece — tongue included — fits
 * the printer. The tongue length is that seam's own depth (up to 15 mm).
 */
export function printableSegments(c) {
  const span = c.stations.at(-1).y;
  const joint = effectiveJoint(c, 'mold');
  if (span <= c.printer + 1e-6) return [{ start: 0, end: span }];
  let count = Math.ceil(span / Math.max(20, c.printer - 15));
  const fits = (n) => {
    const len = span / n;
    for (let i = 0; i < n; i++) {
      const start = i * len;
      const end = i === n - 1 ? span : (i + 1) * len;
      const body = end - start;
      if (body <= 12) return false;
      if (i < n - 1) {
        const tongue = jointDepthMm(rawStation(c, end).chord, joint);
        if (body + tongue > c.printer + 1e-4) return false;
      }
    }
    return true;
  };
  while (!fits(count)) {
    count += 1;
    if (count > 48) throw new Error('自動拆件後含凸舌的零件仍超過列印長度；請加大列印機可用長度或縮短葉片。');
  }
  const len = span / count;
  return Array.from({ length: count }, (_, i) => ({
    start: i * len,
    end: i === count - 1 ? span : (i + 1) * len
  }));
}

export function validateConfig(input) {
  const c = { ...input, stations: input.stations.map(s => ({ ...s })) };
  const num = (v, name) => {
    if (!Number.isFinite(v)) throw new Error(`請檢查數字欄位（${name}）。`);
    return v;
  };
  const ids = ['wood', 'clearance', 'printer', 'jointClearance', 'jointWidth', 'jointDepth', 'jointAngle', 'rootPadLength', 'rootBlendLength', 'rootBarWidth', 'rootBarThickness', 'rootBarPosition', 'rootBarClearance', 'moldMargin', 'moldBackThickness', 'stopHeight', 'cornerRadius', 'slitLength', 'slitPitch1', 'slitPitch2', 'slitGap', 'twistPerRow', 'minSlitPitch', 'slitPitchScale', 'twistAxis', 'slitAngle', 'slitStagger', 'chordSlitPitch', 'slitRootKeep', 'slitEdgeKeep', 'teMinThickness'];
  for (const id of ids) num(c[id], id);
  if (!(c.wood >= 0.5 && c.wood <= 5)) throw new Error('木片厚度請設定在 0.5–5 mm。');
  if (!(c.clearance >= 0 && c.clearance <= 1)) throw new Error('模具間隙請設定在 0–1 mm。');
  if (!(c.printer >= 80)) throw new Error('列印機可用長度請設定在 80 mm 以上。');
  if (!(c.teMinThickness >= 0.4 && c.teMinThickness <= 4)) throw new Error('後緣最小厚度請設定在 0.4–4 mm。');
  if (c.moldMargin < 0 || c.moldMargin > 25) throw new Error('模具兩側預留請設定在 0–25 mm／側。');
  if (c.moldBackThickness < 3 || c.moldBackThickness > 30) throw new Error('模具背板厚度請設定在 3–30 mm。');
  if (c.twistAxis < 0 || c.twistAxis > 100) throw new Error('扭轉軸位置請設定在 0–100% 弦長。');
  if (c.stopHeight < 0.5 || c.stopHeight > 30) throw new Error('擋邊高度請設定在 0.5–30 mm。');
  if (c.cornerRadius < 0 || c.cornerRadius > 20) throw new Error('葉片邊角圓角請設定在 0–20 mm。');
  if (c.slitAngle < 0 || c.slitAngle > 30) throw new Error('魚骨斜角請設定在 0–30°。');
  if (c.slitStagger < 0 || c.slitStagger > 50) throw new Error('第二層錯位請設定在 0–50%。');
  if (c.chordSlitPitch < 3 || c.chordSlitPitch > 25) throw new Error('弦向切線間距請設定在 3–25 mm。');
  if (c.slitRootKeep < 0 || c.slitRootKeep > 50) throw new Error('葉根保留不切長度請設定在 0–50 mm。');
  if (c.slitEdgeKeep < 1 || c.slitEdgeKeep > 10) throw new Error('葉片外緣保留距離請設定在 1–10 mm。');
  if (c.slitLength + c.slitGap > 30) throw new Error('切線長度加切段間隔不可超過 30 mm。');
  if (!['straight', 'staggered', 'chevron'].includes(c.slitPattern1) || !['straight', 'staggered', 'chevron'].includes(c.slitPattern2)) {
    throw new Error('請選擇有效的切線圖樣。');
  }
  c.rootSlitNotes = normalizeRootSlit(c);
  if (c.slitLength < 1 || c.slitLength > 30 || c.slitGap < 0.5 || c.slitGap > 15) throw new Error('請檢查短切線長度與切段間隔。');
  if (c.slitPitch1 < 2 || c.slitPitch1 > 30 || c.slitPitch2 < 2 || c.slitPitch2 > 30) throw new Error('兩層切線列距請設定在 2–30 mm。');
  if (c.twistPerRow < 0.2 || c.twistPerRow > 3) throw new Error('每列目標扭角變化請設定在 0.2–3°。');
  if (c.minSlitPitch < 3 || c.minSlitPitch > 12) throw new Error('最小列距請設定在 3–12 mm。');
  if (c.slitPitchScale < 0.6 || c.slitPitchScale > 1.5) throw new Error('列距微調倍率請設定在 0.6–1.5 倍。');
  if (c.minSlitPitch > Math.min(c.slitPitch1, c.slitPitch2)) throw new Error('最小列距不可大於兩層的基礎列距。');
  if (c.locatorEnabled && c.moldMargin < 1.5) throw new Error('加入定位擋邊時，模具每側預留至少需 1.5 mm。');
  if (c.locatorEnabled && Math.max(0, c.stopHeight - (c.wood + c.clearance - 0.3)) > c.moldBackThickness - 1.5) {
    throw new Error(`擋邊太高：上模退讓後背板至少要留 1.5 mm；目前最高可設 ${(c.wood + c.clearance - 0.3 + c.moldBackThickness - 1.5).toFixed(1)} mm。`);
  }
  const joint = effectiveJoint(c, 'mold');
  if (c.jointManual) {
    if (!(c.jointClearance >= 0.05 && c.jointClearance <= 3)) throw new Error('單側間隙請設定在 0.05–3.0 mm。');
    if (!(c.jointWidth >= 20 && c.jointWidth <= 80)) throw new Error('鳩尾寬度請設定在弦長的 20–80%。');
    if (!(c.jointDepth >= 8 && c.jointDepth <= 40)) throw new Error('接合深度請設定在弦長的 8–40%。');
    if (!(c.jointAngle >= 55 && c.jointAngle <= 80)) throw new Error('斜面與接縫面夾角請設定在 55–80°。');
  }
  if (!(c.printer > 15)) throw new Error('列印機可用長度必須大於鳩尾最大深度 15 mm。');
  if (!Array.isArray(c.stations) || c.stations.length < 2) throw new Error('至少需要根部與尖端兩個站位。');
  if (c.stations[0].y !== 0) throw new Error('根部距離固定為 0 mm。');
  for (let i = 0; i < c.stations.length; i++) {
    const s = c.stations[i];
    if (!Number.isFinite(s.y) || !Number.isFinite(s.chord) || !Number.isFinite(s.twist) || s.chord <= 0) {
      throw new Error('請檢查站位數字，弦長必須大於 0。');
    }
    if (i > 0 && s.y <= c.stations[i - 1].y) throw new Error('站位距離要由根部往尖端遞增。');
  }
  c.printableSegments = printableSegments(c);
  c.rodNotes = normalizeIntegratedRod(c);
  c.hubNotes = normalizeHub(c);
  if (c.clampEnabled && c.printableSegments.some(s => s.end - s.start < 36)) {
    throw new Error('啟用 M3 夾模鎖耳時，每個列印段至少需要 36 mm 長。');
  }
  if (c.rootPadEnabled) {
    if (c.rootPadLength < 0 || c.rootBlendLength < 5) throw new Error('平面段長度不可為負值，過渡段至少 5 mm。');
    if (c.rootPadLength + c.rootBlendLength >= c.stations.at(-1).y) throw new Error('平面段加過渡段必須短於葉片總長。');
    if (c.rootBarWidth <= 0 || c.rootBarThickness <= 0 || c.rootBarClearance < 0 || c.rootBarPosition < (c.rootBarWidth + 2 * c.rootBarClearance) / 2 || c.rootBarPosition + (c.rootBarWidth + 2 * c.rootBarClearance) / 2 > c.rootPadLength) {
      throw new Error('橫條承座必須完整落在平面接合段內，請調整橫條中心位置或平面段長度。');
    }
  }
  return c;
}

export const ROOT_SLIT_KEYS = ['rootSlitMode', 'rootSlitTheta1', 'rootSlitTheta2', 'rootSlitBand'];
export const ROOT_SLIT_DEFAULTS = { rootSlitMode: 'off', rootSlitTheta1: 23, rootSlitTheta2: 42, rootSlitBand: 15 };
export const ROOT_SLIT_LIMITS = { rootSlitTheta1: [10, 45], rootSlitTheta2: [25, 60], rootSlitBand: [0, 40] };

/** 葉根割線模式欄位：缺少時用預設（舊參數檔 → 關閉），超出範圍時自動修正並回傳中文提示。 */
export function normalizeRootSlit(c) {
  const notes = [];
  if (!['off', 'A', 'B', 'C'].includes(c.rootSlitMode)) {
    if (c.rootSlitMode !== undefined) notes.push('葉根割線模式無法辨識，已改為「關閉」。');
    c.rootSlitMode = 'off';
  }
  const label = { rootSlitTheta1: 'θ1', rootSlitTheta2: 'θ2', rootSlitBand: '過渡帶寬度' };
  const unit = { rootSlitTheta1: '°', rootSlitTheta2: '°', rootSlitBand: ' mm' };
  for (const key of ['rootSlitTheta1', 'rootSlitTheta2', 'rootSlitBand']) {
    const [lo, hi] = ROOT_SLIT_LIMITS[key];
    let v = Number(c[key]);
    if (c[key] === undefined || c[key] === '' || !Number.isFinite(v)) {
      if (c[key] !== undefined && c[key] !== '') notes.push(`${label[key]} 不是數字，已改回預設 ${ROOT_SLIT_DEFAULTS[key]}${unit[key]}。`);
      v = ROOT_SLIT_DEFAULTS[key];
    } else if (v < lo || v > hi) {
      const fixed = Math.min(hi, Math.max(lo, v));
      notes.push(`${label[key]} 超出範圍（${lo}–${hi}${unit[key]}），已自動修正為 ${fixed}${unit[key]}。`);
      v = fixed;
    }
    c[key] = v;
  }
  if (c.rootSlitTheta2 <= c.rootSlitTheta1) {
    const fixed = Math.min(60, c.rootSlitTheta1 + 5);
    notes.push(`θ2 必須大於 θ1，已自動修正為 ${fixed}°。`);
    c.rootSlitTheta2 = fixed;
    if (c.rootSlitTheta2 <= c.rootSlitTheta1) {
      c.rootSlitTheta1 = c.rootSlitTheta2 - 5;
      notes.push(`θ1 已同時調整為 ${c.rootSlitTheta1}°。`);
    }
  }
  return notes;
}

export const ROD_KEYS = ['integratedRod', 'rodBladeCount', 'rodExtraMode'];

export const HUB_KEYS = ['hubOutput', 'hubStyle', 'hubFloor', 'hubExtension', 'hubHexSize', 'hubHexCompensation', 'hubFairing', 'hubFairingHeight', 'hubFairingWall', 'hubAdvanced', 'hubHexClearance', 'hubSlotClearance'];
const HUB_DEFAULTS = {
  hubExtension: 27,
  hubFloor: 6,
  hubHexSize: 6.34,
  hubHexCompensation: 0,
  hubFairingHeight: 36,
  hubFairingWall: 2,
  hubHexClearance: 0.15,
  hubSlotClearance: 0.2
};
const HUB_LIMITS = {
  hubExtension: [0, 40],
  hubFloor: [4.5, 8],
  hubHexSize: [6, 7],
  hubHexCompensation: [-0.2, 0.5],
  hubFairingHeight: [25, 60],
  hubFairingWall: [1.6, 3],
  hubHexClearance: [0.05, 0.4],
  hubSlotClearance: [0.1, 0.4]
};
const HUB_LABELS = {
  hubExtension: '輪轂加長量',
  hubFloor: '地板厚度',
  hubHexSize: '六角棒對邊距',
  hubHexCompensation: '孔尺寸補償',
  hubFairingHeight: '整流罩高度',
  hubFairingWall: '整流罩壁厚',
  hubHexClearance: '六角疊層孔間隙',
  hubSlotClearance: '定位片槽間隙'
};

/** 輪轂：預設關閉。舊參數檔沒有這些欄位時維持關閉，既有輸出不變。 */
export function normalizeHub(c) {
  const notes = [];
  c.hubOutput = Boolean(c.hubOutput);
  c.hubFairing = c.hubFairing === undefined ? true : Boolean(c.hubFairing);
  c.hubAdvanced = Boolean(c.hubAdvanced);
  for (const key of Object.keys(HUB_LIMITS)) {
    const [lo, hi] = HUB_LIMITS[key];
    let v = Number(c[key]);
    if (!Number.isFinite(v)) {
      if (c[key] !== undefined && c[key] !== '') notes.push(`${HUB_LABELS[key]}不是數字，已改回預設 ${HUB_DEFAULTS[key]}。`);
      v = HUB_DEFAULTS[key];
    } else if (v < lo || v > hi) {
      const fixed = Math.min(hi, Math.max(lo, v));
      notes.push(`${HUB_LABELS[key]}超出範圍（${lo}–${hi}），已自動修正為 ${fixed}。`);
      v = fixed;
    }
    c[key] = v;
  }
  if (!c.integratedRod) c.hubOutput = false;
  if (c.hubStyle !== 'onepiece' && c.hubStyle !== 'layered') {
    if (c.hubStyle !== undefined && c.hubStyle !== '') notes.push('輪轂樣式無法辨識，已改為一體。');
    c.hubStyle = (c.hubStyle === undefined || c.hubStyle === '') ? 'layered' : 'onepiece';
  }
  if (c.hubStyle === 'onepiece' && c.hubOutput && c.hubExtension < 15) {
    const shown = Math.round(c.hubExtension * 1000) / 1000;
    notes.push(`一體輪轂的加長量 ${shown} mm 會讓軸孔（深 25 mm）穿到棒座面下 2 mm 以內，已改成 15 mm。`);
    c.hubExtension = 15;
  }
  return notes;
}

/** 一體連接棒：預設關閉。片數只接受 3–6，多斜角只有「預設表」和「自動算縫」。 */
export function normalizeIntegratedRod(c) {
  const notes = [];
  c.integratedRod = Boolean(c.integratedRod);
  let n = Number(c.rodBladeCount);
  if (!Number.isFinite(n)) {
    if (c.rodBladeCount !== undefined && c.rodBladeCount !== '') notes.push('連接棒的葉片片數無法辨識，已改為 5 片。');
    n = 5;
  } else if (Math.round(n) === 7) {
    notes.push('葉片片數上限是 6 片。7 片已改為 6 片。');
    n = 6;
  } else if (n < 3 || n > 6) {
    const fixed = Math.min(6, Math.max(3, Math.round(n)));
    notes.push(`連接棒的葉片片數請設定在 3–6，已改為 ${fixed} 片。`);
    n = fixed;
  } else n = Math.round(n);
  c.rodBladeCount = n;
  if (c.rodExtraMode !== 'gap' && c.rodExtraMode !== 'table') {
    if (c.rodExtraMode !== undefined && c.rodExtraMode !== '') notes.push('多斜角算法無法辨識，已改回預設表。');
    c.rodExtraMode = 'table';
  }
  return notes;
}

/** 參數檔內容。葉根割線或一體連接棒關閉時不寫入那些欄位，檔案與上一版相同。 */
export function configFileText(config) {
  const out = { ...config };
  delete out.rootSlitNotes;
  delete out.rodNotes;
  delete out.hubNotes;
  if (!out.rootSlitMode || out.rootSlitMode === 'off') for (const k of ROOT_SLIT_KEYS) delete out[k];
  if (!out.integratedRod) for (const k of ROD_KEYS) delete out[k];
  if (!out.hubOutput || !out.integratedRod) for (const k of HUB_KEYS) delete out[k];
  return JSON.stringify({ ...out, profile: 'NACA 2412', purpose: '上翼面配對壓模（含可選葉根平面接合段）' }, null, 2);
}

export function rawStation(c, y) {
  const ss = c.stations;
  let i = ss.length - 2;
  for (let k = 0; k < ss.length - 1; k++) if (y <= ss[k + 1].y) { i = k; break; }
  const a = ss[i], b = ss[i + 1], t = clamp((y - a.y) / (b.y - a.y), 0, 1);
  return { chord: interp(a.chord, b.chord, t), twist: interp(a.twist, b.twist, t) };
}

export function station(c, y) {
  const root = c.stations[0];
  if (!c.rootPadEnabled) return rawStation(c, y);
  if (y <= c.rootPadLength) return { chord: root.chord, twist: root.twist };
  const blendEnd = c.rootPadLength + c.rootBlendLength;
  if (y < blendEnd) {
    const target = rawStation(c, blendEnd), t = smoothstep((y - c.rootPadLength) / c.rootBlendLength);
    return { chord: interp(root.chord, target.chord, t), twist: interp(root.twist, target.twist, t) };
  }
  return rawStation(c, y);
}

export function surfaceZ(c, y, xLocal, chord) {
  const airfoil = upperY(xLocal / chord) * chord;
  if (!c.rootPadEnabled) return airfoil;
  if (y <= c.rootPadLength) return 0;
  const t = smoothstep((y - c.rootPadLength) / c.rootBlendLength);
  return airfoil * t;
}

/** Mold face before the wood offset. Crossbar seat is applied on both molds (original behaviour). */
export function lowerMoldSurfaceZ(c, y, xLocal, chord) {
  const z = surfaceZ(c, y, xLocal, chord);
  if (!c.rootPadEnabled) return z;
  const half = (c.rootBarWidth + 2 * c.rootBarClearance) / 2;
  const d = Math.abs(y - c.rootBarPosition);
  const edge = Math.min(1.2, half * 0.35);
  const depth = c.rootBarThickness / 2;
  const seat = d <= half - edge ? 1 : d < half ? smoothstep((half - d) / edge) : 0;
  return z - depth * seat;
}

export function fenceStartY(c) {
  return c.rootPadEnabled ? c.rootPadLength + c.rootBlendLength : 0;
}

export function reliefDepth(c) {
  return Math.max(0, c.stopHeight - (c.wood + c.clearance - 0.3));
}

/**
 * Local mold-face z before twist.
 * kind 'lower' is the concave mold (surface shifted by wood+clearance).
 * kind 'upper' is the convex mold.
 */
export function faceLocalZ(c, y, xLocal, chord, kind, fenceBottom = false) {
  if (fenceBottom) {
    const edgeX = xLocal < chord / 2 ? 0 : chord;
    const faceZ = lowerMoldSurfaceZ(c, y, edgeX, chord) + c.wood + c.clearance;
    return faceZ - c.stopHeight;
  }
  let z = lowerMoldSurfaceZ(c, y, xLocal, chord);
  if (kind === 'lower') z += c.wood + c.clearance;
  if (kind === 'upper' && c.locatorEnabled && reliefDepth(c) > 0 && y >= fenceStartY(c) - 1e-9) {
    const reliefW = Math.min(c.moldMargin, 4.5);
    if ((xLocal >= -reliefW && xLocal <= -0.3) || (xLocal >= chord + 0.3 && xLocal <= chord + reliefW)) {
      z -= reliefDepth(c);
    }
  }
  return z;
}

export function transformed(c, y, xLocal, zLocal) {
  const st = station(c, y);
  const rad = st.twist * Math.PI / 180;
  const axisX = st.chord * c.twistAxis / 100;
  const dx = xLocal - axisX;
  const x = axisX + dx * Math.cos(rad) + zLocal * Math.sin(rad);
  const z = -dx * Math.sin(rad) + zLocal * Math.cos(rad);
  return [x, y, z];
}

export function worldToLocal(c, y, x, z) {
  const st = station(c, y);
  const axisX = st.chord * c.twistAxis / 100;
  const rad = st.twist * Math.PI / 180;
  const cos = Math.cos(rad), sin = Math.sin(rad);
  const xw = x - axisX;
  const dx = cos * xw - sin * z;
  const zLocal = sin * xw + cos * z;
  return { xLocal: axisX + dx, zLocal, chord: st.chord, twist: st.twist };
}

export function planformYs(c) {
  const span = c.stations.at(-1).y;
  const ys = [0, span, ...c.stations.map(s => s.y)];
  if (c.rootPadEnabled) {
    const start = c.rootPadLength, end = start + c.rootBlendLength;
    const steps = Math.ceil(c.rootBlendLength / 8);
    ys.push(start, end);
    for (let i = 1; i < steps; i++) ys.push(start + (end - start) * i / steps);
  }
  return [...new Set(ys)].sort((a, b) => a - b);
}

export function slitRootStart(c) { return Math.max(c.slitEdgeKeep, c.slitRootKeep); }
export function bladeSvgStart(c) { return c.rootPadEnabled ? c.rootPadLength + c.rootBlendLength : 0; }

export function localTwistRate(c, y) {
  const span = c.stations.at(-1).y;
  const a = Math.max(0, y - 0.5), b = Math.min(span, y + 0.5);
  if (b <= a) return 0;
  return Math.abs(station(c, b).twist - station(c, a).twist) / (b - a);
}

export function slitPitchAt(c, basePitch, y) {
  const rate = localTwistRate(c, y);
  const minPitch = Math.max(c.minSlitPitch, c.slitLength + c.slitGap);
  let pitch = basePitch;
  if (c.autoSlitDensity && rate > 1e-6) pitch = Math.min(basePitch, c.twistPerRow / rate);
  return clamp(pitch * c.slitPitchScale, minPitch, 30);
}

export function slitPitchRange(c, basePitch, origin = 0) {
  const span = c.stations.at(-1).y;
  const start = origin + slitRootStart(c);
  const end = span - c.slitEdgeKeep;
  const values = [];
  for (let y = start; y <= end; y += 2) values.push(slitPitchAt(c, basePitch, y));
  if (!values.length) values.push(slitPitchAt(c, basePitch, Math.min(start, span)));
  return { min: Math.min(...values), max: Math.max(...values) };
}

export function slitRows(c, basePitch, phase = 0, origin = 0) {
  const span = c.stations.at(-1).y;
  const start = origin + slitRootStart(c);
  const end = span - c.slitEdgeKeep;
  if (start >= end) return [];
  const minPitch = Math.max(c.minSlitPitch, c.slitLength + c.slitGap);
  const base = clamp(basePitch * c.slitPitchScale, minPitch, 30);
  const first = start + base * phase;
  const rows = [first];
  let last = first, previous = first, angleSinceRow = 0;
  for (let y = first + 0.5; y < end + 0.25; y += 0.5) {
    const current = Math.min(y, end);
    angleSinceRow += Math.abs(station(c, current).twist - station(c, previous).twist);
    const distance = current - last;
    const baseReached = distance >= base - 0.001;
    const angleReached = c.autoSlitDensity && angleSinceRow >= c.twistPerRow * c.slitPitchScale && distance >= minPitch - 0.001;
    if (baseReached || angleReached) { rows.push(current); last = current; angleSinceRow = 0; }
    previous = current;
  }
  return rows;
}

/** World-z envelope of one mold face over a span, including the locating lip when it applies. */
export function faceEnvelope(c, y0, y1, kind) {
  let minZ = Infinity, maxZ = -Infinity;
  const ySamples = [];
  const span = Math.max(1e-6, y1 - y0);
  const n = Math.max(4, Math.ceil(span / 2));
  for (let i = 0; i <= n; i++) ySamples.push(y0 + span * i / n);
  const fenceOn = kind === 'lower' && c.locatorEnabled;
  const f0 = fenceStartY(c);
  if (fenceOn) ySamples.push(clamp(f0, y0, y1), clamp(f0 + 0.2, y0, y1));
  for (const y of ySamples) {
    const st = station(c, y);
    const chord = st.chord;
    const xs = [];
    const m = c.moldMargin;
    const nx = 36;
    for (let i = 0; i <= nx; i++) xs.push(-m + (chord + 2 * m) * i / nx);
    if (fenceOn && y >= f0 - 1e-9) {
      xs.push(-1.5, -0.9, -0.3, chord + 0.3, chord + 0.9, chord + 1.5);
    }
    for (const x of xs) {
      const zLocal = faceLocalZ(c, y, x, chord, kind, false);
      const p = transformed(c, y, x, zLocal);
      minZ = Math.min(minZ, p[2]);
      maxZ = Math.max(maxZ, p[2]);
    }
    if (fenceOn && y >= f0 - 1e-9) {
      for (const x of [-1.5, -0.9, -0.3, chord + 0.3, chord + 0.9, chord + 1.5]) {
        const zLocal = faceLocalZ(c, y, x, chord, kind, true);
        const p = transformed(c, y, x, zLocal);
        minZ = Math.min(minZ, p[2]);
        maxZ = Math.max(maxZ, p[2]);
      }
    }
  }
  return { minZ, maxZ };
}
