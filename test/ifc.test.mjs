import fs from 'fs';
import { parseIfc } from '../src/ifc.js';
const r = parseIfc(fs.readFileSync(new URL('./teste.ifc', import.meta.url), 'utf8'));
console.log(JSON.stringify(r, null, 1));
