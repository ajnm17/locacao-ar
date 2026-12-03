// Leitor de IFC (formato STEP) enxuto: paredes, pontos (tomadas, interruptores, peças hidráulicas...) e tubulações.
// Não usa WASM: só resolve posicionamentos (IfcLocalPlacement) e extrusões simples. Cobre exportações típicas do Revit/ArchiCAD.

const TERMINALS = {
  IFCOUTLET: 'outlet', IFCSWITCHINGDEVICE: 'switch', IFCELECTRICDISTRIBUTIONBOARD: 'board', IFCLIGHTFIXTURE: 'light',
  IFCCOMMUNICATIONSAPPLIANCE: 'data', IFCAUDIOVISUALAPPLIANCE: 'data', IFCJUNCTIONBOX: 'junction', IFCELECTRICAPPLIANCE: 'appliance',
  IFCSANITARYTERMINAL: 'sanitary', IFCWASTETERMINAL: 'waste', IFCSTACKTERMINAL: 'waste', IFCVALVE: 'valve',
  IFCFLOWTERMINAL: 'other', IFCSENSOR: 'other', IFCALARM: 'other', IFCFIRESUPPRESSIONTERMINAL: 'other',
};
const PIPES = new Set(['IFCPIPESEGMENT', 'IFCFLOWSEGMENT', 'IFCCABLESEGMENT', 'IFCCABLECARRIERSEGMENT', 'IFCDUCTSEGMENT']);
const WALLS = new Set(['IFCWALL', 'IFCWALLSTANDARDCASE']);
const WANT = new Set([...Object.keys(TERMINALS), ...PIPES, ...WALLS, 'IFCSPACE', 'IFCPROJECT', 'IFCRELCONTAINEDINSPATIALSTRUCTURE']);

// Revit/IFC2x3 exporta quase tudo como IFCFLOWTERMINAL: o nome em português diz o que é.
function kindByName(name, kind) {
  const n = String(name).toLowerCase();
  if (kind !== 'other' && kind !== 'sanitary') return kind;
  if (/chuveiro|ducha(?! higi)/.test(n)) return 'shower';
  if (/higi[eê]nica|torneira|flex[ií]vel|metais|misturador/.test(n)) return 'tap';
  if (/ralo|sifonada|sif[aã]o|esg[_ ]|caixa sifon/.test(n)) return 'waste';
  if (/bacia|vaso|lavat[oó]rio|cuba|pia\b|tanque|bid[eê]|mict[oó]rio|sanit/.test(n)) return 'sanitary';
  if (/registro|v[aá]lvula|reg_/.test(n)) return 'valve';
  return kind;
}
const shortName = (n) => String(n).split(':')[0].replace(/^(UT_|USO_ESG_|ESG_|AF_|AQ_)/, '').trim() || String(n);
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = (a) => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
const IDENT = { o: [0, 0, 0], x: [1, 0, 0], y: [0, 1, 0], z: [0, 0, 1] };
const rot = (P, v) => [0, 1, 2].map((k) => P.x[k] * v[0] + P.y[k] * v[1] + P.z[k] * v[2]);
const xf = (P, v) => { const r = rot(P, v); return [P.o[0] + r[0], P.o[1] + r[1], P.o[2] + r[2]]; };
const compose = (P, C) => ({ o: xf(P, C.o), x: rot(P, C.x), y: rot(P, C.y), z: rot(P, C.z) });

function decode(s) {
  if (typeof s !== 'string') return '';
  return s.replace(/\\X2\\([0-9A-Fa-f]+)\\X0\\/g, (_, h) => { let o = ''; for (let i = 0; i + 3 < h.length + 1; i += 4) o += String.fromCharCode(parseInt(h.slice(i, i + 4), 16)); return o; })
    .replace(/\\X\\([0-9A-Fa-f]{2})/g, (_, h) => String.fromCharCode(parseInt(h, 16)))
    .replace(/''/g, "'");
}

function parseList(s) {
  let p = 0;
  const ws = () => { while (p < s.length && s.charCodeAt(p) <= 32) p++; };
  function val() {
    ws();
    const c = s[p];
    if (c === '(') {
      p++; const arr = [];
      for (;;) { ws(); if (p >= s.length) break; if (s[p] === ')') { p++; break; } arr.push(val()); ws(); if (s[p] === ',') p++; }
      return arr;
    }
    if (c === "'") {
      p++; const st = p;
      for (;;) { const q = s.indexOf("'", p); if (q < 0) { p = s.length; break; } if (s[q + 1] === "'") { p = q + 2; continue; } p = q + 1; return decode(s.slice(st, q)); }
      return decode(s.slice(st));
    }
    if (c === '#') { p++; const st = p; while (s.charCodeAt(p) >= 48 && s.charCodeAt(p) <= 57) p++; return { r: +s.slice(st, p) }; }
    if (c === '.') { const q = s.indexOf('.', p + 1); const e = s.slice(p + 1, q); p = q + 1; return { e }; }
    if (c === '$' || c === '*') { p++; return null; }
    const st = p;
    while (p < s.length && /[A-Za-z0-9_+\-.]/.test(s[p])) p++;
    const tok = s.slice(st, p);
    if (s[p] === '(' && /^[A-Za-z]/.test(tok)) { const v = val(); return { t: tok, v }; }
    return Number(tok);
  }
  return val();
}

export function parseIfc(text) {
  const di = text.indexOf('DATA;');
  const body = di >= 0 ? text.slice(di + 5) : text;
  const raw = new Map(); const byName = new Map();
  const n = body.length;
  let i = 0;
  while (i < n) {
    const h = body.indexOf('#', i);
    if (h < 0) break;
    // fim da instrução (respeitando aspas)
    let j = h, q = false;
    for (; j < n; j++) { const c = body.charCodeAt(j); if (c === 39) q = !q; else if (c === 59 && !q) break; }
    const eq = body.indexOf('=', h);
    if (eq < 0 || eq > j) { i = j + 1; continue; }
    const id = parseInt(body.slice(h + 1, eq), 10);
    let a = eq + 1; while (body.charCodeAt(a) <= 32) a++;
    const par = body.indexOf('(', a);
    if (par < 0 || par > j) { i = j + 1; continue; }
    const name = body.slice(a, par).trim().toUpperCase();
    if (name) {
      raw.set(id, [name, body.slice(par + 1, body.lastIndexOf(')', j))]);
      if (WANT.has(name)) { let l = byName.get(name); if (!l) byName.set(name, (l = [])); l.push(id); }
    }
    i = j + 1;
  }
  const cache = new Map();
  const E = (id) => {
    if (id == null) return null;
    let e = cache.get(id); if (e) return e;
    const r = raw.get(id); if (!r) return null;
    e = { n: r[0], a: parseList('(' + r[1] + ')') || [] }; cache.set(id, e); return e;
  };
  const R = (x) => (x && x.r != null ? x.r : null);
  const num = (x) => (typeof x === 'number' ? x : x && x.v ? num(x.v[0] ?? x.v) : NaN);
  const pad3 = (a) => [num(a[0]) || 0, num(a[1]) || 0, num(a[2]) || 0];
  const ptOf = (id) => { const e = E(id); return e && e.a[0] ? pad3(e.a[0]) : [0, 0, 0]; };

  // unidade de comprimento
  let scale = 1;
  const SI = { MILLI: 0.001, CENTI: 0.01, DECI: 0.1, KILO: 1000 };
  const siScale = (u) => (u && u.n === 'IFCSIUNIT' ? (u.a[2] && SI[u.a[2].e]) || 1 : 1);
  try {
    const prj = (byName.get('IFCPROJECT') || [])[0];
    const ua = E(R(E(prj).a[8]));
    for (const ur of ua.a[0] || []) {
      const u = E(R(ur)); if (!u) continue;
      if (u.n === 'IFCSIUNIT' && u.a[1]?.e === 'LENGTHUNIT') scale = siScale(u);
      else if (u.n === 'IFCCONVERSIONBASEDUNIT' && u.a[1]?.e === 'LENGTHUNIT') {
        const m = E(R(u.a[3])); scale = num(m.a[0]) * siScale(E(R(m.a[1])));
      }
    }
  } catch (e) { scale = 1; }

  // posicionamentos
  const axis = (id) => {
    const e = E(id); if (!e) return IDENT;
    const o = ptOf(R(e.a[0]));
    let z = [0, 0, 1], xr = [1, 0, 0];
    if (e.n === 'IFCAXIS2PLACEMENT3D') {
      if (e.a[1]) z = norm(pad3(E(R(e.a[1])).a[0]));
      if (e.a[2]) xr = pad3(E(R(e.a[2])).a[0]);
    } else if (e.a[1]) xr = pad3(E(R(e.a[1])).a[0]);
    const d = dot(xr, z); const x = norm([xr[0] - d * z[0], xr[1] - d * z[1], xr[2] - d * z[2]]);
    return { o, x, y: cross(z, x), z };
  };
  const pcache = new Map();
  const lp = (id) => {
    if (id == null) return IDENT;
    if (pcache.has(id)) return pcache.get(id);
    const e = E(id); let P = IDENT;
    if (e && e.n === 'IFCLOCALPLACEMENT') P = compose(e.a[0] ? lp(R(e.a[0])) : IDENT, axis(R(e.a[1])));
    pcache.set(id, P); return P;
  };

  // geometria
  const curvePts = (id) => {
    const e = E(id); if (!e) return [];
    if (e.n === 'IFCPOLYLINE') return (e.a[0] || []).map((r) => ptOf(R(r)));
    if (e.n === 'IFCINDEXEDPOLYCURVE') { const l = E(R(e.a[0])); return l ? (l.a[0] || []).map(pad3) : []; }
    return [];
  };
  const profilePts = (id) => {
    const e = E(id); if (!e) return [];
    const pos = e.a[2] && R(e.a[2]) ? axis(R(e.a[2])) : IDENT;
    if (/^IFCRECTANGLE(HOLLOW)?PROFILEDEF$/.test(e.n)) { const X = num(e.a[3]) / 2, Y = num(e.a[4]) / 2; return [[-X, -Y, 0], [X, -Y, 0], [X, Y, 0], [-X, Y, 0]].map((p) => xf(pos, p)); }
    if (/^IFCCIRCLE(HOLLOW)?PROFILEDEF$/.test(e.n)) return [xf(pos, [0, 0, 0])];
    if (/^IFCARBITRARY/.test(e.n)) return curvePts(R(e.a[2]));
    return [];
  };
  const solidOf = (id) => { // desembrulha recortes booleanos
    let e = E(id);
    for (let k = 0; e && /^IFCBOOLEAN/.test(e.n) && k < 5; k++) e = E(R(e.a[1]));
    return e && e.n === 'IFCEXTRUDEDAREASOLID' ? e : null;
  };
  const reps = (el) => {
    const pds = E(R(el.a[6])); if (!pds) return [];
    return (pds.a[2] || []).map((r) => E(R(r))).filter(Boolean);
  };
  const extrusion = (el, P) => { // devolve {c0, c1, pts} em coordenadas do mundo (brutas)
    for (const r of reps(el)) {
      for (const it of r.a[3] || []) {
        const s = solidOf(R(it)); if (!s) continue;
        const sp = axis(R(s.a[1])); const dir = norm(pad3(E(R(s.a[2])).a[0])); const depth = num(s.a[3]);
        const pp = profilePts(R(s.a[0])); if (!pp.length) continue;
        const cen = [0, 1, 2].map((k) => pp.reduce((t, p) => t + p[k], 0) / pp.length);
        const W = (v) => xf(P, xf(sp, v));
        const far = (v) => [v[0] + dir[0] * depth, v[1] + dir[1] * depth, v[2] + dir[2] * depth];
        return { c0: W(cen), c1: W(far(cen)), pts: [...pp.map(W), ...pp.map((p) => W(far(p)))] };
      }
    }
    return null;
  };
  const axisCurve = (el, P) => {
    for (const r of reps(el)) {
      if (String(r.a[1]).toLowerCase() !== 'axis') continue;
      for (const it of r.a[3] || []) { const c = curvePts(R(it)); if (c.length >= 2) return [xf(P, c[0]), xf(P, c[c.length - 1])]; }
    }
    return null;
  };

  // pavimentos
  const contained = new Map();
  for (const id of byName.get('IFCRELCONTAINEDINSPATIALSTRUCTURE') || []) {
    const e = E(id); const st = R(e.a[5]);
    for (const r of e.a[4] || []) contained.set(R(r), st);
  }
  const storeys = []; const stIndex = new Map();
  const storeyOf = (elId) => {
    const sid = contained.get(elId); if (sid == null) return -1;
    if (stIndex.has(sid)) return stIndex.get(sid);
    const s = E(sid); let idx = -1;
    if (s && s.n === 'IFCBUILDINGSTOREY') { idx = storeys.length; storeys.push({ name: s.a[2] || ('Pavimento ' + (idx + 1)), z: lp(R(s.a[5])).o[2] * scale }); }
    stIndex.set(sid, idx); return idx;
  };

  const out = { scale, storeys, items: [], walls: [], spaces: [], skipped: 0 };
  const S = (v) => v.map((x) => x * scale);
  for (const [cls, kind] of Object.entries(TERMINALS)) {
    for (const id of byName.get(cls) || []) {
      try {
      const el = E(id); const P = lp(R(el.a[5])); const w = S(P.o); const si = storeyOf(id);
      out.items.push({ id, cls, kind: kindByName(el.a[2], kind), name: shortName(el.a[2] || el.a[4] || cls), x: w[0], y: w[1], z: w[2], st: si, hl: w[2] - (si >= 0 ? storeys[si].z : 0) });
      } catch (e) { out.skipped++; }
    }
  }
  for (const cls of PIPES) {
    for (const id of byName.get(cls) || []) {
      try {
      const el = E(id); const P = lp(R(el.a[5]));
      let a = axisCurve(el, P), b;
      if (a) { b = a[1]; a = a[0]; } else { const ex = extrusion(el, P); if (!ex) { out.skipped++; continue; } a = ex.c0; b = ex.c1; }
      const A = S(a), B = S(b); const si = storeyOf(id); const z0 = si >= 0 ? storeys[si].z : 0;
      out.items.push({ id, cls, kind: cls === 'IFCCABLESEGMENT' ? 'cable' : (cls === 'IFCPIPESEGMENT' || cls === 'IFCFLOWSEGMENT') ? 'pipe' : 'other-seg', name: String(el.a[2] || el.a[4] || cls), sys: String(el.a[2] || '').split(':')[1] || '', x: A[0], y: A[1], z: A[2], st: si, hl: A[2] - z0, seg: [A[0], A[1], A[2] - z0, B[0], B[1], B[2] - z0] });
      } catch (e) { out.skipped++; }
    }
  }
  for (const cls of WALLS) {
    for (const id of byName.get(cls) || []) {
      try {
      const el = E(id); const P = lp(R(el.a[5])); const ex = extrusion(el, P); const ac = axisCurve(el, P);
      if (!ex && !ac) { out.skipped++; continue; }
      let A, B, t = 0.15, z0 = 0, z1 = 2.8;
      if (ex) {
        const pts = ex.pts.map(S);
        // direção da parede = lado do retângulo envolvente de menor área
        const ext = (ux, uy, o) => { let a = 1e9, b = -1e9, c = 1e9, d = -1e9, e = 1e9, f = -1e9; for (const p of pts) { const s = (p[0] - o[0]) * ux + (p[1] - o[1]) * uy, q = -(p[0] - o[0]) * uy + (p[1] - o[1]) * ux; a = Math.min(a, s); b = Math.max(b, s); c = Math.min(c, q); d = Math.max(d, q); e = Math.min(e, p[2]); f = Math.max(f, p[2]); } return [a, b, c, d, e, f]; };
        let bestA = Infinity, ux = 1, uy = 0, pa = pts[0];
        const many = pts.length > 60;
        for (let u = 0; u < pts.length; u++) for (let v = u + 1; v < (many ? Math.min(u + 2, pts.length) : pts.length); v++) {
          const dx = pts[v][0] - pts[u][0], dy = pts[v][1] - pts[u][1], L = Math.hypot(dx, dy); if (L < 1e-6) continue;
          const x = ext(dx / L, dy / L, pts[u]), area = (x[1] - x[0]) * (x[3] - x[2]);
          if (area < bestA - 1e-9) { bestA = area; ux = dx / L; uy = dy / L; pa = pts[u]; }
        }
        const [smin, smax, pmin, pmax, zmin, zmax] = ext(ux, uy, pa);
        const pm = (pmin + pmax) / 2; t = pmax - pmin; z0 = zmin; z1 = zmax;
        A = [pa[0] + ux * smin - uy * pm, pa[1] + uy * smin + ux * pm]; B = [pa[0] + ux * smax - uy * pm, pa[1] + uy * smax + ux * pm];
      }
      if (ac) { const a = S(ac[0]), b = S(ac[1]); A = [a[0], a[1]]; B = [b[0], b[1]]; }
      if (Math.hypot(B[0] - A[0], B[1] - A[1]) < 0.2) { out.skipped++; continue; }
      const si = storeyOf(id); const sz = si >= 0 ? storeys[si].z : 0;
      out.walls.push({ id, name: String(el.a[2] || 'Parede'), a: A, b: B, t, h: ex ? (Math.max(0, z1 - z0) || 2.8) : 2.8, zb: ex ? z0 : sz, st: si });
      } catch (e) { out.skipped++; }
    }
  }
  for (const id of byName.get('IFCSPACE') || []) {
    try {
    const el = E(id); const P = lp(R(el.a[5])); const ex = extrusion(el, P);
    if (!ex || ex.pts.length < 6) continue;
    const half = ex.pts.length / 2; const poly = ex.pts.slice(0, half).map((p) => [p[0] * scale, p[1] * scale]);
    const name = String(el.a[7] || el.a[2] || '').trim() || ('Cômodo ' + (out.spaces.length + 1));
    out.spaces.push({ id, name, poly, z: P.o[2] * scale });
    } catch (e) { out.skipped++; }
  }
  return out;
}
