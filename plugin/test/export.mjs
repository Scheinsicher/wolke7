// Renders a beat with the web page (test/out/*.wav) and writes the same beat for the plugin core (test/out/*.json).
import fs from 'node:fs';
import puppeteer from 'puppeteer-core';
const out = new URL('out/', import.meta.url); fs.mkdirSync(out, { recursive: true });
const browser = await puppeteer.launch({ executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: 'new', protocolTimeout: 120000, args: ['--mute-audio'] });
const page = await browser.newPage(); page.on('pageerror', (e) => console.log('ERROR', e.message));
await page.goto(new URL('../../docs/index.html', import.meta.url).href);
await page.waitForFunction('typeof lastSaved !== "undefined" && lastSaved && !loading', { timeout: 60000 });
await page.addScriptTag({ content: fs.readFileSync(new URL('../ui/plugin.js', import.meta.url), 'utf8') });
const r = await page.evaluate(async () => {
  const all = {}, b64s = (b) => toBase64(new Uint8Array(b));
  const cases = { music: { drums: 0, chop: 0, pump: 0.5, dust: 0 }, drums: { onlyDrums: 1 }, full: {}, wild: { chop: 0.8, dust: 0.6, cloud: 0.9, choir: 0.7, kit: 1, busy: 0.9 } };
  all.bank = W7.describe(K); all.cases = {};
  const keep = { ...P }, ev = sz[0].ev;
  for (const [n, c] of Object.entries(cases)) {
    Object.assign(P, keep, { chop: 0, dust: 0, busy: 0.5, b808: 0.65 }, c); sz[0].ev = c.onlyDrums ? [] : ev;
    all.cases[n] = { beat: W7.describeBeat(), knobs: KNOB_KEYS.map((k) => P[k]), wav: b64s(toWav(await renderLoop(K, D, P, sz[0], mood, 1, 3))) };
  }
  return all;
});
for (const [n, c] of Object.entries(r.cases)) { fs.writeFileSync(new URL(n + '.wav', out), Buffer.from(c.wav, 'base64')); fs.writeFileSync(new URL(n + '.json', out), JSON.stringify({ knobs: c.knobs, beat: c.beat })); }
fs.writeFileSync(new URL('bank.json', out), JSON.stringify(r.bank)); await browser.close(); console.log('exported', Object.keys(r.cases).join(' '));
