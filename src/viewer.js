// Visualizador de IFC (modelo nativo do Revit): geometria real, cores originais dos materiais e identificação das conexões.
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import * as WebIFC from 'web-ifc';

function countText(u8, needle) {
  const n = new TextEncoder().encode(needle); let c = 0;
  for (let i = 0, L = u8.length - n.length; i < L; i++) { if (u8[i] !== n[0]) continue; let k = 1; while (k < n.length && u8[i + k] === n[k]) k++; if (k === n.length) { c++; i += n.length; } }
  return c;
}
function resetApi() { try { api && api.Dispose(); } catch (e) {} api = null; ready = null; }
const EDGE_MAX_TRIS = 400000, HEAVY_TOTAL = 2500000, HEAVY_CAT = 1000000;
let api = null, ready = null;
async function getApi() {
  if (api) return api;
  if (!ready) ready = (async () => {
    const b64 = document.getElementById('ifcWasm').textContent.trim();
    const bin = atob(b64), u8 = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
    const url = URL.createObjectURL(new Blob([u8], { type: 'application/wasm' }));
    const a = new WebIFC.IfcAPI();
    await a.Init((p) => (String(p).endsWith('.wasm') ? url : p), true);
    api = a; return a;
  })();
  return ready;
}
const vec = (v) => { const o = []; for (let i = 0; i < v.size(); i++) o.push(v.get(i)); return o; };
const val = (x) => (x && x.value !== undefined ? x.value : x == null ? '' : x);
const stripAcc = (s) => String(s).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

const CATS = {
  IfcFlowSegment: 'Tubulações', IfcPipeSegment: 'Tubulações', IfcFlowFitting: 'Conexões', IfcPipeFitting: 'Conexões',
  IfcFlowTerminal: 'Peças e louças', IfcSanitaryTerminal: 'Peças e louças', IfcWasteTerminal: 'Ralos e caixas', IfcFlowController: 'Registros e válvulas', IfcValve: 'Registros e válvulas',
  IfcFlowStorageDevice: 'Reservatórios', IfcTank: 'Reservatórios', IfcFlowMovingDevice: 'Bombas', IfcPump: 'Bombas',
  IfcCableCarrierSegment: 'Eletrodutos e eletrocalhas', IfcCableCarrierFitting: 'Conexões de eletroduto', IfcCableSegment: 'Cabos', IfcCableFitting: 'Conexões de cabo',
  IfcOutlet: 'Tomadas', IfcSwitchingDevice: 'Interruptores', IfcLightFixture: 'Luminárias', IfcElectricDistributionBoard: 'Quadros elétricos', IfcJunctionBox: 'Caixas de passagem',
  IfcBeam: 'Vigas', IfcColumn: 'Pilares', IfcSlab: 'Lajes', IfcFooting: 'Fundações', IfcPile: 'Estacas', IfcMember: 'Barras e travessas', IfcReinforcingBar: 'Armaduras', IfcReinforcingMesh: 'Telas', IfcWall: 'Paredes', IfcWallStandardCase: 'Paredes',
  IfcStair: 'Escadas', IfcRamp: 'Rampas', IfcRoof: 'Coberturas', IfcPlate: 'Chapas', IfcBuildingElementProxy: 'Outros elementos', IfcDistributionElement: 'Outros elementos',
};
const SKIP = new Set(['IfcOpeningElement', 'IfcSpace', 'IfcDistributionPort', 'IfcAnnotation', 'IfcGrid']);

const SYS = [[/^(an_)?(esg|esgoto)\b|^(an_)?esg_/, 'Esgoto'], [/^(an_)?(af|agua fria)\b|^(an_)?af_/, 'Água fria'], [/^(an_)?(aq|agua quente)\b|^(an_)?aq_/, 'Água quente'], [/pluvial|^(an_)?ap_/, 'Águas pluviais'], [/ventila/, 'Ventilação'], [/incendio|hidrante|^(an_)?inc_/, 'Incêndio'], [/^(an_)?gas\b|^(an_)?gas_/, 'Gás']];
function classify(raw, predef) {
  const n = stripAcc(raw).replace(/\s+/g, ' ');
  let sys = ''; for (const [re, nm] of SYS) if (re.test(n)) { sys = nm; break; }
  const ang = (n.match(/(?:joelho|curva)\s*([0-9]{2})(?:[_ /-]+([0-9]{2}))?/) || []).slice(1).filter(Boolean).map((a) => a + '°').join('/');
  const bucha = /bucha de latao/.test(n) ? ' com bucha de latão' : '';
  let kind = '';
  if (/cruzeta/.test(n)) kind = 'Cruzeta';
  else if (/te[_ ]reducao/.test(n)) kind = 'Tê de redução';
  else if (/te[_ ]juncao|juncao/.test(n)) kind = 'Tê com junção';
  else if (/(^|[_ :])te([_ ]|$)/.test(n)) kind = 'Tê' + bucha;
  else if (/joelho/.test(n)) kind = 'Joelho' + (ang ? ' ' + ang : '') + bucha;
  else if (/curva/.test(n)) kind = 'Curva' + (ang ? ' ' + ang : '');
  else if (/luva/.test(n)) kind = 'Luva' + bucha;
  else if (/reducao excentrica/.test(n)) kind = 'Redução excêntrica';
  else if (/bucha de reducao/.test(n)) kind = 'Bucha de redução';
  else if (/reducao/.test(n)) kind = 'Redução';
  else if (/terminal de ventila/.test(n)) kind = 'Terminal de ventilação';
  else if (/(^|[_ :])cap($|[_ :])|tampao/.test(n)) kind = 'Cap / tampão';
  else if (/adaptador/.test(n)) kind = 'Adaptador';
  else if (/anel de veda/.test(n)) kind = 'Anel de vedação';
  else if (/uniao/.test(n)) kind = 'União';
  else if (/sifonada/.test(n)) kind = 'Caixa sifonada';
  else if (/sifao/.test(n)) kind = 'Sifão';
  else if (/registro/.test(n)) kind = 'Registro';
  else if (predef) kind = { BEND: 'Curva / joelho', JUNCTION: 'Tê / junção', TRANSITION: 'Redução', CONNECTOR: 'Luva', ENTRY: 'Entrada', EXIT: 'Saída', OBSTRUCTION: 'Obstrução' }[predef] || '';
  if (!kind) kind = String(raw).split(':')[0].replace(/^(AN_)?(ESG_|AF_|AQ_)/i, '').replace(/_/g, ' ').trim() || 'Conexão';
  return { sys, kind };
}
const hex = (c) => '#' + new THREE.Color(c).getHexString();

export const lightMode = { on: false };
export function createViewer(box, ui) {
  const renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  box.appendChild(renderer.domElement);
  renderer.domElement.addEventListener('webglcontextlost', (e) => { e.preventDefault(); ui.error && ui.error('A tela 3D foi interrompida por falta de memória da placa de vídeo. Ative o Modo leve e abra de novo.'); });
  const scene = new THREE.Scene(); scene.background = new THREE.Color(0xc9d0da);
  scene.add(new THREE.HemisphereLight(0xffffff, 0xb8bcc4, 1.5));
  const sun = new THREE.DirectionalLight(0xffffff, 1.1); sun.position.set(4, 8, 6); scene.add(sun);
  const back = new THREE.DirectionalLight(0xffffff, 0.6); back.position.set(-5, -3, -4); scene.add(back);
  const cam = new THREE.PerspectiveCamera(50, 1, 0.01, 1000);
  cam.position.set(3, 3, 5);
  const ctl = new OrbitControls(cam, renderer.domElement); ctl.enableDamping = false; ctl.zoomToCursor = true;
  const root = new THREE.Group(); scene.add(root);
  const hiGroup = new THREE.Group(); scene.add(hiGroup);
  const hiMat = new THREE.MeshBasicMaterial({ color: 0xff7a00, transparent: true, opacity: 0.3, depthTest: true, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2, side: THREE.DoubleSide });

  const V = { light: false, undo: [], models: [], els: [], catOff: new Set(), sel: [], radius: 5 };
  let need = true; const req = () => { need = true; };
  ctl.addEventListener('change', req);
  const ro = new ResizeObserver(() => { const w = box.clientWidth, h = box.clientHeight; if (!w || !h) return; renderer.setSize(w, h); cam.aspect = w / h; cam.updateProjectionMatrix(); req(); });
  ro.observe(box);
  renderer.setAnimationLoop(() => { if (need && box.offsetParent !== null) { need = false; renderer.render(scene, cam); } });

  const edgeMat = new THREE.LineBasicMaterial({ color: 0x2b3038, transparent: true, opacity: 0.55 });
  const edgeCache = new Map(); let edgesOn = true;
  const matCache = new Map();
  const material = (c) => {
    const k = [c.x, c.y, c.z, c.w].map((v) => v.toFixed(3)).join();
    let m = matCache.get(k); if (m) return m;
    const col = new THREE.Color().setRGB(c.x, c.y, c.z, THREE.SRGBColorSpace);
    m = new THREE.MeshStandardMaterial({ color: col, roughness: 0.55, metalness: 0.05, side: THREE.DoubleSide, transparent: c.w < 1, opacity: c.w < 0.05 ? 0.25 : c.w, depthWrite: c.w >= 1 });
    m.userData.hex = hex(col); matCache.set(k, m); return m;
  };

  function applyVisibility() {
    for (const el of V.els) {
      const on = el.model.visible && !V.catOff.has(el.cat) && !el.hidden;
      for (const m of el.meshes) m.visible = on;
    }
    req(); ui.changed();
  }
  function fit(kind) {
    const b = new THREE.Box3();
    root.traverse((o) => { if (o.isMesh && o.visible) b.expandByObject(o); });
    if (b.isEmpty()) return;
    const c = b.getCenter(new THREE.Vector3()), r = Math.max(b.getSize(new THREE.Vector3()).length() / 2, 0.3);
    V.radius = r; cam.near = r / 500; cam.far = r * 50; cam.updateProjectionMatrix();
    const d = r / Math.sin((cam.fov * Math.PI) / 360) * 0.9;
    const dir = kind === 'top' ? new THREE.Vector3(0, 1, 0.001) : kind === 'front' ? new THREE.Vector3(0, 0.05, 1) : new THREE.Vector3(0.7, 0.6, 0.9);
    cam.position.copy(c).addScaledVector(dir.normalize(), d); ctl.target.copy(c); ctl.update(); req();
  }
  function snap() { V.undo.push({ hidden: new Set(V.els.filter((e) => e.hidden)), catOff: new Set(V.catOff) }); if (V.undo.length > 50) V.undo.shift(); }
  function clearSel() { while (hiGroup.children.length) hiGroup.remove(hiGroup.children[0]); }
  function zoomTo(els) {
    const b = new THREE.Box3(); for (const e of els) for (const m of e.meshes) if (m.visible) b.expandByObject(m);
    if (b.isEmpty()) return;
    const c = b.getCenter(new THREE.Vector3()), r = Math.max(b.getSize(new THREE.Vector3()).length() / 2, 0.12);
    // enquadra a peça (esfera envolvente) ocupando a tela; aproxima os planos de corte para não cortar a peça de perto
    const d = (r / Math.sin((Math.min(cam.fov, cam.fov * cam.aspect) * Math.PI) / 360)) * 1.08, dir = cam.position.clone().sub(ctl.target).normalize();
    cam.near = Math.max(r / 200, 0.001); cam.far = Math.max(V.radius * 50, d * 20); cam.updateProjectionMatrix();
    ctl.minDistance = r * 0.3;
    cam.position.copy(c).addScaledVector(dir, d); ctl.target.copy(c); ctl.update(); req();
  }
  function select(els) {
    clearSel(); V.sel = els;
    for (const el of els) for (const m of el.meshes) { if (!m.visible) continue; const h = new THREE.Mesh(m.geometry, hiMat); h.matrixAutoUpdate = false; h.matrix.copy(m.matrix); h.matrixWorld.copy(m.matrixWorld); hiGroup.add(h); }
    req(); ui.changed();
    if (els.length === 1) loadProps(els[0]);
  }
  async function loadProps(el) {
    try {
      const a = await getApi(); const ps = await a.properties.getPropertySets(el.model.mid, el.id, true);
      el.props = (ps || []).slice(0, 6).map((p) => ({ name: String(val(p.Name)), items: (p.HasProperties || p.Quantities || []).slice(0, 14).map((q) => [String(val(q.Name)), String(val(q.NominalValue) ?? val(q.LengthValue) ?? val(q.AreaValue) ?? val(q.VolumeValue) ?? '')]) }));
    } catch (e) { el.props = []; }
    if (V.sel.length === 1 && V.sel[0] === el) ui.changed();
  }

  // seleção por clique
  const ray = new THREE.Raycaster(); let down = null, lastTap = 0, lastXY = { x: 0, y: 0 };
  renderer.domElement.addEventListener('pointerdown', (e) => { down = { x: e.clientX, y: e.clientY }; });
  renderer.domElement.addEventListener('pointerup', (e) => {
    if (!down || Math.hypot(e.clientX - down.x, e.clientY - down.y) > 5) return; down = null;
    const r = renderer.domElement.getBoundingClientRect();
    ray.setFromCamera(new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1), cam);
    const hit = ray.intersectObjects(root.children.filter((o) => o.visible), false)[0];
    const now = Date.now(), dbl = now - lastTap < 350 && Math.hypot(e.clientX - lastXY.x, e.clientY - lastXY.y) < 30; lastTap = now; lastXY = { x: e.clientX, y: e.clientY };
    select(hit ? [hit.object.userData.el] : []);
    if (dbl) { if (hit) zoomTo([hit.object.userData.el]); else fit('iso'); }
  });

  function mergeParts(model) {
    for (const el of V.els) {
      if (el.model !== model || el.meshes.length <= 4) continue;
      const groups = new Map();
      for (const m of el.meshes) { const g = groups.get(m.material) || []; g.push(m); groups.set(m.material, g); }
      const out = [];
      for (const [mat, ms] of groups) {
        let nv = 0, ni = 0; for (const m of ms) { nv += m.geometry.attributes.position.count; ni += m.geometry.index.count; }
        const pos = new Float32Array(nv * 3), nor = new Float32Array(nv * 3), idx = new Uint32Array(ni); let vo = 0, io = 0;
        const v = new THREE.Vector3(), nm = new THREE.Matrix3();
        for (const m of ms) {
          const g = m.geometry, P = g.attributes.position, N = g.attributes.normal, I = g.index.array; nm.getNormalMatrix(m.matrix);
          for (let i = 0; i < P.count; i++) { v.fromBufferAttribute(P, i).applyMatrix4(m.matrix); { const o = (vo + i) * 3; pos[o] = v.x; pos[o + 1] = v.y; pos[o + 2] = v.z; } v.fromBufferAttribute(N, i).applyMatrix3(nm).normalize(); { const o = (vo + i) * 3; nor[o] = v.x; nor[o + 1] = v.y; nor[o + 2] = v.z; } }
          for (let i = 0; i < I.length; i++) idx[io + i] = I[i] + vo;
          vo += P.count; io += I.length; root.remove(m);
        }
        const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.BufferAttribute(pos, 3)); geo.setAttribute('normal', new THREE.BufferAttribute(nor, 3)); geo.setIndex(new THREE.BufferAttribute(idx, 1));
        const mm = new THREE.Mesh(geo, mat); mm.matrixAutoUpdate = false; mm.userData.el = el; root.add(mm); out.push(mm);
      }
      el.meshes = out;
    }
  }
  async function load(file, progress) {
    const a = await getApi();
    progress('Lendo ' + file.name + '...');
    const buf = new Uint8Array(await file.arrayBuffer());
    V.light = lightMode.on;
    progress('Interpretando o modelo...');
    await new Promise((r) => setTimeout(r, 30));
    const nCirc = countText(buf, 'IFCCIRCLEPROFILEDEF(');
    const segs = V.light ? 8 : nCirc > 20000 ? 8 : nCirc > 8000 ? 12 : nCirc > 2000 ? 24 : 48;
    progress(`Interpretando o modelo... (${(buf.length / 1048576).toFixed(0)} MB${segs < 48 ? ', curvas simplificadas' : ''})`);
    await new Promise((r) => setTimeout(r, 30));
    let mid;
    try { mid = a.OpenModel(buf, { COORDINATE_TO_ORIGIN: true, CIRCLE_SEGMENTS: segs }); }
    catch (e) { resetApi(); throw new Error('o celular não tem memória para este arquivo (' + (e && e.message || e) + ')'); }
    const model = { mid, name: file.name, visible: true, count: 0, tris: 0 }; V.models.push(model);
    // tipos (família) de cada elemento
    const typeOf = new Map();
    try {
      for (const rid of vec(a.GetLineIDsWithType(mid, WebIFC.IFCRELDEFINESBYTYPE))) {
        const r = a.GetLine(mid, rid), t = a.GetLine(mid, val(r.RelatingType));
        for (const o of r.RelatedObjects || []) typeOf.set(val(o), { name: String(val(t.Name)), predef: String(val(t.PredefinedType) || '').replace(/\./g, '') });
      }
    } catch (e) { console.warn('tipos', e); }
    const geoCache = new Map();
    try {
    a.StreamAllMeshes(mid, (mesh) => {
      let line; try { line = a.GetLine(mid, mesh.expressID); } catch (e) { return; }
      const cls = a.GetNameFromTypeCode(line.type); if (SKIP.has(cls)) return;
      const rawName = String(val(line.Name) || ''), ty = typeOf.get(mesh.expressID) || {};
      const cat = CATS[cls] || cls.replace(/^Ifc/, '');
      const el = { model, id: mesh.expressID, cls, cat, name: rawName, typeName: ty.name || '', meshes: [], hidden: false, hex: '#888', props: null };
      if (cat === 'Conexões' || cat === 'Conexões de eletroduto' || cat === 'Conexões de cabo') Object.assign(el, classify(ty.name || rawName, ty.predef));
      else if (cat === 'Tubulações') Object.assign(el, { sys: classify(rawName, '').sys });
      else if (cat === 'Registros e válvulas' || cat === 'Peças e louças' || cat === 'Ralos e caixas') Object.assign(el, { sys: classify(rawName, '').sys });
      const n = mesh.geometries.size();
      for (let i = 0; i < n; i++) {
        const pg = mesh.geometries.get(i), gid = pg.geometryExpressID;
        let geo = geoCache.get(gid);
        if (!geo) {
          const g = a.GetGeometry(mid, gid);
          const vtx = a.GetVertexArray(g.GetVertexData(), g.GetVertexDataSize()), idx = a.GetIndexArray(g.GetIndexData(), g.GetIndexDataSize());
          geo = new THREE.BufferGeometry();
          const buf6 = new THREE.InterleavedBuffer(new Float32Array(vtx), 6);
          geo.setAttribute('position', new THREE.InterleavedBufferAttribute(buf6, 3, 0)); geo.setAttribute('normal', new THREE.InterleavedBufferAttribute(buf6, 3, 3));
          geo.setIndex(new THREE.BufferAttribute(new Uint32Array(idx), 1));
          model.tris += idx.length / 3; g.delete(); geoCache.set(gid, geo);
        }
        const mat = material(pg.color), m = new THREE.Mesh(geo, mat);
        m.matrixAutoUpdate = false; m.matrix.fromArray(pg.flatTransformation); m.matrixWorld.copy(m.matrix);
        m.userData.el = el; root.add(m); el.meshes.push(m); el.hex = mat.userData.hex;
      }
      if (el.meshes.length) { V.els.push(el); model.count++; }
    });
    } catch (e) { resetApi(); V.models.splice(V.models.indexOf(model), 1); throw new Error('falha ao montar a geometria (' + (e && e.message || e) + ')'); }
    try { a.ResetCache(mid); } catch (e) {}
    // junta as partes de cada peça por material: menos chamadas de desenho (armaduras e estribos viravam milhares de malhas)
    mergeParts(model);
    for (const m of root.children) m.updateMatrixWorld(true);
    // contornos só se o modelo for leve o bastante (senão pesa no celular)
    // modelo muito pesado: oculta as categorias gigantes (estrutura, lajes) para o celular ficar fluido; dá para marcar de volta
    model.hidden = [];
    if (model.tris > (V.light ? 300000 : HEAVY_TOTAL)) {
      const byCat = new Map();
      for (const e of V.els) if (e.model === model) { let t = 0; for (const m of e.meshes) t += m.geometry.index.count / 3; byCat.set(e.cat, (byCat.get(e.cat) || 0) + t); }
      for (const [c, t] of [...byCat].sort((a, b) => b[1] - a[1])) { if (t > (V.light ? 150000 : HEAVY_CAT) && !V.catOff.has(c)) { V.catOff.add(c); model.hidden.push(c); } }
      applyVisibility();
    }
    let visTris = 0; for (const m of root.children) if (m.visible && m.userData.el.model === model) visTris += m.geometry.index.count / 3;
    model.edges = !V.light && visTris < EDGE_MAX_TRIS;
    renderer.setPixelRatio(V.light ? 1 : visTris > 1500000 ? 1.25 : Math.min(window.devicePixelRatio || 1, 2));
    if (model.edges) {
      progress('Desenhando contornos...'); await new Promise((r) => setTimeout(r, 30));
      for (const m of root.children) { if (m.userData.el.model !== model || !m.visible) continue; const geo = m.geometry; let eg = edgeCache.get(geo); if (!eg) { eg = new THREE.EdgesGeometry(geo, 28); edgeCache.set(geo, eg); } const ln = new THREE.LineSegments(eg, edgeMat); ln.raycast = () => {}; ln.visible = edgesOn; ln.userData.edge = true; m.add(ln); }
    }
    progress(`${file.name}: ${model.count} elementos, ${Math.round(model.tris / 1000)} mil triângulos.` + (model.hidden.length ? ` Modelo pesado: ocultei ${model.hidden.join(', ')} para ficar fluido. Marque nas categorias para mostrar.` : ''));
    fit('iso'); applyVisibility();
    return model;
  }
  function removeModel(model) {
    const els = V.els.filter((e) => e.model === model);
    for (const e of els) for (const m of e.meshes) { root.remove(m); }
    V.els = V.els.filter((e) => e.model !== model); V.models = V.models.filter((m) => m !== model);
    try { api.CloseModel(model.mid); } catch (e) {}
    select([]); applyVisibility();
  }
  return {
    state: V, load, removeModel, fit, select, applyVisibility,
    setCat(cat, on) { on ? V.catOff.delete(cat) : V.catOff.add(cat); applyVisibility(); },
    setModelVisible(model, on) { model.visible = on; applyVisibility(); },
    hideSelected() { if (!V.sel.length) return; snap(); V.sel.forEach((e) => (e.hidden = true)); select([]); applyVisibility(); },
    hideSame() { if (!V.sel.length) return; snap(); const k = (e) => e.cls + '|' + (e.typeName || e.kind || e.name); const ks = new Set(V.sel.map(k)); V.els.forEach((e) => { if (ks.has(k(e))) e.hidden = true; }); select([]); applyVisibility(); },
    hideCategory() { if (!V.sel.length) return; snap(); V.catOff.add(V.sel[0].cat); select([]); applyVisibility(); },
    isolateSelected() { if (!V.sel.length) return; snap(); const s = new Set(V.sel); V.els.forEach((e) => (e.hidden = !s.has(e))); applyVisibility(); },
    showAll() { snap(); V.els.forEach((e) => (e.hidden = false)); V.catOff.clear(); V.models.forEach((m) => (m.visible = true)); applyVisibility(); },
    undo() { const t = V.undo.pop(); if (!t) return; V.els.forEach((e) => (e.hidden = t.hidden.has(e))); V.catOff = t.catOff; applyVisibility(); },
    hiddenCount() { return V.els.filter((e) => e.hidden || V.catOff.has(e.cat)).length; },
    canUndo() { return V.undo.length > 0; },
    resize() { req(); },
    setEdges(on) { edgesOn = on; root.traverse((o) => { if (o.userData.edge) o.visible = on; }); req(); },
    zoomTo,
    selectKind(sys, kind) { const f = V.els.filter((e) => e.kind === kind && (e.sys || '') === (sys || '') && e.meshes[0].visible); select(f); zoomTo(f); },
    selectKindOld(sys, kind) { select(V.els.filter((e) => e.kind === kind && (e.sys || '') === (sys || '') && e.meshes[0].visible)); },
  };
}
