/**
 * The in-game developer menu: a live right-hand drawer with 9 tabs and a
 * command bar, drawn on the game's pixel grid.
 *
 * Toggle with Backquote (`) or F1 (available in dev builds and with ?dev).
 * Clicks outside the drawer pass through to the table so you can tweak state
 * and play side by side. Press / inside the drawer to type console commands
 * (parsed by devtools/commands.ts).
 */
import { music } from '../audio/music';
import { sfx, type SfxName } from '../audio/sfx';
import { EXPRESSIONS, type Expression } from '../render/portraits/faces';
import { PAL, mix } from '../render/palette';
import { inRect, panel, type Rect } from '../ui/kit';
import { drawText, measure } from '../ui/pixel-font';
import { BOSS_VOICES, type Beat } from '../content/boss-voices';
import {
  BOSS_LIST, DevError, STORAGE_KEYS, addDie, addOffer, adoptRun, diffSnapshots, enforceGod,
  forceBoss, freeMarket, giveAbility, giveArtifact, giveScrap, jumpTo, lockAll,
  parseSave, presetRoll, refillCharges, refillTurn, regenerateOffers, removeAbility,
  removeArtifact, removeDie, sandboxQuery, setDieValue, setFirewall, setScrap,
  snapshotOf, type Snapshot,
} from './actions';
import { HELP, parseCommand, type Command } from './commands';
import type { DevHost } from './host';
import { RowList, clip } from './row-list';
import {
  BEATS, GHOST_KEYS, SFX_NAMES, TAB_IDS, TAB_LABELS, buildTabRows,
  type DevState, type TabApi, type TabId,
} from './tabs';

const MAX_LOG = 160;
const MAX_HISTORY = 40;

export class DevMenu {
  open = false;
  tab: TabId = 'run';
  private lists = new Map<TabId, RowList>();
  private tabRects: { id: TabId; r: Rect }[] = [];
  private drawerRect: Rect = { x: 0, y: 0, w: 0, h: 0 };
  private closeRect: Rect = { x: 0, y: 0, w: 0, h: 0 };
  private cmdRect: Rect = { x: 0, y: 0, w: 0, h: 0 };
  private cmdFocus = false;
  private cmdBuf = '';
  private history: string[] = [];
  private histIdx = -1;
  private lastSnap: Snapshot | null = null;
  private lastRunRef: unknown = null;
  private lastStatus: { text: string; color: string } = { text: 'PRESS / FOR CONSOLE · [ ] TABS', color: PAL.gun4 };

  readonly st: DevState = {
    god: false,
    watch: true,
    threatIdx: 1,
    jumpServer: 1,
    jumpNode: 5,
    presetIdx: 0,
    editionIdx: 0,
    beatIdx: 1,
    ghostIdx: 0,
    faceIdx: 2,
    offerKindIdx: 0,
    offerItemIdx: 0,
    moodIdx: 2,
    moodBossIdx: 0,
    intensityIdx: 0,
    sfxIdx: 0,
    machineIdx: 0,
    snapshots: [null, null, null],
    snapshotLabels: [null, null, null],
    log: [],
  };

  private readonly api: TabApi;

  constructor(private readonly host: DevHost) {
    for (const id of TAB_IDS) {
      const list = new RowList(kind => {
        if (kind === 'move') sfx.hover();
        else sfx.click();
      });
      if (id === 'log') list.follow = true;
      this.lists.set(id, list);
    }
    this.api = {
      host: this.host,
      st: this.st,
      mutate: (fn, opts) => this.mutate(fn, opts),
      runForceBoss: id => this.runForceBoss(id),
      runJump: (s, n) => this.runJump(s, n),
      playSfx: name => this.playSfx(name),
      log: (text, color) => this.log(text, color),
      clearLog: () => { this.st.log = []; this.setStatus('LOG CLEARED', PAL.dust); },
      printHelp: () => this.printHelp(),
      saveSlot: i => this.saveSlot(i),
      loadSlot: i => this.loadSlot(i),
      exportSave: () => this.exportSave(),
      importSave: () => this.importSave(),
      copySandbox: () => this.copySandbox(),
      clearStorage: k => this.clearStorage(k),
      rethrowNow: () => this.rethrowNow(),
    };
  }

  get typing(): boolean { return this.open && this.cmdFocus; }

  toggle(next = !this.open): void {
    this.open = next;
    if (!next) this.cmdFocus = false;
    if (next) {
      this.syncJumpDefaults();
      sfx.open();
    } else {
      sfx.close();
    }
  }

  setTab(id: TabId): void {
    if (this.tab === id) return;
    this.tab = id;
    sfx.click();
  }

  private cycleTab(d: number): void {
    const i = TAB_IDS.indexOf(this.tab);
    this.setTab(TAB_IDS[(i + d + TAB_IDS.length) % TAB_IDS.length]);
  }

  private syncJumpDefaults(): void {
    const s = this.host.run?.state;
    if (!s) return;
    this.st.jumpServer = s.server;
    this.st.jumpNode = s.node;
  }

  private get list(): RowList { return this.lists.get(this.tab)!; }

  // ---- Per-frame update -----------------------------------------------------

  update(_dt: number): void {
    const run = this.host.run;
    if (run) {
      if (this.st.god && enforceGod(run.state)) {
        // Keep the player from running out of executes in god mode.
      }
      if (this.st.watch) {
        const snap = snapshotOf(run.state);
        if (this.lastRunRef !== run) {
          this.lastRunRef = run;
          this.lastSnap = null;
        }
        const diff = diffSnapshots(this.lastSnap, snap);
        for (const line of diff) this.log(line, PAL.dust);
        this.lastSnap = snap;
      }
    } else if (this.lastRunRef !== null) {
      this.lastRunRef = null;
      this.lastSnap = null;
    }
  }

  // ---- Logging & helpers ----------------------------------------------------

  log(text: string, color: string = PAL.boneDim): void {
    this.st.log.push({ text, color });
    if (this.st.log.length > MAX_LOG) this.st.log.splice(0, this.st.log.length - MAX_LOG);
    this.setStatus(text, color);
  }

  private setStatus(text: string, color: string): void {
    this.lastStatus = { text, color };
  }

  private printHelp(): void {
    for (const line of HELP) this.st.log.push({ text: line, color: PAL.cyan });
    if (this.st.log.length > MAX_LOG) this.st.log.splice(0, this.st.log.length - MAX_LOG);
    this.setTab('log');
    this.setStatus('COMMAND HELP PRINTED', PAL.cyan);
  }

  private mutate(fn: () => string, opts: { present?: boolean; reset?: boolean } = {}): string {
    try {
      const line = fn();
      if (opts.present) this.host.presentNode(!!opts.reset);
      else this.host.refresh();
      this.log(line, PAL.lime);
      return line;
    } catch (e) {
      const msg = e instanceof DevError ? e.message : String((e as Error)?.message ?? e);
      sfx.deny();
      this.log(`ERR: ${msg}`, PAL.red);
      this.host.toast(msg);
      return `ERR: ${msg}`;
    }
  }

  private runJump(server: number, node: number): void {
    const run = this.host.run;
    if (!run) {
      this.host.startRun({ server, node });
      this.log(`START AT S${server} N${node}`, PAL.lime);
      return;
    }
    this.mutate(() => jumpTo(run, server, node), { present: true });
    this.syncJumpDefaults();
  }

  private runForceBoss(bossId: string): string {
    if (!BOSS_LIST.includes(bossId)) {
      const msg = `NO SUCH BOSS ${bossId}`;
      sfx.deny();
      this.log(`ERR: ${msg}`, PAL.red);
      return `ERR: ${msg}`;
    }
    if (!this.host.run) {
      this.host.startRun();
    }
    const active = this.host.run;
    if (!active) {
      sfx.deny();
      this.log('ERR: NO ACTIVE RUN', PAL.red);
      return 'ERR: NO ACTIVE RUN';
    }
    try {
      const { line, notices } = forceBoss(active, bossId);
      this.host.presentNode(false);
      for (const n of notices) this.host.dialogue.observe({ kind: 'notice', notice: n });
      this.log(line, PAL.red);
      this.host.toast(line);
      this.syncJumpDefaults();
      return line;
    } catch (e) {
      const msg = e instanceof DevError ? e.message : String((e as Error)?.message ?? e);
      sfx.deny();
      this.log(`ERR: ${msg}`, PAL.red);
      return `ERR: ${msg}`;
    }
  }

  private rethrowNow(): string {
    const run = this.host.run;
    if (!run) { sfx.deny(); this.log('ERR: NO ACTIVE RUN', PAL.red); return 'ERR: NO ACTIVE RUN'; }
    if (this.host.busy) { sfx.deny(); this.log('ERR: BUSY', PAL.amber); return 'ERR: BUSY'; }
    const s = run.state;
    const values = new Map(s.dice.map(d => [d.id, d.value]));
    this.host.world.throwDice(values, {
      onImpact: i => sfx.clack(i.speed),
      onSettled: () => this.host.refresh(),
    });
    const msg = `RE-THREW ${s.dice.length} DICE`;
    this.log(msg, PAL.cyan);
    return msg;
  }

  private playSfx(name: SfxName): void {
    switch (name) {
      case 'clack': sfx.clack(6); break;
      case 'lock': sfx.lock(true); break;
      case 'tick': sfx.tick(4, 'bits'); break;
      case 'hit': sfx.hit(0.7); break;
      case 'key': sfx.key(false); break;
      case 'machineHit': sfx.machineHit(0.7); break;
      case 'sparks': sfx.sparks(8); break;
      case 'printer': sfx.printer(2); break;
      case 'tape': sfx.tape(1); break;
      case 'cablePulse': sfx.cablePulse(0.7); break;
      default: (sfx[name] as () => void)(); break;
    }
    this.log(`SFX: ${name.toUpperCase()}`, PAL.cyan);
  }

  private saveSlot(i: number): void {
    const run = this.host.run;
    if (!run) { this.log('ERR: NO RUN TO SNAPSHOT', PAL.red); return; }
    const s = run.state;
    this.st.snapshots[i] = JSON.stringify(run.serialize());
    this.st.snapshotLabels[i] = `S${s.server}N${s.node} ${s.phase.slice(0, 4).toUpperCase()}`;
    this.log(`SAVED SLOT ${i + 1}: ${this.st.snapshotLabels[i]}`, PAL.cyan);
    this.host.toast(`SNAPSHOT ${i + 1} SAVED`);
  }

  private loadSlot(i: number): void {
    const raw = this.st.snapshots[i];
    if (!raw) { this.log(`ERR: SLOT ${i + 1} EMPTY`, PAL.red); return; }
    this.applySaveText(raw, `LOADED SLOT ${i + 1}`);
  }

  private exportSave(): string {
    const run = this.host.run;
    if (!run) { sfx.deny(); this.log('ERR: NO RUN TO EXPORT', PAL.red); return 'ERR: NO RUN TO EXPORT'; }
    const json = JSON.stringify(run.serialize());
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      navigator.clipboard.writeText(json).then(
        () => { this.log(`SAVE COPIED (${json.length}B)`, PAL.cyan); this.host.toast('SAVE JSON COPIED'); },
        () => { this.log(`SAVE READY (${json.length}B · NO CLIPBOARD)`, PAL.amber); },
      );
    } else {
      this.log(`SAVE READY (${json.length}B · NO CLIPBOARD)`, PAL.amber);
    }
    return `EXPORT (${json.length}B)`;
  }

  private importSave(): void {
    const raw = typeof window !== 'undefined' ? window.prompt('Paste Hack the Dice v2 save JSON:') : null;
    if (!raw) return;
    this.applySaveText(raw, 'SAVE IMPORTED');
  }

  private applySaveText(raw: string, okMsg: string): void {
    try {
      const restored = parseSave(raw);
      if (this.host.loadRun) {
        this.host.loadRun(restored);
      } else {
        if (!this.host.run) this.host.startRun();
        if (!this.host.run) throw new DevError('NO ACTIVE RUN');
        adoptRun(this.host.run, restored);
        if (this.host.run.state.phase === 'shop') this.host.openMarket();
        else this.host.presentNode(false);
      }
      this.syncJumpDefaults();
      this.log(okMsg, PAL.lime);
      this.host.toast(okMsg);
    } catch (e) {
      const msg = e instanceof DevError ? e.message : String((e as Error)?.message ?? e);
      sfx.deny();
      this.log(`ERR: ${msg}`, PAL.red);
      this.host.toast(msg);
    }
  }

  private copySandbox(): void {
    const run = this.host.run;
    if (!run) { sfx.deny(); this.log('ERR: NO RUN FOR LINK', PAL.red); return; }
    const query = sandboxQuery(run.state);
    const url = typeof location !== 'undefined' ? `${location.origin}${location.pathname}${query}` : query;
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      navigator.clipboard.writeText(url).then(
        () => { this.log(`COPIED ${query}`, PAL.amber); this.host.toast('SANDBOX URL COPIED'); },
        () => { this.log(query, PAL.amber); },
      );
    } else {
      this.log(query, PAL.amber);
    }
  }

  private clearStorage(key: string | 'all'): void {
    try {
      if (typeof window !== 'undefined' && window.localStorage) {
        if (key === 'all') {
          for (const k of STORAGE_KEYS) window.localStorage.removeItem(k);
        } else {
          window.localStorage.removeItem(key);
        }
      }
    } catch { /* storage blocked */ }
    if (key === 'all') {
      this.log('CLEARED ALL LOCAL STORAGE', PAL.red);
      this.host.toast('ALL STORAGE CLEARED');
    } else {
      const short = key.replace('htd.v2.', '').toUpperCase();
      this.log(`CLEARED ${short}`, PAL.amber);
      this.host.toast(`CLEARED ${short}`);
    }
  }

  // ---- Command execution ----------------------------------------------------

  /** Parse and execute one console line. Returns the output/error line. */
  exec(line: string): string {
    const trimmed = line.trim();
    if (!trimmed) return '';
    const parsed = parseCommand(trimmed);
    if (!parsed.ok) {
      sfx.deny();
      this.log(`ERR: ${parsed.error}`, PAL.red);
      return `ERR: ${parsed.error}`;
    }
    return this.runCommand(parsed.cmd);
  }

  private dieByIndex(index: number): number {
    const run = this.host.run;
    if (!run) throw new DevError('NO ACTIVE RUN');
    const order = this.host.world.payoutOrder();
    const id = order[index - 1] ?? run.state.dice[index - 1]?.id;
    if (id === undefined) throw new DevError(`NO DIE #${index} (1-${run.state.dice.length})`);
    return id;
  }

  private runCommand(cmd: Command): string {
    const run = this.host.run;
    const needRun = () => {
      if (!run) throw new DevError('NO ACTIVE RUN');
      return run;
    };

    try {
      switch (cmd.t) {
        case 'help':
          this.printHelp();
          return 'HELP PRINTED';
        case 'scrap':
          return this.mutate(() => {
            const s = needRun().state;
            return cmd.mode === 'set' ? setScrap(s, cmd.n) : giveScrap(s, cmd.n);
          });
        case 'hp':
          return this.mutate(() => setFirewall(needRun().state, cmd.to));
        case 'artifact':
          return this.mutate(() => {
            const s = needRun().state;
            return cmd.op === 'give' ? giveArtifact(s, cmd.id, cmd.edition) : removeArtifact(s, cmd.id);
          });
        case 'ability':
          return this.mutate(() => {
            const s = needRun().state;
            return cmd.op === 'give' ? giveAbility(s, cmd.id) : removeAbility(s, cmd.id);
          });
        case 'die-add':
          return this.mutate(() => {
            const r = needRun();
            const lines: string[] = [];
            for (let i = 0; i < cmd.count; i++) lines.push(addDie(r, cmd.type).line);
            return cmd.count === 1 ? lines[0] : `+ ${cmd.count}× ${cmd.type.toUpperCase()}`;
          });
        case 'die-rm':
          return this.mutate(() => removeDie(needRun().state, this.dieByIndex(cmd.index)));
        case 'die-set':
          return this.mutate(() => {
            const id = this.dieByIndex(cmd.index);
            const res = setDieValue(needRun().state, id, cmd.value);
            this.host.world.setDieValue(id, res.value, false);
            return res.line;
          });
        case 'roll':
          return this.mutate(() => {
            const r = needRun();
            const vals = cmd.preset ? presetRoll(r.state, cmd.preset) : cmd.values!;
            r.scriptRolls(vals);
            return `NEXT ROLL: [${vals.join(' ')}]`;
          });
        case 'boss':
          return this.runForceBoss(cmd.id);
        case 'goto': {
          const server = cmd.server ?? run?.state.server ?? 1;
          const node = cmd.node ?? run?.state.node ?? 1;
          this.runJump(server, node);
          return `GOTO S${server} N${node}`;
        }
        case 'new-run':
          this.host.startRun({ difficulty: cmd.threat ?? undefined, seed: cmd.seed ?? undefined });
          this.log(`NEW RUN ${cmd.threat ?? ''} ${cmd.seed ?? ''}`.trim(), PAL.lime);
          return 'NEW RUN STARTED';
        case 'god':
          this.st.god = cmd.on === null ? !this.st.god : cmd.on;
          this.log(`GOD MODE ${this.st.god ? 'ON' : 'OFF'}`, PAL.violet);
          return `GOD ${this.st.god ? 'ON' : 'OFF'}`;
        case 'time':
          this.host.setTimeScale(cmd.scale);
          this.log(`TIME SCALE ${cmd.scale}X`, PAL.cyan);
          return `TIME ${cmd.scale}X`;
        case 'offer':
          return this.mutate(() => {
            const o = addOffer(needRun().state, cmd.kind, cmd.id, cmd.edition);
            return `+ OFFER ${o.kind.toUpperCase()} ${o.id.toUpperCase()} ◆${o.price}`;
          });
        case 'mood':
          music.setMood(cmd.mood, cmd.variant);
          this.log(`MOOD ${cmd.mood.toUpperCase()}${cmd.variant ? ` (${cmd.variant.toUpperCase()})` : ''}`, PAL.cyan);
          return `MOOD ${cmd.mood}`;
        case 'sting':
          music.sting(cmd.kind);
          this.log(`STING ${cmd.kind.toUpperCase()}`, PAL.violet);
          return `STING ${cmd.kind}`;
        case 'sfx': {
          const match = SFX_NAMES.find(n => n.toLowerCase() === cmd.name.toLowerCase());
          if (!match) throw new DevError(`NO SFX "${cmd.name}"`);
          this.playSfx(match);
          return `SFX ${match}`;
        }
        case 'beat': {
          const match = (Object.keys(BOSS_VOICES.antivirus.lines) as Beat[]).find(b => b.toLowerCase() === cmd.beat.toLowerCase())
            ?? BEATS.find(b => b.toLowerCase() === cmd.beat.toLowerCase());
          if (!match) throw new DevError(`NO BEAT "${cmd.beat}"`);
          const ok = this.host.dialogue.beat(match, { force: true, vars: { high: 6, low: 1, die: 'D20', total: 420, n: 3 } });
          const msg = ok ? `BEAT ${match.toUpperCase()}` : `NO LINE FOR ${match.toUpperCase()}`;
          this.log(msg, ok ? PAL.cyan : PAL.amber);
          return msg;
        }
        case 'ghost': {
          const match = GHOST_KEYS.find(k => k.toLowerCase() === cmd.key.toLowerCase());
          if (!match) throw new DevError(`NO GHOST KEY "${cmd.key}"`);
          this.host.dialogue.ghost(match);
          this.log(`GHOST ${match.toUpperCase()}`, PAL.lime);
          return `GHOST ${match}`;
        }
        case 'face': {
          const match = EXPRESSIONS.find(e => e === cmd.expr) as Expression | undefined;
          if (!match) throw new DevError(`NO EXPR "${cmd.expr}"`);
          this.host.dialogue.face.show(match, 4);
          this.log(`FACE ${match.toUpperCase()}`, PAL.cyan);
          return `FACE ${match}`;
        }
        case 'clear':
          this.clearStorage(cmd.key);
          return `CLEARED ${cmd.key}`;
        case 'flow':
          switch (cmd.what) {
            case 'breach': needRun(); this.host.breachNow(); this.log('BREACH FORCED', PAL.lime); return 'BREACH';
            case 'trace': needRun(); this.host.traceNow(); this.log('TRACE FORCED', PAL.red); return 'TRACE';
            case 'market': needRun(); this.host.openMarket(); this.log('MARKET OPENED', PAL.cyan); return 'MARKET';
            case 'refill': return this.mutate(() => refillTurn(needRun()));
            case 'charges': return this.mutate(() => refillCharges(needRun().state));
            case 'title': this.host.toTitle(); this.log('RETURNED TO TITLE', PAL.dust); return 'TITLE';
            case 'lock': return this.mutate(() => lockAll(needRun().state, true));
            case 'unlock': return this.mutate(() => lockAll(needRun().state, false));
            case 'throw': return this.rethrowNow();
            case 'export': return this.exportSave();
            case 'import': this.importSave(); return 'IMPORT';
            case 'free': return this.mutate(() => `FREE MARKET (${freeMarket(needRun().state)} OFFERS)`);
            case 'regen': return this.mutate(() => regenerateOffers(needRun().state));
            case 'stop': music.stop(0.2); this.log('MUSIC STOPPED', PAL.dust); return 'STOP';
            case 'copy-seed': {
              const seed = needRun().state.seed;
              if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
                navigator.clipboard.writeText(seed).catch(() => {});
              }
              this.log(`SEED ${seed}`, PAL.cyan);
              this.host.toast(`SEED ${seed} COPIED`);
              return `SEED ${seed}`;
            }
          }
      }
    } catch (e) {
      const msg = e instanceof DevError ? e.message : String((e as Error)?.message ?? e);
      sfx.deny();
      this.log(`ERR: ${msg}`, PAL.red);
      return `ERR: ${msg}`;
    }
  }

  // ---- Input ----------------------------------------------------------------

  private layout(w: number, h: number): void {
    const dw = Math.min(256, w - 12);
    const dh = Math.min(h - 12, Math.max(180, h - 12));
    this.drawerRect = { x: w - dw - 6, y: 6, w: dw, h: dh };
    this.closeRect = { x: this.drawerRect.x + dw - 15, y: this.drawerRect.y + 3, w: 12, h: 11 };
    this.cmdRect = { x: this.drawerRect.x + 5, y: this.drawerRect.y + dh - 17, w: dw - 10, h: 13 };
    // 2 compact rows of tabs (5 on top, 4 on bottom).
    this.tabRects = [];
    const innerW = dw - 10;
    const cols = 5;
    const gap = 2;
    const tw = Math.floor((innerW - gap * (cols - 1)) / cols);
    TAB_IDS.forEach((id, i) => {
      const row = Math.floor(i / cols);
      const col = i % cols;
      this.tabRects.push({
        id,
        r: { x: this.drawerRect.x + 5 + col * (tw + gap), y: this.drawerRect.y + 17 + row * 12, w: tw, h: 11 },
      });
    });
  }

  contains(x: number, y: number): boolean {
    return this.open && inRect(this.drawerRect, x, y);
  }

  pointerMove(x: number, y: number): boolean {
    if (!this.open || !inRect(this.drawerRect, x, y)) return false;
    this.list.pointerMove(x, y);
    return true;
  }

  pointerDown(x: number, y: number): boolean {
    if (!this.open) return false;
    if (!inRect(this.drawerRect, x, y)) {
      this.cmdFocus = false;
      return false; // clicks outside pass through to the game
    }
    if (inRect(this.closeRect, x, y)) { this.toggle(false); return true; }
    if (inRect(this.cmdRect, x, y)) { this.cmdFocus = true; sfx.click(); return true; }
    this.cmdFocus = false;
    const tab = this.tabRects.find(t => inRect(t.r, x, y));
    if (tab) { this.setTab(tab.id); return true; }
    this.list.pointerDown(x, y);
    return true;
  }

  wheel(x: number, y: number, dy: number): boolean {
    if (!this.open || !inRect(this.drawerRect, x, y)) return false;
    if (!dy) return true;
    this.list.scrollBy(dy > 0 ? -24 : 24);
    return true;
  }

  /** Returns true when the key was consumed by the dev drawer. */
  key(k: string): boolean {
    if (!this.open) return false;
    if (this.cmdFocus) {
      if (k === 'Escape') { this.cmdFocus = false; sfx.close(); return true; }
      if (k === 'Enter') {
        const line = this.cmdBuf.trim();
        if (line) {
          this.history.push(line);
          if (this.history.length > MAX_HISTORY) this.history.shift();
          this.histIdx = -1;
          this.cmdBuf = '';
          this.exec(line);
        }
        return true;
      }
      if (k === 'Backspace') { this.cmdBuf = this.cmdBuf.slice(0, -1); return true; }
      if (k === 'ArrowUp') {
        if (this.history.length) {
          this.histIdx = this.histIdx < 0 ? this.history.length - 1 : Math.max(0, this.histIdx - 1);
          this.cmdBuf = this.history[this.histIdx];
        }
        return true;
      }
      if (k === 'ArrowDown') {
        if (this.histIdx >= 0) {
          this.histIdx++;
          if (this.histIdx >= this.history.length) { this.histIdx = -1; this.cmdBuf = ''; }
          else this.cmdBuf = this.history[this.histIdx];
        }
        return true;
      }
      if (k.length === 1 && !/[\r\n\t]/.test(k)) {
        if (this.cmdBuf.length < 48) this.cmdBuf += k;
        return true;
      }
      return true;
    }

    if (k === 'Escape') { this.toggle(false); return true; }
    if (k === '/') { this.cmdFocus = true; sfx.click(); return true; }
    if (k === '[') { this.cycleTab(-1); return true; }
    if (k === ']') { this.cycleTab(1); return true; }
    if (k === 'ArrowUp') { this.list.move(-1); return true; }
    if (k === 'ArrowDown') { this.list.move(1); return true; }
    if (k === 'ArrowLeft') { this.list.adjust(-1); return true; }
    if (k === 'ArrowRight') { this.list.adjust(1); return true; }
    if (k === 'Enter') { this.list.activate(); return true; }
    if (k === 'PageUp') { this.list.page(-1); return true; }
    if (k === 'PageDown') { this.list.page(1); return true; }
    if (k === 'Home') { this.list.home(false); return true; }
    if (k === 'End') { this.list.home(true); return true; }
    return false;
  }

  // ---- Draw -----------------------------------------------------------------

  draw(ctx: CanvasRenderingContext2D, w: number, h: number, time: number): void {
    if (!this.open) return;
    this.layout(w, h);
    const r = this.drawerRect;

    panel(ctx, r, { fill: PAL.void, edge: PAL.violet, alpha: 0.94 });

    // Title bar
    ctx.fillStyle = mix(PAL.void, PAL.violet, 0.25);
    ctx.fillRect(r.x + 1, r.y + 1, r.w - 2, 14);
    const flags = [
      this.st.god ? 'GOD' : '',
      this.host.timeScale !== 1 ? `${this.host.timeScale}X` : '',
    ].filter(Boolean).join(' · ');
    drawText(ctx, flags ? `DEV TOOLS · ${flags}` : 'DEV TOOLS', r.x + 6, r.y + 5, { color: PAL.violet, shadow: null });
    panel(ctx, this.closeRect, { fill: PAL.gun1, edge: PAL.gun3, shadow: false });
    drawText(ctx, 'X', this.closeRect.x + 6, this.closeRect.y + 2, { color: PAL.bone, align: 'center', shadow: null });

    // Tabs
    for (const t of this.tabRects) {
      const active = t.id === this.tab;
      panel(ctx, t.r, {
        fill: active ? mix(PAL.void, PAL.violet, 0.45) : PAL.gun1,
        edge: active ? PAL.violet : PAL.gun2,
        shadow: false,
      });
      drawText(ctx, TAB_LABELS[t.id], t.r.x + Math.floor(t.r.w / 2), t.r.y + 2, {
        color: active ? PAL.bone : PAL.dust,
        align: 'center',
        shadow: null,
      });
    }

    // List body
    const listTop = r.y + 43;
    const statusY = r.y + r.h - 28;
    const listArea: Rect = { x: r.x + 5, y: listTop, w: r.w - 12, h: Math.max(24, statusY - listTop - 3) };
    const rows = buildTabRows(this.tab, this.api);
    this.list.setRows(rows);
    this.list.draw(ctx, listArea, time);

    // Status line
    ctx.fillStyle = PAL.gun2;
    ctx.fillRect(r.x + 5, statusY - 2, r.w - 10, 1);
    drawText(ctx, clip(this.lastStatus.text, r.w - 12), r.x + 6, statusY, { color: this.lastStatus.color, shadow: null });

    // Command bar
    const cr = this.cmdRect;
    panel(ctx, cr, {
      fill: this.cmdFocus ? mix(PAL.void, PAL.violet, 0.18) : PAL.gun1,
      edge: this.cmdFocus ? PAL.cyan : PAL.gun3,
      shadow: false,
    });
    const prompt = this.cmdFocus
      ? `> ${this.cmdBuf}${Math.sin(time * 9) > 0 ? '_' : ''}`
      : '> TYPE / FOR COMMANDS (HELP)';
    const maxW = cr.w - 8;
    let shown = prompt;
    if (this.cmdFocus && measure(shown) > maxW) {
      while (shown.length > 4 && measure(shown) > maxW) shown = `> ${shown.slice(3)}`;
    } else if (!this.cmdFocus) {
      shown = clip(shown, maxW);
    }
    drawText(ctx, shown, cr.x + 4, cr.y + 3, { color: this.cmdFocus ? PAL.cyan : PAL.gun4, shadow: null });
  }
}
