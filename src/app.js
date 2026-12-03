import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import * as pdfjs from 'pdfjs-dist/build/pdf.mjs';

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
  ['ou', 'Outro', 1.00, '#546e7a'],
].map(([k, n, h, c]) => ({ k, n, h, c }));
const T = (k) => TYPES.find((t) => t.k === k) || TYPES[TYPES.length - 1];

// ---------- estado ----------
const KEY = 'locacao-ar-v1';
const blank = () => ({ v: 1, upm: null, walls: [], pts: [], ceil: 2.8, floorOff: 0, active: null, nid: 1, page: 1, pdfName: '' });
let S = blank();
try { const j = JSON.parse(localStorage.getItem(KEY)); if (j && j.v === 1) S = Object.assign(blank(), j); } catch (e) {}
const save = () => { try { localStorage.setItem(KEY, JSON.stringify(S)); } catch (e) {} };

const wallById = (id) => S.walls.find((w) => w.id === id);
const activeWall = () => wallById(S.active);
const dist = (a, b) => Math.hypot(b.x - a.x, b.y - a.y);
const wallLen = (w) => (S.upm ? dist(w.a, w.b) / S.upm : NaN);
function proj(w, p) {
  const L = dist(w.a, w.b) || 1, ux = (w.b.x - w.a.x) / L, uy = (w.b.y - w.a.y) / L;
  const dx = p.x - w.a.x, dy = p.y - w.a.y;
  return { s: (dx * ux + dy * uy) / S.upm, d: (ux * dy - uy * dx) / S.upm };
}
const hLocal = (p) => p.h - (Number(S.floorOff) || 0) / 100;
const wallPts = (w) => S.pts.filter((p) => p.wallId === w.id).map((p) => ({ ...p, ...proj(w, p), hl: hLocal(p) })).sort((a, b) => a.s - b.s);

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
  page = await pdf.getPage(S.page);
  const vp = page.getViewport({ scale: 1 }); pw = vp.width; ph = vp.height;
  if (fit) zoom = Math.max(0.1, (planBox.clientWidth - 40) / pw);
  $('#planEmpty').hidden = true;
  await render();
}
async function render() {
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
function setZoom(z, cx, cy) {
  if (!page) return;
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
function draw() {
  const c = ovCv.getContext('2d');
  c.setTransform(1, 0, 0, 1, 0, 0); c.clearRect(0, 0, ovCv.width, ovCv.height);
  if (!page) return;
  c.setTransform(rScale, 0, 0, rScale, 0, 0);
  const px = 1 / zoom; // 1 pixel de tela em unidades do PDF
  c.lineCap = 'round';
  for (const w of S.walls.filter((w) => (w.page || 1) === S.page)) {
    const act = w.id === S.active;
    c.strokeStyle = act ? '#1d5fd1' : 'rgba(29,95,209,.45)'; c.lineWidth = (act ? 5 : 3) * px;
    c.beginPath(); c.moveTo(w.a.x, w.a.y); c.lineTo(w.b.x, w.b.y); c.stroke();
    label(c, 'A', w.a, '#1d5fd1', px); label(c, 'B', w.b, '#1d5fd1', px);
    if (act) { const m = { x: (w.a.x + w.b.x) / 2, y: (w.a.y + w.b.y) / 2 }; label(c, w.name, m, '#1d5fd1', px, true); }
  }
  for (const p of S.pts) {
    const w = wallById(p.wallId); if (!w || (w.page || 1) !== S.page) continue;
    const act = w.id === S.active;
    if (act && S.upm) { // linha até a parede
      const pr = proj(w, p), L = dist(w.a, w.b), t = (pr.s * S.upm) / L;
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
  if (S.scaleLine && (S.scaleLine.page || 1) === S.page) {
    const [a, b] = S.scaleLine.pts;
    c.strokeStyle = '#ea5b0c'; c.lineWidth = 2 * px; c.setLineDash([6 * px, 4 * px]);
    c.beginPath(); c.moveTo(a.x, a.y); c.lineTo(b.x, b.y); c.stroke(); c.setLineDash([]);
  }
  if (mode && (mode.k === 'scale' || mode.k === 'wall') && mode.pts.length) {
    const a = mode.pts[0], b = mode.pts[1] || (hover && snap(a, hover));
    c.fillStyle = '#ea5b0c'; c.beginPath(); c.arc(a.x, a.y, 4 * px, 0, 7); c.fill();
    if (b) {
      c.strokeStyle = '#ea5b0c'; c.lineWidth = 2 * px;
      c.beginPath(); c.moveTo(a.x, a.y); c.lineTo(b.x, b.y); c.stroke();
      if (S.upm && mode.k === 'wall') label(c, fmt(dist(a, b) / S.upm) + ' m', b, '#ea5b0c', px, true);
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
  mode = m;
  const msgs = {
    scale: () => (mode.pts.length ? 'Clique no 2º ponto da medida conhecida' : 'Clique no 1º ponto de uma medida conhecida'),
    scaleDist: () => 'Digite a distância real ao lado e clique em Aplicar',
    wall: () => (mode.pts.length ? 'Clique no canto B (direito) da parede' : 'Clique no canto A (esquerdo) da parede'),
    pt: () => 'Clique nos pontos da ' + (activeWall()?.name || 'parede') + ' (' + T($('#ptType').value).n + ')',
  };
  $('#modeBar').hidden = !m; if (m) $('#modeTxt').textContent = msgs[m.k]();
  planBox.classList.toggle('nav', !m);
  if (m) showView('plan');
  draw();
}
$('#modeCancel').onclick = () => { $('#scaleForm').hidden = true; setMode(null); };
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
  if (mode && (mode.k === 'scale' || mode.k === 'wall') && mode.pts.length === 1) { hover = evPt(e); draw(); }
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
      const w = { id: S.nid++, name: 'Parede ' + (S.walls.length + 1), a: mode.pts[0], b: mode.pts[1], page: S.page };
      S.walls.push(w); S.active = w.id; save(); setMode(null); refresh();
      toast(w.name + ' criada' + (S.upm ? ' (' + fmt(wallLen(w)) + ' m)' : ''));
    } else setMode(mode);
  } else if (mode.k === 'pt') addPoint(p);
}

// ---------- escala ----------
$('#btnScale').onclick = () => { if (!page) return toast('Abra um PDF primeiro.'); setMode({ k: 'scale', pts: [] }); };
$('#scaleOk').onclick = () => {
  const d = parseFloat(String($('#scaleDist').value).replace(',', '.'));
  if (!(d > 0) || !mode?.pts) return toast('Digite a distância em metros.');
  S.upm = dist(mode.pts[0], mode.pts[1]) / d;
  $('#scaleForm').hidden = true; save(); setMode(null); refresh(); toast('Escala aplicada.');
};
$('#scaleCancel').onclick = () => { $('#scaleForm').hidden = true; setMode(null); };
$('#scaleDist').addEventListener('keydown', (e) => { if (e.key === 'Enter') $('#scaleOk').click(); });

// ---------- paredes ----------
$('#btnWall').onclick = () => {
  if (!page) return toast('Abra um PDF primeiro.');
  if (!S.upm) toast('Dica: calibre a escala antes, para ver as medidas.');
  setMode({ k: 'wall', pts: [] });
};
$('#wallList').addEventListener('click', (e) => {
  const li = e.target.closest('li'); if (!li) return; const id = +li.dataset.id;
  if (e.target.closest('.del')) {
    const n = S.pts.filter((p) => p.wallId === id).length;
    if (n && !li.dataset.confirm) { li.dataset.confirm = 1; e.target.textContent = 'Apagar ' + n + ' pontos?'; return; }
    S.walls = S.walls.filter((w) => w.id !== id); S.pts = S.pts.filter((p) => p.wallId !== id);
    if (S.active === id) S.active = S.walls[0]?.id ?? null;
  } else if (e.target.tagName !== 'INPUT') S.active = id;
  save(); refresh();
});
$('#wallList').addEventListener('change', (e) => {
  const li = e.target.closest('li'); const w = wallById(+li.dataset.id); if (!w) return;
  w.name = e.target.value.trim() || w.name; save(); refresh();
});
$('#ceil').addEventListener('change', (e) => { S.ceil = parseFloat(e.target.value) || 2.8; save(); refresh(); });
$('#floorOff').addEventListener('change', (e) => { S.floorOff = parseFloat(e.target.value) || 0; save(); refresh(); });

// ---------- pontos ----------
const typeSel = $('#ptType');
TYPES.forEach((t) => typeSel.add(new Option(t.n, t.k)));
typeSel.value = S.lastType || 'tb';
const setTypeH = () => { $('#ptH').value = T(typeSel.value).h.toFixed(2); };
setTypeH();
typeSel.addEventListener('change', () => { S.lastType = typeSel.value; save(); setTypeH(); if (mode?.k === 'pt') setMode(mode); });
$('#btnPt').onclick = () => {
  if (!page) return toast('Abra um PDF primeiro.');
  if (!activeWall()) return toast('Crie ou escolha uma parede primeiro.');
  if (!S.upm) return toast('Calibre a escala primeiro.');
  if ((activeWall().page || 1) !== S.page) return toast('A parede ativa está em outra página.');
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
  const w = activeWall(); if (!w || !S.upm) return toast('Precisa de escala e de uma parede ativa.');
  const s = parseFloat(String($('#ptDist').value).replace(',', '.')); if (!Number.isFinite(s)) return toast('Digite a distância do canto A.');
  const L = dist(w.a, w.b), t = (s * S.upm) / L;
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

// ---------- listas laterais ----------
function refresh() {
  $('#scaleInfo').textContent = S.upm ? 'Calibrada: 1 m = ' + fmt(S.upm, 1) + ' unidades do PDF' : 'Não calibrada';
  $('#ceil').value = S.ceil; $('#floorOff').value = S.floorOff;
  $('#wallList').innerHTML = S.walls.map((w) => `<li class="wl ${w.id === S.active ? 'act' : ''}" data-id="${w.id}">
    <span class="dot" style="background:#1d5fd1"></span>
    <span class="t"><input value="${esc(w.name)}" aria-label="Nome da parede"><small>${S.upm ? fmt(wallLen(w)) + ' m' : 'sem escala'} · ${S.pts.filter((p) => p.wallId === w.id).length} pontos · pág. ${w.page || 1}</small></span>
    <button class="del" title="Apagar parede">Apagar</button></li>`).join('') || '<p class="hint">Nenhuma parede ainda.</p>';
  const w = activeWall();
  $('#ptList').innerHTML = !w ? '<p class="hint">Escolha uma parede para ver os pontos.</p>' : !S.upm ? '<p class="hint">Calibre a escala.</p>' :
    wallPts(w).map((p) => {
      const warn = Math.abs(p.d) > 0.4 ? `<small class="warn">a ${fmt(Math.abs(p.d))} m da parede</small>` : '';
      return `<li data-id="${p.id}"><span class="dot" style="background:${T(p.type).c}"></span>
      <span class="t"><b>#${p.id}</b> ${esc(T(p.type).n)}<small>do canto A: ${fmt(p.s)} m</small>${warn}</span>
      <span><input data-f="h" type="number" step="0.01" value="${p.h.toFixed(2)}" title="Altura (m)"> <button class="del" title="Apagar">×</button></span></li>`;
    }).join('') || '<p class="hint">Sem pontos nesta parede.</p>';
  draw();
  if (view === 'wall') drawWall();
  if (view === 'sim') buildSim();
  if (view === 'ar') arInfo();
}

// ---------- abas ----------
let view = 'plan';
function showView(v) {
  view = v;
  document.querySelectorAll('#tabs button').forEach((b) => b.classList.toggle('on', b.dataset.v === v));
  $('#vPlan').hidden = v !== 'plan'; $('#vWall').hidden = v !== 'wall'; $('#vSim').hidden = v !== 'sim'; $('#vAr').hidden = v !== 'ar';
  if (v === 'wall') drawWall();
  if (v === 'sim') buildSim();
  if (v === 'ar') arInfo();
}
$('#tabs').addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) { if (mode) setMode(null); showView(b.dataset.v); } });

// ---------- vista da parede (elevação com cotas) ----------
function drawWall() {
  const w = activeWall(), fig = $('#wallFig');
  if (!w || !S.upm) { $('#wallTitle').textContent = 'Escolha uma parede (e calibre a escala)'; fig.innerHTML = ''; $('#wallTbl').innerHTML = ''; return; }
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
  const w = activeWall(); if (!w || !S.upm) return;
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
    el.textContent = w && S.upm ? 'AR do celular (ARCore) pronto.' : 'Calibre a escala e escolha uma parede para iniciar o AR.';
    btn.disabled = !(w && S.upm); btn.textContent = w ? 'Iniciar AR: ' + w.name : 'Iniciar AR (escolha uma parede)'; return;
  }
  let ok = false;
  try { ok = !!(navigator.xr && (await navigator.xr.isSessionSupported('immersive-ar'))); } catch (e) {}
  arSupported = ok;
  if (!ok) el.textContent = 'No computador não há AR: use as abas Parede e 3D para conferir. A projeção na parede é feita no app do Android.';
  else el.textContent = 'AR disponível neste aparelho.';
  btn.disabled = !(ok && w && S.upm);
  btn.textContent = w ? 'Iniciar AR: ' + w.name : 'Iniciar AR (escolha uma parede)';
}
function nativePayload(w) {
  return JSON.stringify({ name: w.name, L: wallLen(w), pts: wallPts(w).map((p) => ({ id: p.id, s: p.s, hl: p.hl, c: T(p.type).c, t: '#' + p.id + ' h ' + fmt(p.hl) })) });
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
  try { const j = JSON.parse(await f.text()); if (j.v !== 1 || !Array.isArray(j.walls)) throw new Error('arquivo inválido'); S = Object.assign(blank(), j); save(); refresh(); toast('Projeto importado: ' + S.walls.length + ' paredes, ' + S.pts.length + ' pontos.'); }
  catch (err) { toast('Não consegui importar: ' + err.message); }
  e.target.value = '';
});

refresh();
if (S.pdfName) $('#pdfInfo').textContent = 'Abra de novo: ' + S.pdfName;
planBox.classList.add('nav');
arInfo();
window.__locacao = { get S() { return S; }, wallPts, wallLen };
