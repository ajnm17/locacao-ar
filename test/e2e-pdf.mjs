import puppeteer from 'puppeteer-core';
const b = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', headless: 'new', args: ['--no-sandbox'] });
const p = await b.newPage(); await p.setViewport({ width: 1366, height: 860 });
const errs = []; p.on('pageerror', e => errs.push('PAGEERR ' + e.message)); p.on('console', m => { if (m.type()==='error') errs.push('console ' + m.text()); });
await p.goto('file:///home/user/locacao-ar/dist/index.html');
await (await p.$('#fPdf')).uploadFile('/home/user/locacao-ar/test/planta-paredes.pdf');
await p.waitForFunction(() => document.querySelector('#pdfCv').width > 300, { timeout: 15000 });
await new Promise(r => setTimeout(r, 800));
const PW = 1190.55;
async function clickPdf(x, y) { const r = await p.$eval('#ovCv', e => { const b = e.getBoundingClientRect(); return { l: b.left, t: b.top, w: b.width }; }); const z = r.w / PW; await p.mouse.click(r.l + x * z, r.t + y * z); await new Promise(r=>setTimeout(r,100)); }
const u = 56.6929, x0 = 226.77, PH = 841.89, yb = PH - 226.77; // base do retangulo (PDF y-up)-> viewport y-down
const top = PH - (226.77 + 3 * u), bot = PH - 226.77;
// calibrar: 4 m = lado inferior (x0..x0+4u) por fora da parede no meio (usar centro das paredes)
await p.click('#btnScale'); await clickPdf(x0, bot + 60); await clickPdf(x0 + 4 * u, bot + 60);
await p.type('#scaleDist', '4'); await p.click('#scaleOk');
await p.click('#btnDetect'); await new Promise(r => setTimeout(r, 1500));
console.log('toast:', await p.$eval('#toast', e => e.textContent));
console.log('cand:', JSON.stringify(await p.evaluate(() => window.__locacao.S.pdfCand?.walls.map(w => [Math.round(w.a.x), Math.round(w.a.y), Math.round(w.b.x), Math.round(w.b.y), +w.t.toFixed(2)]))));
// desenhar cômodo: 4 cantos internos
await p.type('#roomName', 'Quarto'); await p.click('#btnRoom');
const ix = 0.075 * u, tl = [x0 + ix, top + ix], tr = [x0 + 4 * u - ix, top + ix], br = [x0 + 4 * u - ix, bot - ix], bl = [x0 + ix, bot - ix];
for (const q of [tl, tr, br, bl]) await clickPdf(q[0], q[1]);
await p.click('#modeDone'); await new Promise(r => setTimeout(r, 400));
console.log('cands:', await p.$$eval('#candList li, #candNone li', l => l.map(x => x.innerText.replace(/\n/g,' | '))));
await p.screenshot({ path: 'shots/pdf-detect.png' });
console.log(errs.join('\n') || 'no errors');
await b.close();
