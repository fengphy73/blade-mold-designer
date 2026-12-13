import { upperSurfaceLengthRatio } from './airfoil.js';
import { effectiveJoint, jointDepthMm, seamProfile } from './joint.js';
import {
  DEFAULT_STATIONS, validateConfig, station, rawStation, slitPitchRange, bladeSvgStart, reliefDepth, configFileText, BLADE_PRESETS
} from './model.js';
import { rootSlitSwitchLines, rootSlitOutlineStart } from './root-slits.js';
import { buildMold } from './mesh.js';
import { buildBlade } from './blade.js';
import { buildPrintedBladeRod, printedNeighborGap, printedFileName } from './printed-blade-rod.js';
import { meshToStl } from './stl.js';
import {
  alignBladeToPrintedRod, buildRod, neighborGap, previewBladeMesh, fileNameForCount, stlTitleForCount, reportFromBuilds
} from './integrated-rod.js';
import {
  acrossCorners, buildHubParts, companionRods, hubBodyName, hubDiscName, hubFairingName, hubSpiderName,
  HUB_REPORT_NAME, makeHubReport, measureRodFit, placeRodMesh, PRINT_LAYOUT, translateMesh
} from './hub.js';
import {
  buildOnepiece, companionOnepieceRods, COUPON_NAME, hubOnepieceName, makeOnepieceReport,
  measureOnepieceFit, onepieceLayout, rodHoleMode
} from './hub-onepiece.js';
import { bladePlanformSvg } from './svg-blade.js';
import { drawAll, bindJointControls } from './preview2d.js';
import { initPreview3d, updatePreview3d } from './preview3d.js';

const ids = ['wood', 'clearance', 'printer', 'jointClearance', 'jointWidth', 'jointDepth', 'jointAngle', 'rootPadLength', 'rootBlendLength', 'rootBarWidth', 'rootBarThickness', 'rootBarPosition', 'rootBarClearance', 'moldMargin', 'moldBackThickness', 'stopHeight', 'cornerRadius', 'slitLength', 'slitPitch1', 'slitPitch2', 'slitGap', 'twistPerRow', 'minSlitPitch', 'slitPitchScale', 'twistAxis', 'slitAngle', 'slitStagger', 'chordSlitPitch', 'slitRootKeep', 'slitEdgeKeep', 'teMinThickness'];
const rootSlitIds = ['rootSlitTheta1', 'rootSlitTheta2', 'rootSlitBand'];
const hubNumIds = ['hubExtension', 'hubFloor', 'hubHexSize', 'hubHexCompensation', 'hubFairingHeight', 'hubFairingWall', 'hubHexClearance', 'hubSlotClearance'];
const paramIds = [...ids, 'rootPadEnabled', 'clampEnabled', 'locatorEnabled', 'jointManual', 'autoSlitDensity', 'slitPattern1', 'slitPattern2', 'rootSlitMode', ...rootSlitIds];
const ROOT_SLIT_HELP = {
  off: '全片沿用 v1.2.2 縱向短切，葉根不另外處理。',
  A: 'A：同一種十字圖案往葉根逐漸加密，交界平順、強度最好；但圓孔多、雷切最久，軟化幅度中等。',
  B: 'B：葉根改成方形螺旋，最軟、可雙向扭；但橋接最細、最容易斷，切割時間較長。',
  C: 'C：葉根剖成幾條梳齒各自扭轉，兩層錯開膠合後最能鎖形；外形多 5 mm 要壓好後修切，剖縫末端要先試片確認不裂。'
};
const $ = id => document.getElementById(id);
const val = id => Number($(id).value);
let config = null;
let toastTimer;
let rodToken = 0;
let rodTimer = 0;

function readForm() {
  const c = Object.fromEntries(ids.map(id => [id, val(id)]));
  c.rootPadEnabled = $('rootPadEnabled').checked;
  c.clampEnabled = $('clampEnabled').checked;
  c.locatorEnabled = $('locatorEnabled').checked;
  c.jointManual = $('jointManual').checked;
  c.autoSlitDensity = $('autoSlitDensity').checked;
  c.slitPattern1 = $('slitPattern1').value;
  c.slitPattern2 = $('slitPattern2').value;
  c.rootSlitMode = $('rootSlitMode').value;
  for (const id of rootSlitIds) c[id] = $(id).value === '' ? undefined : Number($(id).value);
  c.integratedRod = $('integratedRod').checked;
  c.rodBladeCount = Number($('rodBladeCount').value);
  c.rodExtraMode = $('rodExtraMode').value;
  c.hubOutput = $('hubOutput').checked;
  c.hubStyle = $('hubStyle').value;
  c.hubFairing = $('hubFairing').checked;
  c.hubAdvanced = $('hubAdvanced').checked;
  for (const id of hubNumIds) c[id] = $(id).value === '' ? undefined : Number($(id).value);
  c.stations = Array.from($('stationRows').querySelectorAll('tr'), row => ({
    y: Number(row.querySelector('[data-key="y"]').value),
    chord: Number(row.querySelector('[data-key="chord"]').value),
    twist: Number(row.querySelector('[data-key="twist"]').value)
  }));
  return validateConfig(c);
}

function showToast(message) {
  $('toast').textContent = message;
  $('toast').classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => $('toast').classList.remove('show'), 2800);
}

function saveBlob(blob, name) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1200);
}

function renderStationRows(data) {
  $('stationRows').innerHTML = data.map((s, i) => `<tr data-index="${i}"><td>${i === 0 ? '根' : i === data.length - 1 ? '尖' : i}</td><td><input data-key="y" aria-label="第 ${i + 1} 站距根部 mm" type="number" min="0" step="1" value="${s.y}" ${i === 0 ? 'disabled' : ''}></td><td><input data-key="chord" aria-label="第 ${i + 1} 站弦長 mm" type="number" min="1" step="1" value="${s.chord}"></td><td><input data-key="twist" aria-label="第 ${i + 1} 站扭角" type="number" step="0.5" value="${s.twist}"></td><td>${i === 0 ? '' : `<button type="button" data-remove="${i}" aria-label="刪除第 ${i + 1} 站">×</button>`}</td></tr>`).join('');
}

function currentStations() {
  return Array.from($('stationRows').querySelectorAll('tr'), row => ({
    y: Number(row.querySelector('[data-key="y"]').value),
    chord: Number(row.querySelector('[data-key="chord"]').value),
    twist: Number(row.querySelector('[data-key="twist"]').value)
  }));
}

function configFile() {
  return configFileText(config);
}

function jointMode() {
  return $('toolingMode').value === 'blade' ? 'blade' : 'mold';
}

function updateLabels(c) {
  const mode = jointMode();
  const joint = effectiveJoint(c, mode);
  if (!c.jointManual) {
    $('jointClearance').value = String(joint.clearance);
    $('jointWidth').value = String(joint.widthPercent);
    $('jointDepth').value = String(joint.depthPercent);
    $('jointAngle').value = String(joint.faceAngle);
  }
  $('slitAngleWrap').hidden = c.slitPattern1 !== 'chevron' && c.slitPattern2 !== 'chevron';
  $('developedWidthRows').innerHTML = c.stations.map((s, i) => {
    const label = i === 0 ? '根' : i === c.stations.length - 1 ? '尖' : String(i);
    const chord = station(c, s.y).chord;
    const developed = chord * upperSurfaceLengthRatio;
    return `<tr><td>${label} · ${s.y}</td><td>${chord.toFixed(1)}</td><td>${developed.toFixed(1)} <span style="color:#66716b">(+${(developed - chord).toFixed(1)})</span></td></tr>`;
  }).join('');
  $('moldDimensionsResult').textContent = `根部 STL 名目外寬：${(station(c, 0).chord + 2 * c.moldMargin).toFixed(1)} mm（弦長 ${station(c, 0).chord} + 每側預留 ${c.moldMargin} mm）；橫條承座 ${c.rootBarPosition.toFixed(1)} mm 位置，凹槽 ${(c.rootBarWidth + 2 * c.rootBarClearance).toFixed(1)} × ${(c.rootBarThickness / 2).toFixed(1)} mm；最薄背板 ${c.moldBackThickness} mm`;
  ['jointClearance', 'jointWidth', 'jointDepth', 'jointAngle'].forEach(id => { $(id).disabled = !c.jointManual; });
  const gap = Number.isInteger(joint.clearance * 10) ? joint.clearance.toFixed(1) : joint.clearance.toFixed(2);
  $('jointFitResult').textContent = c.printableSegments.length > 1
    ? c.printableSegments.slice(0, -1).map((seg, i) => {
      const chord = (mode === 'blade' ? rawStation : station)(c, seg.end).chord;
      const profile = seamProfile(joint, chord);
      return `接縫 ${i + 1}：弦長 ${chord.toFixed(1)} mm → 頭部寬 ${profile.head.toFixed(1)} mm、深 ${profile.depth.toFixed(1)} mm、斜面 ${joint.faceAngle.toFixed(0)}°、每側間隙 ${gap} mm`;
    }).join('；') + (c.jointManual ? '' : (mode === 'blade' ? '（完整葉片建議：寬 50%、置於弦長 15–65%）' : '（壓模建議：寬 55%、置中）'))
    : '整段列印，不生成分段定位面';
  const relief = reliefDepth(c);
  $('locatorResult').textContent = c.locatorEnabled
    ? `下模擋邊 ${c.stopHeight.toFixed(1)} mm · 上模對應退讓槽深 ${relief.toFixed(1)} mm · 背板餘厚至少 ${(c.moldBackThickness - relief).toFixed(1)} mm${c.rootPadEnabled ? ` · 葉根 0–${(c.rootPadLength + c.rootBlendLength).toFixed(0)} mm 不設擋邊` : ''}`
    : '下模兩側擋邊；與上模保留 0.3 mm 間隙';
  const svgStart = bladeSvgStart(c);
  const fullSpan = c.stations.at(-1).y;
  const p1 = slitPitchRange(c, c.slitPitch1, svgStart);
  const p2 = slitPitchRange(c, c.slitPitch2, svgStart);
  const outStart = c.rootSlitMode === 'C' ? rootSlitOutlineStart(c) : svgStart;
  $('bladeSvgLengthResult').textContent = c.rootSlitMode === 'C'
    ? `葉片 SVG 長度：${(fullSpan - outStart).toFixed(1)} mm（含葉根修切量 ${(svgStart - outStart).toFixed(0)} mm；距圓心 ${outStart.toFixed(1)}→${fullSpan.toFixed(1)} mm，壓好後沿 r=${svgStart.toFixed(1)} mm 切齊）`
    : `葉片 SVG 長度：${(fullSpan - svgStart).toFixed(1)} mm（距圓心 ${svgStart.toFixed(1)}→${fullSpan.toFixed(1)} mm）`;
  const rootOn = c.rootSlitMode !== 'off';
  $('rootSlitFields').hidden = !rootOn;
  rootSlitIds.forEach(id => { $(id).disabled = !rootOn; });
  $('rootSlitModeHelp').textContent = ROOT_SLIT_HELP[c.rootSlitMode] || ROOT_SLIT_HELP.off;
  if (rootOn) {
    const lines = rootSlitSwitchLines(c);
    const fmtLines = (arr, t, theta) => arr.length
      ? `${t}=${theta}° 切換線在 r≈${arr.map(x => x.y.toFixed(1)).join('、')} mm`
      : `${t}=${theta}° 在葉片 SVG 範圍內沒有切換線`;
    $('rootSlitResult').textContent = `${fmtLines(lines.theta2, 'θ2', c.rootSlitTheta2)}；${fmtLines(lines.theta1, 'θ1', c.rootSlitTheta1)}；過渡帶 ${c.rootSlitBand} mm。只改雷切 SVG 的葉根割線，STL 不變。`;
  }
  $('adaptiveDensityResult').textContent = c.autoSlitDensity
    ? `目前每排間距估算：第一層 ${p1.min.toFixed(1)}–${p1.max.toFixed(1)} mm；第二層 ${p2.min.toFixed(1)}–${p2.max.toFixed(1)} mm`
    : `目前每排間距：第一層 ${Math.max(c.slitPitch1 * c.slitPitchScale, c.minSlitPitch, c.slitLength + c.slitGap).toFixed(1)} mm；第二層 ${Math.max(c.slitPitch2 * c.slitPitchScale, c.minSlitPitch, c.slitLength + c.slitGap).toFixed(1)} mm`;
}

function drawParts(c, molds = []) {
  const list = $('partList');
  list.innerHTML = '';
  const segments = c.printableSegments;
  const joint = effectiveJoint(c, 'mold');
  for (let i = 0; i < segments.length; i++) {
    const { start, end } = segments[i];
    const len = end - start;
    const row = document.createElement('div');
    row.className = 'part-row';
    const info = document.createElement('div');
    const a = station(c, start), b = station(c, end);
    let suffix = segments.length > 1
      ? (i > 0 ? ' · 起始端鳩尾凹槽' : '') + (i < segments.length - 1 ? ' · 尾端一體鳩尾凸舌' : '')
      : ' · 整段無分段接縫';
    if (c.clampEnabled) suffix += ' · 含 4 個 M3 夾模孔';
    if (c.locatorEnabled) suffix += ' · 下模含兩側定位擋邊';
    const angleWarning = c.stations.some(s => s.y >= start && s.y <= end && Math.abs(s.twist) > 45)
      ? '<div class="part-detail twist-warning">⚠ 本段含有超過 ±45° 的站位扭角，請檢查該站輸入值。</div>' : '';
    const tongue = segments.length > 1 && i < segments.length - 1
      ? jointDepthMm(station(c, end).chord, joint)
      : 0;
    const printSpan = len + tongue;
    const upper = molds.find(m => m.segmentIndex === i && m.kind === 'upper');
    const lower = molds.find(m => m.segmentIndex === i && m.kind === 'lower');
    const heightNote = upper && lower
      ? `<div class="part-detail">上模高 ${upper.height.toFixed(1)} mm · 下模高 ${lower.height.toFixed(1)} mm（背板依本段扭角，最薄 ${c.moldBackThickness} mm）</div>`
      : '';
    info.innerHTML = `<div class="part-name">${segments.length > 1 ? `列印零件 ${i + 1}` : '整體模具'}・${start.toFixed(1)}–${end.toFixed(1)} mm</div><div class="part-detail">段長 ${len.toFixed(1)} mm${printSpan > len ? `（含凸舌最大長 ${printSpan.toFixed(1)} mm）` : ''}　·　弦長 ${a.chord.toFixed(1)}→${b.chord.toFixed(1)} mm　·　扭角 ${a.twist.toFixed(1)}°→${b.twist.toFixed(1)}°${suffix}</div>${heightNote}${angleWarning}`;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.textContent = '下載這段 STL';
    btn.addEventListener('click', () => downloadSegment(c, i));
    row.append(info, btn);
    list.append(row);
  }
}

function downloadSegment(c, index) {
  const n = index + 1;
  showToast(`正在建立第 ${n} 段 STL…`);
  setTimeout(() => {
    try {
      const pad = String(n).padStart(2, '0');
      const lower = buildMold(c, index, 'lower');
      const upper = buildMold(c, index, 'upper');
      saveBlob(new Blob([meshToStl(lower, `lower-concave-mold-${pad}`)]), `lower-concave-mold-${pad}.stl`);
      setTimeout(() => saveBlob(new Blob([meshToStl(upper, `upper-convex-mold-${pad}`)]), `upper-convex-mold-${pad}.stl`), 250);
      const warn = [...new Set([...lower.warnings, ...upper.warnings])];
      showToast(warn[0] || `第 ${n} 段下模凹面與上模凸面 STL 已下載。`);
    } catch (e) { showToast(e.message); }
  }, 30);
}

const INTRO = {
  printed: '一組互補的上、下模夾住同一片巴沙木，壓出上翼面的弧度；模具只在超出列印長度時自動拆件。',
  blade: '依站位的弦長與扭角產生上下翼面完整的 NACA 2412 實心葉片，可直接 3D 列印；超出列印長度時自動分段，以鳩尾接合。'
};

/**
 * 壓模和直接列印各有一組預設（v1.7.0）。切換模具做法時，先記住目前這一組，再換成另一組上次的值；
 * 第一次切到直接列印時用 MODE_DEFAULTS.blade：25 cm 印表機、葉片＋連接棒一體、一體輪轂。
 * 葉尖半徑兩種做法都是 R450（直徑 90 cm），站位表共用。
 */
const MODE_DEFAULTS = {
  printed: { printer: 500, integratedRod: false, hubOutput: false, hubStyle: 'onepiece' },
  blade: { printer: 250, integratedRod: true, hubOutput: true, hubStyle: 'onepiece' }
};
const modeMemory = {};
let lastMode = 'printed';

function readModeValues() {
  return {
    printer: Number($('printer').value),
    integratedRod: $('integratedRod').checked,
    hubOutput: $('hubOutput').checked,
    hubStyle: $('hubStyle').value
  };
}

function writeModeValues(v) {
  $('printer').value = String(v.printer);
  $('integratedRod').checked = v.integratedRod;
  $('hubOutput').checked = v.hubOutput;
  $('hubStyle').value = v.hubStyle;
}

function sameStations(a, b) {
  return a.length === b.length && a.every((s, i) => s.y === b[i].y && s.chord === b[i].chord && s.twist === b[i].twist);
}

/** 站位表跟哪一組預設相同就選那一組，都不同就顯示「自訂」。 */
function syncPresetLabel(c) {
  const hit = Object.entries(BLADE_PRESETS).find(([, p]) => sameStations(p.stations, c.stations));
  $('bladePreset').value = hit ? hit[0] : 'custom';
}

function applyPreset(key) {
  const preset = BLADE_PRESETS[key];
  if (!preset) return;
  renderStationRows(preset.stations);
  $('rodBladeCount').value = String(preset.bladeCount);
  if (key === 'expo' && $('toolingMode').value !== 'blade') {
    swapModeDefaults($('toolingMode').value, 'blade');
    $('toolingMode').value = 'blade';
    lastMode = 'blade';
    applyToolingMode();
  }
  if (key === 'expo') {
    $('integratedRod').checked = true;
    $('hubOutput').checked = true;
    $('hubStyle').value = 'onepiece';
  }
  showToast(`已換成「${preset.label}」。`);
}

function swapModeDefaults(from, to) {
  const group = m => (m === 'blade' ? 'blade' : 'printed');
  if (group(from) === group(to)) return;
  modeMemory[group(from)] = readModeValues();
  writeModeValues(modeMemory[group(to)] || MODE_DEFAULTS[group(to)]);
}

function applyToolingMode() {
  const mode = $('toolingMode').value;
  const blade = mode === 'blade';
  $('intro').textContent = INTRO[mode] || INTRO.printed;
  const printed = mode === 'printed';
  const show = {
    woodField: !blade,
    clearanceField: !blade,
    moldMarginField: !blade,
    moldBackField: printed,
    moldBackNote: printed,
    printerField: true,
    rootPadSection: !blade,
    laserSvgNote: !blade,
    slitSection: !blade,
    downloadSvg: !blade,
    clampSection: printed,
    locatorSection: printed,
    jointSection: true
  };
  for (const [id, visible] of Object.entries(show)) $(id).hidden = !visible;
  $('twistAxisField').classList.toggle('wide', blade);
  $('previewSvg').hidden = blade;
  $('previewCaption').hidden = blade;
  $('partList').hidden = blade;
  $('printedFooter').hidden = blade;
  $('bladeToolingOutput').hidden = !blade;
  $('segmentStat').hidden = false;
  $('segmentUnit').textContent = blade ? '葉片零件' : '模具零件';
  $('preview3dPanel').hidden = false;
  $('previewSubtitle').textContent = blade
    ? '完整翼型直接列印；超過列印長度才以鳩尾或平面對接拆件'
    : '虛線是造型站位；只有超出列印長度的接縫才會拆開';
  $('partsDescription').textContent = blade
    ? '每一段下載一個封閉的完整翼型 STL。'
    : 'STL 依實際列印零件下載；啟用葉根接合段時，下模只在橫條位置形成局部凹座，其他翼面維持 NACA 2412 形狀。雷切 SVG 並排輸出兩層葉片外形與短切線，單位 mm，比例 1:1。';
}

function drawBladeParts(c, blades) {
  const list = $('bladePartList');
  const notes = [...new Set(blades.flatMap(b => b.warnings))];
  $('bladeJointNote').textContent = notes.length
    ? notes.join(' ')
    : (blades.some(b => b.joint === 'dovetail')
      ? `鳩尾沿葉片長度接合，頭部放在弦長 15–65%（厚的一側）。每側間隙 ${effectiveJoint(c, 'blade').clearance.toFixed(1)} mm，凹槽比凸舌寬 ${(effectiveJoint(c, 'blade').clearance * 2).toFixed(1)} mm。`
      : '這支葉片不必分段，輸出整段、沒有接縫。');
  list.innerHTML = '';
  blades.forEach((mesh, i) => {
    const row = document.createElement('div');
    row.className = 'part-row';
    const info = document.createElement('div');
    const jointText = mesh.joint === 'dovetail'
      ? (i === 0 ? '尾端凸舌' : '起始端凹槽')
      : mesh.joint === 'butt' ? '平面對接' : '整段無接縫';
    info.innerHTML = `<div class="part-name">葉片段 ${i + 1}・${c.printableSegments[i].start.toFixed(1)}–${c.printableSegments[i].end.toFixed(1)} mm</div><div class="part-detail">弦長 ${mesh.chordStart.toFixed(1)}→${mesh.chordEnd.toFixed(1)} mm · 扭角 ${mesh.twistStart.toFixed(1)}°→${mesh.twistEnd.toFixed(1)}° · ${jointText}</div><div class="part-detail">列印尺寸 X ${ (mesh.maxX - mesh.minX).toFixed(1) } × Y ${ (mesh.maxY - mesh.minY).toFixed(1) } × Z ${mesh.height.toFixed(1)} mm · 後緣至少 ${c.teMinThickness.toFixed(1)} mm</div>`;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.textContent = '下載這段葉片';
    const pad = String(i + 1).padStart(2, '0');
    btn.addEventListener('click', () => {
      saveBlob(new Blob([meshToStl(mesh, `blade-full-${pad}`)]), `blade-full-${pad}.stl`);
      showToast(`blade-full-${pad}.stl 已下載。`);
    });
    row.append(info, btn);
    list.append(row);
  });
}

const PREVIEW3D_SUBTITLE = '與即將下載的 STL 同一份封閉網格。拖曳旋轉、滾輪縮放；可按零件開關。';

function syncRodChrome(c) {
  const on = Boolean(c?.integratedRod);
  $('integratedRodFields').hidden = !on;
  if (on) $('preview3dPanel').hidden = false;
  const subtitle = $('preview3dSubtitle');
  if (subtitle) subtitle.textContent = on
    ? (c.hubOutput
      ? '打開輪轂時，這裡同時畫連接棒和輪轂零件。可切換列印擺法或組裝位置，側剖會把零件切開。'
      : '打開一體連接棒時，這裡改畫連接棒和葉片根部（跟下載的棒同一份網格）。拖曳旋轉、滾輪縮放。')
    : PREVIEW3D_SUBTITLE;
}

function syncHubReadouts(c) {
  const show = Boolean(c?.integratedRod && c?.hubOutput);
  $('hubFields').hidden = !show;
  const one = c?.hubStyle === 'onepiece';
  $('hubOnepieceOnly').hidden = !one;
  if (!c?.hubAdvanced) {
    $('hubHexClearance').value = '0.15';
    $('hubSlotClearance').value = '0.2';
  }
  $('hubHexClearance').disabled = !c?.hubAdvanced;
  $('hubSlotClearance').disabled = !c?.hubAdvanced;
  $('hubExtension').min = one ? '15' : '0';
  if (!c) return;
  const total = 25 + c.hubExtension;
  const corner = acrossCorners(c.hubHexSize);
  const bore = c.hubHexSize + c.hubHexCompensation;
  $('hubHexHelp').textContent = `棒的對角 ${corner.toFixed(2)} mm。孔對邊 ${bore.toFixed(2)} mm（對角 ${acrossCorners(bore).toFixed(2)} mm）。補償是整個對邊的增加量，不是單邊。`;
  const rodNote = $('rodInterfaceNote');
  const countHelp = $('rodCountHelp');
  if (one && show) {
    const lay = onepieceLayout(c.hubExtension, c.hubFloor);
    $('hubLengthHelp').textContent = `一體輪轂總長＝25＋加長量＝${total} mm。棒座面離後端 ${lay.zFloor} mm，軸孔深 25 mm，孔底離棒座面 ${lay.seatClearance} mm。低於 15 mm 會被擋住。`;
    $('hubFixedNote').textContent = '固定不調整：圓盤 Ø60；牆頂做到總長，沒有前蓋；軸孔盲孔深 25 mm；止付 1 顆 M3，離後端 4.5 mm、方向 60°，水滴孔尖端朝後端面。整流罩 Ø61×36、中心螺絲隨高度，預設 M3×40。主軸 100 mm，輪轂插入 25 mm。';
    $('hubPrintNote').textContent = '列印：下載的 STL 已經是前面朝下。牆頂貼床，軸孔、止付螺帽槽、水滴孔朝上，不用支撐；只有棒座面要橋接（約跨 15.4 mm）。建議先印單槽座面試片。100% 填充，牆至少 4 圈。整流罩開口貼床、尖端朝上。連接棒仍是後面貼床。';
    if (rodNote) rodNote.textContent = '一體輪轂：內端外形不變（R12.8、寬 15、厚 10），孔是 2 個 Ø3.4。內孔 R17.6 偏 −0.8、外孔 R24.2 偏 +2.8。平的那面朝前，凹面貼在棒後側、朝向迎風。離開圓盤後往後加粗。檔名加上 -2xm3。R58 有束帶槽，寬 6 mm、深 1.5 mm。';
    if (countHelp) countHelp.textContent = '連接棒與輪轂共用這個片數。3、4、5 片共用同一支棒；6 片另外一支，差在整片多斜角。上限 6 片。一體輪轂每種片數各一個，因為槽數不同。';
  } else {
    $('hubLengthHelp').textContent = `輪轂總長＝25＋加長量＝${total} mm。葉片面離輪轂後端 ${17 + c.hubExtension} mm。`;
    $('hubFixedNote').textContent = '固定不調整：圓盤 Ø60、厚 3 mm（每種片數印 2 片）；定位片厚 10 mm；輪轂外六角對角 18；M4 孔 Ø4.3、圓心 R23.5；止付螺絲離後端 4.5 mm、方向 60°。主軸 100 mm，輪轂插入 25 mm。';
    $('hubPrintNote').textContent = '列印：輪轂直立，Ø24 後端面貼床，100% 填充，牆至少 4 圈，象腳補償 0.15–0.2 mm。定位片平放，牆至少 4 圈、填充至少 50%。圓盤平放、100% 填充，每種片數印 2 片。整流罩開口貼床、尖端朝上，牆至少 4 圈、填充 15–20%。錐面不超過 45° 就不用支撐。';
    if (rodNote) rodNote.textContent = '分層輪轂：內端寬 15、厚 10，1 個 M4 孔 Ø4.3（R23.5）。凹面同樣朝迎風，貼在棒的後側。尖頭沿用 7 片槽的角度，3 到 6 片的槽比較寬。橫條凹槽開在後面。';
    if (countHelp) countHelp.textContent = '連接棒與輪轂共用這個片數。3、4、5 片共用同一支棒；6 片另外一支。上限 6 片。分層輪轂的定位片、圓盤每種片數各一個。';
  }
}

function rodBuildCount(picked) {
  return picked <= 5 ? 5 : picked;
}

function showRodResult(result, gaps) {
  const info = result.info;
  const [w, len, hgt] = info.extents.map(v => v.toFixed(1));
  const gapText = Object.entries(gaps).map(([n, g]) => `${n} 片時約 ${Number(g).toFixed(1)} mm`).join('，');
  const which = info.count <= 5 ? '3–5 片通用' : `${info.count} 片專用`;
  const holes = info.holeMode === 'm3' ? '內端 2 個 M3 孔 Ø3.4。' : '內端 1 個 M4 孔 Ø4.3。';
  $('integratedRodResult').textContent = `${which}：多斜角 ${info.extra.toFixed(1)}°（${info.source}）。${holes}棒長 ${info.length.toFixed(1)} mm，躺著印外框約 ${w} × ${len} × ${hgt} mm。棒離葉片 ${info.h.toFixed(2)} mm，實心約 ${info.weight.toFixed(1)} g。相鄰棒最近：${gapText}。圓盤外最細的截面約 ${info.minShankArea.toFixed(0)} mm²。`;
}

function showPrintedBladeSummary(c, token, buildN, holeMode) {
  const el = $('printedBladeResult');
  const on = $('toolingMode').value === 'blade' && holeMode === 'm3';
  el.hidden = !on;
  if (!on) return;
  el.textContent = '正在算列印葉片＋連接棒一體…';
  buildPrintedBladeRod(c, buildN, c.rodExtraMode).then(set => {
    if (token !== rodToken) return;
    const parts = set.parts.map((p, i) => {
      const [x, y, z] = p.extents.map(v => v.toFixed(0));
      return `第 ${i + 1} 段 R${p.start.toFixed(1)}–${p.end.toFixed(1)}，外框 ${x}×${y}×${z} mm，實心 ${p.solidGrams.toFixed(0)} g`;
    }).join('；');
    const solid = set.parts.reduce((sum, p) => sum + p.solidGrams, 0);
    const gap = printedNeighborGap(set, 2500);
    const warn = set.warnings.length ? ` ⚠ ${set.warnings.join(' ')}` : '';
    el.textContent = `列印葉片＋連接棒一體（葉尖 R${c.stations.at(-1).y}）：${parts}。一片實心共 ${solid.toFixed(0)} g；照建議切片（棒 100%、翼型 3 圈牆＋10–15% 填充）約 ${Math.round(solid * 0.45)} g（估算）。跟旁邊葉片最近 ${gap.toFixed(1)} mm。${warn}`;
  }).catch(err => {
    if (token !== rodToken) return;
    el.textContent = err?.message || '列印葉片算不出來。';
  });
}

function renderRodButtons(c) {
  const box = $('integratedRodDownloads');
  box.innerHTML = '';
  if (!c.integratedRod) return;
  const picked = Number(c.rodBladeCount);
  const add = (label, fn) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.textContent = label;
    btn.addEventListener('click', fn);
    box.append(btn);
  };
  const m3 = rodHoleMode(c) === 'm3';
  add(picked <= 5 ? (m3 ? '下載 3–5 片通用 STL（2 孔 M3）' : '下載 3–5 片通用 STL') : `下載 ${picked} 片專用 STL${m3 ? '（2 孔 M3）' : ''}`, () => downloadRod(c, rodBuildCount(picked)));
  add(m3 ? '下載三種連接棒（2 孔 M3）和尺寸報告' : '下載三種連接棒和尺寸報告', () => downloadRodSet(c));
  if ($('toolingMode').value === 'blade') {
    if (m3) {
      add(`下載列印葉片＋連接棒一體（${picked <= 5 ? '3–5 片通用' : `${picked} 片專用`}）`, () => downloadPrintedBladeRod(c, rodBuildCount(picked)));
    } else {
      const note = document.createElement('p');
      note.className = 'rib-output-note';
      note.textContent = '要輸出「列印葉片＋連接棒一體」，請勾「一起輸出輪轂」並選一體輪轂（2 孔 M3）。';
      box.append(note);
    }
  }
}

async function downloadPrintedBladeRod(c, N) {
  showToast('正在建立列印葉片＋連接棒一體…');
  try {
    const set = await buildPrintedBladeRod(c, N, c.rodExtraMode);
    if (set.warnings.length) { showToast(set.warnings.join(' ')); return; }
    set.parts.forEach((part, i) => {
      setTimeout(() => saveBlob(new Blob([meshToStl(part.printed, printedFileName(set.count, i, c.stations.at(-1).y).replace(/\.stl$/, ''))]), printedFileName(set.count, i, c.stations.at(-1).y)), i * 280);
    });
    const report = {
      版本: 'v1.8.0',
      葉尖半徑_mm: c.stations.at(-1).y,
      片數: set.count <= 5 ? '3–5 片通用' : `${set.count} 片專用`,
      多斜角_deg: set.extra,
      翼型起點_mm: set.airfoilStart,
      相鄰葉片最近_mm: +printedNeighborGap(set, 2500).toFixed(1),
      各段: set.parts.map((p, i) => ({
        檔名: printedFileName(set.count, i, c.stations.at(-1).y),
        範圍_mm: `${p.start.toFixed(1)}–${p.end.toFixed(1)}`,
        列印外框_mm: p.extents.map(v => +v.toFixed(1)),
        實心重_g: +p.solidGrams.toFixed(1),
        擺法: i === 0 ? '棒的平面（迎風側）貼床，翼型下面加樹狀支撐' : '直立，接縫面貼床'
      })),
      列印建議: '棒（R12.8–R72.7）100% 填充、牆至少 4 圈；翼型牆 3 圈、填充 10–15%。鳩尾用 AB 膠或快乾膠黏合。'
    };
    setTimeout(() => saveBlob(new Blob([JSON.stringify(report, null, 2)], { type: 'application/json' }), `printed-blade-rod-R${Math.round(c.stations.at(-1).y)}-report.json`), set.parts.length * 280 + 200);
    showToast(`${set.parts.length} 段葉片和報告已開始下載。第 1 段棒的平面貼床；其他段直立印。`);
  } catch (e) { showToast(e.message); }
}

async function downloadRod(c, N) {
  showToast('正在建立連接棒 STL…');
  try {
    const mode = rodHoleMode(c);
    const result = await buildRod(c, N, c.rodExtraMode, mode);
    const name = fileNameForCount(N, mode);
    saveBlob(new Blob([meshToStl(result.printed, stlTitleForCount(N, mode))]), name);
    showToast(`${name} 已下載。平的那面貼床、曲面朝上。`);
  } catch (e) { showToast(e.message); }
}

async function downloadRodSet(c) {
  showToast('正在建立三種連接棒…');
  try {
    const mode = rodHoleMode(c);
    const rows = [];
    for (const N of [5, 6]) rows.push(await buildRod(c, N, c.rodExtraMode, mode));
    const gapOf = (row, n) => +neighborGap(row.assembly, row.info.xr, row.info.zr, n, 2500).toFixed(1);
    const gaps = {
      '3to5': { '3片': gapOf(rows[0], 3), '4片': gapOf(rows[0], 4), '5片': gapOf(rows[0], 5) },
      '6': { '6片': gapOf(rows[1], 6) }
    };
    rows.forEach((row, i) => {
      const N = [5, 6][i];
      setTimeout(() => {
        saveBlob(new Blob([meshToStl(row.printed, stlTitleForCount(N, mode))]), fileNameForCount(N, mode));
      }, i * 280);
    });
    const report = reportFromBuilds(rows, gaps, mode);
    setTimeout(() => {
      saveBlob(new Blob([JSON.stringify(report, null, 2)], { type: 'application/json' }), 'integrated-rod-report.json');
    }, 900);
    showToast('三種連接棒 STL 和尺寸報告已開始下載。');
  } catch (e) { showToast(e.message); }
}

function mergeMeshes(meshes) {
  let verts = 0;
  let tris = 0;
  for (const mesh of meshes) {
    verts += mesh.positions.length;
    tris += mesh.indices.length;
  }
  const positions = new Float32Array(verts);
  const indices = new Uint32Array(tris);
  let vp = 0;
  let ip = 0;
  let base = 0;
  for (const mesh of meshes) {
    positions.set(mesh.positions, vp);
    for (let k = 0; k < mesh.indices.length; k++) indices[ip + k] = mesh.indices[k] + base;
    vp += mesh.positions.length;
    ip += mesh.indices.length;
    base += mesh.positions.length / 3;
  }
  return { positions, indices };
}

function showHubResult(hub, rodFit) {
  const spec = hub.spec;
  const box = hub.body.bounds.extents.map((v) => v.toFixed(1)).join(' × ');
  const lines = [
    `輪轂總長 ${spec.total.toFixed(0)} mm（25＋加長量 ${spec.extension}）。外框 ${box} mm，實心約 ${hub.body.mass.toFixed(1)} g。`,
    `軸孔對邊 ${(hub.body.bore?.acrossFlats ?? spec.bore).toFixed(2)} mm、對角 ${(hub.body.bore?.acrossCorners ?? spec.boreCorner).toFixed(2)} mm，盲孔深 25 mm。前端中心孔 Ø2.5、深 ${spec.pilot.toFixed(1)} mm。`,
    `定位片槽到棒 ${hub.spider.slotGap.toFixed(3)} mm。圓盤這個檔要印 2 片，孔邊到盤邊 ${hub.disc.holeEdge.toFixed(2)} mm。`
  ];
  if (hub.fairing) {
    const ext = hub.fairing.bounds.extents.map((v) => v.toFixed(1)).join(' × ');
    lines.push(`整流罩外框 ${ext} mm，錐面最陡 ${hub.fairing.leanOut.toFixed(1)}°，約 ${hub.fairing.mass.toFixed(1)} g。到墊圈 ${hub.fairing.washer.toFixed(2)}、螺帽 ${hub.fairing.nut.toFixed(2)}、螺絲尾端 ${hub.fairing.tail.toFixed(2)} mm。建議中心螺絲 M3×${hub.fairing.screw.length}。`);
    if (rodFit?.fairingGap != null) lines.push(`整流罩到這支連接棒最近 ${rodFit.fairingGap.toFixed(2)} mm。`);
  } else lines.push('這次不輸出整流罩。');
  $('hubResult').textContent = lines.join('');
  showWarnings(hub.warnings);
}

function showWarnings(list) {
  const warn = $('hubWarnings');
  warn.innerHTML = '';
  for (const text of list || []) {
    const p = document.createElement('p');
    p.className = 'note';
    p.textContent = text;
    warn.append(p);
  }
}

function showOnepieceResult(hub, rodFit) {
  const m = hub.measures;
  const box = hub.body.bounds.extents.map((v) => v.toFixed(1)).join(' × ');
  const lines = [
    `一體輪轂 ${hub.spec.count} 片，總長 ${hub.layout.total.toFixed(0)} mm，外框 ${box} mm，實心約 ${hub.body.mass.toFixed(1)} g。地板 ${hub.layout.floor.toFixed(1)} mm。`,
    `軸孔對邊 ${(hub.body.bore?.acrossFlats ?? hub.spec.bore).toFixed(2)} mm，盲孔深 25 mm，孔底離棒座面 ${hub.layout.seatClearance.toFixed(1)} mm。前端中心孔 Ø2.5、深 ${hub.spec.pilot.toFixed(1)} mm。`,
    `兩顆 M3 孔心距 ${m.pitch.toFixed(2)} mm。墊圈空隙 ${m.washerGap.toFixed(2)}、螺帽空隙 ${m.nutGap.toFixed(2)}、孔間肉 ${m.meat.toFixed(2)}、孔邊到棒邊 ${m.holeToRod.toFixed(2)} mm。`,
    `相鄰槽之間最窄 ${m.neck.toFixed(2)} mm。止付槽內端到軸孔 ${m.setWall.槽內端到軸孔平面_mm} mm，外角到圓柱 ${m.setWall.槽外端兩角到圓柱外面_mm} mm。`
  ];
  if (hub.fairing) {
    lines.push(`整流罩到墊圈 ${hub.fairing.washer.toFixed(2)}、螺帽 ${hub.fairing.nut.toFixed(2)}、螺絲尾端 ${hub.fairing.tail.toFixed(2)} mm。建議中心螺絲 M3×${hub.fairing.screw.length}。`);
    if (rodFit?.fairingGap != null) lines.push(`整流罩到這支連接棒 ${rodFit.fairingGap.toFixed(2)} mm。`);
  } else lines.push('這次不輸出整流罩。');
  lines.push(`單槽試片約 ${hub.coupon.mass.toFixed(1)} g。`);
  $('hubResult').textContent = lines.join('');
  showWarnings(hub.warnings);
}

function renderHubButtons(c) {
  const box = $('hubDownloads');
  box.innerHTML = '';
  if (!c.integratedRod || !c.hubOutput) return;
  const picked = Number(c.rodBladeCount);
  const add = (label, fn) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.textContent = label;
    btn.addEventListener('click', fn);
    box.append(btn);
  };
  if (c.hubStyle === 'onepiece') {
    add(`下載 ${picked} 片一體輪轂、試片和報告`, () => downloadOnepieceCount(c, picked));
    add('下載 3–6 片一體輪轂全套、試片和報告', () => downloadOnepieceFamily(c));
    add('只下載單槽座面試片', () => downloadCouponOnly(c));
  } else {
    add(`下載 ${picked} 片這組輪轂零件`, () => downloadHubCount(c, picked));
    add('下載 3–6 片全套和尺寸報告', () => downloadHubFamily(c));
  }
  if (c.hubFairing) add('只下載整流罩', () => downloadFairingOnly(c));
}

function hubStlFiles(parts) {
  const n = parts.spec.count;
  const files = [
    [parts.body.mesh, '輪轂本體', hubBodyName()],
    [parts.spider.mesh, `定位片${n}片`, hubSpiderName(n)],
    [parts.disc.mesh, `圓盤${n}片印兩片`, hubDiscName(n)]
  ];
  if (parts.fairing) files.push([parts.fairing.mesh, '整流罩', hubFairingName()]);
  return files;
}

function saveMeshLater(mesh, title, name, delay) {
  setTimeout(() => saveBlob(new Blob([meshToStl(mesh, title)]), name), delay);
}

async function downloadHubCount(c, count) {
  showToast('正在建立輪轂零件…');
  try {
    const parts = await buildHubParts({ ...c, rodBladeCount: count });
    const rod = await buildRod(c, count <= 5 ? 5 : count, c.rodExtraMode);
    const rodFit = parts.fairing ? await measureRodFit(parts.spec, parts, { mesh: rod.assembly, xr: rod.info.xr, zr: rod.info.zr }) : null;
    const files = hubStlFiles(parts);
    files.forEach((item, i) => saveMeshLater(item[0], item[1], item[2], i * 250));
    const report = makeHubReport(parts, {
      companions: companionRods(c),
      rodFit: rodFit ? { 最近_mm: +rodFit.fairingGap.toFixed(2), 高於前端面_mm: rodFit.fairingAbove == null ? null : +rodFit.fairingAbove.toFixed(2), 重疊_mm3: +rodFit.fairingOverlap.toFixed(3) } : null
    });
    setTimeout(() => saveBlob(new Blob([JSON.stringify(report, null, 2)], { type: 'application/json' }), HUB_REPORT_NAME), files.length * 250);
    showToast(`輪轂零件開始下載。圓盤 ${hubDiscName(count)} 要印 2 片。`);
  } catch (e) { showToast(e.message); }
}

async function downloadHubFamily(c) {
  showToast('正在建立 3–6 片的輪轂零件…');
  try {
    const family = {};
    let shared = null;
    for (const n of [3, 4, 5, 6]) {
      const parts = await buildHubParts({ ...c, rodBladeCount: n });
      family[n] = parts;
      if (!shared) shared = parts;
    }
    const files = [[shared.body.mesh, '輪轂本體', hubBodyName()]];
    if (shared.fairing) files.push([shared.fairing.mesh, '整流罩', hubFairingName()]);
    for (const n of [3, 4, 5, 6]) {
      files.push([family[n].spider.mesh, `定位片${n}片`, hubSpiderName(n)]);
      files.push([family[n].disc.mesh, `圓盤${n}片印兩片`, hubDiscName(n)]);
    }
    files.forEach((item, i) => saveMeshLater(item[0], item[1], item[2], i * 220));
    const rodGaps = {};
    for (const n of [3, 4, 5, 6]) {
      if (!shared.fairing) break;
      const rod = await buildRod(c, n <= 5 ? 5 : n, c.rodExtraMode);
      const fit = await measureRodFit(family[n].spec, family[n], { mesh: rod.assembly, xr: rod.info.xr, zr: rod.info.zr });
      rodGaps[`${n}片`] = { 最近_mm: +fit.fairingGap.toFixed(2), 高於前端面_mm: fit.fairingAbove == null ? null : +fit.fairingAbove.toFixed(2) };
    }
    const report = makeHubReport(family[c.rodBladeCount] || shared, {
      companions: companionRods(c),
      rodFit: rodGaps
    });
    report.各片數 = Object.fromEntries([3, 4, 5, 6].map((n) => [String(n), {
      定位片: hubSpiderName(n),
      定位片外框_mm: family[n].spider.bounds.extents.map((v) => Math.round(v * 100) / 100),
      定位片體積_mm3: Math.round(family[n].spider.volume * 10) / 10,
      圓盤: hubDiscName(n),
      圓盤印幾片: 2,
      圓盤體積_mm3: Math.round(family[n].disc.volume * 10) / 10,
      槽到棒_mm: Math.round(family[n].spider.slotGap * 1000) / 1000
    }]));
    setTimeout(() => saveBlob(new Blob([JSON.stringify(report, null, 2)], { type: 'application/json' }), HUB_REPORT_NAME), files.length * 220);
    showToast('3–6 片的輪轂零件和尺寸報告已開始下載。每種圓盤都要印 2 片。');
  } catch (e) { showToast(e.message); }
}

function onepieceFitSummary(fit) {
  if (!fit) return null;
  return {
    最近_mm: fit.fairingGap == null ? null : +fit.fairingGap.toFixed(2),
    高於前端面_mm: fit.fairingAbove == null ? null : +fit.fairingAbove.toFixed(2),
    重疊_mm3: +Number(fit.fairingOverlap || 0).toFixed(3),
    棒與輪轂重疊_mm3: +fit.overlap.toFixed(3),
    螺絲穿過棒孔_重疊_mm3: +fit.screwThroughRod.toFixed(3)
  };
}

async function downloadOnepieceCount(c, count) {
  showToast('正在建立一體輪轂…');
  try {
    const parts = await buildOnepiece({ ...c, rodBladeCount: count });
    const rod = await buildRod(c, count <= 5 ? 5 : count, c.rodExtraMode, 'm3');
    const rodFit = await measureOnepieceFit(parts, { mesh: rod.assembly, xr: rod.info.xr, zr: rod.info.zr });
    const files = [
      [parts.body.mesh, `一體輪轂${count}片`, hubOnepieceName(count)],
      [parts.coupon.mesh, '單槽座面試片', COUPON_NAME]
    ];
    if (parts.fairing) files.push([parts.fairing.mesh, '整流罩', hubFairingName()]);
    files.forEach((item, i) => saveMeshLater(item[0], item[1], item[2], i * 250));
    const report = makeOnepieceReport(parts, { companions: companionOnepieceRods(c), rodFit: onepieceFitSummary(rodFit) });
    setTimeout(() => saveBlob(new Blob([JSON.stringify(report, null, 2)], { type: 'application/json' }), HUB_REPORT_NAME), files.length * 250);
    showToast(`一體輪轂開始下載。${hubOnepieceName(count)} 是前面朝下的列印擺法。`);
  } catch (e) { showToast(e.message); }
}

async function downloadOnepieceFamily(c) {
  showToast('正在建立 3–6 片的一體輪轂…');
  try {
    const family = {};
    for (const n of [3, 4, 5, 6]) family[n] = await buildOnepiece({ ...c, rodBladeCount: n });
    const files = [];
    for (const n of [3, 4, 5, 6]) files.push([family[n].body.mesh, `一體輪轂${n}片`, hubOnepieceName(n)]);
    files.push([family[5].coupon.mesh, '單槽座面試片', COUPON_NAME]);
    if (family[5].fairing) files.push([family[5].fairing.mesh, '整流罩', hubFairingName()]);
    files.forEach((item, i) => saveMeshLater(item[0], item[1], item[2], i * 220));
    const rodGaps = {};
    for (const n of [3, 4, 5, 6]) {
      const rod = await buildRod(c, n <= 5 ? 5 : n, c.rodExtraMode, 'm3');
      const fit = await measureOnepieceFit(family[n], { mesh: rod.assembly, xr: rod.info.xr, zr: rod.info.zr });
      rodGaps[`${n}片`] = onepieceFitSummary(fit);
    }
    const current = family[c.rodBladeCount] || family[5];
    const report = makeOnepieceReport(current, { companions: companionOnepieceRods(c), rodFit: rodGaps });
    report.各片數 = Object.fromEntries([3, 4, 5, 6].map((n) => [String(n), {
      檔名: hubOnepieceName(n),
      外框_mm: family[n].body.bounds.extents.map((v) => Math.round(v * 100) / 100),
      體積_mm3: Math.round(family[n].body.volume * 10) / 10,
      實心PLA約重_g: Math.round(family[n].body.mass * 10) / 10,
      槽間牆最窄_mm: Math.round(family[n].measures.neck * 100) / 100,
      整流罩到螺帽_mm: family[n].fairing ? Math.round(family[n].fairing.nut * 100) / 100 : null
    }]));
    setTimeout(() => saveBlob(new Blob([JSON.stringify(report, null, 2)], { type: 'application/json' }), HUB_REPORT_NAME), files.length * 220);
    showToast('3–6 片一體輪轂、單槽試片和尺寸報告已開始下載。');
  } catch (e) { showToast(e.message); }
}

async function downloadCouponOnly(c) {
  showToast('正在建立單槽座面試片…');
  try {
    const parts = await buildOnepiece(c);
    saveBlob(new Blob([meshToStl(parts.coupon.mesh, '單槽座面試片')]), COUPON_NAME);
    showToast('單槽試片已下載。前面朝下，跟整顆同一種擺法。');
  } catch (e) { showToast(e.message); }
}

async function downloadFairingOnly(c) {
  showToast('正在建立整流罩…');
  try {
    const parts = await buildHubParts(c);
    if (!parts.fairing) { showToast('請先勾選整流罩。'); return; }
    saveBlob(new Blob([meshToStl(parts.fairing.mesh, '整流罩')]), hubFairingName());
    showToast('hub-fairing.stl 已下載。開口貼床、尖端朝上。');
  } catch (e) { showToast(e.message); }
}

function printHubExtras(result, blade, hub) {
  const move = (mesh, at) => translateMesh(mesh, at[0], at[1], at[2]);
  const extras = [
    { name: 'rod:part', label: '一體連接棒', color: 0x3d6f9a, mesh: result.printed },
    { name: 'rod:blade', label: '葉片根部（凹面貼棒）', color: 0xb08968, mesh: blade, opacity: 0.55 },
    { name: 'hub:body', label: '輪轂本體', color: 0x4d6f8f, mesh: move(hub.body.mesh, PRINT_LAYOUT.body) },
    { name: 'hub:spider', label: `定位片（${hub.spec.count} 片）`, color: 0xc4a15a, mesh: move(hub.spider.mesh, PRINT_LAYOUT.spider) },
    { name: 'hub:disc', label: '圓盤（印 2 片）', color: 0x7d9a78, mesh: move(hub.disc.mesh, PRINT_LAYOUT.disc) }
  ];
  if (hub.fairing) extras.push({ name: 'hub:fairing', label: '整流罩', color: 0xd7c4a3, mesh: move(hub.fairing.mesh, PRINT_LAYOUT.fairing) });
  return extras;
}

function assemblyHubExtras(result, hub, clip) {
  const total = hub.spec.total;
  const count = hub.spec.count;
  const move = (mesh, z) => translateMesh(mesh, 0, 0, z);
  const rods = [];
  for (let k = 0; k < count; k++) rods.push(placeRodMesh(result.assembly, result.info.xr, result.info.zr, total, 360 * k / count));
  const extras = [
    { name: 'hub:body', label: '輪轂本體', color: 0x4d6f8f, mesh: hub.body.mesh },
    { name: 'hub:spider', label: '定位片', color: 0xc4a15a, mesh: move(hub.spider.mesh, total - 13) },
    { name: 'hub:disc-rear', label: '後圓盤', color: 0x7d9a78, mesh: move(hub.disc.mesh, total - 16) },
    { name: 'hub:disc-front', label: '前圓盤', color: 0x5f7d62, mesh: move(hub.disc.mesh, total - 3) },
    { name: 'hub:rods', label: `連接棒 ×${count}`, color: 0x3d6f9a, mesh: mergeMeshes(rods) }
  ];
  if (hub.fairing) {
    extras.push({
      name: 'hub:fairing',
      label: '整流罩',
      color: 0xd7c4a3,
      mesh: move(hub.fairing.mesh, total),
      opacity: clip ? 1 : 0.45
    });
  }
  return extras;
}

function printOnepieceExtras(result, blade, hub) {
  const move = (mesh, at) => translateMesh(mesh, at[0], at[1], at[2]);
  const extras = [
    { name: 'rod:part', label: '一體連接棒（2 孔 M3）', color: 0x3d6f9a, mesh: result.printed },
    { name: 'rod:blade', label: '葉片根部（凹面貼棒）', color: 0xb08968, mesh: blade, opacity: 0.55 },
    { name: 'hub:body', label: `一體輪轂（${hub.spec.count} 片，前面朝下）`, color: 0x4d6f8f, mesh: move(hub.body.mesh, [90, 0, 0]) },
    { name: 'hub:coupon', label: '單槽座面試片', color: 0xc4a15a, mesh: move(hub.coupon.mesh, [180, 0, 0]) }
  ];
  if (hub.fairing) extras.push({ name: 'hub:fairing', label: '整流罩', color: 0xd7c4a3, mesh: move(hub.fairing.mesh, [260, 0, 0]) });
  return extras;
}

function assemblyOnepieceExtras(result, hub, clip) {
  const total = hub.spec.total;
  const count = hub.spec.count;
  const rods = [];
  for (let k = 0; k < count; k++) rods.push(placeRodMesh(result.assembly, result.info.xr, result.info.zr, total, 360 * k / count));
  const extras = [
    { name: 'hub:body', label: '一體輪轂', color: 0x4d6f8f, mesh: hub.body.design },
    { name: 'hub:rods', label: `連接棒 ×${count}`, color: 0x3d6f9a, mesh: mergeMeshes(rods) }
  ];
  if (hub.fairing) {
    extras.push({
      name: 'hub:fairing',
      label: '整流罩',
      color: 0xd7c4a3,
      mesh: translateMesh(hub.fairing.mesh, 0, 0, total),
      opacity: clip ? 0.22 : 0.4
    });
  }
  return extras;
}

function scheduleRod(c) {
  const token = ++rodToken;
  renderRodButtons(c);
  renderHubButtons(c);
  syncHubReadouts(c);
  if (!c.integratedRod) {
    $('integratedRodResult').textContent = '打開之後會算出多斜角、外框尺寸，以及跟旁邊那支棒的距離。';
    return;
  }
  const picked = Number(c.rodBladeCount);
  const buildN = rodBuildCount(picked);
  $('integratedRodResult').textContent = '正在算連接棒和貼合曲面…';
  if (c.hubOutput) $('hubResult').textContent = '正在算輪轂零件…';
  const info = document.getElementById('preview3dInfo');
  if (info) info.textContent = c.hubOutput ? '正在算連接棒和輪轂…' : '正在算一體連接棒…';
  clearTimeout(rodTimer);
  rodTimer = setTimeout(() => runRodPreview(c, token, picked, buildN), 80);
}

function runRodPreview(c, token, picked, buildN) {
  const holeMode = rodHoleMode(c);
  const rodJob = buildRod(c, buildN, c.rodExtraMode, holeMode);
  const hubJob = !c.hubOutput
    ? Promise.resolve(null)
    : (c.hubStyle === 'onepiece' ? buildOnepiece(c) : buildHubParts(c)).catch((err) => ({ error: err }));
  Promise.all([rodJob, hubJob]).then(async ([result, hub]) => {
    if (token !== rodToken || !config?.integratedRod) return;
    const counts = picked <= 5 ? [3, 4, 5] : [picked];
    const gaps = {};
    for (const n of counts) gaps[n] = neighborGap(result.assembly, result.info.xr, result.info.zr, n, 2000);
    showRodResult(result, gaps);
    showPrintedBladeSummary(c, token, buildN, holeMode);
    const y0 = bladeSvgStart(c);
    const tip = c.stations.at(-1).y;
    const y1 = Math.min(tip, Math.max(y0 + 30, 95));
    const blade = alignBladeToPrintedRod(previewBladeMesh(c, result.info.extra, y0, y1), result.info.zr, result.printShift);
    $('preview3dPanel').hidden = false;
    if (!hub || hub.error) {
      if (hub?.error) {
        $('hubResult').textContent = hub.error.message || '輪轂算不出來。';
        showToast($('hubResult').textContent);
      }
      updatePreview3d(c, [], 'rod', [
        { name: 'rod:part', label: '一體連接棒', color: 0x3d6f9a, mesh: result.printed },
        { name: 'rod:blade', label: '葉片根部（凹面貼棒）', color: 0xb08968, mesh: blade, opacity: 0.55 }
      ]);
      return;
    }
    const one = hub.style === 'onepiece';
    let rodFit = null;
    try {
      if (one) rodFit = await measureOnepieceFit(hub, { mesh: result.assembly, xr: result.info.xr, zr: result.info.zr });
      else if (hub.fairing) rodFit = await measureRodFit(hub.spec, hub, { mesh: result.assembly, xr: result.info.xr, zr: result.info.zr });
    } catch { rodFit = null; }
    if (token !== rodToken || !config?.integratedRod) return;
    if (one) showOnepieceResult(hub, rodFit);
    else showHubResult(hub, rodFit);
    const pose = $('hubPreviewPose').value === 'assembly' ? 'assembly' : 'print';
    const clip = $('hubSectionView').checked;
    const extras = one
      ? (pose === 'assembly' ? assemblyOnepieceExtras(result, hub, clip) : printOnepieceExtras(result, blade, hub))
      : (pose === 'assembly' ? assemblyHubExtras(result, hub, clip) : printHubExtras(result, blade, hub));
    const infoText = one
      ? (pose === 'assembly'
        ? `組裝位置。迎風朝整流罩（前端、+z）。葉片凹面貼在棒的後側，朝向迎風。棒從前面放進槽，平的那面朝前。下載的輪轂 STL 是前面朝下。`
        : '列印擺法：一體輪轂前面朝下，牆頂貼床。連接棒平的那面貼床、曲面朝上。單槽試片跟輪轂同一種擺法。')
      : (pose === 'assembly'
        ? `組裝位置：後圓盤、定位片、前圓盤疊在輪轂前端，前圓盤表面和前端齊平。連接棒 ${hub.spec.count} 支。整流罩蓋在前端。下載的 STL 不是這個位置，而是各零件的列印擺法。`
        : '列印擺法：連接棒後面貼床；輪轂直立、Ø24 面貼床；定位片和圓盤平放；整流罩開口貼床、尖端朝上。預覽把輪轂零件往旁邊挪開，下載的 STL 各自放在原點，沒有這段挪移。');
    updatePreview3d(c, [], pose === 'assembly' ? 'hub-assembly' : 'hub-print', extras, {
      clip,
      info: (clip ? '側剖沿著中心切開，看得到軸孔、止付螺絲和整流罩內部。' : '') + infoText
    });
  }).catch(err => {
    if (token !== rodToken) return;
    const message = err?.message || '連接棒算不出來。';
    $('integratedRodResult').textContent = message;
    showToast(message);
  });
}

function update() {
  try {
    config = readForm();
    if (config.rootSlitNotes.length) {
      for (const id of rootSlitIds) $(id).value = String(config[id]);
      $('rootSlitMode').value = config.rootSlitMode;
      showToast(config.rootSlitNotes.join(' '));
    }
    updateLabels(config);
    syncPresetLabel(config);
    drawAll(config);
    const mode = $('toolingMode').value;
    if (config.rodNotes?.length) {
      $('rodBladeCount').value = String(config.rodBladeCount);
      $('rodExtraMode').value = config.rodExtraMode;
      showToast(config.rodNotes.join(' '));
    }
    if (config.hubNotes?.length) {
      for (const id of hubNumIds) $(id).value = String(config[id]);
      if (config.hubStyle === 'onepiece' || config.hubStyle === 'layered') $('hubStyle').value = config.hubStyle;
      showToast(config.hubNotes.join(' '));
    }
    syncRodChrome(config);
    if (mode === 'blade') {
      const blades = config.printableSegments.map((_, i) => buildBlade(config, i));
      drawBladeParts(config, blades);
      if (!config.integratedRod) updatePreview3d(config, blades, 'blade');
    } else {
      const molds = [];
      for (let i = 0; i < config.printableSegments.length; i++) {
        for (const kind of ['lower', 'upper']) molds.push(buildMold(config, i, kind));
      }
      drawParts(config, molds);
      if (!config.integratedRod) updatePreview3d(config, molds, 'printed');
    }
    scheduleRod(config);
  } catch (e) { showToast(e.message); }
}

function wire() {
  ids.forEach(id => $(id).addEventListener('input', update));
  ['rootPadEnabled', 'autoSlitDensity', 'clampEnabled', 'locatorEnabled', 'jointManual', 'integratedRod', 'hubOutput', 'hubStyle', 'hubFairing', 'hubAdvanced', 'hubSectionView'].forEach(id => $(id).addEventListener('change', update));
  ['rodBladeCount', 'rodExtraMode', 'hubPreviewPose'].forEach(id => $(id).addEventListener('change', update));
  hubNumIds.forEach(id => $(id).addEventListener('input', update));
  ['slitPattern1', 'slitPattern2', 'rootSlitMode'].forEach(id => $(id).addEventListener('change', update));
  rootSlitIds.forEach(id => $(id).addEventListener('change', update));
  $('airfoilStation').addEventListener('change', () => { if (config) drawAll(config); });
  $('bladePreset').addEventListener('change', () => { applyPreset($('bladePreset').value); update(); });
  $('toolingMode').addEventListener('change', () => {
    const next = $('toolingMode').value;
    swapModeDefaults(lastMode, next);
    lastMode = next;
    applyToolingMode();
    update();
  });
  bindJointControls(() => { if (config) drawAll(config); });
  $('stationRows').addEventListener('input', update);
  $('stationRows').addEventListener('click', e => {
    const button = e.target.closest('[data-remove]');
    if (!button) return;
    const rows = currentStations();
    if (rows.length <= 2) { showToast('至少保留根部和尖端兩站。'); return; }
    rows.splice(Number(button.dataset.remove), 1);
    renderStationRows(rows);
    update();
  });
  $('addStation').addEventListener('click', () => {
    const rows = currentStations();
    const a = rows.at(-2), b = rows.at(-1);
    const mid = {
      y: Math.round((a.y + b.y) / 2),
      chord: +((a.chord + b.chord) / 2).toFixed(1),
      twist: +((a.twist + b.twist) / 2).toFixed(1)
    };
    if (mid.y === a.y || mid.y === b.y) { showToast('兩個站位距離太近，無法新增中間站。'); return; }
    rows.splice(rows.length - 1, 0, mid);
    renderStationRows(rows);
    update();
  });
  $('downloadSvg').addEventListener('click', () => {
    try {
      const c = readForm();
      saveBlob(new Blob([bladePlanformSvg(c)], { type: 'image/svg+xml;charset=utf-8' }), 'blade-two-layer-slits.svg');
      showToast('雙層雷切 SVG 已下載（圖樣依目前設定）。');
    } catch (e) { showToast(e.message); }
  });
  $('saveParams').addEventListener('click', () => {
    try {
      config = readForm();
      saveBlob(new Blob([configFile()], { type: 'application/json' }), 'blade-mold-parameters.json');
      showToast('參數檔已儲存。');
    } catch (e) { showToast(e.message); }
  });
  $('loadParams').addEventListener('click', () => $('fileInput').click());
  $('fileInput').addEventListener('change', async e => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const data = JSON.parse(await file.text());
      for (const id of paramIds) {
        if (data[id] === undefined) continue;
        if (['rootPadEnabled', 'clampEnabled', 'locatorEnabled', 'jointManual', 'autoSlitDensity'].includes(id)) $(id).checked = Boolean(data[id]);
        else $(id).value = data[id];
      }
      if (data.rootSlitMode === undefined) $('rootSlitMode').value = 'off';
      $('integratedRod').checked = Boolean(data.integratedRod);
      let bladeCountNote = '';
      if (data.rodBladeCount !== undefined) {
        const n = Number(data.rodBladeCount);
        if (n >= 7) {
          $('rodBladeCount').value = '6';
          bladeCountNote = '葉片片數上限是 6 片。7 片已改為 6 片。';
        } else $('rodBladeCount').value = String(data.rodBladeCount);
      }
      if (data.rodExtraMode === 'gap' || data.rodExtraMode === 'table') $('rodExtraMode').value = data.rodExtraMode;
      else $('rodExtraMode').value = 'table';
      $('hubOutput').checked = Boolean(data.hubOutput);
      if (data.hubStyle === 'onepiece' || data.hubStyle === 'layered') $('hubStyle').value = data.hubStyle;
      else $('hubStyle').value = data.hubOutput ? 'layered' : 'onepiece';
      $('hubFairing').checked = data.hubFairing === undefined ? true : Boolean(data.hubFairing);
      $('hubAdvanced').checked = Boolean(data.hubAdvanced);
      for (const id of hubNumIds) if (data[id] !== undefined) $(id).value = data[id];
      if (Array.isArray(data.stations) && data.stations.length >= 2) renderStationRows(data.stations);
      update();
      showToast(bladeCountNote || '參數已載入。');
    } catch { showToast('無法讀取參數檔。'); }
    e.target.value = '';
  });
}

renderStationRows(DEFAULT_STATIONS.map(s => ({ ...s })));
initPreview3d();
wire();
applyToolingMode();
update();
