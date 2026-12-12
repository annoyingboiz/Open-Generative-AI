// Builds the meaning vectors of the Seedance knowledge base (src/seedance-kb/kb-emb.bin + kb-emb.json), one per search
// unit of src/seedance-kb/index.js, with the same model the gateway uses for the query (src/seedance-kb/embed.js).
// Usage: node scripts/embed-seedance-kb.mjs --models <dir for the model files>   (run after build-seedance-kb.mjs)
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { kbUnits } from '../src/seedance-kb/index.js';
import { createEmbedder, packVectors, EMB_MODEL } from '../src/seedance-kb/embed.js';

const arg = (k, d) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : d; };
const OUT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'src', 'seedance-kb');
const units = kbUnits();
const emb = await createEmbedder({ dir: arg('--models', path.join(process.cwd(), '.models')), threads: 1 });
const vecs = [];
const t0 = Date.now();
for (let i = 0; i < units.length; i += 32) {
  const batch = units.slice(i, i + 32).map((r) => `${r.text} ${(r.conditions || []).join(' ')} ${/purpose:/.test(r.notes || '') ? r.notes : ''}`.slice(0, 900));
  vecs.push(...await emb.embed(batch));
  if (i % 1600 === 0) console.error(`${i}/${units.length} ${Math.round((Date.now() - t0) / 1000)}s`);
}
fs.writeFileSync(path.join(OUT, 'kb-emb.bin'), packVectors(vecs));
fs.writeFileSync(path.join(OUT, 'kb-emb.json'), JSON.stringify({ model: EMB_MODEL, dims: 384, built: new Date().toISOString(), ids: units.map((r) => r.id) }));
console.log(`${vecs.length} vectors in ${Math.round((Date.now() - t0) / 1000)}s`);
