/**
 * Dev gallery (dev/artifacts.html): every cyberartifact as its desk object,
 * standing in the real rig dock on the real bench through the real pixel
 * pipeline. Page through all 27, stamp them with any edition, change the bay
 * count, pulse them as if they paid out, and lean in with the market camera.
 *
 * window.__gallery exposes the same controls for automated screenshots.
 */
import { ARTIFACTS, EDITIONS } from '../engine/artifacts';
import { PixelPipeline } from '../render/pixel-pipeline';
import { WorldScene } from '../render/world-scene';
import { CORP_VISUALS } from '../render/bench/bench';
import { PAL } from '../render/palette';
import { drawText } from '../ui/pixel-font';

const canvas = document.getElementById('game') as HTMLCanvasElement;
const pipe = new PixelPipeline(canvas);
const world = new WorldScene();
world.setAspect(pipe.vp.w, pipe.vp.h);

const IDS = Object.keys(ARTIFACTS);
const CORPS = Object.keys(CORP_VISUALS);
const state = { page: 0, bays: 7, edition: '' as string, market: false, corp: 0, sold: 0 };

const pages = () => Math.ceil(IDS.length / state.bays);
const shown = () => IDS.slice(state.page * state.bays, state.page * state.bays + state.bays).slice(state.sold);

function sync(): void {
  const ids = shown();
  const editions = Object.fromEntries(state.edition ? ids.map(id => [id, state.edition]) : []);
  world.setArtifacts(ids, editions, state.bays);
  world.setMarketView(state.market);
  (document.getElementById('page') as HTMLElement).textContent = ` ${state.page + 1}/${pages()} `;
  (document.getElementById('bays') as HTMLElement).textContent = ` ${state.bays} `;
  document.getElementById('market')!.classList.toggle('on', state.market);
  for (const b of document.querySelectorAll<HTMLButtonElement>('#editions button')) b.classList.toggle('on', b.dataset.ed === state.edition);
}

const on = (id: string, fn: () => void) => document.getElementById(id)!.addEventListener('click', () => { fn(); sync(); });
on('prev', () => { state.page = (state.page + pages() - 1) % pages(); state.sold = 0; });
on('next', () => { state.page = (state.page + 1) % pages(); state.sold = 0; });
on('less', () => { state.bays = Math.max(1, state.bays - 1); state.page = Math.min(state.page, pages() - 1); state.sold = 0; });
on('more', () => { state.bays = Math.min(12, state.bays + 1); state.page = Math.min(state.page, pages() - 1); state.sold = 0; });
on('market', () => { state.market = !state.market; });
on('pulse', () => { for (const id of shown()) world.pulseArtifact(id); });
on('drop', () => { state.sold = 0; world.setArtifacts([], {}, state.bays); });
on('sell', () => { state.sold = Math.min(state.sold + 1, state.bays); });
on('corp', () => { state.corp = (state.corp + 1) % CORPS.length; world.setCorpTheme(CORPS[state.corp]); });
const eds = document.getElementById('editions')!;
for (const ed of ['', ...Object.keys(EDITIONS)]) {
  const b = document.createElement('button');
  b.textContent = ed ? EDITIONS[ed].name : 'NONE';
  b.dataset.ed = ed;
  b.addEventListener('click', () => { state.edition = ed; sync(); });
  eds.appendChild(b);
}

addEventListener('resize', () => { if (pipe.resize()) world.setAspect(pipe.vp.w, pipe.vp.h); });

(window as unknown as { __gallery: unknown }).__gallery = {
  ids: IDS,
  set(opts: Partial<typeof state>) { Object.assign(state, opts); sync(); },
  pulse() { for (const id of shown()) world.pulseArtifact(id); },
};

sync();
let last = performance.now();
const ui = pipe.ui;
function frame(now: number): void {
  const dt = Math.max(0, Math.min(0.05, (now - last) / 1000));
  last = now;
  world.update(dt);
  const { w, h } = pipe.vp;
  ui.clearRect(0, 0, w, h);
  world.rigItemRects(w, h).forEach((r, i) => {
    const name = ARTIFACTS[r.id]?.name ?? r.id;
    const words = name.split(' ');
    const y = r.y + r.h + 4 + (i % 2) * 9;
    drawText(ui, words.length > 1 && name.length > 12 ? words[0] : name, r.x + r.w / 2, y, { color: PAL.bone, align: 'center' });
  });
  drawText(ui, `${shown().length}/${state.bays} BAYS · ${state.edition ? EDITIONS[state.edition].name : 'NO EDITION'}`, w - 8, h - 14, { color: PAL.dust, align: 'right' });
  pipe.render(world.scene, world.camera);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
