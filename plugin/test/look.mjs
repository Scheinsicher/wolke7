// Shows the plugin window in Chrome with a fake host: node look.mjs <picture> [pro] [song] [normal]
import fs from 'node:fs'; import puppeteer from 'puppeteer-core';
const [file, ...how] = process.argv.slice(2), ui = (f) => fs.readFileSync(new URL('../ui/' + f, import.meta.url), 'utf8');
const b = await puppeteer.launch({ executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: 'new', args: ['--mute-audio', '--use-angle=metal'] }), p = await b.newPage(); p.on('pageerror', (e) => console.log('ERROR', e.message));
await p.setViewport({ width: 1440, height: 760, deviceScaleFactor: 1 });
await p.evaluateOnNewDocument(() => { window.sent = []; window.webkit = { messageHandlers: { wolke: { postMessage: (m) => sent.push(m) } } }; });
await p.goto(new URL('../../docs/index.html', import.meta.url).href); await p.addStyleTag({ content: ui('plugin.css') }); await p.addScriptTag({ content: ui('plugin.js') });
await p.evaluate(() => W7.open(null)); await p.waitForFunction('typeof lastSaved !== "undefined" && lastSaved && !loading', { timeout: 60000 });
if (how.includes('pro')) await p.click('#protoggle'); if (how.includes('song')) await p.click('#mode [data-m="1"]'); if (how.includes('normal')) await p.click('#look [data-l="normal"]');
await p.evaluate(() => W7.news({ playing: 2, position: 20.4, pass: 3, scene, block: 0, change: -1, hits: 1 << 5 | 1 << 2, finished: 0, level: 0.3, tempo: 70, host: 140 }));
await new Promise((r) => setTimeout(r, 2500)); console.log(await p.evaluate(() => [document.documentElement.scrollHeight, document.documentElement.scrollWidth, sent.map((m) => m.type).join()].join(' ')));
await p.screenshot({ path: file }); await b.close();
