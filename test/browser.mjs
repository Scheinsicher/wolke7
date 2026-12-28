// Opens the built page in real browsers and plays with it.
// Setup:  npm install && npx playwright install
// Run:    npm test                        all browsers
//         node test/browser.mjs webkit    one browser: chromium, firefox, webkit or phone
import fs from 'node:fs';
import http from 'node:http';
import { chromium, firefox, webkit, devices } from 'playwright';

const TARGETS = {
  chromium: [chromium, { viewport: { width: 1040, height: 860 } }],
  firefox: [firefox, { viewport: { width: 1040, height: 860 } }],
  webkit: [webkit, { viewport: { width: 1040, height: 860 } }],
  phone: [webkit, devices['iPhone 15']],
};
const page = fs.readFileSync(new URL('../docs/index.html', import.meta.url));
const wait = (ms) => new Promise((done) => setTimeout(done, ms));

// Four seconds of a slow melody as a WAV file, to test loading your own sound
function melody() {
  const rate = 22050,
    count = rate * 4,
    wav = Buffer.alloc(44 + count * 2);
  wav.write('RIFF', 0);
  wav.writeUInt32LE(36 + count * 2, 4);
  wav.write('WAVEfmt ', 8);
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20);
  wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(rate, 24);
  wav.writeUInt32LE(rate * 2, 28);
  wav.writeUInt16LE(2, 32);
  wav.writeUInt16LE(16, 34);
  wav.write('data', 36);
  wav.writeUInt32LE(count * 2, 40);
  const notes = [220, 261.6, 329.6, 293.7, 246.9, 220, 196, 220];
  for (let i = 0; i < count; i++) {
    const t = i / rate,
      note = notes[Math.floor(t * 2)],
      age = t % 0.5;
    const value = Math.exp(-age * 5) * Math.min(1, age * 200) * Math.sin(2 * Math.PI * note * t);
    wav.writeInt16LE(Math.round(value * 20000), 44 + i * 2);
  }
  return wav;
}

async function run(name, url) {
  const [type, options] = TARGETS[name];
  const browser = await type.launch(
    type === chromium
      ? { channel: process.env.CHROME_CHANNEL, args: ['--mute-audio'] }
      : type === firefox
        ? { firefoxUserPrefs: { 'media.volume_scale': '0.0' } }
        : {},
  );
  const { defaultBrowserType, ...device } = options;
  const context = await browser.newContext({ ...device, acceptDownloads: true });
  const tab = await context.newPage();
  tab.setDefaultTimeout(8000);

  let failures = 0;
  const check = (label, good, detail = '') => {
    if (!good) failures++;
    console.log(`${good ? 'ok  ' : 'FAIL'} ${name}: ${label} ${detail}`);
  };
  const step = async (label, action) => {
    try {
      await action();
    } catch (error) {
      check(label, false, error.message.split('\n')[0]);
    }
  };
  const press = (selector) => (device.hasTouch ? tab.tap(selector) : tab.click(selector));
  const ready = () =>
    tab.waitForFunction('typeof lastSaved !== "undefined" && lastSaved && !loading', null, { timeout: 40000 });
  const status = () => tab.textContent('#sharestatus');
  const downloads = [];
  tab.on('download', (file) => downloads.push(file.suggestedFilename()));
  tab.on('pageerror', (error) => check('no script errors', false, error.message));

  // Loudness of what is playing right now, in dB
  const loudness = () =>
    tab.evaluate(async () => {
      let sum = 0,
        count = 0;
      for (let k = 0; k < 20; k++) {
        const block = new Float32Array(1024);
        M.n.analyser.getFloatTimeDomainData(block);
        for (const v of block) sum += v * v;
        count += block.length;
        await new Promise((done) => setTimeout(done, 45));
      }
      return Math.round(10 * Math.log10(sum / count + 1e-12));
    });
  const overflow = () => tab.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  const saved = async (ending) => downloads.some((f) => f.endsWith(ending)) || (await tab.isVisible('.send'));

  await tab.goto(url);
  await step('starts', ready);

  for (const look of ['normal', 'swag'])
    await step(look + ' look', async () => {
      await press(`#look [data-l="${look}"]`);
      await wait(300);
      check(look + ' look fits the screen', (await overflow()) <= 0);
    });

  await step('play', async () => {
    await press('#play');
    await wait(500);
    const level = await loudness();
    check('play makes sound', level > -40, level + ' dB');
    await press('#play');
    await wait(4500);
    const rest = await loudness();
    check('stop fades out', rest < -55, rest + ' dB');
  });

  await step('pad', async () => {
    await press('[data-p="4"]');
    const level = await loudness();
    check('a pad makes sound', level > -60, level + ' dB');
  });

  await step('song and pro view', async () => {
    await press('#mode [data-m="1"]');
    await press('#protoggle');
    await wait(300);
    check('song and pro view fit the screen', (await overflow()) <= 0);
    await press('#mode [data-m="0"]');
  });

  await step('share', async () => {
    await press('#share');
    await press('#savesound');
    await tab.waitForFunction('!document.querySelector("#savesound").disabled', null, { timeout: 40000 });
    await wait(400);
    check('sound can be saved', await saved('.wav'), await status());
    await press('#savevideo');
    await wait(1000);
    await tab.waitForFunction('!document.querySelector("#savevideo").disabled', null, { timeout: 40000 });
    await wait(600);
    check('video can be saved', (await saved('.mp4')) || (await saved('.webm')), await status());
    await press('#sharebox .close');
  });

  await step('own sound', async () => {
    await tab.setInputFiles('#fileinput', { name: 'melody.wav', mimeType: 'audio/wav', buffer: melody() });
    await wait(300);
    await tab.waitForFunction('!loading', null, { timeout: 30000 });
    const text = (await tab.innerText('#msg')).replace(/\n/g, ' / ');
    check('loads an own sound', await tab.evaluate('sourceId === null'), text);
    await wait(1800);
    await tab.reload();
    await ready();
    check('remembers it after a reload', await tab.evaluate('sourceId === null'));
  });

  await browser.close();
  return failures;
}

const wanted = process.argv.slice(2).length ? process.argv.slice(2) : Object.keys(TARGETS);
const server = http.createServer((request, response) => {
  response.setHeader('content-type', 'text/html; charset=utf-8');
  response.end(page);
});
await new Promise((done) => server.listen(0, '127.0.0.1', done));
const url = `http://127.0.0.1:${server.address().port}/`;
const results = await Promise.all(wanted.map((name) => run(name, url)));
const failures = results.reduce((a, b) => a + b, 0);
console.log(failures ? `${failures} problem(s)` : 'All good.');
process.exit(failures ? 1 : 0);
