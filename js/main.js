import { upperSurfaceLengthRatio } from './airfoil.js';
import { effectiveJoint, jointDepthMm, seamProfile } from './joint.js';
import {
  DEFAULT_STATIONS, validateConfig, station, rawStation, slitPitchRange, bladeSvgStart, reliefDepth, configFileText
} from './model.js';
import { rootSlitSwitchLines, rootSlitOutlineStart } from './root-slits.js';
import { buildMold } from './mesh.js';
import { buildBlade } from './blade.js';
import { meshToStl } from './stl.js';
import {
  buildRod, neighborGap, previewBladeMesh, shiftMesh, fileNameForCount, stlTitleForCount, reportFromBuilds
} from './integrated-rod.js';
import { bladePlanformSvg } from './svg-blade.js';
import { packRibSheets, ribBaseSvg, ribStations } from './svg-ribs.js';
import { drawAll, bindJointControls } from './preview2d.js';
import { initPreview3d, updatePreview3d } from './preview3d.js';

const ids = ['wood', 'clearance', 'printer', 'jointClearance', 'jointWidth', 'jointDepth', 'jointAngle', 'rootPadLength', 'rootBlendLength', 'rootBarWidth', 'rootBarThickness', 'rootBarPosition', 'rootBarClearance', 'moldMargin', 'moldBackThickness', 'stopHeight', 'cornerRadius', 'slitLength', 'slitPitch1', 'slitPitch2', 'slitGap', 'twistPerRow', 'minSlitPitch', 'slitPitchScale', 'twistAxis', 'slitAngle', 'slitStagger', 'chordSlitPitch', 'slitRootKeep', 'slitEdgeKeep', 'ribStockThickness', 'ribSpacing', 'ribTabWidth', 'ribSlotClearance', 'ribSheetWidth', 'ribSheetHeight', 'teMinThickness'];
const rootSlitIds = ['rootSlitTheta1', 'rootSlitTheta2', 'rootSlitBand'];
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

function renderRibDownloads(c) {
  const sheets = packRibSheets(c);
  const base = ribBaseSvg(c);
  const box = $('ribDownloads');
  $('ribOutputInfo').textContent = `共 ${ribStations(c).length} 個站位；每張排版板同時含上、下模剖面，弧線切穿後分成兩片；排版板 ${c.ribSheetWidth} × ${c.ribSheetHeight} mm；底板 ${base.width.toFixed(1)} × ${base.height.toFixed(1)} mm；每站兩個外側卡槽。模具工作間隙參考木片 ${c.wood} mm + 模具間隙 ${c.clearance} mm = ${(c.wood + c.clearance).toFixed(1)} mm，需由上下模安裝高度留出。`;
  const buttons = [];
  sheets.forEach((p, i) => buttons.push({ label: `下載上下模合併翼肋 ${i + 1}/${sheets.length}`, svg: p.svg, file: `laser-upper-lower-ribs-${String(i + 1).padStart(2, '0')}.svg` }));
  buttons.push({ label: '下載底板卡槽 SVG', svg: base.svg, file: 'laser-rib-base-slots.svg' });
  box.innerHTML = '';
  for (const item of buttons) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.textContent = item.label;
    btn.addEventListener('click', () => {
      saveBlob(new Blob([item.svg], { type: 'image/svg+xml;charset=utf-8' }), item.file);
      showToast(`${item.file} 已下載（1:1 mm）。`);
    });
    box.append(btn);
  }
}

const INTRO = {
  printed: '一組互補的上、下模夾住同一片巴沙木，壓出上翼面的弧度；模具只在超出列印長度時自動拆件。',
  ribs: '依每個站位切出上、下翼肋剖面，插在底板上組成骨架模，用來壓製巴沙木葉片，不需要 3D 列印。',
  blade: '依站位的弦長與扭角產生上下翼面完整的 NACA 2412 實心葉片，可直接 3D 列印；超出列印長度時自動分段，以鳩尾接合。'
};

function applyToolingMode() {
  const mode = $('toolingMode').value;
  const ribs = mode === 'ribs';
  const blade = mode === 'blade';
  $('intro').textContent = INTRO[mode] || INTRO.printed;
  const printed = mode === 'printed';
  const show = {
    woodField: !blade,
    clearanceField: !blade,
    moldMarginField: !blade,
    moldBackField: printed,
    moldBackNote: printed,
    printerField: !ribs,
    rootPadSection: !blade,
    laserSvgNote: !blade,
    slitSection: !blade,
    downloadSvg: !blade,
    ribParamsSection: ribs,
    clampSection: printed,
    locatorSection: printed,
    jointSection: !ribs
  };
  for (const [id, visible] of Object.entries(show)) $(id).hidden = !visible;
  $('twistAxisField').classList.toggle('wide', blade);
  $('previewSvg').hidden = ribs || blade;
  $('previewCaption').hidden = ribs || blade;
  $('ribPreview').hidden = !ribs;
  $('partList').hidden = ribs || blade;
  $('printedFooter').hidden = ribs || blade;
  $('ribToolingOutput').hidden = !ribs;
  $('bladeToolingOutput').hidden = !blade;
  $('segmentStat').hidden = ribs;
  $('segmentUnit').textContent = blade ? '葉片零件' : '模具零件';
  $('preview3dPanel').hidden = ribs;
  $('previewSubtitle').textContent = ribs
    ? '每站上下模合排在一片木板，紅線切穿分成兩片；底座只留兩側卡槽'
    : blade
      ? '完整翼型直接列印；超過列印長度才以鳩尾或平面對接拆件'
      : '虛線是造型站位；只有超出列印長度的接縫才會拆開';
  $('partsDescription').textContent = ribs
    ? '每張翼肋 SVG 同一排版含上模具、下模具；弧形紅線由板件左側切到右側，切開後分成兩片。另輸出僅有兩側卡槽的底板 SVG；不再輸出中央卡槽或固定梁。'
    : blade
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
  const ribs = $('toolingMode').value === 'ribs';
  if (on) $('preview3dPanel').hidden = false;
  else if (ribs) $('preview3dPanel').hidden = true;
  const subtitle = $('preview3dSubtitle');
  if (subtitle) subtitle.textContent = on
    ? '打開一體連接棒時，這裡改畫連接棒和葉片根部（跟下載的棒同一份網格）。拖曳旋轉、滾輪縮放。'
    : PREVIEW3D_SUBTITLE;
}

function rodBuildCount(picked) {
  return picked <= 5 ? 5 : picked;
}

function showRodResult(result, gaps) {
  const info = result.info;
  const [w, len, hgt] = info.extents.map(v => v.toFixed(1));
  const gapText = Object.entries(gaps).map(([n, g]) => `${n} 片時約 ${Number(g).toFixed(1)} mm`).join('，');
  const which = info.count <= 5 ? '3–5 片通用' : `${info.count} 片專用`;
  $('integratedRodResult').textContent = `${which}：多斜角 ${info.extra.toFixed(1)}°（${info.source}）。棒長 ${info.length.toFixed(1)} mm，躺著印外框約 ${w} × ${len} × ${hgt} mm。棒離葉片 ${info.h.toFixed(2)} mm，實心約 ${info.weight.toFixed(1)} g。相鄰棒最近：${gapText}。圓盤外最細的截面約 ${info.minShankArea.toFixed(0)} mm²。`;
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
  add(picked <= 5 ? '下載 3–5 片通用 STL' : `下載 ${picked} 片專用 STL`, () => downloadRod(c, rodBuildCount(picked)));
  add('下載三種連接棒和尺寸報告', () => downloadRodSet(c));
}

async function downloadRod(c, N) {
  showToast('正在建立連接棒 STL…');
  try {
    const result = await buildRod(c, N, c.rodExtraMode);
    const name = fileNameForCount(N);
    saveBlob(new Blob([meshToStl(result.printed, stlTitleForCount(N))]), name);
    showToast(`${name} 已下載。棒後面貼床、曲面朝上。`);
  } catch (e) { showToast(e.message); }
}

async function downloadRodSet(c) {
  showToast('正在建立三種連接棒…');
  try {
    const rows = [];
    for (const N of [5, 6, 7]) rows.push(await buildRod(c, N, c.rodExtraMode));
    const gapOf = (row, n) => +neighborGap(row.assembly, row.info.xr, row.info.zr, n, 2500).toFixed(1);
    const gaps = {
      '3to5': { '3片': gapOf(rows[0], 3), '4片': gapOf(rows[0], 4), '5片': gapOf(rows[0], 5) },
      '6': { '6片': gapOf(rows[1], 6) },
      '7': { '7片': gapOf(rows[2], 7) }
    };
    rows.forEach((row, i) => {
      const N = [5, 6, 7][i];
      setTimeout(() => {
        saveBlob(new Blob([meshToStl(row.printed, stlTitleForCount(N))]), fileNameForCount(N));
      }, i * 280);
    });
    const report = reportFromBuilds(rows, gaps);
    setTimeout(() => {
      saveBlob(new Blob([JSON.stringify(report, null, 2)], { type: 'application/json' }), 'integrated-rod-report.json');
    }, 900);
    showToast('三種連接棒 STL 和尺寸報告已開始下載。');
  } catch (e) { showToast(e.message); }
}

function scheduleRod(c) {
  const token = ++rodToken;
  renderRodButtons(c);
  if (!c.integratedRod) {
    $('integratedRodResult').textContent = '打開之後會算出多斜角、外框尺寸，以及跟旁邊那支棒的距離。';
    return;
  }
  const picked = Number(c.rodBladeCount);
  const buildN = rodBuildCount(picked);
  $('integratedRodResult').textContent = '正在算連接棒和貼合曲面…';
  const info = document.getElementById('preview3dInfo');
  if (info) info.textContent = '正在算一體連接棒…';
  clearTimeout(rodTimer);
  rodTimer = setTimeout(() => runRodPreview(c, token, picked, buildN), 80);
}

function runRodPreview(c, token, picked, buildN) {
  buildRod(c, buildN, c.rodExtraMode).then(result => {
    if (token !== rodToken || !config?.integratedRod) return;
    const counts = picked <= 5 ? [3, 4, 5] : [picked];
    const gaps = {};
    for (const n of counts) gaps[n] = neighborGap(result.assembly, result.info.xr, result.info.zr, n, 2000);
    showRodResult(result, gaps);
    const y0 = bladeSvgStart(c);
    const tip = c.stations.at(-1).y;
    const y1 = Math.min(tip, Math.max(y0 + 30, 95));
    const blade = shiftMesh(previewBladeMesh(c, result.info.extra, y0, y1), result.printShift.dx, 0, result.printShift.dz);
    $('preview3dPanel').hidden = false;
    updatePreview3d(c, [], 'rod', [
      { name: 'rod:part', label: '一體連接棒', color: 0x3d6f9a, mesh: result.printed },
      { name: 'rod:blade', label: '葉片根部（凹面貼棒）', color: 0xb08968, mesh: blade, opacity: 0.55 }
    ]);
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
    drawAll(config);
    const mode = $('toolingMode').value;
    if (config.rodNotes?.length) {
      $('rodBladeCount').value = String(config.rodBladeCount);
      $('rodExtraMode').value = config.rodExtraMode;
      showToast(config.rodNotes.join(' '));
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
      if (mode !== 'ribs' && !config.integratedRod) updatePreview3d(config, molds, 'printed');
    }
    scheduleRod(config);
    try { renderRibDownloads(config); }
    catch (e) { $('ribOutputInfo').textContent = e.message; $('ribDownloads').innerHTML = ''; }
  } catch (e) { showToast(e.message); }
}

function wire() {
  ids.forEach(id => $(id).addEventListener('input', update));
  ['rootPadEnabled', 'autoSlitDensity', 'clampEnabled', 'locatorEnabled', 'jointManual', 'integratedRod'].forEach(id => $(id).addEventListener('change', update));
  ['rodBladeCount', 'rodExtraMode'].forEach(id => $(id).addEventListener('change', update));
  ['slitPattern1', 'slitPattern2', 'rootSlitMode'].forEach(id => $(id).addEventListener('change', update));
  rootSlitIds.forEach(id => $(id).addEventListener('change', update));
  $('airfoilStation').addEventListener('change', () => { if (config) drawAll(config); });
  $('toolingMode').addEventListener('change', () => { applyToolingMode(); update(); });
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
      if (data.rodBladeCount !== undefined) $('rodBladeCount').value = String(data.rodBladeCount);
      if (data.rodExtraMode === 'gap' || data.rodExtraMode === 'table') $('rodExtraMode').value = data.rodExtraMode;
      else $('rodExtraMode').value = 'table';
      if (Array.isArray(data.stations) && data.stations.length >= 2) renderStationRows(data.stations);
      update();
      showToast('參數已載入。');
    } catch { showToast('無法讀取參數檔。'); }
    e.target.value = '';
  });
}

renderStationRows(DEFAULT_STATIONS.map(s => ({ ...s })));
initPreview3d();
wire();
applyToolingMode();
update();
