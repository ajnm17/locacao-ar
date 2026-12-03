import { build } from 'esbuild';
import fs from 'fs';
const r = await build({ entryPoints: ['src/app.js'], bundle: true, format: 'esm', minify: true, write: false, target: 'chrome110', logLevel: 'warning' });
let js = r.outputFiles[0].text.replace(/<\/script/gi, '<\\/script');
const worker = fs.readFileSync('node_modules/pdfjs-dist/build/pdf.worker.min.mjs').toString('base64');
const wasm = fs.readFileSync('node_modules/web-ifc/web-ifc.wasm').toString('base64');
let html = fs.readFileSync('src/index.html', 'utf8');
html = html.replace('/*CSS*/', () => fs.readFileSync('src/style.css', 'utf8'))
  .replace('/*WORKER*/', () => worker)
  .replace('/*WASM*/', () => wasm)
  .replace('<script>/*APP*/</script>', () => '<script type="module">' + js + '</script>');
fs.mkdirSync('dist', { recursive: true });
fs.writeFileSync('dist/index.html', html);
console.log('ok', (html.length/1024/1024).toFixed(2), 'MB');
fs.writeFileSync('index.html', html);
