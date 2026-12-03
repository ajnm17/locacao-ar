import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import * as pdfjs from 'pdfjs-dist/build/pdf.mjs';
import { parseIfc } from './ifc.js';
import { createViewer, lightMode } from './viewer.js';

// ---------- pdf.js worker (embutido, funciona offline e em file://) ----------
try {
  const b64 = document.getElementById('pdfWorkerSrc').textContent.trim();
  const bin = atob(b64), u8 = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
  const url = URL.createObjectURL(new Blob([u8], { type: 'text/javascript' }));
  pdfjs.GlobalWorkerOptions.workerSrc = url;
} catch (e) { console.warn('worker pdf', e); }

const $ = (s) => document.querySelector(s);
const fmt = (v, d = 2) => (Number.isFinite(v) ? v.toFixed(d).replace('.', ',') : '–');
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// Tipos de ponto: altura padrão até o centro da caixa (m), a partir do piso acabado
const TYPES = [
  ['tb', 'Tomada baixa', 0.30, '#e0352b'],
  ['tm', 'Tomada média (bancada)', 1.10, '#c2185b'],
  ['ta', 'Tomada alta (ar-cond.)', 2.20, '#8e24aa'],
  ['in', 'Interruptor', 1.10, '#ef8f00'],
  ['qd', 'Quadro de distribuição', 1.50, '#5e35b1'],
  ['lp', 'Ponto de luz na parede', 2.10, '#b59a00'],
  ['dt', 'Dados / TV', 0.30, '#1e66d0'],
  ['af', 'Água fria', 0.60, '#0288d1'],
  ['aq', 'Água quente', 0.60, '#e64a19'],
  ['rg', 'Registro', 1.10, '#00897b'],
  ['ch', 'Chuveiro', 2.20, '#0097a7'],
  ['es', 'Esgoto', 0.50, '#795548'],
  ['ps', 'Peça sanitária', 0.50, '#009688'],
  ['ou', 'Outro', 1.00, '#546e7a'],
].map(([k, n, h, c]) => ({ k, n, h, c }));
const T = (k) => TYPES.find((t) => t.k === k) || TYPES[TYPES.length - 1];

// ---------- estado ----------
const KEY = 'locacao-ar-v1';
const IFC_UPM = 100; // unidades virtuais por metro na planta do IFC
const blank = () => ({ v: 1, upm: null, walls: [], pts: [], ceil: 2.8, floorOff: 0, active: null, nid: 1, page: 1, pdfName: '', src: 'pdf', ifc: null, rooms: [], roomId: null, disc: { ele: true, hid: true }, pdfCand: null, reg: null });
let S = blank();
try { const j = JSON.parse(localStorage.getItem(KEY)); if (j && j.v === 1) S = Object.assign(blank(), j); } catch (e) {}
const save = () => { try { localStorage.setItem(KEY, JSON.stringify(S)); } catch (e) { toast('Não deu para salvar automaticamente (projeto grande). Use Exportar projeto.'); } };

const wallById = (id) => S.walls.find((w) => w.id === id);
const activeWall = () => wallById(S.active);
const dist = (a, b) => Math.hypot(b.x - a.x, b.y - a.y);
const upmOf = (w) => ((w.src || 'pdf') === 'ifc' ? IFC_UPM : S.upm);
const curUpm = () => (S.src === 'ifc' ? IFC_UPM : S.upm);
const wallLen = (w) => { const u = upmOf(w); return u ? dist(w.a, w.b) / u : NaN; };
function proj(w, p) { // s = distância desde o canto A; d > 0 = lado de quem olha a parede
  const u = upmOf(w), L = dist(w.a, w.b) || 1, ux = (w.b.x - w.a.x) / L, uy = (w.b.y - w.a.y) / L;
  const dx = p.x - w.a.x, dy = p.y - w.a.y;
  return { s: (dx * ux + dy * uy) / u, d: (ux * dy - uy * dx) / u };
}
const hLocal = (p) => p.h - (Number(S.floorOff) || 0) / 100;
const discOn = (d) => !d || S.disc[d] !== false;
const wallPts = (w) => S.pts.filter((p) => p.wallId === w.id && discOn(p.disc)).map((p) => ({ ...p, ...proj(w, p), hl: hLocal(p) })).sort((a, b) => a.s - b.s);
const V = (x, y) => ({ x: (x - S.ifc.ox) * IFC_UPM, y: (S.ifc.oy - y) * IFC_UPM }); // mundo (m) -> planta virtual
// posição (planta virtual / PDF) de um ponto do IFC: no PDF usa o alinhamento feito pelo usuário
const P = (x, y) => {
  if (S.src === 'pdf' && S.reg) { const r = S.reg, ux = x - r.w[0], uy = -(y - r.w[1]), cs = Math.cos(r.th), sn = Math.sin(r.th); return { x: r.p.x + r.s * (cs * ux - sn * uy), y: r.p.y + r.s * (sn * ux + cs * uy) }; }
  return V(x, y);
};
const ifcUsable = () => !!(S.ifc && S.ifc.init && (S.src === 'ifc' || (S.src === 'pdf' && S.reg)));
const wallVisible = (w) => (w.src || 'pdf') === S.src && (S.src === 'ifc' || (w.page || 1) === S.page);

let toastT;
function toast(msg) { const t = $('#toast'); t.textContent = msg; t.hidden = false; clearTimeout(toastT); toastT = setTimeout(() => (t.hidden = true), 3500); }

// ---------- PDF ----------
let pdf = null, page = null, pw = 0, ph = 0, zoom = 1, rScale = 1, renderTask = null;
const pdfCv = $('#pdfCv'), ovCv = $('#ovCv'), planBox = $('#planBox');

$('#fPdf').addEventListener('change', async (e) => {
  const f = e.target.files[0]; if (!f) return;
  try {
    const buf = await f.arrayBuffer();
    pdf = await pdfjs.getDocument({ data: buf }).promise;
    if (S.pdfName && S.pdfName !== f.name && (S.walls.length || S.pts.length)) toast('Atenção: o projeto salvo era de outro PDF (' + S.pdfName + ').');
    S.pdfName = f.name; save();
    $('#pdfInfo').textContent = f.name;
    const sel = $('#pageSel'); sel.innerHTML = '';
    for (let i = 1; i <= pdf.numPages; i++) sel.add(new Option(String(i), String(i)));
    $('#pageGrp').hidden = pdf.numPages < 2;
    if (S.page > pdf.numPages) S.page = 1;
    sel.value = String(S.page);
    await loadPage(true);
  } catch (err) { console.error(err); toast('Não consegui abrir o PDF: ' + err.message); }
  e.target.value = '';
});
$('#pageSel').addEventListener('change', async (e) => { S.page = +e.target.value; save(); await loadPage(true); });

async function loadPage(fit) {
  S.src = 'pdf'; page = await pdf.getPage(S.page);
  const vp = page.getViewport({ scale: 1 }); pw = vp.width; ph = vp.height;
  if (fit) zoom = Math.max(0.1, (planBox.clientWidth - 40) / pw);
  $('#planEmpty').hidden = true;
  await render(); refresh();
}
const hasBase = () => (S.src === 'ifc' ? !!(S.ifc && S.ifc.init) : !!page);
const ifcSize = () => ({ w: (S.ifc.maxx - S.ifc.ox) * IFC_UPM, h: (S.ifc.oy - S.ifc.miny) * IFC_UPM });
const pipeColor = (it) => (it.kind === 'cable' || it.disc === 'ele' ? '#ef8f00' : /esgoto|sewer|waste|sanit/i.test(it.name) ? '#795548' : '#0288d1');
async function render() {
  if (S.src === 'ifc') return renderIfc();
  if (!page) return;
  const dpr = window.devicePixelRatio || 1;
  rScale = Math.min(zoom * dpr, 8000 / pw, 8000 / ph);
  const vp = page.getViewport({ scale: rScale });
  const cw = Math.round(pw * zoom) + 'px', chh = Math.round(ph * zoom) + 'px';
  if (renderTask) { try { renderTask.cancel(); } catch (e) {} }
  const off = document.createElement('canvas'); off.width = Math.ceil(vp.width); off.height = Math.ceil(vp.height);
  renderTask = page.render({ canvasContext: off.getContext('2d'), viewport: vp });
  $('#zLbl').textContent = Math.round(zoom * 100) + '%';
  ovCv.width = off.width; ovCv.height = off.height; ovCv.style.width = cw; ovCv.style.height = chh;
  draw();
  try { await renderTask.promise; } catch (e) { return; }
  pdfCv.width = off.width; pdfCv.height = off.height; pdfCv.style.width = cw; pdfCv.style.height = chh;
  pdfCv.getContext('2d').drawImage(off, 0, 0);
}
function drawIfcItems(c, px, toXY, labels) {
  c.lineCap = 'round';
  for (const it of S.ifc.items) {
    if (!discOn(it.disc) || !it.seg) continue;
    const a = toXY(it.seg[0], it.seg[1]), b = toXY(it.seg[3], it.seg[4]);
    c.strokeStyle = pipeColor(it); c.lineWidth = 3 * px; c.globalAlpha = 0.8; c.beginPath(); c.moveTo(a.x, a.y); c.lineTo(b.x, b.y); c.stroke(); c.globalAlpha = 1;
  }
  let li = 0;
  for (const it of S.ifc.items) {
    if (it.seg || !discOn(it.disc)) continue;
    const p = toXY(it.x, it.y); c.fillStyle = T(ptType(it)).c; c.strokeStyle = '#fff'; c.lineWidth = 1.5 * px;
    c.beginPath(); c.arc(p.x, p.y, 6 * px, 0, 7); c.fill(); c.stroke();
    if (labels && it.kind !== 'other') { c.font = `${11 * px}px system-ui`; c.fillStyle = '#16181d'; c.textAlign = 'left'; c.textBaseline = 'middle'; c.fillText(it.name.slice(0, 26), p.x + 9 * px, p.y + ((li++ % 3) - 1) * 13 * px); }
  }
}
function renderIfc() {
  if (!hasBase()) return;
  const sz = ifcSize(); pw = sz.w; ph = sz.h;
  const dpr = window.devicePixelRatio || 1;
  rScale = Math.min(zoom * dpr, 8000 / pw, 8000 / ph);
  const W = Math.ceil(pw * rScale), H = Math.ceil(ph * rScale), cw = Math.round(pw * zoom) + 'px', chh = Math.round(ph * zoom) + 'px';
  $('#zLbl').textContent = Math.round(zoom * 100) + '%';
  for (const cv of [pdfCv, ovCv]) { cv.width = W; cv.height = H; cv.style.width = cw; cv.style.height = chh; }
  const c = pdfCv.getContext('2d'); c.setTransform(1, 0, 0, 1, 0, 0); c.fillStyle = '#fff'; c.fillRect(0, 0, W, H);
  c.setTransform(rScale, 0, 0, rScale, 0, 0);
  const px = 1 / zoom;
  c.lineWidth = px;
  for (let x = 0; x <= pw; x += IFC_UPM) { c.strokeStyle = Math.round(x / IFC_UPM) % 5 ? '#eef0f3' : '#d9dde3'; c.beginPath(); c.moveTo(x, 0); c.lineTo(x, ph); c.stroke(); }
  for (let y = 0; y <= ph; y += IFC_UPM) { c.strokeStyle = Math.round(y / IFC_UPM) % 5 ? '#eef0f3' : '#d9dde3'; c.beginPath(); c.moveTo(0, y); c.lineTo(pw, y); c.stroke(); }
  c.lineCap = 'butt'; c.strokeStyle = '#9aa1ab';
  for (const w of S.ifc.walls) { const a = V(w.a[0], w.a[1]), b = V(w.b[0], w.b[1]); c.lineWidth = Math.max(w.t * IFC_UPM, 2 * px); c.beginPath(); c.moveTo(a.x, a.y); c.lineTo(b.x, b.y); c.stroke(); }
  drawIfcItems(c, px, V, true);
  draw();
}
function setZoom(z, cx, cy) {
  if (!hasBase()) return;
  const old = zoom; zoom = Math.min(12, Math.max(0.1, z));
  cx = cx ?? planBox.clientWidth / 2; cy = cy ?? planBox.clientHeight / 2;
  const px = (planBox.scrollLeft + cx - 16) / old, py = (planBox.scrollTop + cy - 16) / old;
  render().then(() => {});
  planBox.scrollLeft = px * zoom + 16 - cx; planBox.scrollTop = py * zoom + 16 - cy;
}
$('#zIn').onclick = () => setZoom(zoom * 1.25);
$('#zOut').onclick = () => setZoom(zoom / 1.25);
planBox.addEventListener('wheel', (e) => {
  if (!e.ctrlKey) return; e.preventDefault();
  const r = planBox.getBoundingClientRect();
  setZoom(zoom * (e.deltaY < 0 ? 1.15 : 1 / 1.15), e.clientX - r.left, e.clientY - r.top);
}, { passive: false });

// ---------- desenho sobre a planta ----------
let mode = null, hover = null;
function polyPath(c, poly) { c.beginPath(); poly.forEach((p, i) => (i ? c.lineTo(p.x, p.y) : c.moveTo(p.x, p.y))); c.closePath(); }
function draw() {
  const c = ovCv.getContext('2d');
  c.setTransform(1, 0, 0, 1, 0, 0); c.clearRect(0, 0, ovCv.width, ovCv.height);
  if (!hasBase()) return;
  c.setTransform(rScale, 0, 0, rScale, 0, 0);
  const px = 1 / zoom; // 1 pixel de tela em unidades da planta
  c.lineCap = 'round';
  // cômodos
  for (const r of S.rooms.filter((r) => r.src === S.src && (S.src === 'ifc' || (r.page || 1) === S.page))) {
    const act = r.id === S.roomId;
    polyPath(c, r.poly);
    c.fillStyle = act ? 'rgba(234,91,12,.13)' : 'rgba(29,95,209,.06)'; c.fill();
    c.strokeStyle = act ? '#ea5b0c' : 'rgba(29,95,209,.5)'; c.lineWidth = (act ? 3 : 1.5) * px; c.stroke();
    const m = r.poly.reduce((t, p) => ({ x: t.x + p.x / r.poly.length, y: t.y + p.y / r.poly.length }), { x: 0, y: 0 });
    label(c, r.name, { x: m.x, y: m.y + 8 * px }, act ? '#ea5b0c' : '#1d5fd1', px, true);
  }
  if (S.src === 'pdf' && S.reg && S.ifc && S.ifc.init) drawIfcItems(c, px, P, true);
  // paredes candidatas do cômodo ativo
  for (const k of candList) {
    const used = !!k.used, on = candChecked.has(k.key) && !used;
    if (used) continue;
    c.strokeStyle = on ? '#1fa463' : 'rgba(95,102,115,.6)'; c.lineWidth = (on ? 6 : 3) * px;
    if (!on) c.setLineDash([6 * px, 4 * px]);
    c.beginPath(); c.moveTo(k.w.a.x, k.w.a.y); c.lineTo(k.w.b.x, k.w.b.y); c.stroke(); c.setLineDash([]);
    label(c, fmt(k.len) + ' m' + (k.items.length ? ' · ' + k.items.length + ' pt' : ''), { x: (k.w.a.x + k.w.b.x) / 2, y: (k.w.a.y + k.w.b.y) / 2 }, on ? '#1fa463' : '#5f6673', px, false);
  }
  for (const w of S.walls.filter(wallVisible)) {
    const act = w.id === S.active;
    c.strokeStyle = act ? '#1d5fd1' : 'rgba(29,95,209,.45)'; c.lineWidth = (act ? 5 : 3) * px;
    c.beginPath(); c.moveTo(w.a.x, w.a.y); c.lineTo(w.b.x, w.b.y); c.stroke();
    label(c, 'A', w.a, '#1d5fd1', px); label(c, 'B', w.b, '#1d5fd1', px);
    if (act) { const m = { x: (w.a.x + w.b.x) / 2, y: (w.a.y + w.b.y) / 2 }; label(c, w.name, m, '#1d5fd1', px, true); }
  }
  for (const p of S.pts) {
    const w = wallById(p.wallId); if (!w || !wallVisible(w) || !discOn(p.disc)) continue;
    const act = w.id === S.active;
    if (act && upmOf(w)) { // linha até a parede
      const pr = proj(w, p), L = dist(w.a, w.b), t = (pr.s * upmOf(w)) / L;
      const q = { x: w.a.x + (w.b.x - w.a.x) * t, y: w.a.y + (w.b.y - w.a.y) * t };
      c.strokeStyle = 'rgba(0,0,0,.35)'; c.lineWidth = 1 * px; c.setLineDash([4 * px, 3 * px]);
      c.beginPath(); c.moveTo(p.x, p.y); c.lineTo(q.x, q.y); c.stroke(); c.setLineDash([]);
    }
    c.globalAlpha = act ? 1 : 0.45;
    c.fillStyle = T(p.type).c; c.strokeStyle = '#fff'; c.lineWidth = 2 * px;
    c.beginPath(); c.arc(p.x, p.y, 7 * px, 0, 7); c.fill(); c.stroke();
    c.fillStyle = '#fff'; c.font = `bold ${9 * px}px system-ui`; c.textAlign = 'center'; c.textBaseline = 'middle';
    c.fillText(String(p.id), p.x, p.y + 0.5 * px);
    c.globalAlpha = 1;
  }
  if (S.src === 'pdf' && S.scaleLine && (S.scaleLine.page || 1) === S.page) {
    const [a, b] = S.scaleLine.pts;
    c.strokeStyle = '#ea5b0c'; c.lineWidth = 2 * px; c.setLineDash([6 * px, 4 * px]);
    c.beginPath(); c.moveTo(a.x, a.y); c.lineTo(b.x, b.y); c.stroke(); c.setLineDash([]);
  }
  if (mode && mode.k === 'room' && mode.pts.length) {
    const pts = hover ? [...mode.pts, hover] : mode.pts;
    c.strokeStyle = '#ea5b0c'; c.lineWidth = 2 * px; c.beginPath(); pts.forEach((p, i) => (i ? c.lineTo(p.x, p.y) : c.moveTo(p.x, p.y))); c.stroke();
    c.fillStyle = '#ea5b0c'; mode.pts.forEach((p) => { c.beginPath(); c.arc(p.x, p.y, 4 * px, 0, 7); c.fill(); });
  }
  if (mode && (mode.k === 'scale' || mode.k === 'wall') && mode.pts.length) {
    const a = mode.pts[0], b = mode.pts[1] || (hover && snap(a, hover));
    c.fillStyle = '#ea5b0c'; c.beginPath(); c.arc(a.x, a.y, 4 * px, 0, 7); c.fill();
    if (b) {
      c.strokeStyle = '#ea5b0c'; c.lineWidth = 2 * px;
      c.beginPath(); c.moveTo(a.x, a.y); c.lineTo(b.x, b.y); c.stroke();
      if (curUpm() && mode.k === 'wall') label(c, fmt(dist(a, b) / curUpm()) + ' m', b, '#ea5b0c', px, true);
    }
  }
}
function label(c, txt, p, col, px, pill) {
  c.font = `bold ${12 * px}px system-ui`; c.textAlign = 'center'; c.textBaseline = 'middle';
  const w = c.measureText(txt).width + 8 * px, h = 16 * px, y = p.y - (pill ? 16 : 13) * px;
  c.fillStyle = col; c.fillRect(p.x - w / 2, y - h / 2, w, h);
  c.fillStyle = '#fff'; c.fillText(txt, p.x, y + 0.5 * px);
}
function snap(a, b) {
  if (mode?.k !== 'wall' || !$('#ortho').checked) return b;
  return Math.abs(b.x - a.x) > Math.abs(b.y - a.y) ? { x: b.x, y: a.y } : { x: a.x, y: b.y };
}

function setMode(m) {
  mode = m; hover = null;
  const msgs = {
    scale: () => (mode.pts.length ? 'Clique no 2º ponto da medida conhecida' : 'Clique no 1º ponto de uma medida conhecida'),
    scaleDist: () => 'Digite a distância real ao lado e clique em Aplicar',
    wall: () => (mode.pts.length ? 'Clique no canto B (direito) da parede' : 'Clique no canto A (esquerdo) da parede'),
    room: () => 'Clique nos cantos do cômodo, em volta. Quando terminar, clique em Concluir cômodo (' + mode.pts.length + ' cantos)',
    reg: () => 'Clique no PDF onde está: ' + mode.names[mode.pts.length] + ' (' + (mode.pts.length + 1) + ' de 2)',
    pt: () => 'Clique nos pontos da ' + (activeWall()?.name || 'parede') + ' (' + T($('#ptType').value).n + ')',
  };
  $('#modeBar').hidden = !m; if (m) $('#modeTxt').textContent = msgs[m.k]();
  $('#modeDone').hidden = !(m && m.k === 'room');
  planBox.classList.toggle('nav', !m);
  if (m) showView('plan');
  draw();
}
$('#modeCancel').onclick = () => { $('#scaleForm').hidden = true; setMode(null); };
$('#modeDone').onclick = () => finishRoom();
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && mode) { $('#scaleForm').hidden = true; setMode(null); } });

// clique / arrastar na planta
let drag = null;
const evPt = (e) => { const r = ovCv.getBoundingClientRect(); return { x: (e.clientX - r.left) / zoom, y: (e.clientY - r.top) / zoom }; };
ovCv.addEventListener('pointerdown', (e) => {
  if (e.pointerType === 'mouse' && e.button !== 0) return;
  drag = { x: e.clientX, y: e.clientY, sl: planBox.scrollLeft, st: planBox.scrollTop, moved: false, id: e.pointerId };
});
ovCv.addEventListener('pointermove', (e) => {
  if (drag && e.pointerType === 'mouse' && (e.buttons & 1)) {
    const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
    if (Math.hypot(dx, dy) > 4) drag.moved = true;
    if (drag.moved && !mode) { planBox.scrollLeft = drag.sl - dx; planBox.scrollTop = drag.st - dy; }
  } else if (drag && Math.hypot(e.clientX - drag.x, e.clientY - drag.y) > 8) drag.moved = true;
  if (mode && ((mode.k === 'room' && mode.pts.length) || ((mode.k === 'scale' || mode.k === 'wall') && mode.pts.length === 1))) { hover = evPt(e); draw(); }
});
ovCv.addEventListener('pointerup', (e) => { const d = drag; drag = null; if (!d || d.moved) return; onPlanClick(evPt(e)); });

function onPlanClick(p) {
  if (!mode) return;
  if (mode.k === 'scale') {
    mode.pts.push(p);
    if (mode.pts.length === 2) {
      S.scaleLine = { pts: mode.pts, page: S.page };
      setMode({ k: 'scaleDist', pts: mode.pts });
      $('#scaleForm').hidden = false; $('#scaleDist').focus();
    } else setMode(mode);
  } else if (mode.k === 'wall') {
    if (mode.pts.length === 1) p = snap(mode.pts[0], p);
    mode.pts.push(p);
    if (mode.pts.length === 2) {
      if (dist(mode.pts[0], mode.pts[1]) < 2) { mode.pts.pop(); return; }
      const w = { id: S.nid++, name: 'Parede ' + (S.walls.length + 1), a: mode.pts[0], b: mode.pts[1], page: S.page, src: S.src, room: S.roomId || null };
      S.walls.push(w); S.active = w.id; save(); setMode(null); refresh();
      toast(w.name + ' criada' + (curUpm() ? ' (' + fmt(wallLen(w)) + ' m)' : ''));
    } else setMode(mode);
  } else if (mode.k === 'room') { mode.pts.push(p); setMode(mode); }
  else if (mode.k === 'reg') { mode.pts.push(p); if (mode.pts.length === 2) finishReg(); else setMode(mode); }
  else if (mode.k === 'pt') addPoint(p);
}

// ---------- escala ----------
$('#btnScale').onclick = () => { if (S.src !== 'pdf' || !page) return toast('Abra um PDF primeiro.'); setMode({ k: 'scale', pts: [] }); };
$('#scaleOk').onclick = () => {
  const d = parseFloat(String($('#scaleDist').value).replace(',', '.'));
  if (!(d > 0) || !mode?.pts) return toast('Digite a distância em metros.');
  S.upm = dist(mode.pts[0], mode.pts[1]) / d;
  $('#scaleForm').hidden = true; save(); setMode(null); refresh(); toast('Escala aplicada.');
};
$('#scaleCancel').onclick = () => { $('#scaleForm').hidden = true; setMode(null); };
$('#scaleDist').addEventListener('keydown', (e) => { if (e.key === 'Enter') $('#scaleOk').click(); });

// ---------- paredes e cômodos ----------
$('#btnWall').onclick = () => {
  if (!hasBase()) return toast('Abra um PDF ou IFC primeiro.');
  if (!curUpm()) toast('Dica: calibre a escala antes, para ver as medidas.');
  setMode({ k: 'wall', pts: [] });
};
$('#wallList').addEventListener('click', (e) => {
  const li = e.target.closest('li'); if (!li) return; const id = +li.dataset.id;
  if (e.target.closest('.del')) {
    const n = S.pts.filter((p) => p.wallId === id).length;
    if (n && !li.dataset.confirm) { li.dataset.confirm = 1; e.target.textContent = 'Apagar ' + n + ' pontos?'; return; }
    S.walls = S.walls.filter((w) => w.id !== id); S.pts = S.pts.filter((p) => p.wallId !== id);
    if (S.active === id) S.active = S.walls[0]?.id ?? null;
  } else if (e.target.closest('.go')) { S.active = id; save(); refresh(); showView('ar'); return; }
  else if (e.target.tagName !== 'INPUT') S.active = id;
  save(); refresh();
});
$('#wallList').addEventListener('change', (e) => {
  const li = e.target.closest('li'); const w = wallById(+li.dataset.id); if (!w) return;
  w.name = e.target.value.trim() || w.name; save(); refresh();
});
$('#roomList').addEventListener('click', (e) => {
  const li = e.target.closest('li'); if (!li) return; const id = +li.dataset.id;
  if (e.target.closest('.del')) {
    const n = S.walls.filter((w) => w.room === id).length;
    if (n && !li.dataset.confirm) { li.dataset.confirm = 1; e.target.textContent = 'Apagar com ' + n + ' paredes?'; return; }
    const ids = new Set(S.walls.filter((w) => w.room === id).map((w) => w.id));
    S.walls = S.walls.filter((w) => !ids.has(w.id)); S.pts = S.pts.filter((p) => !ids.has(p.wallId));
    S.rooms = S.rooms.filter((r) => r.id !== id); if (S.roomId === id) S.roomId = null; if (ids.has(S.active)) S.active = null;
    candRoom = null;
  } else if (e.target.tagName !== 'INPUT') { S.roomId = id; candRoom = null; save(); refresh(); focusRoom(S.rooms.find((r) => r.id === id)); return; }
  save(); refresh();
});
$('#roomList').addEventListener('change', (e) => {
  const li = e.target.closest('li'); const r = S.rooms.find((q) => q.id === +li.dataset.id); if (!r) return;
  r.name = e.target.value.trim() || r.name; save(); refresh();
});
$('#btnRoom').onclick = () => { if (!hasBase()) return toast('Abra um PDF ou IFC primeiro.'); setMode({ k: 'room', pts: [] }); };
const onCand = (e) => {
  const li = e.target.closest('li'); if (!li) return; const k = candList.find((x) => x.key === li.dataset.key); if (!k || k.used) return;
  if (e.target.tagName === 'INPUT') { e.target.checked ? candChecked.add(k.key) : candChecked.delete(k.key); }
  else { const m = { x: (k.w.a.x + k.w.b.x) / 2, y: (k.w.a.y + k.w.b.y) / 2 }; planBox.scrollLeft = m.x * zoom + 16 - planBox.clientWidth / 2; planBox.scrollTop = m.y * zoom + 16 - planBox.clientHeight / 2; return; }
  refresh();
};
$('#candList').addEventListener('click', onCand); $('#candNone').addEventListener('click', onCand);
$('#btnUseWalls').onclick = useCands;
$('#btnDetect').onclick = () => detectPdfWalls().catch((e) => { console.error(e); toast('Falhou: ' + e.message); });
$('#ceil').addEventListener('change', (e) => { S.ceil = parseFloat(e.target.value) || 2.8; save(); refresh(); });
$('#floorOff').addEventListener('change', (e) => { S.floorOff = parseFloat(e.target.value) || 0; save(); refresh(); });
for (const [id, disc] of [['fIfcEle', 'ele'], ['fIfcHid', 'hid'], ['fIfcArq', 'arq']]) {
  $('#' + id).addEventListener('change', async (e) => { const fs = [...e.target.files]; e.target.value = ''; if (fs.length) await loadIfcFiles(fs, disc); });
}
$('#dEle').onchange = $('#dHid').onchange = () => { S.disc.ele = $('#dEle').checked; S.disc.hid = $('#dHid').checked; save(); if (S.src === 'ifc') renderIfc(); refresh(); };
$('#srcSel').onchange = async (e) => { S.src = e.target.value; candRoom = null; S.active = null; save(); if (S.src === 'pdf' && !page) { refresh(); return toast('Abra o PDF de novo para ver a planta.'); } await fitAndRender(); refresh(); };

// ---------- pontos ----------
const typeSel = $('#ptType');
TYPES.forEach((t) => typeSel.add(new Option(t.n, t.k)));
typeSel.value = S.lastType || 'tb';
const setTypeH = () => { $('#ptH').value = T(typeSel.value).h.toFixed(2); };
setTypeH();
typeSel.addEventListener('change', () => { S.lastType = typeSel.value; save(); setTypeH(); if (mode?.k === 'pt') setMode(mode); });
$('#btnPt').onclick = () => {
  if (!hasBase()) return toast('Abra um PDF ou IFC primeiro.');
  if (!activeWall()) return toast('Crie ou escolha uma parede primeiro.');
  if (!upmOf(activeWall())) return toast('Calibre a escala primeiro.');
  if (!wallVisible(activeWall())) return toast('A parede ativa está em outra página ou base.');
  setMode({ k: 'pt' });
};
function addPoint(p) {
  const w = activeWall(); if (!w) return;
  const h = parseFloat(String($('#ptH').value).replace(',', '.'));
  const pt = { id: S.nid++, wallId: w.id, type: typeSel.value, x: p.x, y: p.y, h: Number.isFinite(h) ? h : T(typeSel.value).h };
  S.pts.push(pt); save(); refresh();
  const pr = proj(w, pt);
  if (pr.s < -0.05 || pr.s > wallLen(w) + 0.05) toast('Ponto ' + pt.id + ' ficou fora do trecho A–B da parede.');
  else if (Math.abs(pr.d) > 0.4) toast('Ponto ' + pt.id + ' está a ' + fmt(Math.abs(pr.d)) + ' m da parede. É mesmo desta parede?');
}
$('#btnPtDist').onclick = () => {
  const w = activeWall(); if (!w || !upmOf(w)) return toast('Precisa de escala e de uma parede ativa.');
  const s = parseFloat(String($('#ptDist').value).replace(',', '.')); if (!Number.isFinite(s)) return toast('Digite a distância do canto A.');
  const L = dist(w.a, w.b), t = (s * upmOf(w)) / L;
  addPoint({ x: w.a.x + (w.b.x - w.a.x) * t, y: w.a.y + (w.b.y - w.a.y) * t });
  $('#ptDist').value = '';
};
$('#ptList').addEventListener('click', (e) => {
  if (!e.target.closest('.del')) return;
  const id = +e.target.closest('li').dataset.id; S.pts = S.pts.filter((p) => p.id !== id); save(); refresh();
});
$('#ptList').addEventListener('change', (e) => {
  const li = e.target.closest('li'); const p = S.pts.find((q) => q.id === +li.dataset.id); if (!p) return;
  const v = parseFloat(String(e.target.value).replace(',', '.'));
  if (e.target.dataset.f === 'h' && Number.isFinite(v)) p.h = v;
  if (e.target.dataset.f === 'type') p.type = e.target.value;
  save(); refresh();
});

// ---------- IFC: pontos, paredes e cômodos ----------
function ptType(it) {
  const h = it.hl, n = String(it.name || '').toLowerCase();
  switch (it.kind) {
    case 'outlet': return h < 0.7 ? 'tb' : h < 1.5 ? 'tm' : 'ta';
    case 'switch': return 'in';
    case 'board': return 'qd';
    case 'light': return 'lp';
    case 'data': return 'dt';
    case 'sanitary': return /chuveiro|ducha|shower/.test(n) ? 'ch' : 'ps';
    case 'shower': return 'ch';
    case 'tap': return 'af';
    case 'waste': return 'es';
    case 'valve': return 'rg';
    default: return 'ou';
  }
}
const near = (p, q) => Math.hypot(p[0] - q[0], p[1] - q[1]) < 0.05;
async function loadIfcFiles(files, disc) {
  for (const f of files) {
    toast('Lendo ' + f.name + '...');
    await new Promise((r) => setTimeout(r, 40));
    let r;
    try { r = parseIfc(await f.text()); } catch (e) { console.error(e); toast('Não consegui ler ' + f.name + ': ' + e.message); continue; }
    addIfc(r, f.name, disc);
  }
  S.src = 'ifc'; save(); await fitAndRender(); refresh();
}
function addIfc(r, name, disc) {
  if (!S.ifc) S.ifc = { init: false, ox: 0, oy: 0, maxx: 0, miny: 0, files: [], items: [], walls: [] };
  const I = S.ifc, fi = I.files.length;
  const items = disc === 'arq' ? [] : r.items.filter((it) => !(it.kind === 'other-seg')).map((it) => ({ ...it, uid: fi + ':' + it.id, disc, f: fi }));
  const walls = r.walls.filter((w) => !I.walls.some((o) => (near(o.a, w.a) && near(o.b, w.b)) || (near(o.a, w.b) && near(o.b, w.a)))).map((w) => ({ ...w, uid: fi + ':' + w.id }));
  let minx = Infinity, maxx = -Infinity, miny = Infinity, maxy = -Infinity;
  const ext = (x, y) => { minx = Math.min(minx, x); maxx = Math.max(maxx, x); miny = Math.min(miny, y); maxy = Math.max(maxy, y); };
  items.forEach((it) => { ext(it.x, it.y); if (it.seg) { ext(it.seg[0], it.seg[1]); ext(it.seg[3], it.seg[4]); } });
  walls.forEach((w) => { ext(w.a[0], w.a[1]); ext(w.b[0], w.b[1]); });
  r.spaces.forEach((s) => s.poly.forEach((p) => ext(p[0], p[1])));
  if (!Number.isFinite(minx)) { toast('Não encontrei paredes, pontos nem cômodos em ' + name + '.'); return; }
  const M = 1;
  if (!I.init) { I.ox = minx - M; I.oy = maxy + M; I.maxx = maxx + M; I.miny = miny - M; I.init = true; }
  else {
    const nox = Math.min(I.ox, minx - M), noy = Math.max(I.oy, maxy + M), dx = (I.ox - nox) * IFC_UPM, dy = (noy - I.oy) * IFC_UPM;
    if (dx || dy) { // mantém o que já foi marcado no lugar certo
      const ifcWalls = new Set(S.walls.filter((w) => w.src === 'ifc').map((w) => w.id));
      for (const w of S.walls) if (w.src === 'ifc') { w.a = { x: w.a.x + dx, y: w.a.y + dy }; w.b = { x: w.b.x + dx, y: w.b.y + dy }; }
      for (const p of S.pts) if (ifcWalls.has(p.wallId)) { p.x += dx; p.y += dy; }
      for (const rm of S.rooms) if (rm.src === 'ifc') rm.poly = rm.poly.map((q) => ({ x: q.x + dx, y: q.y + dy }));
    }
    I.ox = nox; I.oy = noy; I.maxx = Math.max(I.maxx, maxx + M); I.miny = Math.min(I.miny, miny - M);
  }
  I.files.push({ name, disc, pts: items.filter((i) => !i.seg).length, pipes: items.filter((i) => i.seg).length, walls: walls.length });
  I.items.push(...items); I.walls.push(...walls);
  I.inferred = I.walls.length ? [] : inferWalls(I.items);
  let nr = 0;
  for (const sp of r.spaces) {
    const poly = sp.poly.map((q) => V(q[0], q[1]));
    const cx = poly.reduce((t, p) => t + p.x / poly.length, 0), cy = poly.reduce((t, p) => t + p.y / poly.length, 0);
    if (S.rooms.some((o) => o.src === 'ifc' && o.name === sp.name && Math.hypot(centroid(o.poly).x - cx, centroid(o.poly).y - cy) < 30)) continue;
    S.rooms.push({ id: S.nid++, name: sp.name, src: 'ifc', poly }); nr++;
  }
  const dn = { ele: 'elétrico', hid: 'hidrossanitário', arq: 'de arquitetura' }[disc];
  toast(`IFC ${dn}: ${items.filter((i) => !i.seg).length} pontos, ${items.filter((i) => i.seg).length} tubulações, ${walls.length} paredes` + (nr ? `, ${nr} cômodos` : '') + '.');
}
const centroid = (poly) => ({ x: poly.reduce((t, p) => t + p.x / poly.length, 0), y: poly.reduce((t, p) => t + p.y / poly.length, 0) });

function candWalls() {
  if (S.src === 'ifc') return S.ifc ? [...S.ifc.walls, ...(S.ifc.walls.length ? [] : S.ifc.inferred || [])].map((w) => ({ key: 'i' + w.uid, a: V(w.a[0], w.a[1]), b: V(w.b[0], w.b[1]), t: w.t, h: w.h, zb: w.zb })) : [];
  const fromPdf = S.pdfCand && S.pdfCand.page === S.page ? S.pdfCand.walls.map((w, i) => ({ key: 'p' + i, a: w.a, b: w.b, t: w.t, h: S.ceil })) : [];
  const fromIfc = S.reg && S.ifc ? [...S.ifc.walls, ...(S.ifc.walls.length ? [] : S.ifc.inferred || [])].map((w) => ({ key: 'i' + w.uid, a: P(w.a[0], w.a[1]), b: P(w.b[0], w.b[1]), t: w.t, h: w.h, zb: w.zb })) : [];
  return [...fromPdf, ...fromIfc];
}
// Orienta a parede para quem está DENTRO do cômodo, de frente para ela: canto A à esquerda, B à direita.
function orientWall(room, cw) {
  const up = curUpm(), poly = room.poly, cen = centroid(poly), a = cw.a, b = cw.b, L = dist(a, b);
  if (!up || L < 1) return null;
  const ux = (b.x - a.x) / L, uy = (b.y - a.y) / L, tol = (cw.t * up) / 2 + 0.2 * up;
  const perp = (p) => Math.abs(ux * (p.y - a.y) - uy * (p.x - a.x));
  let smin = Infinity, smax = -Infinity;
  for (let i = 0; i < poly.length; i++) {
    const p = poly[i], q = poly[(i + 1) % poly.length];
    if (perp(p) > tol || perp(q) > tol) continue;
    const el = Math.hypot(q.x - p.x, q.y - p.y); if (!el) continue;
    if (Math.abs((q.x - p.x) * ux + (q.y - p.y) * uy) / el < 0.97) continue;
    const sp = (p.x - a.x) * ux + (p.y - a.y) * uy, sq = (q.x - a.x) * ux + (q.y - a.y) * uy;
    const lo = Math.max(0, Math.min(sp, sq)), hi = Math.min(L, Math.max(sp, sq));
    if (hi - lo >= 0.3 * up) { smin = Math.min(smin, lo); smax = Math.max(smax, hi); }
  }
  if (!Number.isFinite(smin)) return null;
  const A0 = { x: a.x + ux * smin, y: a.y + uy * smin }, B0 = { x: a.x + ux * smax, y: a.y + uy * smax };
  let nx = -uy, ny = ux; const mx = (A0.x + B0.x) / 2, my = (A0.y + B0.y) / 2;
  if (nx * (mx - cen.x) + ny * (my - cen.y) < 0) { nx = -nx; ny = -ny; } // n aponta do cômodo para a parede
  const rx = -ny, ry = nx; // direita de quem olha (tela com y para baixo)
  return ux * rx + uy * ry > 0 ? { A: A0, B: B0 } : { A: B0, B: A0 };
}
function faceItems(w) {
  const L = wallLen(w), t = w.t || 0.15, out = [];
  if (!ifcUsable()) return out;
  for (const it of S.ifc.items) {
    if (it.seg || !discOn(it.disc)) continue;
    const pr = proj(w, P(it.x, it.y));
    if (pr.s < -0.1 || pr.s > L + 0.1 || pr.d < -t / 2 - 0.03 || pr.d > 0.4) continue;
    if (w.zb != null && (it.z < w.zb - 0.15 || it.z > w.zb + (w.h || 3) + 0.3)) continue;
    out.push(it);
  }
  return out;
}
function wallLines(w) {
  if (!ifcUsable() || (w.src || 'pdf') !== S.src) return [];
  const L = wallLen(w), t = w.t || 0.15, off = (Number(S.floorOff) || 0) / 100, out = [];
  for (const it of S.ifc.items) {
    if (!it.seg || !discOn(it.disc)) continue;
    if (w.zb != null && (it.z < w.zb - 0.15 || it.z > w.zb + (w.h || 3) + 0.3)) continue;
    const a = proj(w, P(it.seg[0], it.seg[1])), b = proj(w, P(it.seg[3], it.seg[4]));
    const ok = (q) => q.d >= -t / 2 - 0.05 && q.d <= 0.3;
    if (!ok(a) || !ok(b)) continue;
    let s1 = a.s, s2 = b.s, h1 = it.seg[2] - off, h2 = it.seg[5] - off;
    if (Math.max(h1, h2) < -0.02) continue; // enterrado no piso: não aparece na parede
    if ((s1 < -0.05 && s2 < -0.05) || (s1 > L + 0.05 && s2 > L + 0.05)) continue;
    const clip = (sa, ha, sb, hb, lim) => (sb === sa ? [lim, ha] : [lim, ha + ((hb - ha) * (lim - sa)) / (sb - sa)]);
    if (s1 < 0) [s1, h1] = clip(a.s, h1, b.s, h2, 0); if (s2 < 0) [s2, h2] = clip(b.s, h2, a.s, h1, 0);
    if (s1 > L) [s1, h1] = clip(a.s, h1, b.s, h2, L); if (s2 > L) [s2, h2] = clip(b.s, h2, a.s, h1, L);
    out.push({ s1, h1, s2, h2, color: pipeColor(it), disc: it.disc, name: it.name });
  }
  return out;
}
function inferWalls(items) {
  const ev = { H: [], V: [] };
  items.forEach((it, idx) => {
    if (!discOn(it.disc)) return;
    if (!it.seg) { if (it.kind === 'other') return; ev.H.push({ c: it.y, lo: it.x, hi: it.x, term: 1, id: idx }); ev.V.push({ c: it.x, lo: it.y, hi: it.y, term: 1, id: idx }); return; }
    const [x1, y1, z1, x2, y2, z2] = it.seg, dx = x2 - x1, dy = y2 - y1, len = Math.hypot(dx, dy), dz = Math.abs(z2 - z1), hm = (z1 + z2) / 2;
    if (len < 0.06 && dz > 0.25) { ev.H.push({ c: y1, lo: x1, hi: x1, id: idx }); ev.V.push({ c: x1, lo: y1, hi: y1, id: idx }); }
    else if (len > 0.15 && dz < 0.05 && hm > 0.05 && hm < 2.7) {
      if (Math.abs(dy) < 0.04) ev.H.push({ c: (y1 + y2) / 2, lo: Math.min(x1, x2), hi: Math.max(x1, x2), id: idx });
      else if (Math.abs(dx) < 0.04) ev.V.push({ c: (x1 + x2) / 2, lo: Math.min(y1, y2), hi: Math.max(y1, y2), id: idx });
    }
  });
  const out = [];
  for (const [dir, list] of Object.entries(ev)) {
    list.sort((p, q) => p.c - q.c);
    let grp = [];
    const flush = () => {
      const ids = new Set(grp.map((g) => g.id)), terms = grp.filter((g) => g.term).length;
      const lo = Math.min(...grp.map((g) => g.lo)), hi = Math.max(...grp.map((g) => g.hi));
      if (grp.length && ids.size >= 2 && terms >= 1 && (hi - lo >= 0.4 || terms >= 2)) {
        const c = grp.reduce((t, g) => t + g.c, 0) / grp.length, a = lo - 0.25, b = hi + 0.25;
        out.push({ uid: 'inf' + out.length, name: 'Parede sugerida', t: 0.15, h: 2.8, zb: null, weight: ids.size, a: dir === 'H' ? [a, c] : [c, a], b: dir === 'H' ? [b, c] : [c, b] });
      }
      grp = [];
    };
    for (const g of list) { if (grp.length && g.c - grp[grp.length - 1].c > 0.06) flush(); grp.push(g); }
    flush();
  }
  return out.sort((p, q) => q.weight - p.weight).slice(0, 12);
}
// Sem cômodo: quem está de frente vê os pontos, então o lado com mais pontos é o lado do usuário.
function orientFree(cw) {
  const up = curUpm(), a = cw.a, b = cw.b, L = dist(a, b); if (!up || L < 1) return null;
  const ux = (b.x - a.x) / L, uy = (b.y - a.y) / L; let pos = 0, neg = 0;
  if (ifcUsable()) for (const it of S.ifc.items) {
    if (it.seg || !discOn(it.disc) || it.kind === 'other') continue;
    const p = P(it.x, it.y), dx = p.x - a.x, dy = p.y - a.y, s = (dx * ux + dy * uy) / up, d = (ux * dy - uy * dx) / up;
    if (s < -0.1 || s > L / up + 0.1 || Math.abs(d) > 0.4) continue;
    d > 0 ? pos++ : neg++;
  }
  return neg > pos ? { A: b, B: a } : { A: a, B: b };
}
let candList = [], candChecked = new Set(), candRoom = null;
const activeRoom = () => S.rooms.find((r) => r.id === S.roomId);
function computeCands() {
  const room = activeRoom(); candList = [];
  const free = !room || room.src !== S.src;
  if (!curUpm() || (free && !ifcUsable())) { candRoom = null; return; }
  const out = [];
  for (const cw of candWalls()) {
    const o = free ? orientFree(cw) : orientWall(room, cw); if (!o) continue;
    const w = { src: S.src, a: o.A, b: o.B, t: cw.t, h: cw.h, zb: cw.zb, page: S.page };
    const items = ifcUsable() ? faceItems(w) : [], lines = ifcUsable() ? wallLines(w) : [];
    const used = S.walls.find((x) => x.room === (room ? room.id : null) && x.cand === cw.key && x.src === S.src);
    if (free && !items.length && !lines.length) continue;
    out.push({ key: cw.key, w, items, lines, len: wallLen(w), used });
  }
  out.sort((x, y) => (y.items.length + y.lines.length) - (x.items.length + x.lines.length) || y.len - x.len);
  candList = out;
  const rk = room && !free ? room.id : 'free:' + S.src;
  if (candRoom !== rk) { candRoom = rk; candChecked = new Set(out.filter((k) => !k.used && (S.src === 'pdf' || k.items.length + k.lines.length > 0)).map((k) => k.key)); }
}
function finishRoom() {
  if (!mode || mode.k !== 'room') return;
  if (mode.pts.length < 3) return toast('Marque pelo menos 3 cantos do cômodo.');
  const name = $('#roomName').value.trim() || 'Cômodo ' + (S.rooms.filter((r) => r.src === S.src).length + 1);
  const room = { id: S.nid++, name, src: S.src, page: S.page, poly: mode.pts.map((p) => ({ x: p.x, y: p.y })) };
  S.rooms.push(room); S.roomId = room.id; $('#roomName').value = ''; candRoom = null;
  save(); setMode(null); refresh(); toast(name + ' criado. Marque as paredes que quer usar.');
}
function focusRoom(room) {
  if (!room || !hasBase()) return;
  const c = centroid(room.poly);
  planBox.scrollLeft = c.x * zoom + 16 - planBox.clientWidth / 2; planBox.scrollTop = c.y * zoom + 16 - planBox.clientHeight / 2;
}
function useCands() {
  const room = activeRoom() && activeRoom().src === S.src ? activeRoom() : null;
  const picks = candList.filter((k) => candChecked.has(k.key) && !k.used);
  if (!picks.length) return toast('Marque pelo menos uma parede.');
  let first = null;
  for (const k of picks) {
    const n = S.walls.filter((w) => w.room === (room ? room.id : null) && (w.src || 'pdf') === S.src).length + 1;
    const w = { id: S.nid++, name: `${room ? room.name : 'Parede'} · ${room ? 'parede ' : ''}${n}`, a: k.w.a, b: k.w.b, page: S.page, src: S.src, room: room ? room.id : null, cand: k.key, t: k.w.t, h: k.w.h, zb: k.w.zb };
    S.walls.push(w); first = first || w;
    for (const it of k.items) { const p = P(it.x, it.y); S.pts.push({ id: S.nid++, wallId: w.id, type: ptType(it), x: p.x, y: p.y, h: it.hl, ifcUid: it.uid, disc: it.disc }); }
  }
  S.active = first.id; save(); refresh();
  toast(picks.length + (picks.length > 1 ? ' paredes prontas.' : ' parede pronta.') + ' Agora calibre e use o AR.');
}

// ---------- alinhar o IFC com o PDF (2 peças em comum) ----------
const refItems = () => (S.ifc ? S.ifc.items.filter((it) => !it.seg && it.kind !== 'other') : []);
function fillRegSelects() {
  const its = refItems(), key = its.map((i) => i.uid).join(',');
  if ($('#regA').dataset.key === key) return; $('#regA').dataset.key = key;
  const opt = (it) => `<option value="${it.uid}">${esc(it.name.slice(0, 30))} (x ${fmt(it.x, 1)} · y ${fmt(it.y, 1)})</option>`;
  $('#regA').innerHTML = $('#regB').innerHTML = its.map(opt).join('');
  if (its.length > 1) { // sugere as 2 peças mais afastadas
    let best = -1, a = 0, b = 1;
    for (let i = 0; i < its.length; i++) for (let j = i + 1; j < its.length; j++) { const d = Math.hypot(its[i].x - its[j].x, its[i].y - its[j].y); if (d > best) { best = d; a = i; b = j; } }
    $('#regA').value = its[a].uid; $('#regB').value = its[b].uid;
  }
}
$('#btnReg').onclick = () => {
  if (!page) return toast('Abra o PDF primeiro.');
  const A = refItems().find((i) => i.uid === $('#regA').value), B = refItems().find((i) => i.uid === $('#regB').value);
  if (!A || !B || A.uid === B.uid) return toast('Escolha duas peças diferentes.');
  if (Math.hypot(A.x - B.x, A.y - B.y) < 0.5) return toast('As duas peças estão muito perto. Escolha peças mais afastadas (mais de 0,5 m).');
  setMode({ k: 'reg', pts: [], A, B, names: [A.name, B.name] });
};
function finishReg() {
  const { A, B, pts } = mode, ux = B.x - A.x, uy = -(B.y - A.y), px = pts[1].x - pts[0].x, py = pts[1].y - pts[0].y;
  const s = Math.hypot(px, py) / Math.hypot(ux, uy), th = Math.atan2(py, px) - Math.atan2(uy, ux);
  S.reg = { s, th, w: [A.x, A.y], p: { x: pts[0].x, y: pts[0].y }, a: A.name, b: B.name };
  S.upm = s; S.scaleLine = null; S.pdfCand = null; candRoom = null;
  // pontos já criados no PDF a partir do IFC precisam seguir o novo alinhamento
  const ids = new Set(S.walls.filter((w) => (w.src || 'pdf') === 'pdf' && w.cand).map((w) => w.id));
  S.walls = S.walls.filter((w) => !ids.has(w.id)); S.pts = S.pts.filter((p) => !ids.has(p.wallId)); if (ids.has(S.active)) S.active = null;
  save(); setMode(null); refresh();
  toast('IFC alinhado ao PDF. Escala: 1 m = ' + fmt(s, 1) + ' unidades do PDF. Confira se as peças caíram em cima dos desenhos.');
}

// ---------- PDF: detecção de paredes (experimental) ----------
async function detectPdfWalls() {
  if (!page) return toast('Abra um PDF primeiro.');
  if (!S.upm) return toast('Calibre a escala primeiro (preciso saber quanto vale 1 metro).');
  toast('Procurando paredes no PDF...'); await new Promise((r) => setTimeout(r, 40));
  const OPS = pdfjs.OPS, ol = await page.getOperatorList(), vt = page.getViewport({ scale: 1 }).transform;
  const mul = (m, n) => [m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1], m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3], m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5]];
  let ctm = [1, 0, 0, 1, 0, 0]; const stack = [], segs = [];
  const tp = (x, y) => { const T2 = mul(vt, ctm); return [T2[0] * x + T2[2] * y + T2[4], T2[1] * x + T2[3] * y + T2[5]]; };
  const push = (p, q) => { if (segs.length < 400000) segs.push([p[0], p[1], q[0], q[1]]); };
  for (let i = 0; i < ol.fnArray.length; i++) {
    const fn = ol.fnArray[i], ar = ol.argsArray[i];
    if (fn === OPS.save) stack.push(ctm.slice());
    else if (fn === OPS.restore) ctm = stack.pop() || ctm;
    else if (fn === OPS.transform) ctm = mul(ctm, ar);
    else if (fn === OPS.constructPath && Array.isArray(ar[0])) {
      const ops = ar[0], co = ar[1]; let k = 0, cur = null, st = null;
      for (const op of ops) {
        if (op === OPS.moveTo) { cur = tp(co[k], co[k + 1]); st = cur; k += 2; }
        else if (op === OPS.lineTo) { const q = tp(co[k], co[k + 1]); if (cur) push(cur, q); cur = q; k += 2; }
        else if (op === OPS.curveTo) { cur = tp(co[k + 4], co[k + 5]); k += 6; }
        else if (op === OPS.curveTo2 || op === OPS.curveTo3) { cur = tp(co[k + 2], co[k + 3]); k += 4; }
        else if (op === OPS.rectangle) { const x = co[k], y = co[k + 1], w = co[k + 2], h = co[k + 3]; k += 4; const p1 = tp(x, y), p2 = tp(x + w, y), p3 = tp(x + w, y + h), p4 = tp(x, y + h); push(p1, p2); push(p2, p3); push(p3, p4); push(p4, p1); cur = p1; st = p1; }
        else if (op === OPS.closePath) { if (cur && st) push(cur, st); cur = st; }
      }
    }
  }
  const up = S.upm, tmin = 0.07 * up, tmax = 0.4 * up, minL = 0.4 * up, tol = 0.6;
  const Hs = [], Vs = [];
  for (const [x1, y1, x2, y2] of segs) {
    if (Math.abs(y1 - y2) <= tol && Math.abs(x1 - x2) >= minL) Hs.push({ c: (y1 + y2) / 2, lo: Math.min(x1, x2), hi: Math.max(x1, x2) });
    else if (Math.abs(x1 - x2) <= tol && Math.abs(y1 - y2) >= minL) Vs.push({ c: (x1 + x2) / 2, lo: Math.min(y1, y2), hi: Math.max(y1, y2) });
  }
  const pairs = (arr) => {
    arr.sort((p, q) => p.c - q.c); const res = [];
    for (let i = 0; i < arr.length; i++) for (let j = i + 1; j < arr.length && arr[j].c - arr[i].c <= tmax; j++) {
      const d = arr[j].c - arr[i].c; if (d < tmin) continue;
      const lo = Math.max(arr[i].lo, arr[j].lo), hi = Math.min(arr[i].hi, arr[j].hi);
      if (hi - lo >= minL) res.push({ c: (arr[i].c + arr[j].c) / 2, lo, hi, t: d / up });
      if (res.length > 20000) return res;
    }
    // junta pedaços da mesma parede
    res.sort((p, q) => p.c - q.c || p.lo - q.lo); const merged = [];
    for (const r of res) {
      const m = merged.find((x) => Math.abs(x.c - r.c) <= 0.04 * up && r.lo <= x.hi + 0.1 * up && r.hi >= x.lo - 0.1 * up);
      if (m) { m.lo = Math.min(m.lo, r.lo); m.hi = Math.max(m.hi, r.hi); } else merged.push({ ...r });
    }
    return merged;
  };
  const walls = [...pairs(Hs).map((m) => ({ a: { x: m.lo, y: m.c }, b: { x: m.hi, y: m.c }, t: m.t })), ...pairs(Vs).map((m) => ({ a: { x: m.c, y: m.lo }, b: { x: m.c, y: m.hi }, t: m.t }))];
  S.pdfCand = { page: S.page, walls }; save(); candRoom = null; refresh();
  toast(walls.length ? walls.length + ' possíveis paredes encontradas (só retas na horizontal e vertical). Confira na planta.' : segs.length < 40 ? 'Este PDF é uma imagem (sem linhas de desenho), então não dá para achar as paredes sozinho. Use as paredes sugeridas pelo IFC ou marque na mão.' : 'Não achei paredes desenhadas com linhas duplas. Use "Nova parede" para marcar na mão.');
}

// ---------- listas laterais ----------
function refresh() {
  const ifcOn = S.src === 'ifc';
  $('#pdfTools').hidden = ifcOn;
  $('#srcRow').hidden = !(S.ifc && S.ifc.init && (S.pdfName || page));
  $('#srcSel').value = S.src;
  $('#ifcInfo').textContent = S.ifc && S.ifc.init ? S.ifc.files.map((f) => ({ ele: 'Elétrico', hid: 'Hidrossanitário', arq: 'Arquitetura' }[f.disc] + ': ' + f.name)).join(' · ') : 'Nenhum IFC aberto';
  $('#dEle').checked = S.disc.ele !== false; $('#dHid').checked = S.disc.hid !== false;
  const regOn = !ifcOn && !!(S.ifc && S.ifc.init && refItems().length > 1);
  $('#regBox').hidden = !regOn; if (regOn) fillRegSelects();
  $('#regInfo').textContent = S.reg ? 'Alinhado com ' + S.reg.a + ' e ' + S.reg.b + '.' : 'Ainda não alinhado.';
  $('#scaleInfo').textContent = S.upm ? 'Escala calibrada: 1 m = ' + fmt(S.upm, 1) + ' unidades do PDF' : 'Escala do PDF ainda não calibrada';
  if (S.reg) $('#scaleInfo').textContent = 'Escala vinda do alinhamento: 1 m = ' + fmt(S.upm, 1) + ' unidades do PDF';
  $('#planEmpty').hidden = hasBase();
  $('#ceil').value = S.ceil; $('#floorOff').value = S.floorOff;
  computeCands();
  const rooms = S.rooms.filter((r) => r.src === S.src && (ifcOn || (r.page || 1) === S.page));
  $('#roomList').innerHTML = rooms.map((r) => `<li class="wl ${r.id === S.roomId ? 'act' : ''}" data-id="${r.id}">
    <span class="dot" style="background:#ea5b0c"></span>
    <span class="t"><input value="${esc(r.name)}" aria-label="Nome do cômodo"><small>${S.walls.filter((w) => w.room === r.id).length} paredes escolhidas</small></span>
    <button class="del" title="Apagar cômodo">Apagar</button></li>`).join('') || `<p class="hint">${ifcOn ? 'Este IFC não trouxe cômodos (IfcSpace).' : 'Nenhum cômodo ainda.'} Escreva o nome e clique em Desenhar cômodo.</p>`;
  const room = activeRoom();
  const hasPts = (k) => !ifcUsable() || k.items.length + k.lines.length > 0;
  const withPts = candList.filter(hasPts), without = candList.filter((k) => !hasPts(k));
  const li = (k, i) => `<li data-key="${k.key}"><input type="checkbox" ${k.used ? 'checked disabled' : candChecked.has(k.key) ? 'checked' : ''} aria-label="Usar esta parede">
      <span class="t">${k.used ? '✓ ' : ''}Parede ${i + 1} · ${fmt(k.len)} m<small>${k.items.length} pontos${k.lines.length ? ' · ' + k.lines.length + ' tubulações' : ''}${k.used ? ' · já escolhida' : ''}</small></span></li>`;
  $('#candHint').textContent = !room && !ifcUsable() ? 'Escolha um cômodo acima.' : !room ? 'Sem cômodo escolhido: mostro as paredes que têm pontos. Elas valem para quem está de frente para os pontos.' : !curUpm() ? 'Calibre a escala do PDF primeiro.' : !candList.length ? (ifcOn ? 'Não achei paredes do IFC em volta deste cômodo.' : 'Use Detectar paredes no PDF ou marque a parede na mão.') : ifcOn ? 'Marquei as paredes que têm pontos. Os outros ficam escondidos.' : 'Marque as paredes que quer usar.';
  $('#candList').innerHTML = withPts.map((k, i) => li(k, i)).join('');
  $('#candNone').innerHTML = without.map((k, i) => li(k, withPts.length + i)).join('');
  $('#candNoneBox').hidden = !without.length;
  $('#candNoneBox summary').textContent = `Paredes sem pontos (${without.length})`;
  $('#btnUseWalls').disabled = !candList.some((k) => candChecked.has(k.key) && !k.used);
  const shown = S.walls.filter((w) => wallVisible(w) && (!S.roomId || w.room === S.roomId || !w.room));
  $('#wallList').innerHTML = shown.map((w) => `<li class="wl ${w.id === S.active ? 'act' : ''}" data-id="${w.id}">
    <span class="dot" style="background:#1d5fd1"></span>
    <span class="t"><input value="${esc(w.name)}" aria-label="Nome da parede"><small>${upmOf(w) ? fmt(wallLen(w)) + ' m' : 'sem escala'} · ${S.pts.filter((p) => p.wallId === w.id).length} pontos</small></span>
    <span><button class="go" title="Calibrar e usar AR">AR</button> <button class="del" title="Apagar parede">×</button></span></li>`).join('') || '<p class="hint">Nenhuma parede escolhida ainda.</p>';
  const w = activeWall();
  $('#ptList').innerHTML = !w ? '<p class="hint">Escolha uma parede para ver os pontos.</p>' : !upmOf(w) ? '<p class="hint">Calibre a escala.</p>' :
    wallPts(w).map((p) => {
      const warn = Math.abs(p.d) > 0.4 ? `<small class="warn">a ${fmt(Math.abs(p.d))} m da parede</small>` : '';
      return `<li data-id="${p.id}"><span class="dot" style="background:${T(p.type).c}"></span>
      <span class="t"><b>#${p.id}</b> ${esc(T(p.type).n)}<small>do canto A: ${fmt(p.s)} m${p.disc ? ' · ' + (p.disc === 'ele' ? 'elétrica' : 'hidráulica') : ''}</small>${warn}</span>
      <span><input data-f="h" type="number" step="0.01" value="${p.h.toFixed(2)}" title="Altura (m)"> <button class="del" title="Apagar">×</button></span></li>`;
    }).join('') || '<p class="hint">Sem pontos nesta parede.</p>';
  draw();
  if (view === 'wall') drawWall();
  if (view === 'sim') buildSim();
  if (view === 'ar') arInfo();
}
async function fitAndRender() {
  if (S.src === 'ifc' && hasBase()) { const sz = ifcSize();
    const core = S.ifc.items.filter((it) => !it.seg && it.kind !== 'other').map((it) => V(it.x, it.y));
    const pts = core.length > 1 ? core : S.ifc.items.filter((it) => !it.seg).map((it) => V(it.x, it.y));
    let x0 = 0, y0 = 0, x1 = sz.w, y1 = sz.h;
    if (pts.length) { const m = 1.5 * IFC_UPM; x0 = Math.max(0, Math.min(...pts.map((q) => q.x)) - m); x1 = Math.min(sz.w, Math.max(...pts.map((q) => q.x)) + m); y0 = Math.max(0, Math.min(...pts.map((q) => q.y)) - m); y1 = Math.min(sz.h, Math.max(...pts.map((q) => q.y)) + m); }
    zoom = Math.max(0.05, Math.min((planBox.clientWidth - 40) / (x1 - x0), (planBox.clientHeight - 40) / (y1 - y0), 6)); renderIfc();
    planBox.scrollLeft = ((x0 + x1) / 2) * zoom + 16 - planBox.clientWidth / 2; planBox.scrollTop = ((y0 + y1) / 2) * zoom + 16 - planBox.clientHeight / 2; }
  else if (page) await loadPage(true);
}

// ---------- visualizador de IFC (só leitura) ----------
let viewer = null;
function ivEnsure() { if (!viewer) { viewer = createViewer($('#ifcCanvas'), { changed: ivRender, error: (m) => { $('#ivStatus').textContent = m; } }); ivRender(); } return viewer; }
function ivRender() {
  if (!viewer) return;
  const V = viewer.state;
  $('#ivModels').innerHTML = V.models.map((m, i) => `<li data-i="${i}"><input type="checkbox" ${m.visible ? 'checked' : ''} aria-label="Mostrar modelo"><span class="t">${esc(m.name)}<small>${m.count} elementos · ${Math.round(m.tris / 1000)} mil triângulos</small></span><button class="del" title="Fechar modelo">×</button></li>`).join('') || '<p class="hint">Nenhum modelo aberto.</p>';
  const cats = new Map();
  for (const e of V.els) { const c = cats.get(e.cat) || { n: 0, hex: e.hex }; c.n++; cats.set(e.cat, c); }
  $('#ivCats').innerHTML = [...cats].sort((a, b) => b[1].n - a[1].n).map(([k, c]) => `<li data-cat="${esc(k)}"><input type="checkbox" ${V.catOff.has(k) ? '' : 'checked'} aria-label="Mostrar categoria"><span class="t"><span class="dot" style="display:inline-block;vertical-align:-2px;background:${c.hex}"></span> ${esc(k)}<small>${c.n} elementos</small></span></li>`).join('');
  const kinds = new Map();
  for (const e of V.els) if (e.kind) { const k = (e.sys || '') + '|' + e.kind, c = kinds.get(k) || { sys: e.sys || '', kind: e.kind, n: 0, hex: e.hex }; c.n++; kinds.set(k, c); }
  $('#ivConn').innerHTML = [...kinds.values()].sort((a, b) => a.sys.localeCompare(b.sys) || b.n - a.n).map((c) => `<li class="go" data-sys="${esc(c.sys)}" data-kind="${esc(c.kind)}"><span class="dot" style="background:${c.hex}"></span><span class="t">${esc(c.kind)}<small>${esc(c.sys || 'Sem sistema')}</small></span><b>${c.n}</b></li>`).join('') || '<p class="hint">Sem conexões neste modelo.</p>';
  const sel = V.sel;
  quickBar();
  $('#ivMini').textContent = sel.length === 1 ? (sel[0].kind || sel[0].name.split(':')[0] || sel[0].cat) : sel.length > 1 ? sel.length + ' peças' : (V.els.length ? V.els.length + ' elementos' : '');
  if (!sel.length) $('#ivSel').innerHTML = '<p class="hint">Clique numa peça para ver o que ela é.</p>';
  else if (sel.length > 1) $('#ivSel').innerHTML = `<p><b>${sel.length} elementos selecionados</b><br>${esc(sel[0].kind || sel[0].cat)}${sel[0].sys ? ' · ' + esc(sel[0].sys) : ''}</p>`;
  else {
    const e = sel[0], rows = [['Categoria', e.cat], ['Sistema', e.sys], ['Conexão', e.kind], ['Tipo', e.typeName.split(':')[0]], ['Nome', e.name.split(':').slice(0, 2).join(' · ')], ['Classe IFC', e.cls], ['Modelo', e.model.name]].filter((r) => r[1]);
    $('#ivSel').innerHTML = `<div class="selHead"><span class="dot" style="background:${e.hex}"></span><b>${esc(e.kind || e.name.split(':')[0] || e.cat)}</b></div><table class="kv">${rows.map((r) => `<tr><td>${esc(r[0])}</td><td>${esc(r[1])}</td></tr>`).join('')}</table>` +
      (e.props && e.props.length ? e.props.map((p) => `<details><summary>${esc(p.name)}</summary><table class="kv">${p.items.map((q) => `<tr><td>${esc(q[0])}</td><td>${esc(q[1])}</td></tr>`).join('')}</table></details>`).join('') : '');
  }
}
// modo leve: curvas simplificadas, sem contornos, categorias pesadas ocultas. Liga sozinho se o app fechou na última abertura.
try {
  if (localStorage.getItem('iv-loading')) { lightMode.on = true; localStorage.setItem('iv-light', '1'); localStorage.removeItem('iv-loading'); setTimeout(() => { $('#ivStatus').textContent = 'O app fechou na última vez que abriu um IFC (provável falta de memória). Liguei o Modo leve; abra o arquivo de novo.'; }, 0); }
  else if (localStorage.getItem('iv-light') === '1') lightMode.on = true;
} catch (e) {}
$('#ivLight').checked = lightMode.on;
$('#ivLight').onchange = (e) => { lightMode.on = e.target.checked; try { localStorage.setItem('iv-light', e.target.checked ? '1' : '0'); } catch (x) {} };
const ivFail = (m) => { $('#ivStatus').textContent = m; try { $('#vIfc').classList.add('open'); } catch (e) {} };
window.addEventListener('error', (e) => { if (view === 'ifcview') ivFail('Erro: ' + (e.message || 'falha inesperada')); });
window.addEventListener('unhandledrejection', (e) => { if (view === 'ifcview') ivFail('Erro: ' + ((e.reason && e.reason.message) || e.reason)); });
$('#fView').addEventListener('change', async (e) => {
  const fs = [...e.target.files]; e.target.value = ''; if (!fs.length) return;
  const v = ivEnsure();
  const limit = /Android/i.test(navigator.userAgent) ? 250 * 1048576 : 800 * 1048576;
  for (const f of fs) {
    if (f.size > limit) { ivFail(`${f.name} tem ${(f.size / 1048576).toFixed(0)} MB, grande demais para este aparelho. Exporte do Revit só a disciplina que precisa (ou com menos detalhe).`); continue; }
    try { localStorage.setItem('iv-loading', f.name); } catch (x) {}
    try { await v.load(f, (m) => ($('#ivStatus').textContent = m)); }
    catch (err) { console.error(err); ivFail('Não consegui abrir ' + f.name + ': ' + (err && err.message || err) + '. Tente o Modo leve.'); }
    try { localStorage.removeItem('iv-loading'); } catch (x) {}
  }
  ivRender();
});
$('#ivModels').addEventListener('click', (e) => { const li = e.target.closest('li'); if (!li) return; const m = viewer.state.models[+li.dataset.i]; if (e.target.closest('.del')) { viewer.removeModel(m); return; } if (e.target.tagName === 'INPUT') viewer.setModelVisible(m, e.target.checked); });
$('#ivCats').addEventListener('click', (e) => { const li = e.target.closest('li'); if (li && e.target.tagName === 'INPUT') viewer.setCat(li.dataset.cat, e.target.checked); });
$('#ivConn').addEventListener('click', (e) => { const li = e.target.closest('li.go'); if (li) viewer.selectKind(li.dataset.sys, li.dataset.kind); });
$('#ivDrawer').onclick = () => { const o = $('#vIfc').classList.toggle('open'); $('#ivDrawer').textContent = o ? 'Painel ▼' : 'Painel ▲'; $('#ivDrawer').setAttribute('aria-expanded', o); setTimeout(() => viewer && viewer.resize(), 60); };
$('#ivFit').onclick = () => viewer && viewer.fit('iso'); $('#ivTop').onclick = () => viewer && viewer.fit('top'); $('#ivFront').onclick = () => viewer && viewer.fit('front');
$('#ivEdges').onchange = (e) => viewer && viewer.setEdges(e.target.checked);
$('#ivZoom').onclick = () => viewer && viewer.state.sel.length && viewer.zoomTo(viewer.state.sel);
const qa = (id, f) => ($(id).onclick = () => { if (viewer) { f(viewer); ivRender(); } });
qa('#qHide', (v) => v.hideSelected()); qa('#qSame', (v) => v.hideSame()); qa('#qCat', (v) => v.hideCategory()); qa('#qIso', (v) => v.isolateSelected());
qa('#qZoom', (v) => v.state.sel.length && v.zoomTo(v.state.sel)); qa('#qUndo', (v) => v.undo()); qa('#qAll', (v) => v.showAll());
function quickBar() {
  if (!viewer) return; const V = viewer.state, n = V.sel.length, hid = viewer.hiddenCount(), q = $('#ivQuick');
  q.hidden = !(n || hid);
  $('#qName').textContent = n === 1 ? (V.sel[0].kind || V.sel[0].name.split(':')[0] || V.sel[0].cat) + (V.sel[0].sys ? ' · ' + V.sel[0].sys : '') : n > 1 ? n + ' peças' : '';
  $('#qName').hidden = !n;
  ['#qHide', '#qSame', '#qCat', '#qIso', '#qZoom'].forEach((id) => ($(id).hidden = !n));
  $('#qUndo').hidden = !viewer.canUndo(); $('#qAll').hidden = !hid; $('#qAll').textContent = 'Mostrar tudo (' + hid + ')';
}
$('#ivHide').onclick = () => viewer && viewer.hideSelected(); $('#ivIsolate').onclick = () => viewer && viewer.isolateSelected(); $('#ivShowAll').onclick = () => viewer && viewer.showAll();

// ---------- abas ----------
let view = 'plan';
let lastLoc = 'plan';
function showView(v) {
  view = v; if (v !== 'ifcview') lastLoc = v;
  document.querySelectorAll('#tabs button').forEach((b) => b.classList.toggle('on', b.dataset.v === v));
  document.querySelectorAll('#mainTabs button').forEach((b) => b.classList.toggle('on', (b.dataset.app === 'ifc') === (v === 'ifcview')));
  $('#vPlan').hidden = v !== 'plan'; $('#vWall').hidden = v !== 'wall'; $('#vSim').hidden = v !== 'sim'; $('#vAr').hidden = v !== 'ar'; $('#vIfc').hidden = v !== 'ifcview';
  document.body.classList.toggle('viewing', v === 'ifcview');
  if (v === 'ifcview') { ivEnsure(); setTimeout(() => viewer.resize(), 50); }
  if (v === 'wall') drawWall();
  if (v === 'sim') buildSim();
  if (v === 'ar') arInfo();
}
$('#mainTabs').addEventListener('click', (e) => { const b = e.target.closest('button'); if (!b) return; if (mode) setMode(null); showView(b.dataset.app === 'ifc' ? 'ifcview' : lastLoc); });
$('#tabs').addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) { if (mode) setMode(null); showView(b.dataset.v); } });

// ---------- vista da parede (elevação com cotas) ----------
function drawWall() {
  const w = activeWall(), fig = $('#wallFig');
  if (!w || !upmOf(w)) { $('#wallTitle').textContent = 'Escolha uma parede (e calibre a escala)'; fig.innerHTML = ''; $('#wallTbl').innerHTML = ''; return; }
  const L = wallLen(w), H = S.ceil, P = wallPts(w);
  $('#wallTitle').textContent = w.name + ' · ' + fmt(L) + ' m · vista de frente';
  const W = fig.clientWidth || 800, Hh = fig.clientHeight || 400, m = { l: 56, r: 24, t: 24, b: 64 };
  const k = Math.min((W - m.l - m.r) / L, (Hh - m.t - m.b) / H);
  const X = (s) => m.l + s * k, Y = (h) => m.t + (H - h) * k, fy = Y(0);
  let g = `<rect x="${X(0)}" y="${Y(H)}" width="${L * k}" height="${H * k}" fill="#f3f4f6" stroke="#9aa3b0"/>`;
  g += `<line x1="${X(0) - 10}" y1="${fy}" x2="${X(L) + 10}" y2="${fy}" stroke="#ea5b0c" stroke-width="3"/>`;
  g += `<text x="${X(0)}" y="${Y(H) - 8}" font-size="13" font-weight="700" fill="#1d5fd1">A</text><text x="${X(L)}" y="${Y(H) - 8}" font-size="13" font-weight="700" fill="#1d5fd1" text-anchor="end">B</text>`;
  for (let h = 0.5; h < H; h += 0.5) g += `<line x1="${X(0)}" x2="${X(L)}" y1="${Y(h)}" y2="${Y(h)}" stroke="#e1e4e8"/><text x="${X(0) - 6}" y="${Y(h) + 4}" font-size="11" fill="#5f6673" text-anchor="end">${fmt(h, 1)}</text>`;
  const small = W < 520;
  for (const l of wallLines(w)) g += `<line x1="${X(l.s1)}" y1="${Y(l.h1)}" x2="${X(l.s2)}" y2="${Y(l.h2)}" stroke="${l.color}" stroke-width="4" stroke-linecap="round" opacity=".75"><title>${esc(l.name)}</title></line>`;
  P.forEach((p, i) => {
    const x = X(p.s), y = Y(p.hl), c = T(p.type).c;
    g += `<line x1="${x}" y1="${fy}" x2="${x}" y2="${y}" stroke="${c}" stroke-dasharray="3 3"/>`;
    g += `<line x1="${x - 9}" y1="${y}" x2="${x + 9}" y2="${y}" stroke="${c}" stroke-width="2"/><line x1="${x}" y1="${y - 9}" x2="${x}" y2="${y + 9}" stroke="${c}" stroke-width="2"/><circle cx="${x}" cy="${y}" r="6" fill="none" stroke="${c}" stroke-width="2"/>`;
    g += `<text x="${x + 9}" y="${y - 9}" font-size="12" font-weight="700" fill="${c}">#${p.id}${small ? '' : ' h ' + fmt(p.hl)}</text>`;
    g += `<line x1="${x}" y1="${fy}" x2="${x}" y2="${fy + 8}" stroke="#16181d"/><text transform="translate(${x + 4},${fy + 12 + (i % 2) * 0}) rotate(90)" font-size="11" fill="#16181d">${fmt(p.s)}</text>`;
  });
  g += `<text x="${X(L / 2)}" y="${Hh - 6}" font-size="12" fill="#5f6673" text-anchor="middle">distâncias em metros a partir do canto A · alturas a partir do piso local</text>`;
  fig.innerHTML = `<svg viewBox="0 0 ${W} ${Hh}" role="img" aria-label="Vista da parede com pontos">${g}</svg>`;
  const off = Number(S.floorOff) || 0;
  $('#wallTbl').innerHTML = `<thead><tr><th>#</th><th>Tipo</th><th class="n">Do canto A (m)</th><th class="n">Altura piso acabado (m)</th><th class="n">Altura no piso local (m)</th><th>Obs.</th></tr></thead><tbody>` +
    P.map((p) => `<tr><td>${p.id}</td><td><span class="dot" style="display:inline-block;vertical-align:-2px;background:${T(p.type).c}"></span> ${esc(T(p.type).n)}</td><td class="n">${fmt(p.s)}</td><td class="n">${fmt(p.h)}</td><td class="n"><b>${fmt(p.hl)}</b></td><td>${Math.abs(p.d) > 0.4 ? 'a ' + fmt(Math.abs(p.d)) + ' m da parede na planta' : ''}</td></tr>`).join('') +
    `</tbody>` + (off ? `<caption style="caption-side:bottom;text-align:left;padding-top:6px;color:#5f6673">Piso local ${fmt(off, 1)} cm em relação ao piso acabado.</caption>` : '');
}
const roWall = new ResizeObserver(() => { if (view === 'wall') drawWall(); }); roWall.observe($('#wallFig'));
$('#btnPrint').onclick = () => window.print();

// ---------- cena 3D (usada no simulador e no AR) ----------
function makeLabel(text, color) {
  const cv = document.createElement('canvas'); cv.width = 512; cv.height = 128;
  const c = cv.getContext('2d');
  c.fillStyle = 'rgba(255,255,255,.9)'; c.beginPath(); c.roundRect(4, 14, 504, 100, 22); c.fill();
  c.lineWidth = 6; c.strokeStyle = color; c.stroke();
  c.fillStyle = '#111'; c.font = 'bold 54px system-ui,sans-serif'; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillText(text, 256, 66);
  const tex = new THREE.CanvasTexture(cv); tex.colorSpace = THREE.SRGBColorSpace;
  const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, depthTest: false, transparent: true }));
  sp.scale.set(0.32, 0.08, 1); sp.renderOrder = 10; return sp;
}
function lineMat(color, dashed) {
  return dashed ? new THREE.LineDashedMaterial({ color, dashSize: 0.03, gapSize: 0.02 }) : new THREE.LineBasicMaterial({ color });
}
function seg(a, b, mat) { const g = new THREE.BufferGeometry().setFromPoints([a, b]); const l = new THREE.Line(g, mat); l.computeLineDistances(); return l; }
// Eixo local: x ao longo da parede (A->B), y para cima, z saindo da parede (para quem olha).
function buildWallGroup(w, ar) {
  const g = new THREE.Group(), L = wallLen(w), labels = [];
  if (!ar) {
    const wall = new THREE.Mesh(new THREE.PlaneGeometry(L, S.ceil), new THREE.MeshBasicMaterial({ color: 0xe9ebee, side: THREE.DoubleSide }));
    wall.position.set(L / 2, S.ceil / 2, 0); g.add(wall);
    const edge = new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.PlaneGeometry(L, S.ceil)), lineMat(0x9aa3b0));
    edge.position.copy(wall.position); g.add(edge);
  }
  const V = (x, y, z = 0.01) => new THREE.Vector3(x, y, z);
  const base = new THREE.Mesh(new THREE.PlaneGeometry(L, 0.012), new THREE.MeshBasicMaterial({ color: 0xea5b0c, side: THREE.DoubleSide }));
  base.position.set(L / 2, 0.006, 0.012); g.add(base);
  g.add(seg(V(0, 0), V(0, 0.6), lineMat(0x1d5fd1))); g.add(seg(V(L, 0), V(L, 0.6), lineMat(0x1d5fd1)));
  for (const p of wallPts(w)) {
    const col = new THREE.Color(T(p.type).c), m = new THREE.MeshBasicMaterial({ color: col, side: THREE.DoubleSide, depthTest: !ar });
    const mk = new THREE.Group(); mk.position.set(p.s, p.hl, 0.015);
    mk.add(new THREE.Mesh(new THREE.RingGeometry(0.03, 0.04, 40), m));
    mk.add(new THREE.Mesh(new THREE.PlaneGeometry(0.16, 0.005), m));
    mk.add(new THREE.Mesh(new THREE.PlaneGeometry(0.005, 0.16), m));
    mk.children.forEach((c) => (c.renderOrder = 5));
    g.add(mk);
    g.add(seg(V(p.s, 0), V(p.s, p.hl - 0.04), lineMat(col, true)));
    const lb = makeLabel(`#${p.id} h ${fmt(p.hl)}`, T(p.type).c); lb.position.set(p.s, p.hl + 0.1, 0.03); g.add(lb); labels.push(lb);
  }
  for (const l of wallLines(w)) g.add(seg(V(l.s1, l.h1, 0.012), V(l.s2, l.h2, 0.012), lineMat(new THREE.Color(l.color))));
  g.userData.labels = labels; g.userData.L = L;
  return g;
}

// ---------- simulador 3D (Windows) ----------
let sim = null;
function buildSim() {
  const box = $('#simBox');
  if (!sim) {
    const r = new THREE.WebGLRenderer({ antialias: true }); r.setPixelRatio(window.devicePixelRatio || 1);
    box.appendChild(r.domElement);
    const cam = new THREE.PerspectiveCamera(55, 1, 0.01, 100);
    const ctl = new OrbitControls(cam, r.domElement);
    const scene = new THREE.Scene(); scene.background = new THREE.Color(0xdfe3e8);
    sim = { r, cam, ctl, scene, grp: null };
    new ResizeObserver(() => { const w = box.clientWidth, h = box.clientHeight; if (!w || !h) return; r.setSize(w, h); cam.aspect = w / h; cam.updateProjectionMatrix(); }).observe(box);
    r.setAnimationLoop(() => { if (view === 'sim') { ctl.update(); r.render(scene, cam); } });
  }
  if (sim.grp) sim.scene.remove(sim.grp);
  sim.scene.children.filter((c) => c.isGridHelper).forEach((c) => sim.scene.remove(c));
  const w = activeWall(); if (!w || !upmOf(w)) return;
  sim.grp = buildWallGroup(w, false); sim.scene.add(sim.grp);
  const L = sim.grp.userData.L, grid = new THREE.GridHelper(Math.max(6, L + 4), Math.round(Math.max(6, L + 4) * 2), 0xa0a7b2, 0xc7ccd3);
  grid.position.set(L / 2, 0, 0); sim.scene.add(grid);
  if (!sim.framed || sim.framed !== w.id) { sim.framed = w.id; sim.cam.position.set(L / 2, 1.4, Math.max(3.2, L * 1.2 + 1.2)); sim.ctl.target.set(L / 2, 1.2, 0); }
}

// ---------- AR (Android, Chrome WebXR) ----------
let arSupported = false;
const NATIVE = window.LocacaoAndroid;
async function arInfo() {
  const el = $('#arSupport'), btn = $('#btnAr'), w = activeWall();
  if (NATIVE) {
    el.textContent = w && upmOf(w) ? 'AR do celular (ARCore) pronto.' : 'Escolha uma parede (em Paredes do cômodo) para iniciar o AR.';
    btn.disabled = !(w && upmOf(w)); btn.textContent = w ? 'Iniciar AR: ' + w.name : 'Iniciar AR (escolha uma parede)'; return;
  }
  let ok = false;
  try { ok = !!(navigator.xr && (await navigator.xr.isSessionSupported('immersive-ar'))); } catch (e) {}
  arSupported = ok;
  if (!ok) el.textContent = 'No computador não há AR: use as abas Parede e 3D para conferir. A projeção na parede é feita no app do Android.';
  else el.textContent = 'AR disponível neste aparelho.';
  btn.disabled = !(ok && w && upmOf(w));
  btn.textContent = w ? 'Iniciar AR: ' + w.name : 'Iniciar AR (escolha uma parede)';
}
function nativePayload(w) {
  return JSON.stringify({ name: w.name, L: wallLen(w), pts: wallPts(w).map((p) => ({ id: p.id, s: p.s, hl: p.hl, c: T(p.type).c, t: '#' + p.id + ' h ' + fmt(p.hl) })), lines: wallLines(w).map((l) => ({ s1: l.s1, h1: l.h1, s2: l.s2, h2: l.h2, c: l.color })) });
}
$('#btnAr').onclick = () => NATIVE ? NATIVE.startAR(nativePayload(activeWall())) : startAR().catch((e) => { console.error(e); toast('Não foi possível iniciar o AR: ' + e.message); });

let AR = null;
async function startAR() {
  const w = activeWall(); if (!w) return;
  const ov = $('#arOverlay'); ov.hidden = false;
  const session = await navigator.xr.requestSession('immersive-ar', { requiredFeatures: ['hit-test'], optionalFeatures: ['dom-overlay', 'local-floor'], domOverlay: { root: ov } });
  const r = new THREE.WebGLRenderer({ antialias: true, alpha: true }); r.setPixelRatio(window.devicePixelRatio || 1);
  r.setSize(window.innerWidth, window.innerHeight); r.xr.enabled = true; r.xr.setReferenceSpaceType('local');
  r.domElement.style.display = 'none'; document.body.appendChild(r.domElement);
  await r.xr.setSession(session);
  const scene = new THREE.Scene(), cam = new THREE.PerspectiveCamera();
  const reticle = new THREE.Mesh(new THREE.RingGeometry(0.05, 0.065, 40).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0xffffff }));
  reticle.matrixAutoUpdate = false; reticle.visible = false; scene.add(reticle);
  const dotA = new THREE.Mesh(new THREE.SphereGeometry(0.02), new THREE.MeshBasicMaterial({ color: 0x1d5fd1 }));
  const dotB = dotA.clone(); dotA.visible = dotB.visible = false; scene.add(dotA, dotB);
  const viewer = await session.requestReferenceSpace('viewer');
  const hitSrc = await session.requestHitTestSource({ space: viewer });
  AR = { session, r, scene, w, reticle, dotA, dotB, step: 0, A: null, grp: null, hitN: null, showLabels: true, hitSrc };
  const msg = (t) => ($('#arMsg').textContent = t);
  msg('Movimente o celular devagar, apontando para o piso, até aparecer o círculo branco.');

  session.addEventListener('select', () => {
    if (!reticle.visible) return msg('Ainda não achei o piso. Movimente o celular devagar, com boa luz.');
    if (AR.hitN && AR.hitN.y < 0.85) return msg('Isso parece ser a parede. Mire no piso, bem no pé da parede.');
    const pos = new THREE.Vector3().setFromMatrixPosition(reticle.matrix);
    if (AR.step === 0) { AR.A = pos; dotA.position.copy(pos); dotA.visible = true; AR.step = 1; msg('Canto A marcado. Agora toque no pé da parede no canto B (direito).'); }
    else if (AR.step === 1) {
      const A = AR.A, dir = new THREE.Vector3(pos.x - A.x, 0, pos.z - A.z), meas = dir.length();
      if (meas < 0.2) return msg('O canto B está muito perto do A. Toque no outro canto da parede.');
      dir.normalize(); dotB.position.copy(pos); dotB.visible = true;
      const y = new THREE.Vector3(0, 1, 0), z = new THREE.Vector3().crossVectors(dir, y);
      const g = buildWallGroup(AR.w, true); g.matrixAutoUpdate = false;
      g.matrix.makeBasis(dir, y, z).setPosition(A); scene.add(g); AR.grp = g; AR.step = 2;
      g.userData.labels.forEach((l) => (l.visible = AR.showLabels));
      const L = g.userData.L, diff = (meas - L) * 100;
      msg(`Alinhado. Medido ${fmt(meas)} m, projeto ${fmt(L)} m (diferença ${diff >= 0 ? '+' : ''}${fmt(diff, 0)} cm). ` +
        (Math.abs(diff) > 5 ? 'Diferença grande: confira os cantos ou realinhe. ' : '') + 'Confira se a linha laranja está no pé da parede.');
    }
  });
  const stop = (e) => e.preventDefault();
  document.querySelectorAll('.arBtns button').forEach((b) => b.addEventListener('beforexrselect', stop));
  session.addEventListener('end', () => {
    r.setAnimationLoop(null); try { hitSrc.cancel(); } catch (e) {}
    r.dispose(); r.domElement.remove(); ov.hidden = true; AR = null;
  });
  r.setAnimationLoop((t, frame) => {
    if (frame) {
      const ref = r.xr.getReferenceSpace(), hits = frame.getHitTestResults(hitSrc);
      if (hits.length) {
        const pose = hits[0].getPose(ref); reticle.visible = true; reticle.matrix.fromArray(pose.transform.matrix);
        AR.hitN = new THREE.Vector3(0, 1, 0).applyQuaternion(new THREE.Quaternion().setFromRotationMatrix(reticle.matrix));
        if (AR.step === 0 && !AR.A) msg('Toque no pé da parede no canto A (esquerdo), olhando de frente para a parede.');
      } else reticle.visible = false;
      reticle.visible = reticle.visible && AR.step < 2;
    }
    r.render(scene, cam);
  });
}
$('#arRealign').onclick = () => {
  if (!AR) return; if (AR.grp) AR.scene.remove(AR.grp);
  AR.grp = null; AR.step = 0; AR.A = null; AR.dotA.visible = AR.dotB.visible = false;
  $('#arMsg').textContent = 'Toque no pé da parede no canto A (esquerdo).';
};
$('#arLabels').onclick = () => { if (!AR) return; AR.showLabels = !AR.showLabels; AR.grp?.userData.labels.forEach((l) => (l.visible = AR.showLabels)); };
$('#arExit').onclick = () => AR?.session.end();

// ---------- exportar / importar ----------
$('#btnExp').onclick = () => {
  if (NATIVE) return NATIVE.saveFile((S.pdfName.replace(/\.pdf$/i, '') || 'projeto') + '-locacao.json', JSON.stringify(S));
  const blob = new Blob([JSON.stringify(S, null, 1)], { type: 'application/json' });
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob);
  a.download = (S.pdfName.replace(/\.pdf$/i, '') || 'projeto') + '-locacao.json'; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
};
$('#fJson').addEventListener('change', async (e) => {
  const f = e.target.files[0]; if (!f) return;
  try { const j = JSON.parse(await f.text()); if (j.v !== 1 || !Array.isArray(j.walls)) throw new Error('arquivo inválido'); S = Object.assign(blank(), j); candRoom = null; save(); fitAndRender().then(refresh); toast('Projeto importado: ' + S.walls.length + ' paredes, ' + S.pts.length + ' pontos.'); }
  catch (err) { toast('Não consegui importar: ' + err.message); }
  e.target.value = '';
});

refresh();
if (S.pdfName) $('#pdfInfo').textContent = S.src === 'pdf' ? 'Abra de novo: ' + S.pdfName : S.pdfName;
if (S.src === 'ifc' && hasBase()) setTimeout(() => fitAndRender().then(refresh), 50);
planBox.classList.add('nav');
arInfo();
window.__locacao = { get viewer() { return viewer; }, get S() { return S; }, wallPts, wallLen, wallLines };
if (document.body.classList.contains('v-ifc')) showView('ifcview');
