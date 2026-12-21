/**
 * Boot. One canvas, one loop. The game owns everything from here.
 */
import { Game } from './app/game';

const canvas = document.getElementById('game') as HTMLCanvasElement;
const boot = document.getElementById('boot');

function start() {
  const game = new Game(canvas);
  if (import.meta.env.DEV) (window as unknown as { __htd: Game }).__htd = game;
  let last = performance.now();
  const loop = (now: number) => {
    // Clamp long frames (tab switches) so physics playback never leaps, and
    // never go backwards: a rAF timestamp can predate the performance.now()
    // taken before the first frame.
    const dt = Math.max(0, Math.min(0.05, (now - last) / 1000));
    last = now;
    game.frame(dt);
    requestAnimationFrame(loop);
  };
  requestAnimationFrame(loop);
  boot?.classList.add('gone');
  setTimeout(() => boot?.remove(), 600);
}

try {
  start();
  if (import.meta.env.PROD && 'serviceWorker' in navigator && location.protocol.startsWith('http')) {
    void navigator.serviceWorker.register('./sw.js').catch(() => { /* offline or blocked */ });
  }
} catch (err) {
  // Never a silent black screen: say what broke.
  if (boot) boot.textContent = `BOOT FAILED: ${(err as Error).message}`;
  throw err;
}
