/**
 * End-to-end smoke test: drives the real game in headless Chrome.
 *
 *   npm run e2e            (uses Chrome/Edge if installed, or CHROME_PATH)
 *
 * It starts its own Vite dev server on port 5174, plays through the flows a
 * player can reach, and fails on any page error. The check that matters most:
 * after every throw, the face showing on each die must be the value the
 * seeded engine decided. Screenshots land in tests/e2e/out/ for a human look.
 */
import { createServer } from 'vite';
import { chromium } from 'playwright-core';
import { existsSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join, resolve } from 'node:path';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const out = join(root, 'tests/e2e/out');
mkdirSync(out, { recursive: true });

const CHROME = [
  process.env.CHROME_PATH,
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
].find(p => p && existsSync(p));
if (!CHROME) {
  console.error('No Chrome found. Set CHROME_PATH to a Chrome/Chromium/Edge executable.');
  process.exit(2);
}

// No HMR and no file watching: an edit landing mid-run must not reload the page under the test.
const server = await createServer({ root, server: { port: 5174, strictPort: true, hmr: false, watch: null }, logLevel: 'error' });
await server.listen();
const base = 'http://localhost:5174/';
const browser = await chromium.launch({ executablePath: CHROME, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });

let failures = 0;
const results = [];
function check(name, ok, detail = '') {
  results.push(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`);
  if (!ok) failures++;
}

async function open(query = '', viewport = { width: 1280, height: 720 }, scale = 1) {
  const page = await browser.newPage({ viewport, deviceScaleFactor: scale });
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => { if (m.type() === 'error' && !m.text().includes('404')) errors.push(m.text()); });
  await page.goto(base + query);
  await page.waitForFunction(() => window.__htd, null, { timeout: 15000 });
  await page.waitForTimeout(600);
  return { page, errors };
}

const dbg = page => page.evaluate(() => {
  const d = window.__htd.debug();
  return {
    phase: d.state?.phase ?? null, busy: d.busy, overlay: d.overlay, screen: d.screen,
    node: d.state?.node, boss: d.state?.enemy.boss ?? null,
    dice: d.state?.dice.map(x => ({ id: x.id, type: x.type, v: x.scoringValue })) ?? [],
    boot: d.boot, scene: d.scene, modal: d.modal, devOpen: d.devOpen, devTab: d.devTab, timeScale: d.timeScale, order: d.order, rig: d.rig, bays: d.bays, scale: d.scale, hp: d.state?.enemy.hp,
    locked: d.state?.dice.filter(x => x.locked).map(x => x.id) ?? [],
    scrap: d.state?.scrap ?? 0, shop: d.state?.shop?.length ?? 0, artifacts: d.state?.artifacts ?? [], abilities: d.state?.abilities ?? [],
    faces: [...d.faces.entries()],
  };
});

async function until(page, pred, ms = 15000) {
  const t = Date.now();
  let s;
  while (Date.now() - t < ms) {
    s = await dbg(page);
    if (pred(s)) return s;
    await page.waitForTimeout(120);
  }
  return s;
}

/** Skip a boss intro scene if one is showing (Esc outside a scene opens the pause menu). */
async function skipIntro(page) {
  await until(page, x => x.scene || !x.busy, 8000);
  if ((await dbg(page)).scene) await page.keyboard.press('Escape');
  await until(page, x => !x.busy && !x.scene, 8000);
}

/** Every die whose shape can report its face must show the engine's value. */
function facesMatch(s) {
  const faces = new Map(s.faces);
  const checked = s.dice.filter(d => faces.has(d.id));
  const bad = checked.filter(d => faces.get(d.id) !== d.v);
  return { ok: checked.length > 0 && bad.length === 0, checked: checked.length, bad };
}

try {
  // 1. Title
  {
    const { page, errors } = await open();
    await page.screenshot({ path: join(out, '01-title.png') });
    check('title loads', (await dbg(page)).screen === 'title');
    check('title has no errors', errors.length === 0, errors.join(' | '));
    await page.close();
  }

  // 2. Rolls and rerolls: faces always match the engine
  {
    const { page, errors } = await open('?play');
    let throws = 0;
    let mismatches = 0;
    for (let i = 0; i < 4; i++) {
      let s = await until(page, x => x.phase === 'ready' && !x.busy && !x.overlay);
      if (s.overlay) break;
      await page.keyboard.press('Space');
      s = await until(page, x => x.phase === 'manip' && !x.busy);
      throws++; if (!facesMatch(s).ok) mismatches++;
      await page.keyboard.press('1'); await page.keyboard.press('2');
      await page.keyboard.press('r');
      s = await until(page, x => !x.busy);
      throws++; if (!facesMatch(s).ok) mismatches++;
      if (i === 0) await page.screenshot({ path: join(out, '02-manip.png') });
      await page.keyboard.press('Space');
      await page.waitForTimeout(300);
      await until(page, x => !x.busy);
    }
    check('faces match engine on every throw', mismatches === 0, `${throws} throws, ${mismatches} mismatched`);
    check('run has no errors', errors.length === 0, errors.join(' | '));
    await page.close();
  }

  // 3. Breach → continue → next node (F2 makes the next execute lethal; dev only)
  {
    const { page, errors } = await open('?play&seed=E2EBREACH');
    await page.keyboard.press('Space');
    await until(page, x => x.phase === 'manip' && !x.busy);
    await page.keyboard.press('F2');
    await page.keyboard.press('Space');
    let s = await until(page, x => x.overlay === 'breach');
    await page.screenshot({ path: join(out, '03-breach.png') });
    check('breach overlay appears', s.overlay === 'breach');
    await page.keyboard.press('Space');
    s = await until(page, x => x.overlay === 'market');
    check('continue opens the market', s.overlay === 'market' && s.phase === 'shop', `${s.shop} offers`);
    await page.keyboard.press('F3').catch(() => {});
    await page.evaluate(() => { window.__htd.debug().state.scrap = 99; });
    const before = await dbg(page);
    await page.keyboard.press('1');
    await page.waitForTimeout(400);
    const after = await dbg(page);
    check('buying an offer installs it', after.scrap < before.scrap, `scrap ${before.scrap} → ${after.scrap}, artifacts [${after.artifacts}]`);
    await page.screenshot({ path: join(out, '03b-market.png') });
    await page.keyboard.press('Space');
    s = await until(page, x => x.node === 2 && !x.overlay && x.phase === 'ready');
    check('leaving the market loads node 2', s.node === 2 && s.phase === 'ready');
    check('breach flow has no errors', errors.length === 0, errors.join(' | '));
    await page.close();
  }

  // 3b. The rig dock: artifacts stand in its bays left to right; drag to reorder; sell by clicking the object.
  {
    const { page, errors } = await open('?play&artifacts=botnet,quantum,overclock&seed=E2ERIG');
    await page.waitForTimeout(700);
    let s = await dbg(page);
    const xs = s.rig.map(r => r.x);
    check('rig dock: one object per artifact, left to right', s.rig.map(r => r.id).join() === 'botnet,quantum,overclock' && xs[0] < xs[1] && xs[1] < xs[2], JSON.stringify(s.rig));
    check('rig dock: a bay per artifact slot', s.bays.length === 5, `${s.bays.length} bays`);
    const k = s.scale;
    const ov = s.rig[2];
    await page.mouse.move((ov.x + ov.w / 2) * k, (ov.y + ov.h / 2) * k);
    await page.mouse.down();
    await page.mouse.move((s.bays[0] - 6) * k, (ov.y + ov.h / 2) * k, { steps: 10 });
    await page.waitForTimeout(200);
    await page.screenshot({ path: join(out, '03c-rig-drag.png') });
    await page.mouse.up();
    await page.waitForTimeout(300);
    s = await dbg(page);
    check('rig dock: dragging an object to bay 1 reorders the rig', s.artifacts.join() === 'overclock,botnet,quantum', `[${s.artifacts}]`);
    await page.keyboard.press('Space');
    await until(page, x => x.phase === 'manip' && !x.busy);
    {
      const r = await dbg(page);
      const last = r.rig[2];
      await page.mouse.move((last.x + last.w / 2) * k, (last.y + last.h / 2) * k);
      await page.mouse.down();
      await page.mouse.move((r.bays[0] - 6) * k, (last.y + last.h / 2) * k, { steps: 10 });
      await page.mouse.up();
      await page.waitForTimeout(250);
      const after = await dbg(page);
      check('rig dock: the rig is locked once the dice are out', after.artifacts.join() === 'overclock,botnet,quantum', `[${after.artifacts}]`);
    }
    await page.keyboard.press('F2');
    await page.keyboard.press('Space');
    await until(page, x => x.overlay === 'breach');
    await page.keyboard.press('Space');
    await until(page, x => x.overlay === 'market');
    await page.waitForTimeout(1200); // the camera leans in over the dock
    s = await dbg(page);
    await page.keyboard.press('s');
    const q = s.rig.find(r => r.id === 'quantum');
    await page.mouse.move((q.x + q.w / 2) * k, (q.y + q.h / 2) * k);
    await page.waitForTimeout(100);
    await page.screenshot({ path: join(out, '03d-market-sell.png') });
    await page.mouse.down();
    await page.mouse.up();
    await page.waitForTimeout(300);
    s = await dbg(page);
    check('rig dock: in sell mode, clicking an object sells it', !s.artifacts.includes('quantum') && s.rig.every(r => r.id !== 'quantum'), `[${s.artifacts}]`);
    check('rig dock flow has no errors', errors.length === 0, errors.join(' | '));
    await page.close();
  }

  // 4. Boss node from the sandbox
  {
    const { page, errors } = await open('?play&node=5&seed=E2EBOSS');
    await page.mouse.click(640, 400); // a gesture, so audio may start
    await page.waitForTimeout(2600);
    const s = await dbg(page);
    await page.screenshot({ path: join(out, '04-boss.png') });
    await skipIntro(page);
    await page.keyboard.press('Space');
    await until(page, x => x.phase === 'manip' && !x.busy);
    await page.waitForTimeout(800);
    await page.screenshot({ path: join(out, '04b-boss-rolled.png') });
    check('sandbox boss node', s.node === 5 && !!s.boss, `boss=${s.boss}`);
    check('boss node has no errors', errors.length === 0, errors.join(' | '));
    await page.close();
  }

  // 5. Traced: three d6 cannot beat an 88 HP firewall in three executes
  {
    const { page, errors } = await open('?play&threat=nation-state&dice=d6,d6,d6&seed=E2ETRACE');
    for (let i = 0; i < 3; i++) {
      await until(page, x => x.phase === 'ready' && !x.busy);
      await page.keyboard.press('Space');
      await until(page, x => x.phase === 'manip' && !x.busy);
      await page.keyboard.press('Space');
      await page.waitForTimeout(300);
    }
    const s = await until(page, x => x.overlay === 'traced');
    await page.screenshot({ path: join(out, '05-traced.png') });
    check('traced overlay appears', s.overlay === 'traced');
    check('trace flow has no errors', errors.length === 0, errors.join(' | '));
    await page.close();
  }

  // 6. Special dice in the sandbox
  {
    const { page, errors } = await open('?play&dice=d6,virus,amp,mirror,chrono,d20,coin,lego&artifacts=botnet,quantum');
    await page.keyboard.press('Space');
    const s = await until(page, x => x.phase === 'manip' && !x.busy);
    const m = facesMatch(s);
    await page.screenshot({ path: join(out, '06-special-dice.png') });
    check('special dice land on engine values', m.ok, `${m.checked}/${s.dice.length} dice report a face`);
    check('special dice have no errors', errors.length === 0, errors.join(' | '));
    await page.close();
  }

  // 6b. Abilities from the sandbox: use one, the run keeps going
  {
    const { page, errors } = await open('?play&abilities=bitshift,exploit&artifacts=botnet,quantum,overclock&seed=E2EABIL');
    await page.keyboard.press('Space');
    await until(page, x => x.phase === 'manip' && !x.busy);
    await page.keyboard.press('q');
    await page.waitForTimeout(900);
    const s = await until(page, x => !x.busy);
    const m = facesMatch(s);
    await page.screenshot({ path: join(out, '06b-abilities.png') });
    check('ability use keeps faces honest', m.ok, `${m.checked} checked`);
    check('abilities have no errors', errors.length === 0, errors.join(' | '));
    await page.close();
  }

  // 6c. Boot Camp, played start to finish the way a player would
  {
    const { page, errors } = await open('');
    const steps = [];
    const at = async () => { const s = await dbg(page); if (s.boot && steps.at(-1) !== s.boot) steps.push(s.boot); return s; };
    const settle = () => until(page, x => !x.busy && x.phase !== null);
    await page.keyboard.press('b');
    await page.waitForTimeout(500);
    // throw
    await page.keyboard.press('Space');
    let s = await until(page, x => x.phase === 'manip' && !x.busy);
    await at();
    // keep: lock both sixes, by their place on the table
    const sixes = s.order.map((id, i) => ({ id, i })).filter(o => s.dice.find(d => d.id === o.id)?.v === 6);
    for (const o of sixes) await page.keyboard.press(String(o.i + 1));
    await page.waitForTimeout(200);
    await at();
    // reroll
    await page.keyboard.press('r');
    s = await settle(); await at();
    // execute (nearly breaches), then the clock step: roll, execute, breach
    await page.keyboard.press('Space');
    s = await until(page, x => x.phase === 'ready' && !x.busy); await at();
    check('boot camp: first execute leaves the node standing', s.hp > 0, `hp ${s.hp}`);
    // clock: roll again: THREE OF A KIND, but this node has seen it
    await page.keyboard.press('Space'); s = await until(page, x => x.phase === 'manip' && !x.busy && x.boot === 'chase'); await at();
    // chase: executing the seen pattern is refused; lock one 4, the 5, the 6 and reroll for the straight
    await page.keyboard.press('Space'); await page.waitForTimeout(300);
    check('boot camp: chase refuses to execute before breaking the pattern', (await dbg(page)).phase === 'manip');
    const want = [4, 5, 6];
    for (const v of want) {
      const i = s.order.findIndex(id => s.dice.find(d => d.id === id)?.v === v);
      await page.keyboard.press(String(i + 1));
    }
    await page.waitForTimeout(200);
    await page.keyboard.press('r');
    s = await settle(); await at();
    await page.keyboard.press('Space');
    s = await until(page, x => x.overlay === 'breach'); await at();
    check('boot camp: the straight breaches the node', s.overlay === 'breach');
    await page.keyboard.press('Space');
    // node 2: mult (market is skipped), one roll and one execute breach it
    s = await until(page, x => x.node === 2 && x.phase === 'ready' && !x.overlay); await at();
    check('boot camp: VIRUS die handed over', s.dice.some(d => d.type === 'virus'));
    await page.keyboard.press('Space'); await until(page, x => x.phase === 'manip' && !x.busy);
    await page.keyboard.press('Space');
    s = await until(page, x => x.overlay === 'breach');
    await page.keyboard.press('Space');
    // node 3: order. The rig locks at the first roll, so rolling is refused until BOTNET moves left.
    s = await until(page, x => x.node === 3 && x.phase === 'ready' && !x.overlay); await at();
    await page.keyboard.press('Space'); await page.waitForTimeout(400);
    s = await dbg(page);
    check('boot camp: rolling is refused while the rig is wrong', s.phase === 'ready' && s.artifacts[0] === 'quantum', `phase ${s.phase}`);
    await page.screenshot({ path: join(out, '08-bootcamp-order.png') });
    // The rig is physical: drag BOTNET's desk object from bay 2 onto bay 1.
    const k = s.scale;
    const item = s.rig.find(r => r.id === 'botnet');
    check('boot camp: artifacts stand on the rig dock', !!item && s.rig.length === s.artifacts.length, JSON.stringify(s.rig));
    await page.mouse.move((item.x + item.w / 2) * k, (item.y + item.h / 2) * k);
    await page.mouse.down();
    await page.mouse.move((s.bays[0] - 6) * k, (item.y + item.h / 2) * k, { steps: 10 });
    await page.waitForTimeout(150);
    await page.mouse.up();
    await page.waitForTimeout(300);
    s = await dbg(page); await at();
    check('boot camp: dragging BOTNET left reorders the rig', s.artifacts[0] === 'botnet', `[${s.artifacts}]`);
    await page.keyboard.press('Space'); await until(page, x => x.phase === 'manip' && !x.busy);
    await page.keyboard.press('Space');
    s = await until(page, x => x.overlay === 'breach');
    check('boot camp: the right order breaches', s.overlay === 'breach');
    await page.keyboard.press('Space');
    // market: buy one, leave
    s = await until(page, x => x.overlay === 'market'); await at();
    await page.screenshot({ path: join(out, '09-bootcamp-market.png') });
    await page.keyboard.press('Space'); // refused until something is bought
    await page.waitForTimeout(200);
    check('boot camp: cannot leave the market empty-handed', (await dbg(page)).overlay === 'market');
    await page.keyboard.press('1');
    await page.waitForTimeout(300);
    await page.keyboard.press('Space');
    // boss: the training WATCHDOG
    s = await until(page, x => x.boss === 'watchdog' && x.phase === 'ready' && !x.overlay); await at();
    check('boot camp: training boss is the watchdog', s.boss === 'watchdog', `node ${s.node}`);
    await skipIntro(page);
    for (let i = 0; i < 4 && s.overlay !== 'breach'; i++) {
      await page.keyboard.press('Space'); await until(page, x => x.phase === 'manip' && !x.busy);
      await page.keyboard.press('Space');
      s = await until(page, x => x.overlay === 'breach' || x.scene || (x.phase === 'ready' && !x.busy) || x.overlay === 'traced');
      if (s.scene) { // the boss's defeat scene plays before the breach screen
        await page.keyboard.press('Escape');
        s = await until(page, x => x.overlay === 'breach' || x.overlay === 'traced');
      }
    }
    await at();
    await page.waitForTimeout(400);
    await page.keyboard.press('Space');
    s = await until(page, x => x.screen === 'title');
    const done = await page.evaluate(() => localStorage.getItem('htd.v2.bootcamp'));
    check('boot camp: completes and returns to the title', s.screen === 'title' && done === 'done', `steps: ${steps.join(' > ')}`);
    check('boot camp has no errors', errors.length === 0, errors.join(' | '));
    await page.close();
  }

  // 6d. Menus: settings from the title, pause in a run, updates
  {
    const { page, errors } = await open('');
    await page.keyboard.press('o');
    let s = await until(page, x => x.modal === 'SETTINGS', 3000);
    check('settings opens from the title', s.modal === 'SETTINGS');
    // MASTER → MUSIC → SFX → VOICES → MUTE → (DISPLAY header skipped) → SHAKE → FLASHES
    for (let i = 0; i < 6; i++) await page.keyboard.press('ArrowDown');
    await page.keyboard.press('ArrowLeft'); // toggle SCREEN FLASHES off
    const shake = await page.evaluate(() => JSON.parse(localStorage.getItem('htd.v2.settings') || '{}'));
    await page.screenshot({ path: join(out, '10-settings.png') });
    await page.keyboard.press('Escape');
    s = await until(page, x => !x.modal, 3000);
    check('a setting changes and is saved', shake.flashes === false, `flashes=${shake.flashes}`);
    await page.keyboard.press('u');
    s = await until(page, x => x.modal === 'updates', 3000);
    await page.screenshot({ path: join(out, '11-updates.png') });
    check('updates opens from the title', s.modal === 'updates');
    await page.waitForTimeout(250);
    // A click outside a menu's box closes it, like Esc (top-left corner is outside every panel).
    await page.mouse.click(4, 4);
    s = await until(page, x => !x.modal, 2000);
    check('clicking outside closes UPDATES', !s.modal, `modal ${s.modal}`);
    await page.keyboard.press('o');
    await until(page, x => x.modal === 'SETTINGS', 3000);
    await page.waitForTimeout(250); // let the menu draw once, so it knows where its box is
    await page.mouse.click(4, 4);
    s = await until(page, x => !x.modal, 2000);
    check('clicking outside closes SETTINGS', !s.modal, `modal ${s.modal}`);
    await page.goto(base + '?play');
    await page.waitForFunction(() => window.__htd); await page.waitForTimeout(500);
    await page.keyboard.press('Escape');
    s = await until(page, x => x.modal === 'PAUSED', 3000);
    await page.screenshot({ path: join(out, '12-pause.png') });
    check('Esc pauses a run', s.modal === 'PAUSED');
    await page.waitForTimeout(250);
    await page.mouse.click(4, 4);
    s = await until(page, x => !x.modal, 3000);
    check('clicking outside the pause menu resumes', !s.modal, `modal ${s.modal}`);
    await page.keyboard.press('Space');
    s = await until(page, x => x.phase === 'manip' && !x.busy);
    check('the run resumes after pause', s.phase === 'manip');
    check('menus have no errors', errors.length === 0, errors.join(' | '));
    await page.close();
  }

  // 6e. Dev menu: toggle with F1, switch tabs, run console commands
  {
    const { page, errors } = await open('?play&seed=E2EDEV');
    await page.keyboard.press('F1');
    let s = await until(page, x => x.devOpen, 3000);
    check('dev menu opens with F1', s.devOpen && s.devTab === 'run', `tab=${s.devTab}`);
    await page.screenshot({ path: join(out, '13-devmenu.png') });
    await page.keyboard.press(']');
    s = await until(page, x => x.devTab === 'dice', 3000);
    check('dev menu switches tabs with ]', s.devTab === 'dice', `tab=${s.devTab}`);
    // Console commands: scrap, give artifact, force boss
    await page.keyboard.press('/');
    await page.keyboard.type('scrap 777');
    await page.keyboard.press('Enter');
    s = await until(page, x => x.scrap === 777, 3000);
    check('dev console sets scrap', s.scrap === 777, `scrap=${s.scrap}`);
    await page.keyboard.type('give quantum prismatic');
    await page.keyboard.press('Enter');
    s = await until(page, x => x.artifacts.includes('quantum'), 3000);
    check('dev console gives artifact with edition', s.artifacts.includes('quantum'), `[${s.artifacts}]`);
    await page.keyboard.type('boss lazarus');
    await page.keyboard.press('Enter');
    s = await until(page, x => x.boss === 'revenant' && x.node === 5, 5000);
    check('dev console forces boss by persona name', s.boss === 'revenant' && s.node === 5, `boss=${s.boss}`);
    await page.keyboard.press('F1');
    s = await until(page, x => !x.devOpen, 3000);
    check('dev menu closes with F1', !s.devOpen);
    check('dev menu has no errors', errors.length === 0, errors.join(' | '));
    await page.close();
  }

  // 6f. Meta views: Archive, Leaderboard, Story board
  {
    const { page, errors } = await open('');
    await page.keyboard.press('a');
    let s = await until(page, x => x.modal === 'archive', 3000);
    check('archive opens from the title', s.modal === 'archive');
    await page.keyboard.press('Escape');
    await until(page, x => !x.modal, 3000);

    await page.keyboard.press('l');
    s = await until(page, x => x.modal === 'leaderboard', 3000);
    check('leaderboard opens from the title', s.modal === 'leaderboard');
    await page.keyboard.press('Escape');
    await until(page, x => !x.modal, 3000);

    await page.keyboard.press('s');
    s = await until(page, x => x.modal === 'story', 3000);
    check('story board opens from the title', s.modal === 'story');
    await page.screenshot({ path: join(out, '14-story.png') });
    await page.keyboard.press('Escape');
    await until(page, x => !x.modal, 3000);
    check('meta views have no errors', errors.length === 0, errors.join(' | '));
    await page.close();
  }

  // 6g. A run edited with the dev tools stays unranked across save and CONTINUE
  {
    const { page, errors } = await open('');
    await page.keyboard.press('Space'); // JACK IN
    await until(page, x => x.screen === 'run' && x.phase === 'ready' && !x.busy);
    let ranked = await page.evaluate(() => window.__htd.debug().ranked);
    check('a fresh run is ranked', ranked === true);
    await page.waitForFunction(() => window.__htd.devExec('help') !== '', null, { timeout: 10000 });
    await page.evaluate(() => window.__htd.devExec('scrap 999'));
    ranked = await page.evaluate(() => window.__htd.debug().ranked);
    check('dev edits unrank the run', ranked === false);
    await page.keyboard.press('Space'); // roll, so the run is saved after the edit
    await until(page, x => x.phase === 'manip' && !x.busy);
    await page.reload();
    await page.waitForFunction(() => window.__htd); await page.waitForTimeout(600);
    await page.keyboard.press('c'); // CONTINUE
    await until(page, x => x.screen === 'run', 8000);
    ranked = await page.evaluate(() => window.__htd.debug().ranked);
    check('a dev-edited run stays unranked after CONTINUE', ranked === false, `ranked=${ranked}`);
    check('save/continue has no errors', errors.length === 0, errors.join(' | '));
    await page.close();
  }

    // 7. Phone landscape layout
  {
    const { page, errors } = await open('?play', { width: 844, height: 390 }, 3);
    await page.keyboard.press('Space');
    await until(page, x => x.phase === 'manip' && !x.busy);
    await page.screenshot({ path: join(out, '07-phone-landscape.png') });
    check('phone landscape has no errors', errors.length === 0, errors.join(' | '));
    await page.close();
  }

  // 8. Phone portrait layout (390x844, fully playable upright)
  {
    const { page, errors } = await open('?play', { width: 390, height: 844 }, 2);
    await page.keyboard.press('Space');
    const s = await until(page, x => x.phase === 'manip' && !x.busy);
    await page.screenshot({ path: join(out, '15-phone-portrait.png') });
    check('phone portrait rolls and settles', s.phase === 'manip' && !s.busy);
    check('phone portrait has no errors', errors.length === 0, errors.join(' | '));
    await page.close();
  }
} catch (err) {
  check('suite ran to completion', false, String(err?.stack ?? err));
} finally {
  await browser.close();
  await server.close();
}

console.log(results.join('\n'));
console.log(`\n${results.length - failures}/${results.length} passed · screenshots in tests/e2e/out/`);
process.exit(failures ? 1 : 0);
