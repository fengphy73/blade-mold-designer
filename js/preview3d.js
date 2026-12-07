import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { buildMold } from './mesh.js';

const COLORS = {
  lower: [0x3f7d64, 0x6aa88a],
  upper: [0xc4965a, 0xddc092]
};

let renderer, scene, camera, controls, wrap;
let builtFor = null;
const visible = new Map();
const clipPlane = new THREE.Plane(new THREE.Vector3(-1, 0, 0), 0);

function key(i, kind) { return `${i}:${kind}`; }

export function initPreview3d() {
  wrap = document.getElementById('preview3dCanvas');
  renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  wrap.appendChild(renderer.domElement);
  scene = new THREE.Scene();
  camera = new THREE.PerspectiveCamera(40, 1, 0.5, 5000);
  camera.position.set(280, -420, 220);
  controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;
  controls.target.set(200, 220, 0);
  scene.add(new THREE.AmbientLight(0xffffff, 0.72));
  const keyLight = new THREE.DirectionalLight(0xffffff, 1.15);
  keyLight.position.set(180, -260, 320);
  scene.add(keyLight);
  const fill = new THREE.DirectionalLight(0xd5e4da, 0.45);
  fill.position.set(-200, 80, -40);
  scene.add(fill);
  const grid = new THREE.GridHelper(900, 18, 0xc5cdc4, 0xe3e7df);
  grid.rotation.x = Math.PI / 2;
  grid.position.z = -80;
  scene.add(grid);
  const ro = new ResizeObserver(() => resize());
  ro.observe(wrap);
  resize();
  const tick = () => {
    controls.update();
    renderer.render(scene, camera);
    requestAnimationFrame(tick);
  };
  tick();
}

function resize() {
  if (!wrap || !renderer) return;
  const w = wrap.clientWidth || 640;
  const h = wrap.clientHeight || 420;
  renderer.setSize(w, h, false);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
}

function geometryFromMesh(mesh) {
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(mesh.positions, 3));
  geo.setIndex(new THREE.BufferAttribute(mesh.indices, 1));
  geo.computeVertexNormals();
  return geo;
}

export function updatePreview3d(c, meshes, mode = 'printed', extras = null, options = null) {
  const opts = options || {};
  const clip = Boolean(opts.clip);
  const box = document.getElementById('preview3dToggles');
  const note = document.getElementById('preview3dNote');
  const bladeMode = mode === 'blade';
  const rodMode = mode === 'rod' || mode === 'hub-print' || mode === 'hub-assembly';
  const segs = c.printableSegments;
  const extraKey = extras?.map(e => e.name).join(',') || '';
  const toggleKey = `${mode}:${clip ? 'cut' : 'whole'}:${segs.length}:${extraKey}`;
  if (box.dataset.key !== toggleKey) {
    box.dataset.key = toggleKey;
    box.innerHTML = '';
    visible.clear();
    const addToggle = (id, text, on = true) => {
      visible.set(id, on);
      const label = document.createElement('label');
      label.className = 'toggle-chip';
      const input = document.createElement('input');
      input.type = 'checkbox';
      input.checked = on;
      input.addEventListener('change', () => {
        visible.set(id, input.checked);
        const obj = scene.getObjectByName(id);
        if (obj) obj.visible = input.checked;
      });
      label.append(input, document.createTextNode(text));
      box.append(label);
    };
    if (rodMode) {
      for (const extra of extras || []) addToggle(extra.name, extra.label, extra.visible !== false);
    } else if (bladeMode) segs.forEach((_, i) => addToggle(`blade:${i}`, `第 ${i + 1} 段葉片`));
    else segs.forEach((_, i) => {
      addToggle(key(i, 'lower'), `第 ${i + 1} 段 下模凹面`);
      addToggle(key(i, 'upper'), `第 ${i + 1} 段 上模凸面`);
    });
  }
  // Drop previous molds but keep lights and grid.
  for (const child of [...scene.children]) {
    if (child.name && child.name.includes(':')) scene.remove(child);
  }
  const warnings = [];
  let min = new THREE.Vector3(Infinity, Infinity, Infinity);
  let max = new THREE.Vector3(-Infinity, -Infinity, -Infinity);
  const place = (mesh, name, color, zLift, opacity = 1) => {
    warnings.push(...(mesh.warnings || []));
    const geo = geometryFromMesh(mesh);
    const mat = new THREE.MeshStandardMaterial({
      color, roughness: 0.62, metalness: 0.04, side: THREE.DoubleSide,
      transparent: opacity < 1, opacity,
      clippingPlanes: clip ? [clipPlane] : null
    });
    const obj = new THREE.Mesh(geo, mat);
    obj.name = name;
    obj.position.z = zLift;
    obj.visible = visible.get(name) !== false;
    scene.add(obj);
    const skipFrame = clip && name.includes('rod');
    if (!skipFrame) {
      geo.computeBoundingBox();
      const b = geo.boundingBox.clone();
      b.min.add(obj.position);
      b.max.add(obj.position);
      min.min(b.min);
      max.max(b.max);
    }
  };
  if (rodMode) {
    for (const extra of extras || []) place(extra.mesh, extra.name, extra.color, 0, extra.opacity ?? 1);
  } else if (bladeMode) {
    meshes.forEach((mesh, i) => place(mesh, `blade:${i}`, i % 2 ? 0xc4965a : 0x3f7d64, 0));
  } else {
    segs.forEach((seg, i) => {
      for (const kind of ['lower', 'upper']) {
        const mesh = meshes.find(m => m.segmentIndex === i && m.kind === kind) || buildMold(c, i, kind);
        place(mesh, key(i, kind), COLORS[kind][i % 2], kind === 'upper' ? 28 : 0);
      }
    });
  }
  const center = min.clone().add(max).multiplyScalar(0.5);
  controls.target.copy(center);
  const size = Math.max(80, max.clone().sub(min).length());
  camera.near = Math.max(0.5, size / 400);
  camera.far = size * 12;
  camera.updateProjectionMatrix();
  if (renderer) renderer.localClippingEnabled = clip;
  const frameKey = toggleKey;
  if (!builtFor || builtFor !== frameKey) {
    const dist = size * (clip ? 1.35 : 1.45);
    if (clip) camera.up.set(0, 0, 1);
    else camera.up.set(0, 1, 0);
    const eye = clip
      ? new THREE.Vector3(dist * 0.92, dist * 0.22, dist * 0.04)
      : new THREE.Vector3(dist * 0.62, -dist * 0.78, dist * 0.38);
    camera.position.copy(center).add(eye);
    controls.update();
    builtFor = frameKey;
  }
  const unique = [...new Set(warnings)];
  if (note) {
    note.hidden = unique.length === 0;
    note.textContent = unique.join(' ');
  }
  const info = document.getElementById('preview3dInfo');
  if (info) {
    if (opts.info) {
      info.textContent = opts.info;
    } else if (rodMode) {
      info.textContent = '現在畫的是一體連接棒和葉片根部（凹面貼在棒上），方向跟下載的 STL 一樣：棒後面貼著床、曲面朝上。葉片只畫到貼合段附近，方便看有沒有貼齊。';
    } else if (bladeMode) {
      const bits = meshes.map((mesh, i) => `第 ${i + 1} 段高 ${mesh.height.toFixed(1)} mm`);
      info.textContent = `實體預覽與 blade-full STL 同一網格。${bits.join('，')}。葉片平放：長度沿 Y、前緣在 x 較小側、最低點貼齊 z=0，根部弦線與列印床平行。`;
    } else {
      const heights = segs.map((seg, i) => {
        const upper = scene.getObjectByName(key(i, 'upper'));
        upper.geometry.computeBoundingBox();
        const box3 = upper.geometry.boundingBox;
        return `第 ${i + 1} 段上模高 ${(box3.max.z - box3.min.z).toFixed(1)} mm`;
      });
      info.textContent = `實體預覽與 STL 同一網格。${heights.join('，')}。上模在畫面中上移 28 mm，方便看清模面；下載檔不含這段位移。`;
    }
  }
}
