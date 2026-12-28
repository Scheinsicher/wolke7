// Puts everything into one file: docs/index.html. No dependencies. Run: node build.mjs
import fs from 'node:fs';

const root = new URL('.', import.meta.url);
const text = (name) => fs.readFileSync(new URL(name, root), 'utf8');
const base64 = (name) => fs.readFileSync(new URL('assets/' + name, root)).toString('base64');

const assets = {
  DELA: 'dela-gothic-one.woff2',
  FIGTREE: 'figtree.woff2',
  DOT: 'dotgothic16.woff2',
  HELIOS: 'helios.webp',
  DOLPHIN: 'dolphin.webp',
  VOICE: 'voice-1916.mp3',
  RECORD: 'record-1916.mp3',
  PIANO: 'piano.mp3',
  DUSTY: 'drums-dusty.wav',
  TAPE: 'drums-tape.wav',
};

let page = text('src/index.html')
  .replace('/* STYLE */', () => text('src/style.css'))
  .replace('/* ENGINE */', () => text('src/engine.js'))
  .replace('/* UI */', () => text('src/ui.js'));

for (const [key, file] of Object.entries(assets)) page = page.replaceAll(`%%${key}%%`, () => base64(file));

const missing = page.match(/%%[A-Z]+%%/);
if (missing) throw new Error('Unknown placeholder ' + missing[0]);

fs.mkdirSync(new URL('docs/', root), { recursive: true });
fs.writeFileSync(new URL('docs/index.html', root), page);
console.log(`docs/index.html, ${Math.round(page.length / 1024)} KB`);
