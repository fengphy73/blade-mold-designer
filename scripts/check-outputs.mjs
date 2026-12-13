import { createHash } from 'crypto';
import { writeFileSync, mkdirSync } from 'fs';
import { defaultConfig, validateConfig, EXPO_STATIONS, BLADE_PRESETS, DEFAULT_STATIONS, worldToLocal, station, rawStation, bladeSvgStart } from '../js/model.js';
import { effectiveJoint, seamProfile, widthAt, jointDepthMm } from '../js/joint.js';
import { buildMold, meshAnalysis } from '../js/mesh.js';
import { buildBlade, bladePlans, thickenedSurfaces, unrotateBlade } from '../js/blade.js';
import { meshToStl } from '../js/stl.js';
import { bladePlanformSvg, rootSlitLayers, slitSegments } from '../js/svg-blade.js';
import { configFileText } from '../js/model.js';
import { RS, featureDistance, edgeDistance, featureCutLength, rootSlitWeights, rootSlitSwitchLines, outlinePolygon } from '../js/root-slits.js';
import { paramSets, formLike, hashOutputs } from './output-hashes.mjs';
import { buildRod, neighborGap } from '../js/integrated-rod.js';
import { buildHubParts, hubWarnings, measureRodFit, overhangStats, acrossCorners } from '../js/hub.js';
import { buildOnepiece, measureOnepieceFit, analyticalHoles, seatBridgeStats } from '../js/hub-onepiece.js';
import { readFileSync } from 'fs';
import { buildPrintedBladeRod, printedNeighborGap } from '../js/printed-blade-rod.js';

const config = validateConfig(defaultConfig());
const segments = config.printableSegments;
console.log('default printer', config.printer, 'segments', segments.length, segments.map(s => `${s.start.toFixed(1)}-${s.end.toFixed(1)}`).join(', '));

if (config.printer !== 500 || segments.length !== 1 || segments[0].start !== 0 || segments[0].end !== 450) {
  console.error('FAIL: default printer 500 should be one segment, 0–450 mm');
  process.exit(1);
}
if (!config.rootPadEnabled || config.rootPadLength !== 30 || config.rootBlendLength !== 5) {
  console.error('FAIL: root pad should default on, length 30 mm, blend 5 mm');
  process.exit(1);
}
const svg = bladePlanformSvg(config);
if (bladeSvgStart(config) !== 35 || !svg.includes('SVG 葉片長 415.000 mm，從距圓心 35.000 mm 延伸至 450.000 mm')) {
  console.error('FAIL: default laser SVG should start at 35 mm and be 415 mm long');
  process.exit(1);
}
console.log('default root pad on; laser SVG outline 35–450 mm (415 mm)');

function boundsOf(mesh) {
  const p = mesh.positions;
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (let i = 0; i < p.length; i += 3) {
    minX = Math.min(minX, p[i]); maxX = Math.max(maxX, p[i]);
    minY = Math.min(minY, p[i + 1]); maxY = Math.max(maxY, p[i + 1]);
    minZ = Math.min(minZ, p[i + 2]); maxZ = Math.max(maxZ, p[i + 2]);
  }
  return { minX, maxX, minY, maxY, minZ, maxZ };
}

let failed = false;
console.log('default mold (printer 500, one piece):');
for (const kind of ['lower', 'upper']) {
  const mesh = buildMold(config, 0, kind);
  const analysis = meshAnalysis(mesh.positions, mesh.indices);
  const b = boundsOf(mesh);
  const name = kind === 'lower' ? 'lower-concave-mold-01.stl' : 'upper-convex-mold-01.stl';
  console.log(JSON.stringify({
    file: name, segments: 1, watertight: analysis.watertight,
    openEdges: analysis.openEdges, nonManifoldEdges: analysis.nonManifoldEdges,
    components: analysis.components, volume: +analysis.volume.toFixed(3),
    bbox: `X ${b.minX.toFixed(2)}–${b.maxX.toFixed(2)} Y ${b.minY.toFixed(2)}–${b.maxY.toFixed(2)} Z ${b.minZ.toFixed(2)}–${b.maxZ.toFixed(2)}`
  }));
  if (!analysis.watertight || analysis.volume <= 0 || analysis.components !== 1 || b.maxY > 450.05 || b.minY < -0.05) failed = true;
}

const padOff = validateConfig({ ...defaultConfig(), rootPadEnabled: false });
console.log('rootPadEnabled=false (v1.2 geometry still builds):');
if (padOff.rootPadEnabled || bladeSvgStart(padOff) !== 0) {
  console.error('FAIL: rootPadEnabled=false should stay off and keep the laser outline from y=0');
  failed = true;
}
const padOffSvg = bladePlanformSvg(padOff);
if (!padOffSvg.includes('SVG 葉片長 450.000 mm，從距圓心 0.000 mm 延伸至 450.000 mm')) {
  console.error('FAIL: rootPadEnabled=false laser SVG should be the full 450 mm');
  failed = true;
}
for (const kind of ['lower', 'upper']) {
  const mesh = buildMold(padOff, 0, kind);
  const analysis = meshAnalysis(mesh.positions, mesh.indices);
  const b = boundsOf(mesh);
  console.log(JSON.stringify({
    rootPadEnabled: false,
    file: kind === 'lower' ? 'lower-concave-mold-01.stl' : 'upper-convex-mold-01.stl',
    watertight: analysis.watertight,
    components: analysis.components,
    volume: +analysis.volume.toFixed(3),
    bbox: `X ${b.minX.toFixed(2)}–${b.maxX.toFixed(2)} Y ${b.minY.toFixed(2)}–${b.maxY.toFixed(2)} Z ${b.minZ.toFixed(2)}–${b.maxZ.toFixed(2)}`
  }));
  if (!analysis.watertight || analysis.volume <= 0 || analysis.components !== 1) failed = true;
}
const bladeOn = Buffer.from(meshToStl(buildBlade(config, 0), 'blade-full-01'));
const bladeOff = Buffer.from(meshToStl(buildBlade(padOff, 0), 'blade-full-01'));
console.log('blade-full-01.stl bytes', bladeOn.length, bladeOn.equals(bladeOff) ? 'identical with root pad on or off' : 'DIFFER');
if (!bladeOn.equals(bladeOff)) {
  console.error('FAIL: full-blade STL must be unchanged by the root-pad default (rawStation)');
  failed = true;
}

const splitConfig = validateConfig({ ...defaultConfig(), printer: 250 });
const joint = effectiveJoint(splitConfig);
const splitSegments = splitConfig.printableSegments;
console.log('printer=250 segments', splitSegments.length, splitSegments.map(s => `${s.start.toFixed(1)}-${s.end.toFixed(1)}`).join(', '));
console.log('joint', joint);
if (splitSegments.length !== 2) {
  console.error('FAIL: printer 250 should still split into 2 dovetail segments');
  process.exit(1);
}

const outDir = new URL('../tmp-output/', import.meta.url);
mkdirSync(outDir, { recursive: true });

const parts = [];
for (let i = 0; i < splitSegments.length; i++) {
  for (const kind of ['lower', 'upper']) {
    const mesh = buildMold(splitConfig, i, kind);
    const name = kind === 'lower' ? `lower-concave-mold-${String(i + 1).padStart(2, '0')}` : `upper-convex-mold-${String(i + 1).padStart(2, '0')}`;
    const analysis = meshAnalysis(mesh.positions, mesh.indices);
    const b = boundsOf(mesh);
    const span = b.maxY - b.minY;
    const info = {
      file: `${name}.stl`,
      kind,
      segment: i + 1,
      height: mesh.height,
      minZ: mesh.minZ,
      maxZ: mesh.maxZ,
      bbox: `X ${b.minX.toFixed(2)}–${b.maxX.toFixed(2)} Y ${b.minY.toFixed(2)}–${b.maxY.toFixed(2)} Z ${b.minZ.toFixed(2)}–${b.maxZ.toFixed(2)}`,
      spanY: +span.toFixed(2),
      fitsPrinter: span <= splitConfig.printer + 0.05,
      ...analysis,
      warnings: mesh.warnings
    };
    parts.push(info);
    console.log(JSON.stringify(info, null, 0));
    if (!analysis.watertight) failed = true;
    if (span > splitConfig.printer + 0.05) {
      console.error(`FAIL: mold segment ${i + 1} ${kind} is ${span.toFixed(2)} mm, longer than printer ${splitConfig.printer}`);
      failed = true;
    }
    writeFileSync(new URL(info.file, outDir), Buffer.from(meshToStl(mesh, name)));
  }
}

// Clearance: socket full width − tongue full width == 2 * per-side clearance, on the mesh walls.
const seam = splitSegments[0].end;
const profile = seamProfile(joint, station(splitConfig, seam).chord);
profile.y0 = seam;
const tongue = buildMold(splitConfig, 0, 'upper');
const socket = buildMold(splitConfig, 1, 'upper');
const samples = [2, 4, 8, 12, 16].map(i => i / 18);
console.log('\nClearance samples (upper molds, local chord width):');
let clearanceOk = true;
for (const t of samples) {
  const y = seam + t * profile.depth;
  const expectTongue = widthAt(profile, t, 'tongue');
  const expectSocket = widthAt(profile, t, 'socket');
  const tw = measureWallWidth(splitConfig, tongue, y, 'tongue');
  const sw = measureWallWidth(splitConfig, socket, y, 'socket');
  const delta = sw.width - tw.width;
  const row = {
    t, y: +y.toFixed(3),
    expectTongue: +expectTongue.toFixed(4),
    meshTongue: +tw.width.toFixed(4),
    expectSocket: +expectSocket.toFixed(4),
    meshSocket: +sw.width.toFixed(4),
    delta: +delta.toFixed(4),
    expectDelta: +(2 * joint.clearance).toFixed(4)
  };
  console.log(JSON.stringify(row));
  if (Math.abs(delta - 2 * joint.clearance) > 0.02) clearanceOk = false;
  if (Math.abs(tw.width - expectTongue) > 0.05) clearanceOk = false;
  if (Math.abs(sw.width - expectSocket) > 0.05) clearanceOk = false;
}

console.log(clearanceOk ? '\nCLEARANCE OK' : '\nCLEARANCE FAIL');
if (!clearanceOk) failed = true;

// Manual values must be ignored when the advanced option is off.
const custom = validateConfig({ ...defaultConfig(), jointManual: false, jointClearance: 1.2, jointWidth: 20, jointDepth: 6, jointAngle: 30 });
const used = effectiveJoint(custom, 'mold');
const usedBlade = effectiveJoint(custom, 'blade');
if (used.clearance !== 0.1 || used.widthPercent !== 55 || used.depthPercent !== 16 || used.faceAngle !== 60
  || usedBlade.widthPercent !== 50) {
  console.error('FAIL: advanced-off should keep recommended dovetail defaults', used, usedBlade);
  failed = true;
} else console.log('advanced-off defaults OK', used, usedBlade);

// Tongue and socket share one back plane at the seam (per-segment heights still mate).
const socketMesh = buildMold(splitConfig, 1, 'upper');
let tongueMin = Infinity;
for (let i = 0; i < tongue.positions.length; i += 3) {
  if (tongue.positions[i + 1] > seam + 0.2) tongueMin = Math.min(tongueMin, tongue.positions[i + 2]);
}
const mateDelta = Math.abs(tongueMin - socketMesh.minZ);
console.log('seam back z tongue', tongueMin.toFixed(3), 'socket', socketMesh.minZ.toFixed(3), 'delta', mateDelta.toFixed(4));
if (mateDelta > 0.05) {
  console.error('FAIL: tongue and socket backs do not mate');
  failed = true;
}

// M3 lugs stay fused into the same shell.
const clamped = validateConfig({ ...defaultConfig(), printer: 250, clampEnabled: true });
for (let i = 0; i < 2; i++) {
  for (const kind of ['lower', 'upper']) {
    const mesh = buildMold(clamped, i, kind);
    const analysis = meshAnalysis(mesh.positions, mesh.indices);
    console.log('lug', kind, i + 1, analysis.watertight ? 'OK' : 'FAIL', 'open', analysis.openEdges, 'components', analysis.components);
    if (!analysis.watertight) failed = true;
  }
}

// A blade that fits the printer is one solid with no tongue.
const onePiece = validateConfig({
  ...defaultConfig(),
  stations: [
    { y: 0, chord: 73, twist: 0 },
    { y: 180, chord: 60, twist: 8 }
  ]
});
if (onePiece.printableSegments.length !== 1) {
  console.error('FAIL: short blade should be one piece');
  failed = true;
} else {
  const mesh = buildMold(onePiece, 0, 'lower');
  const analysis = meshAnalysis(mesh.positions, mesh.indices);
  let maxY = -Infinity;
  for (let i = 1; i < mesh.positions.length; i += 3) maxY = Math.max(maxY, mesh.positions[i]);
  console.log('one-piece', analysis.watertight ? 'OK' : 'FAIL', 'maxY', maxY.toFixed(2));
  if (!analysis.watertight || maxY > 180.05) failed = true;
}

// printer=500 fits the default 450 mm blade in one piece, with no dovetail.
const longBed = validateConfig({ ...defaultConfig(), printer: 500 });
const longSegs = longBed.printableSegments;
console.log('printer=500 segments', longSegs.length, longSegs.map(s => `${s.start.toFixed(1)}-${s.end.toFixed(1)}`).join(', '));
if (longSegs.length !== 1 || longSegs[0].start !== 0 || longSegs[0].end !== 450) {
  console.error('FAIL: printer=500 with default stations should be one segment, 0–450 mm');
  failed = true;
} else {
  for (const kind of ['lower', 'upper']) {
    const mesh = buildMold(longBed, 0, kind);
    const analysis = meshAnalysis(mesh.positions, mesh.indices);
    let minY = Infinity, maxY = -Infinity;
    for (let i = 1; i < mesh.positions.length; i += 3) {
      minY = Math.min(minY, mesh.positions[i]);
      maxY = Math.max(maxY, mesh.positions[i]);
    }
    console.log(JSON.stringify({
      printer: 500,
      kind,
      height: +mesh.height.toFixed(3),
      minZ: +mesh.minZ.toFixed(3),
      maxZ: +mesh.maxZ.toFixed(3),
      minY: +minY.toFixed(3),
      maxY: +maxY.toFixed(3),
      openEdges: analysis.openEdges,
      nonManifoldEdges: analysis.nonManifoldEdges,
      volume: +analysis.volume.toFixed(3),
      watertight: analysis.watertight
    }));
    if (!analysis.watertight || analysis.volume <= 0 || maxY > 450.05 || minY < -0.05) failed = true;
  }
}

reportSeams('mold printer=250', splitConfig, 'mold');
reportSeams('blade printer=250', splitConfig, 'blade');
failed = checkPrintedBlades(splitConfig, 250) || failed;
failed = checkPrintedBlades(config, 500) || failed;

function reportSeams(label, c, mode) {
  const joint = effectiveJoint(c, mode);
  const segs = c.printableSegments;
  console.log(`\n${label}`);
  if (segs.length < 2) {
    console.log('one piece, no seam');
    return;
  }
  for (let i = 0; i < segs.length - 1; i++) {
    const y = segs[i].end;
    const chord = (mode === 'blade' ? rawStation : station)(c, y).chord;
    const profile = seamProfile(joint, chord);
    const body = segs[i].end - segs[i].start;
    const row = {
      seam: i + 1,
      y: +y.toFixed(2),
      chord: +chord.toFixed(2),
      head: +profile.head.toFixed(2),
      neck: +profile.neck.toFixed(2),
      depth: +profile.depth.toFixed(2),
      clearance: profile.clearance,
      centerFraction: profile.centerFraction,
      headFromLead: `${((profile.center - profile.head / 2) / chord * 100).toFixed(1)}%–${((profile.center + profile.head / 2) / chord * 100).toFixed(1)}%`,
      bodyPlusTongue: +(body + profile.depth).toFixed(2),
      printer: c.printer
    };
    if (mode === 'blade') {
      const fit = bladePlans(c)[i].fit;
      row.edgeThick = fit ? fit.edgeThick.map(v => +v.toFixed(2)) : null;
      row.minAirfoilAtHead = fit ? +fit.minThick.toFixed(2) : null;
      row.butt = !fit;
    }
    console.log(JSON.stringify(row));
    if (body + jointDepthMm(chord, joint) > c.printer + 0.05) {
      console.error('FAIL: segment with tongue exceeds printer');
      failed = true;
    }
    if (profile.neck < profile.head * 0.3 - 1e-6) {
      console.error('FAIL: neck narrower than 30% of head');
      failed = true;
    }
  }
}

// ---------------------------------------------------------------------------
// v1.3.0 葉根割線模式
// ---------------------------------------------------------------------------
console.log('\n=== v1.3.0 root-slit modes ===');
let rsTests = 0;
const rsFail = msg => { console.error('FAIL: ' + msg); failed = true; };
const rsCheck = (ok, msg) => { rsTests++; if (!ok) rsFail(msg); };
const reference = JSON.parse(readFileSync(new URL('./fixtures/v1.2.2-hashes.json', import.meta.url), 'utf8'));
const hashMods = { validateConfig, buildMold, buildBlade, bladePlans, meshToStl, bladePlanformSvg, configText: configFileText };
const ROOT_DEFAULTS = { rootSlitMode: 'off', rootSlitTheta1: 23, rootSlitTheta2: 42, rootSlitBand: 15 };
const sets = paramSets();
rsCheck(sets.length === reference.length, 'v1.2.2 reference set count');
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
for (let i = 0; i < sets.length; i++) {
  const ref = reference[i];
  const off = hashOutputs(hashMods, formLike(defaultConfig(), sets[i].overrides, ROOT_DEFAULTS));
  const oldFile = hashOutputs(hashMods, formLike(defaultConfig(), sets[i].overrides));
  for (const key of ['svg', 'blades', 'config']) {
    rsCheck(same(off[key], ref[key]), `[${sets[i].name}] mode off: ${key} differs from v1.2.2`);
    rsCheck(same(oldFile[key], ref[key]), `[${sets[i].name}] old parameter file (no root-slit keys): ${key} differs from v1.2.2`);
  }
  rsCheck(!same(off.molds, ref.molds), `[${sets[i].name}] molds are rebuilt so the concave faces the wind`);
  for (const mode of ['A', 'B', 'C']) {
    const on = hashOutputs(hashMods, formLike(defaultConfig(), sets[i].overrides, { ...ROOT_DEFAULTS, rootSlitMode: mode }), { skipConfig: true });
    rsCheck(same(on.molds, off.molds), `[${sets[i].name}] mode ${mode}: mold STL stays the same as slit-off`);
    rsCheck(same(on.blades, ref.blades), `[${sets[i].name}] mode ${mode}: full-blade STL differs from v1.2.2`);
    rsCheck(on.svg !== ref.svg, `[${sets[i].name}] mode ${mode}: SVG should change`);
  }
  console.log(`byte-for-byte vs v1.2.2 [${sets[i].name}]: off/old-file SVG+STL+params identical; A/B/C STL identical (${ref.molds.length} mold + ${ref.blades.length} blade files)`);
}

function auditLayout(c, label) {
  const layers = rootSlitLayers(c);
  const { m } = rootSlitWeights(c);
  const fullSpan = c.stations.at(-1).y;
  const E = Math.max(RS.edge, c.slitEdgeKeep);
  const stats = { minBridge: Infinity, minEdge: Infinity, overlaps: 0, added: 0, rootCut: 0, totalCut: 0, tipKept: 0 };
  for (const L of layers) {
    const keptSet = new Set(L.kept);
    const all = [...L.kept.map(i => L.existingFeatures[i]), ...L.added];
    const poly = outlinePolygon(c, L.outStart, fullSpan);
    let tipMissing = 0;
    L.existing.forEach((s, i) => {
      const tip = m(s.y) <= 0 && m(s.endY) <= 0 && m((s.y + s.endY) / 2) <= 0;
      if (tip) { stats.tipKept++; if (!keptSet.has(i)) tipMissing++; }
    });
    rsCheck(tipMissing === 0, `${label} layer ${L.layer}: ${tipMissing} tip slits (beyond θ1) changed`);
    for (const f of L.added) {
      rsCheck(m(f.bbox.minY) > 0, `${label} layer ${L.layer}: new ${f.kind} lies beyond θ1 (tip side)`);
      const e = f.edgeOk ? edgeDistance(f, poly, L.outStart + E) : edgeDistance(f, poly);
      stats.minEdge = Math.min(stats.minEdge, e);
      rsCheck(e >= E - 1e-6, `${label} layer ${L.layer}: ${f.kind} only ${e.toFixed(3)} mm from the outline`);
      for (const g of all) {
        if (g === f) continue;
        if (g.bbox.minX > f.bbox.maxX + 3 || f.bbox.minX > g.bbox.maxX + 3 || g.bbox.minY > f.bbox.maxY + 3 || f.bbox.minY > g.bbox.maxY + 3) continue;
        const d = featureDistance(f, g);
        if (d <= 0) stats.overlaps++;
        stats.minBridge = Math.min(stats.minBridge, d);
      }
    }
    rsCheck(stats.overlaps === 0, `${label}: cut lines overlap`);
    rsCheck(stats.minBridge >= RS.bridge - 1e-6, `${label}: bridge ${stats.minBridge.toFixed(3)} mm < ${RS.bridge}`);
    stats.added += L.added.length;
    stats.rootCut += L.added.reduce((a, f) => a + featureCutLength(f), 0);
    stats.totalCut += all.reduce((a, f) => a + featureCutLength(f), 0);
  }
  const svg = bladePlanformSvg(c);
  rsCheck(svg.startsWith('<svg') && svg.endsWith('</svg>') && !svg.includes('NaN') && !svg.includes('Infinity'), `${label}: SVG malformed`);
  return { layers, stats, svg };
}

const modeStats = {};
for (const mode of ['A', 'B', 'C']) {
  const c = validateConfig({ ...defaultConfig(), rootSlitMode: mode });
  const { layers, stats, svg } = auditLayout(c, `default ${mode}`);
  const lines = rootSlitSwitchLines(c);
  rsCheck(lines.theta2.length === 1 && Math.abs(lines.theta2[0].y - 74.8) < 0.01, `default ${mode}: θ2 switch line should be r=74.8`);
  rsCheck(lines.theta1.length === 1 && Math.abs(lines.theta1[0].y - 150.88) < 0.02, `default ${mode}: θ1 switch line should be r≈150.9`);
  const text = mode === 'C'
    ? 'SVG 葉片長 420.000 mm（含葉根修切量 5 mm，壓好後沿藍色修切線 r=35.000 mm 切齊），從距圓心 30.000 mm 延伸至 450.000 mm'
    : 'SVG 葉片長 415.000 mm，從距圓心 35.000 mm 延伸至 450.000 mm';
  rsCheck(svg.includes(text), `default ${mode}: SVG length text`);
  rsCheck(svg.includes(`height="${mode === 'C' ? '440.000' : '435.000'}mm"`), `default ${mode}: SVG height`);
  rsCheck(mode !== 'C' || (svg.match(/TRIM_LINE/g) || []).length === 2, 'default C: one trim line per layer');
  // r=35–110: same features as the v1.3.0 test pieces (blade-root-test-*.svg), counted in 35–107 mm
  const inTest = L => [...L.kept.map(i => L.existingFeatures[i]), ...L.added].filter(f => f.bbox.maxY <= 107 + RS.hole + 1e-6 && f.bbox.minY >= 30 - 1e-6);
  const counts = layers.map(L => inTest(L).length);
  const expected = { A: [94, 86], B: [53, 53], C: [44, 34] }[mode];
  rsCheck(same(counts, expected), `default ${mode}: r=35–110 feature counts ${counts} (expected ${expected})`);
  const cfg = configFileText(c);
  rsCheck(cfg.includes(`"rootSlitMode": "${mode}"`) && cfg.includes('"rootSlitTheta2": 42'), `default ${mode}: parameter file keeps root-slit fields`);
  modeStats[mode] = { switchLines: { theta2: lines.theta2.map(x => +x.y.toFixed(2)), theta1: lines.theta1.map(x => +x.y.toFixed(2)) }, newFeatures: stats.added, minBridge: +stats.minBridge.toFixed(3), minEdge: +stats.minEdge.toFixed(3), rootCutMm: +stats.rootCut.toFixed(1), allSlitsCutMm: +stats.totalCut.toFixed(1), r35to110: counts };
  console.log(`mode ${mode}`, JSON.stringify(modeStats[mode]));
}
rsCheck(!configFileText(validateConfig(defaultConfig())).includes('rootSlit'), 'mode off: parameter file must not contain root-slit keys');

// Clamping and old files
{
  const c = validateConfig({ ...defaultConfig(), rootSlitMode: 'A', rootSlitTheta1: 5, rootSlitTheta2: 80, rootSlitBand: 55 });
  rsCheck(c.rootSlitTheta1 === 10 && c.rootSlitTheta2 === 60 && c.rootSlitBand === 40 && c.rootSlitNotes.length === 3, 'out-of-range θ1/θ2/band should clamp to 10/60/40 with three notes');
  const d = validateConfig({ ...defaultConfig(), rootSlitMode: 'B', rootSlitTheta1: 40, rootSlitTheta2: 30 });
  rsCheck(d.rootSlitTheta2 === 45 && d.rootSlitNotes.some(n => n.includes('θ2 必須大於 θ1')), 'θ2 ≤ θ1 should become θ1 + 5');
  const old = { ...defaultConfig() };
  for (const k of ['rootSlitMode', 'rootSlitTheta1', 'rootSlitTheta2', 'rootSlitBand']) delete old[k];
  const e = validateConfig(old);
  rsCheck(e.rootSlitMode === 'off' && e.rootSlitNotes.length === 0, 'old parameter file without root-slit keys → off, no notes');
  const f = validateConfig({ ...defaultConfig(), rootSlitMode: 'Z' });
  rsCheck(f.rootSlitMode === 'off' && f.rootSlitNotes.length === 1, 'unknown mode → off with a note');
  console.log('root-slit clamping / old-file checks done');
}

// Extreme parameters: must not throw, and all layout rules still hold
const scaleStations = k => defaultConfig().stations.map(s => ({ ...s, chord: +(s.chord * k).toFixed(2) }));
const extremes = [
  ['θ1=10 θ2=25', { rootSlitTheta1: 10, rootSlitTheta2: 25 }],
  ['θ1=45 θ2=60', { rootSlitTheta1: 45, rootSlitTheta2: 60 }],
  ['θ1=44 θ2=45', { rootSlitTheta1: 44, rootSlitTheta2: 45 }],
  ['band 0', { rootSlitBand: 0 }],
  ['band 40', { rootSlitBand: 40 }],
  ['chord ×0.6', { stations: scaleStations(0.6) }],
  ['chord ×1.4', { stations: scaleStations(1.4) }],
  ['root pad off', { rootPadEnabled: false }],
  ['printer 250', { printer: 250 }],
  ['chevron + edge 6 + corner 10', { slitPattern1: 'chevron', slitPattern2: 'straight', slitEdgeKeep: 6, cornerRadius: 10 }],
  ['stagger 0, pitch 5', { slitStagger: 0, chordSlitPitch: 5 }],
  ['short blade, high twist', { rootPadLength: 10, rootBarPosition: 5, stations: [{ y: 0, chord: 40, twist: 0 }, { y: 15, chord: 40, twist: 70 }, { y: 60, chord: 35, twist: 50 }, { y: 120, chord: 30, twist: 20 }] }],
  ['negative twist', { stations: defaultConfig().stations.map(s => ({ ...s, twist: -s.twist })) }],
  ['axis 0% / 100%', { twistAxis: 0 }],
  ['axis 100%', { twistAxis: 100 }]
];
for (const [name, o] of extremes) {
  for (const mode of ['A', 'B', 'C']) {
    try {
      const c = validateConfig({ ...defaultConfig(), ...o, rootSlitMode: mode });
      const { stats } = auditLayout(c, `[${name}] ${mode}`);
      rsCheck(Number.isFinite(stats.rootCut), `[${name}] ${mode}: cut length`);
      if (mode === 'C' && stats.added === 0) console.log(`  note [${name}] C: no new features`);
    } catch (e) { rsCheck(false, `[${name}] ${mode} threw: ${e.message}`); }
  }
}
console.log(`extreme parameter sets: ${extremes.length} × 3 modes laid out without errors`);
console.log(`root-slit checks: ${rsTests}`);

// ---------------------------------------------------------------------------
// v1.4.0 一體連接棒。關閉時既有輸出必須跟 v1.2.2 逐位元相同。
// ---------------------------------------------------------------------------
console.log('\n=== v1.4.0 integrated rod ===');
{
  const plain = hashOutputs(hashMods, formLike(defaultConfig(), {}));
  const rodOff = hashOutputs(hashMods, formLike(defaultConfig(), {}, { integratedRod: false, rodBladeCount: 9, rodExtraMode: 'nope' }));
  const rodOn = hashOutputs(hashMods, formLike(defaultConfig(), {}, { integratedRod: true, rodBladeCount: 7, rodExtraMode: 'gap' }), { skipConfig: true });
  rsCheck(same(rodOff, plain), 'rod fields present but off: every existing output hash stays the same');
  rsCheck(same(rodOn.svg, plain.svg) && same(rodOn.molds, plain.molds) && same(rodOn.blades, plain.blades), 'rod on: SVG, mold STL and blade STL hashes stay the same');
  const savedOff = configFileText(validateConfig(defaultConfig()));
  rsCheck(!savedOff.includes('integratedRod') && !savedOff.includes('rodBlade'), 'rod off: parameter file does not mention the new fields');
  const savedOn = configFileText(validateConfig({ ...defaultConfig(), integratedRod: true, rodBladeCount: 7, rodExtraMode: 'gap' }));
  rsCheck(savedOn.includes('"integratedRod": true') && savedOn.includes('"rodBladeCount": 6'), 'rod on: 7 blades is saved as 6');
}

const rodExpect = {
  5: { ext: [32.38, 59.9, 27.15], vol: 17208, h: 16.16, extra: 0, gaps: { 3: 19.5, 4: 13.8, 5: 9.6 } },
  6: { ext: [32.04, 59.9, 27.0], vol: 17199, h: 16.16, extra: 2, gaps: { 6: 6.7 } }
};
const near = (a, b, tol, msg) => rsCheck(Math.abs(a - b) <= tol, `${msg}: got ${a}, reference ${b}, tol ${tol}`);
const baseRod = validateConfig(defaultConfig());
for (const N of [5, 6]) {
  const built = await buildRod(baseRod, N, 'table');
  const analysis = meshAnalysis(built.printed.positions, built.printed.indices);
  const exp = rodExpect[N];
  console.log(JSON.stringify({
    N, watertight: analysis.watertight, components: analysis.components,
    volume: +analysis.volume.toFixed(1), extents: built.info.extents.map(v => +v.toFixed(2)),
    h: +built.info.h.toFixed(3), extra: built.info.extra, area303: +built.info.areas[30.3].toFixed(1)
  }));
  rsCheck(analysis.watertight && analysis.components === 1 && analysis.volume > 0, `N=${N} single closed solid`);
  near(built.info.extents[0], exp.ext[0], 0.25, `N=${N} width`);
  near(built.info.extents[1], exp.ext[1], 0.05, `N=${N} length`);
  near(built.info.extents[2], exp.ext[2], 0.25, `N=${N} height`);
  near(analysis.volume, exp.vol, exp.vol * 0.015, `N=${N} volume`);
  near(built.info.h, exp.h, 0.05, `N=${N} h`);
  rsCheck(built.info.extra === exp.extra, `N=${N} extra angle`);
  near(built.info.areas[30.3], 150, 1, `N=${N} section at R30.3`);
  near(built.info.yMin, 12.8, 0.02, `N=${N} inner radius`);
  near(23.5 - built.info.yMin, 10.7, 0.05, `N=${N} hole center from tip`);
  for (const [n, g] of Object.entries(exp.gaps)) {
    const got = neighborGap(built.assembly, built.info.xr, built.info.zr, Number(n), 2500);
    console.log(`  gap N=${n}: ${got.toFixed(2)} (reference ${g})`);
    near(got, g, 0.45, `neighbor gap at ${n} blades`);
    rsCheck(got > 2, `N=${n} parts stay apart`);
  }
}
function twistStations(delta) {
  return validateConfig({
    ...defaultConfig(),
    stations: defaultConfig().stations.map(s => (s.y === 30 || s.y === 75) ? { ...s, twist: +(s.twist + delta).toFixed(3) } : { ...s })
  });
}
const twistExpect = {
  '-10:5': { extra: 3, h: 16.04, ext: [32.7, 59.9, 27.4], vol: 17099 },
  '-10:6': { extra: 9.8, h: 16.15, ext: [32.4, 59.9, 27.2], vol: 17206 },
  '10:5': { extra: 0, h: 16.09, ext: [30.0, 59.9, 26.1], vol: 17013 },
  '10:6': { extra: 0, h: 16.09, ext: [30.0, 59.9, 26.1], vol: 17013 }
};
const volumes = {};
for (const delta of [-10, 10]) {
  const twisted = twistStations(delta);
  for (const N of [5, 6]) {
    const built = await buildRod(twisted, N, 'table');
    const analysis = meshAnalysis(built.printed.positions, built.printed.indices);
    const exp = twistExpect[`${delta}:${N}`];
    volumes[`${delta}:${N}`] = analysis.volume;
    console.log(JSON.stringify({
      delta, N, watertight: analysis.watertight, extra: built.info.extra,
      h: +built.info.h.toFixed(2), ext: built.info.extents.map(v => +v.toFixed(1)), vol: +analysis.volume.toFixed(0),
      twist: [+built.info.twistAtRoot.toFixed(1), +built.info.twistAtEnd.toFixed(1)]
    }));
    rsCheck(analysis.watertight && analysis.components === 1, `twist ${delta} N=${N} still one closed solid`);
    rsCheck(built.info.extra === exp.extra, `twist ${delta} N=${N} extra`);
    near(built.info.h, exp.h, 0.08, `twist ${delta} N=${N} h`);
    near(built.info.extents[2], exp.ext[2], 0.35, `twist ${delta} N=${N} height`);
    near(analysis.volume, exp.vol, exp.vol * 0.02, `twist ${delta} N=${N} volume`);
  }
}
rsCheck(Math.abs(volumes['-10:5'] - volumes['10:5']) > 50, 'changing root twist by 10° changes the rod, so the surface is not a fixed angle');
console.log(`integrated-rod checks included in the ${rsTests} assertions above`);

// ---------------------------------------------------------------------------
// v1.5.0 輪轂。關閉時既有輸出必須跟沒有輪轂欄位時逐位元相同。
// ---------------------------------------------------------------------------
console.log('\n=== v1.5.0 hub ===');
{
  const plain = hashOutputs(hashMods, formLike(defaultConfig(), {}));
  const hubOff = hashOutputs(hashMods, formLike(defaultConfig(), {}, {
    hubOutput: false, hubExtension: 0, hubHexSize: 7, hubHexCompensation: 0.5,
    hubFairing: false, hubFairingHeight: 25, hubFairingWall: 1.6,
    hubAdvanced: true, hubHexClearance: 0.4, hubSlotClearance: 0.4
  }));
  const hubOn = hashOutputs(hashMods, formLike(defaultConfig(), {}, {
    integratedRod: true, hubOutput: true, rodBladeCount: 7, rodExtraMode: 'gap',
    hubExtension: 40, hubHexSize: 6.5, hubHexCompensation: 0.2,
    hubFairing: true, hubFairingHeight: 40, hubFairingWall: 2.2
  }), { skipConfig: true });
  rsCheck(same(hubOff, plain), 'hub fields present but off: every existing output hash stays the same');
  rsCheck(same(hubOn.svg, plain.svg) && same(hubOn.molds, plain.molds) && same(hubOn.blades, plain.blades), 'hub on: SVG, mold STL and blade STL hashes stay the same');
  const savedOff = configFileText(validateConfig(defaultConfig()));
  rsCheck(!savedOff.includes('hubOutput') && !savedOff.includes('hubExtension') && !savedOff.includes('hubHex'), 'hub off: parameter file does not mention hub fields');
  const savedOn = configFileText(validateConfig({ ...defaultConfig(), integratedRod: true, hubOutput: true, rodBladeCount: 5, hubExtension: 16, hubHexSize: 6.34, hubHexCompensation: 0, hubFairing: true, hubFairingHeight: 36, hubFairingWall: 2 }));
  rsCheck(savedOn.includes('"hubOutput": true') && savedOn.includes('"hubExtension": 16') && savedOn.includes('"hubHexSize": 6.34'), 'hub on: parameter file keeps the hub choice');
  const legacy = validateConfig(defaultConfig());
  rsCheck(legacy.hubOutput === false, 'old parameter set leaves hub output off');
  const clamped = validateConfig({ ...defaultConfig(), integratedRod: true, hubOutput: true, hubExtension: 80, hubHexSize: 9, hubHexCompensation: -1, hubFairingHeight: 10, hubFairingWall: 9 });
  rsCheck(clamped.hubExtension === 40 && clamped.hubHexSize === 7 && clamped.hubHexCompensation === -0.2 && clamped.hubFairingHeight === 25 && clamped.hubFairingWall === 3, 'hub numbers outside the range are clamped');
  rsCheck(clamped.hubNotes.length > 0, 'clamped hub numbers produce a Chinese note');
  const low = validateConfig({ ...defaultConfig(), integratedRod: true, hubOutput: true, hubExtension: 16, hubFairing: true, hubFairingHeight: 25, hubFairingWall: 2 });
  rsCheck(hubWarnings(low).some((s) => s.includes('需要支撐')), 'fairing height 25 warns that supports are needed');
  const tall = validateConfig({ ...defaultConfig(), integratedRod: true, hubOutput: true, hubExtension: 16, hubFairing: true, hubFairingHeight: 60, hubFairingWall: 2 });
  rsCheck(!hubWarnings(tall).some((s) => s.includes('需要支撐')), 'fairing height 60 does not warn about supports');
  rsCheck(Math.abs(acrossCorners(6.54) - 7.55) < 0.01, 'compensation 0.2 on a 6.34 flat makes the corner 7.55, same rule as the gear studio');
}

const spiderRef = { 3: 19167.4, 4: 16862.2, 5: 14556.9, 6: 12251.7, 7: 9946.5 };
const discRef = { 3: 7694.3, 4: 7650.8, 5: 7607.2, 6: 7563.7, 7: 7520.2 };
const spiderBox = { 3: [60, 58.99], 4: [57.99, 57.99], 5: [60, 58.99], 6: [60, 57.99], 7: [59.96, 58.99] };
const hubConfig = (over = {}) => validateConfig({
  ...defaultConfig(),
  integratedRod: true,
  hubOutput: true,
  rodBladeCount: 5,
  rodExtraMode: 'table',
  hubExtension: 16,
  hubHexSize: 6.34,
  hubHexCompensation: 0,
  hubFairing: true,
  hubFairingHeight: 36,
  hubFairingWall: 2,
  hubAdvanced: false,
  ...over
});
const rodsForHub = {};
for (const n of [5, 6]) rodsForHub[n] = await buildRod(hubConfig(), n, 'table');
for (const n of [3, 4, 5, 6]) {
  const built = await buildHubParts(hubConfig({ rodBladeCount: n }));
  const bodyA = meshAnalysis(built.body.mesh.positions, built.body.mesh.indices);
  const spiderA = meshAnalysis(built.spider.mesh.positions, built.spider.mesh.indices);
  const discA = meshAnalysis(built.disc.mesh.positions, built.disc.mesh.indices);
  const fairA = meshAnalysis(built.fairing.mesh.positions, built.fairing.mesh.indices);
  rsCheck(bodyA.watertight && spiderA.watertight && discA.watertight && fairA.watertight, `N=${n} hub parts are single closed solids`);
  rsCheck(built.spec.total === 41 && Math.abs(built.body.bounds.extents[2] - 41) < 0.05, `N=${n} hub length 41`);
  near(built.body.bounds.extents[0], 24, 0.05, `N=${n} hub width`);
  near(built.body.volumeBeforePilot, 13627.8, 13627.8 * 0.001, `N=${n} hub volume before the front pilot, against v3c`);
  near(built.body.bore.acrossFlats, 6.34, 0.01, `N=${n} shaft across flats`);
  near(spiderA.volume, spiderRef[n], spiderRef[n] * 0.001, `N=${n} spider volume`);
  near(discA.volume, discRef[n], discRef[n] * 0.001, `N=${n} disc volume`);
  near(built.spider.bounds.extents[0], spiderBox[n][0], 0.08, `N=${n} spider width`);
  near(built.spider.bounds.extents[1], spiderBox[n][1], 0.08, `N=${n} spider depth`);
  near(built.spider.bounds.extents[2], 10, 0.02, `N=${n} spider thickness`);
  near(built.disc.bounds.extents[0], 60, 0.05, `N=${n} disc diameter`);
  near(built.disc.bounds.extents[2], 3, 0.02, `N=${n} disc thickness`);
  near(built.disc.holeEdge, 4.35, 0.001, `N=${n} hole edge to rim`);
  near(built.spider.slotGap, 0.2, 0.005, `N=${n} slot gap`);
  rsCheck(built.spider.overlap < 0.05, `N=${n} slot does not overlap the rod outline`);
  near(built.fairing.bounds.extents[0], 61, 0.05, `N=${n} fairing width`);
  near(built.fairing.bounds.extents[2], 36, 0.05, `N=${n} fairing height`);
  near(built.fairing.volume, 12864, 12864 * 0.002, `N=${n} fairing volume`);
  rsCheck(built.fairing.leanOut <= 45 && built.fairing.leanIn <= 45, `N=${n} fairing lean ${built.fairing.leanOut.toFixed(1)}° stays within 45°`);
  rsCheck(built.fairing.washer >= 0.49, `N=${n} fairing to washer ${built.fairing.washer.toFixed(3)}`);
  rsCheck(built.fairing.nut >= 0.9, `N=${n} fairing to nut ${built.fairing.nut.toFixed(3)}`);
  rsCheck(built.fairing.tail >= 1.7, `N=${n} fairing to screw tail ${built.fairing.tail.toFixed(3)}`);
  rsCheck(built.fairing.hardwareOverlap < 0.05, `N=${n} fairing does not touch the hardware`);
  const slopeBody = overhangStats(built.body.mesh).slopeFromVertical;
  const slopeFair = overhangStats(built.fairing.mesh).slopeFromVertical;
  rsCheck(slopeBody <= 45.6, `N=${n} hub print slope ${slopeBody.toFixed(2)}°`);
  rsCheck(slopeFair <= 45.6, `N=${n} fairing print slope ${slopeFair.toFixed(2)}°`);
  rsCheck(overhangStats(built.spider.mesh).slopeFromVertical === 0 && overhangStats(built.disc.mesh).slopeFromVertical === 0, `N=${n} flat parts have no slope`);
  const rod = rodsForHub[n <= 5 ? 5 : n];
  const fit = await measureRodFit(built.spec, built, { mesh: rod.assembly, xr: rod.info.xr, zr: rod.info.zr });
  rsCheck(fit.fairingGap >= 2.5, `N=${n} fairing to rod ${fit.fairingGap.toFixed(2)} mm`);
  rsCheck(fit.fairingOverlap < 0.05 && fit.overlap.spider < 0.05 && fit.overlap.body < 0.05 && Math.abs(fit.overlap.discRear) < 0.05 && Math.abs(fit.overlap.discFront) < 0.05, `N=${n} rod does not collide with hub parts`);
  near(fit.slotGap, 0.2, 0.01, `N=${n} real rod to slot`);
  console.log(JSON.stringify({
    n,
    hub: +built.body.volume.toFixed(1),
    beforePilot: +built.body.volumeBeforePilot.toFixed(1),
    spider: +spiderA.volume.toFixed(1),
    disc: +discA.volume.toFixed(1),
    fairing: +built.fairing.volume.toFixed(1),
    lean: +built.fairing.leanOut.toFixed(2),
    washer: +built.fairing.washer.toFixed(3),
    nut: +built.fairing.nut.toFixed(3),
    tail: +built.fairing.tail.toFixed(3),
    rod: +fit.fairingGap.toFixed(3),
    above: fit.fairingAbove == null ? null : +fit.fairingAbove.toFixed(3),
    slot: +fit.slotGap.toFixed(4)
  }));
}
{
  const ignored = await buildHubParts(hubConfig({ hubAdvanced: false, hubSlotClearance: 0.4, hubHexClearance: 0.4 }));
  near(ignored.spider.slotGap, 0.2, 0.005, 'advanced off keeps the slot gap at 0.2 even if the field says 0.4');
  const opened = await buildHubParts(hubConfig({ hubAdvanced: true, hubSlotClearance: 0.3, hubHexClearance: 0.3 }));
  near(opened.spider.slotGap, 0.3, 0.01, 'advanced on uses the typed slot gap');
  for (const ext of [0, 16, 40]) {
    const built = await buildHubParts(hubConfig({ hubExtension: ext, hubFairing: false }));
    const analysis = meshAnalysis(built.body.mesh.positions, built.body.mesh.indices);
    rsCheck(analysis.watertight, `extension ${ext} hub is closed`);
    near(built.body.bounds.extents[2], 25 + ext, 0.05, `extension ${ext} total length`);
    near(built.spec.pilot, Math.max(0, Math.min(10, ext - 6)), 0.001, `extension ${ext} pilot depth`);
  }
  for (const comp of [-0.2, 0.5]) {
    const built = await buildHubParts(hubConfig({ hubHexCompensation: comp, hubFairing: false }));
    near(built.body.bore.acrossFlats, 6.34 + comp, 0.01, `compensation ${comp} across flats`);
  }
  const short = await buildHubParts(hubConfig({ hubFairingHeight: 25 }));
  rsCheck(short.warnings.some((s) => s.includes('需要支撐')) && short.fairing.leanOut > 45, 'height 25 cone is steeper than 45° and says so');
  rsCheck(meshAnalysis(short.fairing.mesh.positions, short.fairing.mesh.indices).watertight, 'height 25 fairing is still closed');
  const high = await buildHubParts(hubConfig({ hubFairingHeight: 60 }));
  rsCheck(high.fairing.leanOut <= 45 && !high.warnings.some((s) => s.includes('需要支撐')), 'height 60 stays support-free');
  rsCheck(meshAnalysis(high.fairing.mesh.positions, high.fairing.mesh.indices).watertight, 'height 60 fairing is closed');
  const noFair = await buildHubParts(hubConfig({ hubFairing: false }));
  rsCheck(noFair.fairing === null && meshAnalysis(noFair.body.mesh.positions, noFair.body.mesh.indices).watertight, 'fairing can be turned off');
}
console.log(`hub checks included in the ${rsTests} assertions above`);

// ---------------------------------------------------------------------------
// v1.6.0 一體輪轂。分層與未勾選必須跟 v1.5.0 的 STL 逐位元相同。
// ---------------------------------------------------------------------------
console.log('\n=== v1.6.0 one-piece hub ===');
{
  const sha = (mesh, title) => createHash('sha256').update(Buffer.from(meshToStl(mesh, title))).digest('hex');
  const v15 = {
    rod: 'c50795c6c56853a764e626ae266eadbdeb34fa9d2e57bff0746254c1be160fff',
    body: '0515ed58b348535ce170825db08234e1c7327b3e13076f480e4ddf576c6366ce',
    spider: '5da11cdc8175a12f559ba0210929a63d9930594ef5cfd7e26f43932eb3930dc8',
    disc: '092015c1f3bef81151ff02b2f76a8b797501cf821f1c6b5e640e824615315bb3',
    fairing: '2c6a8ad7facc4cb101da4c3bcda4da7537ba530c1c5d7cd9950ea7f3353f2be0'
  };
  const offRod = await buildRod(validateConfig(defaultConfig()), 5, 'table');
  rsCheck(sha(offRod.printed, 'integrated-rod-3to5') !== v15.rod, 'rod faces the wind even when the hub checkbox is off');
  const layered = await buildHubParts(hubConfig({ hubStyle: 'layered' }));
  const layeredRod = await buildRod(hubConfig({ hubStyle: 'layered' }), 5, 'table', 'm4');
  rsCheck(sha(layered.body.mesh, '輪轂本體') === v15.body, 'layered hub body matches v1.5.0');
  rsCheck(sha(layered.spider.mesh, '定位片5片') === v15.spider, 'layered spider matches v1.5.0');
  rsCheck(sha(layered.disc.mesh, '圓盤5片印兩片') === v15.disc, 'layered disc matches v1.5.0');
  rsCheck(sha(layered.fairing.mesh, '整流罩') === v15.fairing, 'layered fairing matches v1.5.0');
  rsCheck(sha(layeredRod.printed, 'integrated-rod-3to5') !== v15.rod, 'layered rod is the windward-concave shape, not the old v1.5.0 rod');
  rsCheck(layeredRod.info.holeMode === 'm4', 'layered rod keeps the single M4 hole');
  const savedOff = configFileText(validateConfig(defaultConfig()));
  rsCheck(!savedOff.includes('hubStyle') && !savedOff.includes('hubFloor'), 'hub off: parameter file does not mention the new style fields');
  const blocked = validateConfig({ ...defaultConfig(), integratedRod: true, hubOutput: true, hubStyle: 'onepiece', hubExtension: 10 });
  rsCheck(blocked.hubExtension === 15 && blocked.hubNotes.some((s) => s.includes('棒座面')), 'one-piece blocks an extension that would break into the seat');
  const stillLayered = validateConfig({ ...defaultConfig(), integratedRod: true, hubOutput: true, hubStyle: 'layered', hubExtension: 0 });
  rsCheck(stillLayered.hubExtension === 0 && stillLayered.hubStyle === 'layered', 'layered style still allows extension 0');
  const math = analyticalHoles(0.2);
  rsCheck(math.washerGap >= 0.5, `washer gap ${math.washerGap.toFixed(3)} mm`);
  rsCheck(math.nutGap >= 1.0, `M3 nut gap ${math.nutGap.toFixed(3)} mm (across corners ${math.nutAcrossCorners.toFixed(2)})`);
  rsCheck(math.holeToRod >= 3.0, `hole edge to rod ${math.holeToRod.toFixed(3)} mm`);
  rsCheck(math.meat >= 4.0, `meat between holes ${math.meat.toFixed(3)} mm`);
  rsCheck(math.nutGapIfAcrossCorners808 < 0, 'across-corners 8.08 is the M4 nut and does not fit this pitch; recorded, not used');
  const necks = { 3: 19.13, 4: 13.35, 5: 9.2, 6: 6.22 };
  const masses = { 3: 66.0, 4: 62.2, 5: 58.3, 6: 54.5 };
  for (const n of [3, 4, 5, 6]) {
    const built = await buildOnepiece(hubConfig({ hubStyle: 'onepiece', rodBladeCount: n, hubFloor: 6 }));
    const bodyA = meshAnalysis(built.body.mesh.positions, built.body.mesh.indices);
    const couponA = meshAnalysis(built.coupon.mesh.positions, built.coupon.mesh.indices);
    const fairA = meshAnalysis(built.fairing.mesh.positions, built.fairing.mesh.indices);
    rsCheck(bodyA.watertight && bodyA.components === 1 && couponA.watertight && couponA.components === 1 && fairA.watertight, `N=${n} one-piece parts are single closed solids`);
    rsCheck(Math.abs(built.layout.total - 41) < 1e-6 && Math.abs(built.body.bounds.extents[2] - 41) < 0.05, `N=${n} length 41`);
    near(built.body.bounds.extents[0], 60, 0.05, `N=${n} one-piece width`);
    near(built.body.mass, masses[n], 0.4, `N=${n} PLA mass`);
    near(built.measures.neck, necks[n], 0.15, `N=${n} wall between slots`);
    near(built.body.bore.acrossFlats, 6.34, 0.02, `N=${n} one-piece shaft flats`);
    rsCheck(Math.abs(built.measures.hardwareOverlapBack) < 0.05 && Math.abs(built.measures.hardwareOverlapFront) < 0.05, `N=${n} hardware does not intersect the body`);
    rsCheck(built.fairing.nut >= 0.9, `N=${n} fairing to nut ${built.fairing.nut.toFixed(3)}`);
    rsCheck(built.fairing.washer >= 2.0, `N=${n} fairing to washer ${built.fairing.washer.toFixed(3)}`);
    rsCheck(built.fairing.tail >= 2.0, `N=${n} fairing to screw tail ${built.fairing.tail.toFixed(3)}`);
    rsCheck(built.fairing.hardwareOverlap < 0.05 && Math.abs(built.fairing.bodyOverlap) < 0.05, `N=${n} fairing does not intersect hardware or the hub`);
    rsCheck(built.measures.setWall.槽內端到軸孔平面_mm >= 2.0, `N=${n} set-screw pocket wall ${built.measures.setWall.槽內端到軸孔平面_mm}`);
    rsCheck(built.measures.setWall.槽外端兩角到圓柱外面_mm >= 3.0, `N=${n} set-screw outer corner ${built.measures.setWall.槽外端兩角到圓柱外面_mm}`);
    rsCheck(built.measures.overhang.otherOverhangArea < 1, `N=${n} no unexpected overhang (${built.measures.overhang.otherOverhangArea.toFixed(2)} mm²)`);
    rsCheck(built.measures.overhang.bridgeArea > 200, `N=${n} seat bridge is present`);
    rsCheck(built.measures.overhang.slopeFromVertical <= 45.6, `N=${n} print slope ${built.measures.overhang.slopeFromVertical.toFixed(2)}°`);
    const rod = await buildRod(hubConfig({ hubStyle: 'onepiece' }), n <= 5 ? 5 : n, 'table', 'm3');
    rsCheck(rod.info.holeMode === 'm3', `N=${n} rod is the 2-hole version`);
    {
      // 印好的棒拿起來翻面（繞 Y 轉 180°）再平移，必須和組裝位置的棒完全重合。
      // v1.6.0 以前列印擺法用 z 反號（鏡射），印出來是左右相反的鏡像件，孔位對不上輪轂。
      const pp = rod.printed.positions, ap = rod.assembly.positions;
      const { dx, dz } = rod.printShift;
      let maxDiff = 0;
      for (let i = 0; i < pp.length; i += 3) {
        maxDiff = Math.max(maxDiff,
          Math.abs(-(pp[i] - dx) - ap[i]),
          Math.abs(pp[i + 1] - ap[i + 1]),
          Math.abs(-(pp[i + 2] - dz) - ap[i + 2]));
      }
      rsCheck(pp.length === ap.length && maxDiff < 1e-3, `N=${n} printed rod flipped back matches the assembled rod (max diff ${maxDiff.toFixed(4)} mm), not its mirror image`);
    }
    const fit = await measureOnepieceFit(built, { mesh: rod.assembly, xr: rod.info.xr, zr: rod.info.zr });
    rsCheck(Math.abs(fit.overlap) < 0.05, `N=${n} rod does not intersect the one-piece hub`);
    rsCheck(fit.fairingGap >= 2.4, `N=${n} fairing to rod ${fit.fairingGap.toFixed(2)}`);
    rsCheck(fit.fairingAbove == null || fit.fairingAbove >= 2.5, `N=${n} rod does not enter the fairing`);
    rsCheck(fit.screwThroughRod < 0.05 && fit.mirrorHitsRod > 10, `N=${n} the M3 screw passes through the rod hole, the mirrored position does not`);
    if (n === 5) {
      const couponOver = seatBridgeStats(built.coupon.mesh, 13, null);
      rsCheck(couponOver.otherOverhangArea < 1 && couponOver.bridgeArea > 50, 'coupon bridges only the seat');
      rsCheck(sha(rod.printed, 'integrated-rod-3to5') !== v15.rod, '2-hole rod STL differs from the v1.5.0 1-hole rod');
      console.log(JSON.stringify({
        n,
        mass: +built.body.mass.toFixed(2),
        volume: +built.body.volume.toFixed(1),
        neck: +built.measures.neck.toFixed(2),
        washer: +built.fairing.washer.toFixed(2),
        nut: +built.fairing.nut.toFixed(2),
        tail: +built.fairing.tail.toFixed(2),
        rod: +fit.fairingGap.toFixed(2),
        above: fit.fairingAbove == null ? null : +fit.fairingAbove.toFixed(2),
        bridge: +built.measures.overhang.bridgeArea.toFixed(1),
        pilotCap: +built.measures.overhang.pilotCapArea.toFixed(2),
        other: +built.measures.overhang.otherOverhangArea.toFixed(3),
        bed: +built.measures.overhang.bedArea.toFixed(0),
        setWall: built.measures.setWall,
        pitch: +math.pitch.toFixed(2),
        washerGap: +math.washerGap.toFixed(2),
        nutGap: +math.nutGap.toFixed(2),
        meat: +math.meat.toFixed(2),
        holeToRod: +math.holeToRod.toFixed(2)
      }));
    }
  }
  const short = await buildOnepiece(hubConfig({ hubStyle: 'onepiece', hubExtension: 15, hubFairing: false }));
  rsCheck(meshAnalysis(short.body.mesh.positions, short.body.mesh.indices).watertight && Math.abs(short.layout.seatClearance - 2) < 1e-6, 'extension 15 leaves exactly 2 mm under the seat');
  const long = await buildOnepiece(hubConfig({ hubStyle: 'onepiece', hubExtension: 40, hubFairing: false }));
  rsCheck(Math.abs(long.body.bounds.extents[2] - 65) < 0.05, 'extension 40 makes the one-piece hub 65 mm');
  const at27 = {};
  for (const n of [3, 5, 6]) {
    const built = await buildOnepiece(hubConfig({ hubStyle: 'onepiece', hubExtension: 27, rodBladeCount: n, hubFloor: 6 }));
    at27[n] = built.body.mass;
    rsCheck(Math.abs(built.layout.total - 52) < 1e-6, `extension 27, N=${n} length 52`);
  }
  near(at27[3], 72.2, 0.3, '3-blade hub at extension 27');
  near(at27[5], 64.5, 0.3, '5-blade hub at extension 27');
  near(at27[6], 60.65, 0.3, '6-blade hub at extension 27');
  const clamped7 = validateConfig({ ...defaultConfig(), integratedRod: true, rodBladeCount: 7 });
  rsCheck(clamped7.rodBladeCount === 6 && clamped7.rodNotes.some((s) => s.includes('6 片')), '7 blades is clamped to 6 with a note');
  const thin = await buildOnepiece(hubConfig({ hubStyle: 'onepiece', hubFloor: 4.5, hubFairing: false }));
  const thick = await buildOnepiece(hubConfig({ hubStyle: 'onepiece', hubFloor: 8, hubFairing: false }));
  rsCheck(meshAnalysis(thin.body.mesh.positions, thin.body.mesh.indices).watertight && meshAnalysis(thick.body.mesh.positions, thick.body.mesh.indices).watertight, 'floor 4.5 and 8 still make one closed solid');
  rsCheck(thin.body.mass < 58.3 && thick.body.mass > 58.3, 'thinner floor weighs less, thicker floor weighs more');
}
console.log(`one-piece checks included in the ${rsTests} assertions above`);

console.log('=== v1.7.0 printed blade + rod ===');
{
  const before = rsTests;
  for (const printer of [250, 500]) {
    for (const n of [5, 6]) {
      const cfg = validateConfig({ ...defaultConfig(), printer, toolingMode: 'blade', integratedRod: true, rodBladeCount: n, hubOutput: true, hubStyle: 'onepiece' });
      const set = await buildPrintedBladeRod(cfg, n, 'table');
      const tag = `printer ${printer} N=${n}`;
      rsCheck(set.parts.length === cfg.printableSegments.length, `${tag} one part per blade segment`);
      rsCheck(set.warnings.length === 0, `${tag} every part fits the printer (${set.warnings.join(' ')})`);
      set.parts.forEach((part, i) => {
        const a = meshAnalysis(part.printed.positions, part.printed.indices);
        rsCheck(a.watertight && a.components === 1 && a.volume > 0, `${tag} part ${i + 1} is one closed solid`);
        rsCheck(Math.max(...part.extents) <= printer + 1e-6, `${tag} part ${i + 1} fits ${printer} mm`);
        let minZ = Infinity;
        for (let k = 2; k < part.printed.positions.length; k += 3) minZ = Math.min(minZ, part.printed.positions[k]);
        rsCheck(Math.abs(minZ) < 1e-3, `${tag} part ${i + 1} sits on the bed`);
      });
      const root = set.parts[0];
      const pp = root.printed.positions, ap = root.assembly.positions;
      let maxDiff = 0;
      for (let k = 0; k < pp.length; k += 3) {
        maxDiff = Math.max(maxDiff, Math.abs(-(pp[k] - root.printShift.dx) - ap[k]), Math.abs(pp[k + 1] - ap[k + 1]), Math.abs(-(pp[k + 2] - root.printShift.dz) - ap[k + 2]));
      }
      rsCheck(maxDiff < 1e-3, `${tag} printed root part flipped back matches assembly (${maxDiff.toFixed(4)})`);
      const solid = set.parts.reduce((sum, p) => sum + p.volume, 0);
      rsCheck(solid > 150000 && solid < 175000, `${tag} total volume ${solid.toFixed(0)} mm³ (rod + full airfoil)`);
      const hub = await buildOnepiece(cfg);
      const fit = await measureOnepieceFit(hub, { mesh: root.assembly, xr: set.xr, zr: set.zr });
      rsCheck(Math.abs(fit.overlap) < 0.05, `${tag} root part does not intersect the one-piece hub`);
      rsCheck(fit.fairingGap >= 2.4 && (fit.fairingAbove == null || fit.fairingAbove >= 2.5), `${tag} root part clears the fairing`);
      rsCheck(fit.screwThroughRod < 0.05 && fit.mirrorHitsRod > 10, `${tag} M3 screw passes through the hole of the printed blade`);
      const gap = printedNeighborGap(set, 4000);
      rsCheck(gap >= 2, `${tag} neighbour blade gap ${gap.toFixed(2)} mm`);
      if (printer === 250) console.log(JSON.stringify({ n, parts: set.parts.map(p => ({ range: `${p.start.toFixed(1)}-${p.end.toFixed(1)}`, ext: p.extents.map(v => +v.toFixed(1)), g: +p.solidGrams.toFixed(1) })), gap: +gap.toFixed(2) }));
    }
  }
  // v1.8.0 博覽會小葉輪：R260、5 片，25 cm 印表機一次印完。
  {
    const base = defaultConfig();
    base.stations = EXPO_STATIONS.map(s => ({ ...s }));
    const cfg = validateConfig({ ...base, printer: 250, toolingMode: 'blade', integratedRod: true, rodBladeCount: 5, hubOutput: true, hubStyle: 'onepiece' });
    const set = await buildPrintedBladeRod(cfg, 5, 'table');
    rsCheck(set.parts.length === 1, `expo blade is one printed part (got ${set.parts.length})`);
    const part = set.parts[0];
    const a = meshAnalysis(part.printed.positions, part.printed.indices);
    rsCheck(a.watertight && a.components === 1, 'expo part is one closed solid');
    rsCheck(Math.max(...part.extents) <= 250 + 1e-6, `expo part fits 250 mm (${Math.max(...part.extents).toFixed(1)})`);
    rsCheck(Math.abs(set.extra) < 1e-9, `expo blade needs no extra tilt (${set.extra})`);
    const hub = await buildOnepiece(cfg);
    const fit = await measureOnepieceFit(hub, { mesh: part.assembly, xr: set.xr, zr: set.zr });
    rsCheck(Math.abs(fit.overlap) < 0.05 && fit.screwThroughRod < 0.05 && fit.mirrorHitsRod > 10, 'expo part fits the one-piece hub and its M3 holes');
    const gap = printedNeighborGap(set, 4000);
    rsCheck(gap >= 2, `expo neighbour gap ${gap.toFixed(2)} mm`);
    rsCheck(BLADE_PRESETS.large.stations === DEFAULT_STATIONS, 'large preset is the default station table');
    console.log(JSON.stringify({ expo: { ext: part.extents.map(v => +v.toFixed(1)), g: +part.solidGrams.toFixed(1), gap: +gap.toFixed(2) } }));
  }
  // 沒勾連接棒時，完整葉片 STL 跟以前一樣（buildBlade 沒改）。
  console.log(`printed blade + rod: ${rsTests - before} assertions`);
}

if (failed) {
  console.error('\nCHECK FAILED');
  process.exit(1);
}
console.log('\nCHECK PASSED');

function checkPrintedBlades(c, printer) {
  const plans = bladePlans(c);
  const expected = printer >= 450 ? 1 : 2;
  console.log(`blade printer=${printer} segments`, plans.length, plans.map(s => `${s.start.toFixed(1)}-${s.end.toFixed(1)} ${s.hasEnd || s.hasStart ? 'dovetail' : s.butt ? 'butt' : 'none'}`).join(', '));
  if (plans.length !== expected) {
    console.error(`FAIL: printer=${printer} should produce ${expected} blade segment(s)`);
    return true;
  }
  let bad = false;
  const meshes = plans.map((_, i) => buildBlade(c, i));
  for (const mesh of meshes) {
    const analysis = meshAnalysis(mesh.positions, mesh.indices);
    console.log(JSON.stringify({
      blade: true,
      printer,
      segment: mesh.segmentIndex + 1,
      joint: mesh.joint,
      chord: `${mesh.chordStart.toFixed(1)}→${mesh.chordEnd.toFixed(1)}`,
      twist: `${mesh.twistStart.toFixed(1)}→${mesh.twistEnd.toFixed(1)}`,
      size: `X ${(mesh.maxX - mesh.minX).toFixed(2)} Y ${(mesh.maxY - mesh.minY).toFixed(2)} Z ${mesh.height.toFixed(2)}`,
      y: `${mesh.minY.toFixed(2)}–${mesh.maxY.toFixed(2)}`,
      fitsPrinter: (mesh.maxY - mesh.minY) <= printer + 0.05,
      openEdges: analysis.openEdges,
      nonManifoldEdges: analysis.nonManifoldEdges,
      components: analysis.components,
      volume: +analysis.volume.toFixed(3),
      watertight: analysis.watertight
    }));
    if (!analysis.watertight || analysis.volume <= 0 || analysis.components !== 1) bad = true;
    if (mesh.maxY - mesh.minY > printer + 0.05) {
      console.error(`FAIL: blade segment ${mesh.segmentIndex + 1} is ${(mesh.maxY - mesh.minY).toFixed(2)} mm, longer than printer ${printer}`);
      bad = true;
    }
  }
  let minTe = Infinity;
  for (const y of [0, 75, 150, 225, 300, 375, 450]) {
    const chord = rawStation(c, y).chord;
    for (let i = 0; i <= 12; i++) {
      const u = 0.9 + 0.1 * i / 12;
      minTe = Math.min(minTe, thickenedSurfaces(u, chord, c.teMinThickness).thick);
    }
  }
  for (const mesh of meshes) {
    const ys = new Set();
    for (let i = 1; i < mesh.positions.length; i += 3) ys.add(mesh.positions[i].toFixed(2));
    for (const yText of [...ys].filter((_, i) => i % 12 === 0)) {
      const y = Number(yText);
      if (y < plans[mesh.segmentIndex].start - 0.01 || y > plans[mesh.segmentIndex].end + 0.01) continue;
      const chord = rawStation(c, y).chord;
      const zs = [];
      for (let i = 0; i < mesh.positions.length; i += 3) {
        if (Math.abs(mesh.positions[i + 1] - y) > 1e-3) continue;
        const loc = unrotateBlade(c, mesh.positions[i + 1], mesh.positions[i], mesh.positions[i + 2] + mesh.zShift);
        if (loc.xLocal >= chord - 0.35) zs.push(loc.zLocal);
      }
      if (zs.length >= 2) minTe = Math.min(minTe, Math.max(...zs) - Math.min(...zs));
    }
  }
  console.log(`blade printer=${printer} min TE`, minTe.toFixed(4));
  if (!(minTe >= c.teMinThickness - 1e-6)) bad = true;
  if (expected === 2 && meshes[0].joint === 'dovetail') {
    const fit = bladePlans(c)[0].fit;
    for (const t of [0.2, 0.5, 0.8]) {
      const y = plans[0].end + t * fit.depth;
      const expectT = widthAt(fit.profile, t, 'tongue') * fit.scale;
      const widthAtY = (mesh) => {
        const top = [];
        for (let i = 0; i < mesh.positions.length; i += 3) {
          if (Math.abs(mesh.positions[i + 1] - y) > 1e-3) continue;
          const loc = unrotateBlade(c, mesh.positions[i + 1], mesh.positions[i], mesh.positions[i + 2] + mesh.zShift);
          if (Math.abs(loc.zLocal - (fit.zMid + fit.halfH)) < 0.02) top.push(loc.xLocal);
        }
        return Math.max(...top) - Math.min(...top);
      };
      const delta = widthAtY(meshes[1]) - widthAtY(meshes[0]);
      console.log(JSON.stringify({ printer, t, tongue: +expectT.toFixed(4), delta: +delta.toFixed(4), expectDelta: +(2 * fit.clearance).toFixed(4) }));
      if (Math.abs(delta - 2 * fit.clearance) > 0.01) bad = true;
    }
  }
  if (expected === 1) {
    if (meshes[0].joint !== 'none' || meshes[0].maxY > 450.05 || meshes[0].minY < -0.05) {
      console.error('FAIL: printer=500 blade should be one piece without a joint');
      bad = true;
    }
  }
  return bad;
}

function measureWallWidth(config, mesh, y, role) {
  const pos = mesh.positions;
  const band = 0.12;
  const raw = [];
  for (let i = 0; i < pos.length; i += 3) {
    const py = pos[i + 1];
    if (Math.abs(py - y) > band) continue;
    raw.push({ x: pos[i], y: py, z: pos[i + 2] });
  }
  if (!raw.length) return { width: NaN, n: 0 };
  // Back-plane vertices share the surface's world x but not its local x.
  // Keep the mold-face vertices, which sit at least a couple of millimetres off the back.
  const minZ = Math.min(...raw.map(p => p.z));
  const face = raw.filter(p => p.z > minZ + 2);
  const locals = face.map(p => {
    const neg = { ...config, stations: config.stations.map(s => ({ ...s, twist: -s.twist })) };
    return worldToLocal(neg, p.y, -p.x, p.z).xLocal;
  });
  if (!locals.length) return { width: NaN, n: 0 };
  const chord = station(config, y).chord;
  const center = chord / 2;
  if (role === 'tongue') {
    const near = locals.filter(x => Math.abs(x - center) < chord * 0.49);
    return { width: Math.max(...near) - Math.min(...near), n: near.length };
  }
  const xs = [...new Set(locals.map(x => Math.round(x * 500) / 500))].sort((a, b) => a - b);
  let best = null;
  for (let i = 0; i < xs.length - 1; i++) {
    if (xs[i] <= center && xs[i + 1] >= center) {
      const gap = xs[i + 1] - xs[i];
      if (!best || gap > best.gap) best = { gap, xL: xs[i], xR: xs[i + 1] };
    }
  }
  return { width: best ? best.gap : NaN, n: locals.length };
}
