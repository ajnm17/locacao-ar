import { build } from 'esbuild';
import fs from 'fs';
const VER = JSON.parse(fs.readFileSync('package.json', 'utf8')).version;
const r = await build({ entryPoints: ['src/app.js'], bundle: true, format: 'esm', minify: true, write: false, target: 'chrome110', logLevel: 'warning' });
const js = r.outputFiles[0].text.replace(/<\/script/gi, '<\\/script');
const worker = fs.readFileSync('node_modules/pdfjs-dist/build/pdf.worker.min.mjs').toString('base64');
const wasm = fs.readFileSync('node_modules/web-ifc/web-ifc.wasm').toString('base64');
const tpl = fs.readFileSync('src/index.html', 'utf8');
fs.mkdirSync('dist', { recursive: true });
// loc = Locação AR (PDF/IFC/planta/parede/3D/AR; não precisa do motor web-ifc); ifc = Visualizador IFC (não precisa do pdf.js worker)
for (const [name, variant, title] of [['loc', 'v-loc', 'Locação AR'], ['ifc', 'v-ifc', 'Visualizador IFC']]) {
  const html = tpl.replace('/*CSS*/', () => fs.readFileSync('src/style.css', 'utf8'))
    .replace('/*WORKER*/', () => (name === 'ifc' ? '' : worker))
    .replace('/*WASM*/', () => (name === 'loc' ? '' : wasm))
    .replace('<script>/*APP*/</script>', () => '<script type="module">' + js + '</script>')
    .replace(/%VARIANT%/g, variant).replace(/%VER%/g, VER).replace(/%TITLE%/g, title);
  fs.writeFileSync(`dist/${name}.html`, html);
  console.log(name, VER, (html.length / 1024 / 1024).toFixed(2), 'MB');
}
