import puppeteer from 'puppeteer-core';
const b = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', headless: 'new', args: ['--no-sandbox'] });
const log = (...a) => console.log(...a);
async function newPage() { const ctx = await b.createBrowserContext(); const p = await ctx.newPage(); await p.setViewport({ width: 1366, height: 860 }); p._errs = []; p.on('pageerror', e => p._errs.push('PAGEERR ' + e.message)); p.on('console', m => { if (m.type()==='error') p._errs.push('console ' + m.text()); }); await p.goto('file:///home/user/locacao-ar/dist/index.html'); return p; }
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
// A) só IFC
let p = await newPage();
await (await p.$('#fIfcHid')).uploadFile('/home/user/real/hidro.ifc'); await sleep(2500);
log('A info:', await p.$eval('#ifcInfo', e => e.textContent), '| toast:', await p.$eval('#toast', e => e.textContent));
log('A cands:', await p.$$eval('#candList li', l => l.map(x => x.innerText.replace(/\n/g,' | '))));
log('A hint:', await p.$eval('#candHint', e => e.textContent));
await p.screenshot({ path: 'shots/real-ifc.png' });
await p.click('#btnUseWalls'); await sleep(500);
log('A walls:', await p.$$eval('#wallList li', l => l.map(x => x.innerText.replace(/\n/g,' | '))));
await p.click('#tabs button[data-v=wall]'); await sleep(500); await p.screenshot({ path: 'shots/real-wall.png' });
log('A errs:', p._errs.join('\n') || 'none');
await p.close();
// B) PDF + IFC alinhado
p = await newPage();
await (await p.$('#fPdf')).uploadFile('/home/user/real/hidro.pdf');
await p.waitForFunction(() => document.querySelector('#pdfCv').width > 100, { timeout: 15000 }); await sleep(600);
await (await p.$('#fIfcHid')).uploadFile('/home/user/real/hidro.ifc'); await sleep(2500);
await p.select('#srcSel', 'pdf'); await sleep(1200);
log('B reg options:', await p.$$eval('#regA option', o => o.map(x => x.textContent)));
await p.screenshot({ path: 'shots/real-pdf0.png' });
const k = 72 / 220; // px (220 dpi) -> pt
async function clickPdf(xpt, ypt) { const r = await p.$eval('#ovCv', e => { const bb = e.getBoundingClientRect(); return { l: bb.left, t: bb.top, w: bb.width }; }); const PW = 247.44; const z = r.w / PW; await p.mouse.click(r.l + xpt * z, r.t + ypt * z); await sleep(120); }
const opts = await p.$$eval('#regA option', o => o.map(x => [x.value, x.textContent]));
const bacia = opts.find(o => /Bacia/.test(o[1]))[0], chuv = opts.find(o => /Chuveiro/.test(o[1]))[0];
await p.select('#regA', bacia); await p.select('#regB', chuv);
await p.click('#btnReg'); await clickPdf(340 * k, 144 * k); await clickPdf(515 * k, 398 * k); await sleep(500);
log('B reg:', await p.$eval('#regInfo', e => e.textContent), '|', await p.$eval('#scaleInfo', e => e.textContent));
await p.screenshot({ path: 'shots/real-pdf1.png' });
await p.click('#btnDetect'); await sleep(2000);
log('B detect:', await p.$eval('#toast', e => e.textContent));
log('B cands:', await p.$$eval('#candList li', l => l.map(x => x.innerText.replace(/\n/g,' | '))));
await p.screenshot({ path: 'shots/real-pdf2.png' });
log('B errs:', p._errs.join('\n') || 'none');
await b.close();
