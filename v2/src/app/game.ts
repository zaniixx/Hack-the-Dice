/**
 * The controller. Owns the screens, input and the frame loop; drives the
 * engine and plays its results back through the world and the UI.
 *
 * The engine is always the authority: the controller asks it what happened,
 * then animates that. Nothing here decides an outcome.
 */
import { Run, type ExecuteOutcome, type Preview, type SavedRun } from '../engine/run';
import { ABILITIES } from '../engine/abilities';
import { DIFFICULTIES, NODES_PER_SERVER, BOSS_NODE } from '../engine/difficulty';
import { BOSS_VOICES } from '../content/boss-voices';
import type { Die, Notice, OfferKind, ScoreEvent } from '../engine/types';
import { PixelPipeline } from '../render/pixel-pipeline';
import { WorldScene } from '../render/world-scene';
import { PAL, mix } from '../render/palette';
import { sfx, unlockAudio } from '../audio/sfx';
import { music } from '../audio/music';
import { ambience } from '../audio/ambience';
import { preloadVoice } from '../audio/voice';
import { drawText, measure, wrap } from '../ui/pixel-font';
import { MarketView } from '../ui/market-view';
import { RigView, drawTooltip, type RigGeometry } from '../ui/rig-view';
import { ArtifactIcons } from '../render/artifact-icons';
import { CounterFire, heatOf } from '../ui/heat';
import { drawPatternSheet, patternColor, patternLabel, sheetHeight, SHEET_W } from '../ui/pattern-sheet';
import { PATTERN_BY_ID } from '../engine/patterns';
import { dieLines, infoFor } from '../ui/catalog-info';
import { Button, Counter, Fx, fmt, fmtMult, inRect, panel, type Rect } from '../ui/kit';
import { Dialogue, type DieView } from '../ui/dialogue';
import { FaceMonitor } from '../ui/face-monitor';
import { DICE } from '../engine/dice';
import { isSandboxed, readSandbox, type SandboxConfig } from './sandbox';
import { BootCamp, bootCampDone, type BootAction } from './bootcamp';
import { DEFAULT_SETTINGS, getSettings, setSettings, textScale } from './settings';
import { getAudioSettings, setAudioSettings } from '../audio/core';
import { Menu, type MenuRow } from '../ui/menu';
import { UpdatesView } from '../ui/updates-view';
import { drawTitleLogo } from '../ui/logo';
import { LATEST_VERSION } from '../content/changelog';
import { artifactLife, generateOffers } from '../engine/market';
// Type-only: the dev tools load on demand (see the constructor), so players never download them.
import type { DevMenu, DevHost, DevRunOptions } from '../devtools';
import { HintTracker } from './hints';
import { StoryRunner } from './story';
import type { StoryContract } from '../content/contracts';
import { StoryView } from '../ui/story-view';
import {
  ArchiveView, LeaderboardView, NameModal, NodeMapView, SeedModal, type MetaView,
} from '../ui/meta-views';
import { SoftKeyboard } from './soft-keyboard';
import { apiSubmitRun, apiSyncName, buildRunResult, flushOutbox, getProfile } from '../meta/api';
import { BOARD_ID } from '../meta/board';
import { recordBreach, recordItem, recordNodeSeen, recordOffers, recordRunEnd, recordRunStart } from '../meta/archive';
import { checkAchievements, type AchievementDef } from '../meta/achievements';
import type { Tournament } from '../meta/tournaments';

type Screen = 'title' | 'run';

interface Banner { title: string; sub: string; color: string; t: number; dur: number; }

type Overlay =
  | { kind: 'breach'; reward: number; interest: number; migrated: boolean; contractDone?: boolean; t: number }
  | { kind: 'traced'; score: number; t: number };

const DIFF_ORDER = ['script-kiddie', 'pen-tester', 'black-hat', 'nation-state'];
const DIFF_COLORS: Record<string, string> = {
  'script-kiddie': PAL.lime, 'pen-tester': PAL.cyan, 'black-hat': PAL.amber, 'nation-state': PAL.red,
};

const sleep = (ms: number) => new Promise<void>(r => setTimeout(r, ms));

const SAVE_KEY = 'htd.v2.run';
/** Set while the saved run has been edited with the dev tools (it can never be ranked). */
const CHEAT_KEY = 'htd.v2.run.cheated';
/** The board the saved run was started for, and its tournament if it has one. */
const RUN_BOARD_KEY = 'htd.v2.run.board';
interface RunBoard { board: string; op: Tournament | null }

function loadRunBoard(): RunBoard {
  try {
    const raw = JSON.parse(localStorage.getItem(RUN_BOARD_KEY) ?? 'null') as Partial<RunBoard> | null;
    return { board: raw?.board ?? '', op: raw?.op ?? null };
  } catch {
    return { board: '', op: null };
  }
}

function clearSave(): void {
  for (const key of [SAVE_KEY, CHEAT_KEY, RUN_BOARD_KEY]) localStorage.removeItem(key);
}

function loadSave(): SavedRun | null {
  try {
    const raw = localStorage.getItem(SAVE_KEY);
    return raw ? (JSON.parse(raw) as SavedRun) : null;
  } catch { return null; }
}

export class Game {
  private pipe: PixelPipeline;
  private world = new WorldScene();
  private fx = new Fx();
  /** The terminal session and the director that fills it (boss talk, GHOST, your commands). */
  private dialogue = new Dialogue();
  private monitor = new FaceMonitor();
  private screen: Screen = 'title';
  private run: Run | null = null;
  private busy = false;
  private diffIndex = 1;
  private bits = new Counter();
  private mult = new Counter();
  private dmg = new Counter();
  /** BITS and MULT catch fire when they get big for the server (ui/heat.ts). */
  private bitsFire = new CounterFire(PAL.cyan);
  private multFire = new CounterFire(PAL.magenta);
  /** The pattern sheet, toggled with P (also shown while the call-out is hovered). */
  private sheetOpen = false;
  private patternTag: Rect | null = null;
  private hp = new Counter();
  private hpGhost = 1;
  private preview: Preview | null = null;
  private scoring = false;
  private banner: Banner | null = null;
  private overlay: Overlay | null = null;
  private time = 0;
  private titleThrowAt = 1.2;
  /** Dev only: a title logo concept to preview instead of the shipped one (?logo=1..5). */
  private logoOverride: ((ctx: CanvasRenderingContext2D, w: number, h: number, t: number) => void) | null = null;
  private idle = 0;
  private pointer = { x: -1, y: -1 };
  private pressedButton: Button | null = null;
  private boxes = { bits: { x: 0, y: 0, w: 0, h: 0 }, mult: { x: 0, y: 0, w: 0, h: 0 }, dmg: { x: 0, y: 0, w: 0, h: 0 } };
  private lastMigrated = false;
  private leakFloatAt = 0;
  private leakSaveAt = 0;
  private rig = new RigView(() => this.run, {
    onReorder: () => {
      sfx.click(); this.updatePreview(); this.persist(); this.boot?.event({ t: 'reordered' });
      if (this.run) {
        this.syncRig();
        this.dialogue.observe({ kind: 'artifacts', order: [...this.run.state.artifacts] });
      }
    },
    onAbility: id => this.useAbility(id),
    onLocked: () => { sfx.deny(); this.toast('RIG LOCKED · REORDER BEFORE THE FIRST ROLL OR IN THE MARKET'); },
  }, this.rigGeometry());
  private market = new MarketView(() => this.run, {
    onBuy: i => this.buy(i),
    onRefresh: () => this.refreshShop(),
    onSell: (kind, id) => this.sell(kind, id),
    onLeave: () => this.leaveMarket(),
    onReorder: () => { sfx.click(); this.persist(); this.syncRig(); },
  }, this.rigGeometry(), () => this.world.rigDockRect(this.pipe.vp.w, this.pipe.vp.h, true),
  (id, edition) => (this.icons ??= new ArtifactIcons(this.pipe.renderer)).get(id, edition));
  private icons: ArtifactIcons | null = null;
  /** The rig dock's screen geometry, for the views that take input on it. */
  private rigGeometry(): RigGeometry {
    return {
      items: () => this.world.rigItemRects(this.pipe.vp.w, this.pipe.vp.h),
      bays: () => this.world.rigBayCentres(this.pipe.vp.w, this.pipe.vp.h),
      dock: () => this.world.rigDockRect(this.pipe.vp.w, this.pipe.vp.h),
    };
  }

  /** Put the run's artifacts on the dock, with a bay for every slot it has. */
  private syncRig(run: Run | null = this.run): void {
    if (!run) { this.world.setArtifacts([], {}, 5); return; }
    this.world.setArtifacts(run.state.artifacts, run.state.editions, run.artifactSlots);
    for (const id of run.state.artifacts) this.world.setArtifactLife(id, artifactLife(run.state, id));
  }

  /** Things that ran out and binned themselves: say so, since they leave the desk on their own. */
  private announceSpent(names: string[]): void {
    if (!names.length) return;
    sfx.deny();
    for (const name of names) this.toast(`${name} RAN OUT · BINNED`);
  }

  private get inMarket(): boolean { return this.screen === 'run' && this.run?.state.phase === 'shop' && !this.overlay; }

  // Buttons
  private bPrimary = new Button('ROLL', () => this.primary(), 'primary', 'SPACE', PAL.cyan);
  private bReroll = new Button('REROLL', () => this.reroll(), 'secondary', 'R', PAL.cyan);
  private bStart = new Button('JACK IN', () => this.withName(() => this.startRun()), 'primary', 'SPACE', PAL.lime);
  private bDiffL = new Button('<', () => this.cycleDiff(-1), 'ghost', '', PAL.bone);
  private bDiffR = new Button('>', () => this.cycleDiff(1), 'ghost', '', PAL.bone);
  private bContinue = new Button('CONTINUE', () => this.continueAfterBreach(), 'primary', 'SPACE', PAL.lime);
  private bRetry = new Button('TRY AGAIN', () => this.playAgain(), 'secondary', 'SPACE', PAL.amber);
  private bTitle = new Button('TITLE', () => this.toTitle(), 'ghost', 'ESC', PAL.bone);
  private bContinueRun = new Button('CONTINUE', () => this.withName(() => this.continueSaved()), 'secondary', 'C', PAL.lime);
  private bBootCamp = new Button('BOOT CAMP', () => this.withName(() => this.startBootCamp()), 'secondary', 'B', PAL.lime);
  private bStory = new Button('STORY', () => this.withName(() => this.openStory()), 'secondary', 'S', PAL.amber);
  private bRanks = new Button('RANKS', () => this.openLeaderboard(), 'ghost', '', PAL.cyan);
  private bArchive = new Button('ARCHIVE', () => this.openArchive(), 'ghost', '', PAL.bone);
  private bSeed = new Button('SEED', () => this.openSeed(), 'ghost', '', PAL.lime);
  private bName = new Button('NAME', () => this.askName(), 'ghost', '', PAL.amber);
  private bMap = new Button('MAP', () => this.openNodeMap('inspect'), 'ghost', '', PAL.cyan);
  private bSkipBoot = new Button('SKIP', () => this.boot?.skip(), 'ghost', '', PAL.dust);
  /**
   * The terminal is not docked over the table: it lives on the laptop on the
   * bench (an in-world screen), speech shows as captions, and the full session
   * opens over the game on Tab or the TERMINAL button.
   */
  private termOpen = false;
  /** A menu over everything (pause, settings, updates, meta views, story). Freezes the table while open. */
  private modal:
    | { kind: 'menu'; menu: Menu }
    | { kind: 'updates' }
    | { kind: 'story' }
    | { kind: 'meta'; id: string; view: MetaView }
    | null = null;
  private updates = new UpdatesView(() => this.closeModal());
  private hints = new HintTracker({ isBootCamp: () => !!this.boot });
  private story: StoryRunner | null = null;
  private activeTournament: Tournament | null = null;
  private lastCorpId = '';
  private storyView = new StoryView(
    (contract: StoryContract) => this.startStoryContract(contract),
    () => this.closeModal(),
    kind => (kind === 'move' ? sfx.hover() : kind === 'deny' ? sfx.deny() : kind === 'back' ? sfx.close() : sfx.click()),
  );
  private leaderboardView = new LeaderboardView({
    onBack: () => this.closeModal(),
    onPlayTournament: t => {
      this.closeModal();
      const idx = DIFF_ORDER.indexOf(t.difficulty);
      if (idx >= 0) this.diffIndex = idx;
      this.withName(() => { this.startOp(t); this.toast(`OP ${t.id} STARTED`); });
    },
  });
  private archiveView = new ArchiveView(() => this.closeModal());
  private seedModal = new SeedModal({
    onStart: seed => { this.closeModal(); this.withName(() => this.startRun({ seed })); },
    onCancel: () => this.closeModal(),
  });
  private playerName = getProfile().handle;
  private nameThen: () => void = () => {};
  private nameBack: () => void = () => {};
  private nameModal = new NameModal({
    onDone: name => {
      const renamed = !!this.playerName && name !== this.playerName;
      this.playerName = name;
      if (renamed) { void apiSyncName(); this.toast(`YOU ARE ${name} NOW`); }
      this.nameBack();
      this.nameThen();
    },
    onCancel: () => this.nameBack(),
  });
  private keyboard: SoftKeyboard;
  /** The board this run was started for, and what became of its score. */
  private runBoard = BOARD_ID;
  private posting = false;
  private postStatus: { text: string; color: string } = { text: '', color: PAL.dust };
  private nodeMapView = new NodeMapView(() => this.closeModal());
  private bSettings = new Button('SETTINGS', () => this.openSettings(), 'ghost', '', PAL.bone);
  private bUpdates = new Button('UPDATES', () => this.openUpdates(), 'ghost', '', PAL.bone);
  /** Held Space or mouse during a payout: fast-forward. */
  private holdFF = false;
  private toastQueue: string[] = [];
  private toastMsg: { text: string; t: number } | null = null;
  private hoverDie: number | null = null;
  private termCanvas = document.createElement('canvas');
  private termPaintAt = 0;
  private replyRects: Rect[] = [];
  private bTerminal = new Button('TERMINAL', () => this.toggleTerminal(), 'ghost', '', PAL.lime);
  private bDev = new Button('DEV', () => this.devMenu?.toggle(), 'ghost', '', PAL.violet);
  private devMenu: DevMenu | null = null;
  private timeScale = 1;
  private showHud = true;
  private showTerminal = true;
  private devCheated = false;

  private toggleTerminal(open = !this.termOpen): void {
    this.termOpen = open;
    this.dialogue.terminal.focused = open;
    sfx.click();
  }

  /** Where the opened terminal sits: wide and central, the table dimmed behind it. */
  private termRect(w: number, h: number): Rect {
    const portrait = w < h;
    const tw = portrait ? w - 16 : Math.round(Math.min(460, w * 0.72));
    return { x: Math.round((w - tw) / 2), y: portrait ? 56 : 52, w: tw, h: Math.max(120, h - (portrait ? 132 : 116)) };
  }

  /** The tutorial script, while Boot Camp is running. */
  private boot: BootCamp | null = null;

  /** Ask Boot Camp (if running) whether this action is allowed yet. */
  private gate(action: BootAction): boolean {
    if (!this.boot || this.boot.allows(action)) return true;
    sfx.deny();
    return false;
  }

  /** Read-only hooks for automated checks (dev builds only). */
  debug() {
    const modal = this.modal
      ? (this.modal.kind === 'menu' ? this.modal.menu.title : this.modal.kind === 'meta' ? this.modal.id : this.modal.kind)
      : null;
    return {
      state: this.run?.state ?? null,
      faces: this.world.visibleFaces(),
      busy: this.busy,
      screen: this.screen,
      overlay: this.overlay?.kind ?? (this.inMarket ? 'market' : null),
      boot: this.boot?.step ?? null,
      storyActive: !!this.story,
      scene: this.dialogue.inScene,
      modal,
      devOpen: this.devMenu?.open ?? false,
      devTab: this.devMenu?.tab ?? null,
      timeScale: this.timeScale,
      /** Would this run be allowed onto the global board? */
      ranked: this.run ? this.isRanked() : null,
      /** What the TRACED screen says about the score. */
      post: this.postStatus.text,
      player: this.playerName,
      order: this.world.payoutOrder(),
      rig: this.world.rigItemRects(this.pipe.vp.w, this.pipe.vp.h),
      bays: this.world.rigBayCentres(this.pipe.vp.w, this.pipe.vp.h),
      scale: this.pipe.vp.scale / (devicePixelRatio || 1),
    };
  }

  /** Run a dev-console command directly (e2e / debugging). */
  devExec(line: string): string {
    return this.devMenu?.exec(line) ?? '';
  }

  private sandbox: SandboxConfig = readSandbox();
  private get devEnabled(): boolean { return import.meta.env.DEV || this.sandbox.dev; }

  constructor(canvas: HTMLCanvasElement) {
    // Dev only: preview a logo concept on the title (src/dev/logo-concepts.ts). Not in production builds.
    if (import.meta.env.DEV) {
      const which = new URLSearchParams(location.search).get('logo');
      if (which) void import('../dev/logo-concepts').then(m => { this.logoOverride = m.conceptDrawer(which); });
    }
    this.pipe = new PixelPipeline(canvas);
    this.world.setAspect(this.pipe.vp.w, this.pipe.vp.h);
    this.bindInput(canvas);
    this.keyboard = new SoftKeyboard(canvas, () => (this.modal?.kind === 'meta' ? this.modal.view.textField ?? null : null), e => this.toVirtual(e));
    // Catches a name that was changed while the board was down.
    void apiSyncName();
    this.dialogue.bindFace(this.monitor.actor);
    this.pipe.setVignette(getSettings().vignette);
    if (this.devEnabled) {
      void import('../devtools').then(m => { this.devMenu = new m.DevMenu(this.makeDevHost()); });
    }
    const t = DIFF_ORDER.indexOf(this.sandbox.threat ?? getSettings().threat);
    if (t >= 0) this.diffIndex = t;
    this.toTitle();
    if (this.sandbox.play) this.startRun();
  }

  private makeDevHost(): DevHost {
    const self = this;
    return {
      get run() { return self.run; },
      get world() { return self.world; },
      get dialogue() { return self.dialogue; },
      get vp() { return self.pipe.vp; },
      get busy() { return self.busy; },
      get timeScale() { return self.timeScale; },
      get showHud() { return self.showHud; },
      set showHud(v: boolean) { self.showHud = v; },
      get showTerminal() { return self.showTerminal; },
      set showTerminal(v: boolean) { self.showTerminal = v; },
      get debugOverlay() { return self.debugOverlay; },
      set debugOverlay(v: boolean) { self.debugOverlay = v; },
      setTimeScale(scale: number) { self.timeScale = Math.max(0.1, Math.min(16, scale)); },
      refresh() { self.devRefresh(); },
      startRun(opts?: DevRunOptions) { self.startRun(opts); },
      presentNode(reset = false) {
        if (!self.run) return;
        self.overlay = null;
        self.busy = false;
        if (reset) self.run.beginNode();
        self.world.syncPool(self.run.state.dice);
        self.beginNodePresentation();
      },
      breachNow() {
        if (!self.run) return;
        self.overlay = null;
        self.run.state.enemy.hp = 0;
        self.run.state.phase = 'breached';
        self.onBreach();
      },
      traceNow() {
        if (!self.run) return;
        self.overlay = null;
        self.run.state.executes = 0;
        self.run.state.phase = 'traced';
        self.onTraced();
      },
      openMarket() {
        if (!self.run) return;
        const s = self.run.state;
        self.overlay = null;
        self.busy = false;
        s.phase = 'shop';
        if (!s.shop.length) s.shop = generateOffers(s);
        self.world.syncPool(s.dice);
        self.dialogue.setBoss(null);
        self.monitor.setBoss(null);
        self.market.open();
        sfx.open();
        music.setMood('market');
        music.setIntensity(null);
        self.persist();
      },
      toTitle() { self.boot = null; self.toTitle(); },
      loadRun(run: Run) {
        self.boot = null;
        self.story = null;
        self.devCheated = true;
        self.run = run;
        self.screen = 'run';
        self.overlay = null;
        self.busy = false;
        self.world.drift = 0;
        self.world.syncPool(run.state.dice);
        self.syncRig(run);
        if (run.state.phase === 'shop') {
          self.dialogue.setBoss(null);
          self.monitor.setBoss(null);
          self.market.open();
          music.setMood('market');
          music.setIntensity(null);
        } else self.beginNodePresentation();
        self.persist();
      },
      toast(text: string) { self.toast(text); },
    };
  }

  private devRefresh(): void {
    const run = this.run;
    if (!run) return;
    this.devCheated = true;
    const s = run.state;
    this.world.syncPool(s.dice);
    this.syncRig();
    this.world.refreshFaces(s.dice);
    this.hp.set(s.enemy.hp, true);
    this.world.setIntegrity(s.enemy.hp / Math.max(1, s.enemy.max));
    this.markRefusals();
    this.updatePreview();
    this.updateIntensity();
    this.persist();
  }

  private get buttons(): Button[] {
    if (this.overlay?.kind === 'breach') return [this.bContinue];
    if (this.overlay?.kind === 'traced') return [this.bRetry, this.bTitle];
    if (this.modal) return [];
    const dev = this.devEnabled ? [this.bDev] : [];
    if (this.screen === 'title') {
      return [this.bStart, this.bDiffL, this.bDiffR, this.bContinueRun, this.bBootCamp, this.bStory, this.bRanks, this.bArchive, this.bSeed, this.bSettings, this.bUpdates, this.bName, ...dev];
    }
    if (this.inMarket) return this.boot ? [...this.market.buttons, this.bSkipBoot, ...dev] : [...this.market.buttons, ...dev];
    return this.boot ? [this.bReroll, this.bPrimary, this.bTerminal, this.bMap, this.bSkipBoot, ...dev] : [this.bReroll, this.bPrimary, this.bTerminal, this.bMap, ...dev];
  }

  private isScoreBlocked(): boolean {
    return isSandboxed(this.sandbox) || this.devCheated || !!this.boot || !!this.story;
  }

  // ---- Flow -----------------------------------------------------------------

  private toTitle(): void {
    this.screen = 'title';
    this.run = null;
    this.story = null;
    this.overlay = null;
    this.banner = null;
    this.lastCorpId = '';
    this.dialogue.setBoss(null);
    this.monitor.setBoss(null);
    this.world.setArtifacts([], {});
    this.world.setCorpTheme('omnidyne');
    this.world.drift = 1.6;
    // A showcase pool to tumble behind the logo.
    const showcase: Die[] = ['d6', 'virus', 'amp', 'd6', 'nova', 'qubit', 'd12'].map((type, i) => ({
      id: 1000 + i, type, value: 1, locked: false, scoringValue: 1, wear: 0, quarantined: false,
    }));
    this.world.syncPool(showcase);
    this.world.resetNode(false);
    this.titleThrowAt = this.time + 0.4;
    music.setMood('title');
    music.setIntensity(null);
    ambience.start();
    void this.sendWaiting();
  }

  // ---- Menus: pause, settings, updates ---------------------------------------

  private menuFeedback = (kind: 'move' | 'change' | 'select' | 'back') => {
    if (kind === 'move') sfx.hover(); else if (kind === 'back') sfx.close(); else sfx.click();
  };

  private closeModal(): void { this.modal = null; sfx.close(); }

  private openPause(): void {
    const run = this.run;
    if (!run) return;
    const rows: MenuRow[] = [
      { kind: 'action', label: 'RESUME', run: () => this.closeModal(), hint: 'ESC' },
      { kind: 'action', label: 'SETTINGS', run: () => this.openSettings(() => this.openPause()) },
      { kind: 'action', label: 'TERMINAL', run: () => { this.closeModal(); this.toggleTerminal(true); }, hint: 'TAB' },
      { kind: 'action', label: `COPY SEED ${run.state.seed}`, run: () => this.copySeed() },
      { kind: 'action', label: 'UPDATES & DEV NOTES', run: () => this.openUpdates() },
      { kind: 'action', label: 'ABANDON RUN', color: PAL.red, run: () => this.confirmAbandon() },
    ];
    this.modal = { kind: 'menu', menu: new Menu('PAUSED', rows, () => this.closeModal(), this.menuFeedback) };
    sfx.open();
  }

  private confirmAbandon(): void {
    const rows: MenuRow[] = [
      { kind: 'header', label: 'THIS RUN WILL BE LOST' },
      { kind: 'action', label: 'NO, KEEP PLAYING', run: () => this.openPause() },
      { kind: 'action', label: 'YES, ABANDON', color: PAL.red, run: () => {
        if (!this.boot && !isSandboxed(this.sandbox)) clearSave();
        this.modal = null;
        this.boot = null;
        this.toTitle();
      } },
    ];
    this.modal = { kind: 'menu', menu: new Menu('ABANDON RUN?', rows, () => this.openPause(), this.menuFeedback) };
  }

  private copySeed(): void {
    const seed = this.run?.state.seed ?? '';
    navigator.clipboard?.writeText(seed).then(() => this.toast(`SEED ${seed} COPIED`), () => this.toast(`SEED ${seed}`));
  }

  toast(text: string): void {
    if (!this.toastMsg) this.toastMsg = { text, t: 0 };
    else this.toastQueue.push(text);
  }

  private announceAchievements(defs: AchievementDef[]): void {
    for (const a of defs) this.toast(`MEDAL: ${a.name}`);
  }

  private openStory(): void {
    this.storyView.open({ unlockAll: this.devEnabled });
    this.modal = { kind: 'story' };
    sfx.open();
  }

  private openLeaderboard(tab: 'global' | 'tournaments' = 'global'): void {
    this.leaderboardView.open(tab);
    this.modal = { kind: 'meta', id: 'leaderboard', view: this.leaderboardView };
    sfx.open();
  }

  private openArchive(): void {
    this.archiveView.open('dice');
    this.modal = { kind: 'meta', id: 'archive', view: this.archiveView };
    sfx.open();
  }

  private openSeed(): void {
    this.seedModal.open(this.sandbox.seed ?? '');
    this.modal = { kind: 'meta', id: 'seed', view: this.seedModal };
    sfx.open();
  }

  private openNodeMap(mode: 'inspect' | 'migrate', fromCorp?: string, previousServer?: number): void {
    if (!this.run) return;
    this.nodeMapView.open(this.run, { mode, fromCorp, previousServer });
    this.modal = { kind: 'meta', id: 'nodemap', view: this.nodeMapView };
    sfx.open();
  }

  // ---- The player's name -------------------------------------------------------

  private askName(then: () => void = () => {}, back: () => void = () => this.closeModal()): void {
    this.nameThen = then;
    this.nameBack = back;
    this.nameModal.open();
    this.modal = { kind: 'meta', id: 'name', view: this.nameModal };
    sfx.open();
  }

  /** Scores need a name to be kept under: ask before the first game, then never again. */
  private withName(play: () => void): void {
    if (this.playerName) play();
    else this.askName(play);
  }

  // ---- Posting scores ----------------------------------------------------------

  /** Does this run count for the board? Practice does not, nor does a run begun under older rules. */
  private isRanked(): boolean {
    return !this.isScoreBlocked() && this.runBoard === BOARD_ID && !!this.run?.state.patterns;
  }

  /** The run is over: put it on the board, and say on the TRACED screen where it landed. */
  private async postRun(run: Run): Promise<void> {
    const op = this.activeTournament;
    const say = (text: string, color: string) => { if (this.run === run) this.postStatus = { text, color }; };
    if (!this.isRanked()) {
      if (this.boot || this.story) say('', PAL.dust);
      else say(this.isScoreBlocked() ? 'PRACTICE RUN · NOT RANKED' : 'BEGUN ON AN OLDER VERSION · NOT RANKED', PAL.dust);
      return;
    }
    say(`POSTING AS ${this.playerName || 'ANON'}...`, PAL.cyan);
    this.posting = true;
    const result = await apiSubmitRun(buildRunResult(run, { reason: 'traced', tournament: op }));
    this.posting = false;
    if (result === 'later') say('BOARD OFFLINE · SCORE WILL BE SENT LATER', PAL.amber);
    else if (result === 'refused') say('THE BOARD TURNED THIS RUN DOWN', PAL.red);
    else {
      const place = `RANK #${result.rank ?? '-'} ${op ? `IN OP ${op.id}` : `ON ${run.difficulty.name}`}`;
      say(result.banked ? place : `${place} · YOUR BEST IS STILL ${fmt(result.best)}`, result.banked ? PAL.lime : PAL.bone);
    }
  }

  /** Runs that ended while the board was down. */
  private async sendWaiting(): Promise<void> {
    if (this.posting) return;
    const sent = await flushOutbox();
    if (sent) this.toast(sent === 1 ? 'YOUR WAITING SCORE WAS POSTED' : `${sent} WAITING SCORES WERE POSTED`);
  }

  private startStoryContract(contract: StoryContract): void {
    unlockAudio();
    sfx.click();
    this.modal = null;
    this.boot = null;
    this.activeTournament = null;
    this.devCheated = false;
    this.hints.resetRun();
    this.story = new StoryRunner(contract);
    this.run = this.story.createRun();
    this.screen = 'run';
    this.overlay = null;
    this.busy = false;
    this.lastCorpId = '';
    this.world.drift = 0;
    this.world.syncPool(this.run.state.dice);
    this.syncRig();
    this.beginNodePresentation();
    this.story.playBriefing(this.dialogue);
  }

  private openSettings(back: () => void = () => this.closeModal()): void {
    const g = getSettings;
    const a = getAudioSettings;
    const rows: MenuRow[] = [
      { kind: 'header', label: 'AUDIO' },
      { kind: 'slider', label: 'MASTER', get: () => a().master, set: v => setAudioSettings({ master: v }) },
      { kind: 'slider', label: 'MUSIC', get: () => a().music, set: v => setAudioSettings({ music: v }) },
      { kind: 'slider', label: 'SOUND EFFECTS', get: () => a().sfx, set: v => setAudioSettings({ sfx: v }) },
      { kind: 'slider', label: 'VOICES', get: () => a().voice, set: v => setAudioSettings({ voice: v }) },
      { kind: 'toggle', label: 'MUTE ALL', get: () => a().muted, set: v => setAudioSettings({ muted: v }) },
      { kind: 'header', label: 'DISPLAY' },
      { kind: 'slider', label: 'SCREEN SHAKE', get: () => g().shake, set: v => setSettings({ shake: v }) },
      { kind: 'toggle', label: 'SCREEN FLASHES', get: () => g().flashes, set: v => setSettings({ flashes: v }) },
      { kind: 'slider', label: 'VIGNETTE', get: () => g().vignette, set: v => { setSettings({ vignette: v }); this.pipe.setVignette(v); } },
      { kind: 'action', label: 'FULLSCREEN', run: () => this.toggleFullscreen(), hint: 'F' },
      { kind: 'header', label: 'PLAYER' },
      { kind: 'action', label: `CHANGE NAME · ${this.playerName || 'NONE YET'}`, run: () => this.askName(undefined, () => this.openSettings(back)) },
      { kind: 'header', label: 'GAMEPLAY' },
      { kind: 'choice', label: 'ANIMATION SPEED', get: () => g().animSpeed, set: v => setSettings({ animSpeed: v as 1 }),
        options: [{ label: '1X', value: 1 }, { label: '1.5X', value: 1.5 }, { label: '2X', value: 2 }, { label: '3X', value: 3 }] },
      { kind: 'choice', label: 'TEXT SPEED', get: () => g().textSpeed, set: v => setSettings({ textSpeed: v as 'normal' }),
        options: [{ label: 'NORMAL', value: 'normal' }, { label: 'FAST', value: 'fast' }, { label: 'INSTANT', value: 'instant' }] },
      { kind: 'toggle', label: 'CAPTIONS', get: () => g().captions, set: v => setSettings({ captions: v }) },
      { kind: 'toggle', label: 'HINTS', get: () => g().hints, set: v => setSettings({ hints: v }) },
      { kind: 'toggle', label: 'DIE TOOLTIPS', get: () => g().dieTooltips, set: v => setSettings({ dieTooltips: v }) },
      { kind: 'action', label: 'RESET TO DEFAULTS', color: PAL.amber, run: () => {
        const { threat, seenVersion } = g();
        setSettings({ ...DEFAULT_SETTINGS, threat, seenVersion });
        setAudioSettings({ master: 0.8, music: 0.6, sfx: 0.8, voice: 0.9, muted: false });
        this.pipe.setVignette(DEFAULT_SETTINGS.vignette);
        this.toast('SETTINGS RESET');
      } },
      { kind: 'action', label: 'BACK', run: back, hint: 'ESC' },
    ];
    this.modal = { kind: 'menu', menu: new Menu('SETTINGS', rows, back, this.menuFeedback) };
    sfx.open();
  }

  private openUpdates(): void {
    setSettings({ seenVersion: LATEST_VERSION });
    this.updates.open();
    this.modal = { kind: 'updates' };
    sfx.open();
  }

  private toggleFullscreen(): void {
    if (document.fullscreenElement) void document.exitFullscreen?.();
    else void document.documentElement.requestFullscreen?.().catch(() => this.toast('FULLSCREEN NOT AVAILABLE'));
  }

  private startBootCamp(): void {
    unlockAudio();
    sfx.click();
    this.story = null;
    this.activeTournament = null;
    this.devCheated = false;
    this.run = new Run({ difficulty: 'pen-tester', seed: 'BOOTCAMP' });
    this.screen = 'run';
    this.overlay = null;
    this.lastCorpId = '';
    this.world.drift = 0;
    this.world.syncPool(this.run.state.dice);
    this.syncRig();
    this.boot = new BootCamp(this.run, {
      firewallChanged: () => {
        const e = this.run!.state.enemy;
        this.hp.set(e.hp, true);
        this.hpGhost = 1;
        this.world.setIntegrity(e.hp / e.max);
      },
      poolChanged: () => {
        this.world.syncPool(this.run!.state.dice);
        this.syncRig();
      },
      skipMarket: () => setTimeout(() => this.leaveMarket(true), 0),
      finish: () => { this.boot = null; this.toTitle(); },
      point: () => { /* arrows land with the terminal pass */ },
    }, this.dialogue);
    this.beginNodePresentation();
  }

  private playAgain(): void {
    if (this.activeTournament) this.startOp(this.activeTournament);
    else this.startRun();
  }

  /** A tournament run: its threat level and seed are the rules, so unlike a custom seed it counts. */
  private startOp(op: Tournament): void {
    this.startRun({ difficulty: op.difficulty, seed: op.seed || undefined }, op);
  }

  private startRun(opts?: DevRunOptions, op: Tournament | null = null): void {
    this.boot = null;
    this.story = null;
    this.devCheated = !!opts && !op;
    this.activeTournament = op;
    this.runBoard = BOARD_ID;
    this.hints.resetRun();
    this.lastCorpId = '';
    unlockAudio();
    sfx.click();
    const difficulty = opts?.difficulty ?? DIFF_ORDER[this.diffIndex];
    const sb = opts ? null : this.sandbox;
    const rawDice = opts?.dice ?? sb?.dice;
    const dice = rawDice?.filter(id => id in DICE);
    const rawAbil = opts?.abilities ?? sb?.abilities;
    this.run = new Run({
      difficulty,
      seed: opts?.seed ?? sb?.seed,
      dice: dice?.length ? dice : undefined,
      artifacts: opts?.artifacts ?? sb?.artifacts,
      abilities: rawAbil?.filter(id => id in ABILITIES),
    });
    const server = opts?.server ?? sb?.server;
    const node = opts?.node ?? sb?.node;
    const scrap = opts?.scrap ?? sb?.scrap;
    if (server || node || scrap !== undefined) {
      const st = this.run.state;
      if (server) st.server = Math.max(1, Math.floor(server));
      if (node) st.node = Math.min(NODES_PER_SERVER, Math.max(1, Math.floor(node)));
      if (scrap !== undefined) st.scrap = Math.max(0, Math.floor(scrap));
      this.run.beginNode();
    }
    this.screen = 'run';
    this.overlay = null;
    this.busy = false;
    this.world.drift = 0;
    this.world.syncPool(this.run.state.dice);
    this.syncRig();
    if (!isSandboxed(this.sandbox) && !this.devCheated) recordRunStart(this.run);
    this.beginNodePresentation();
  }

  /** Resume the run saved on this device. */
  private continueSaved(): void {
    const saved = loadSave();
    if (!saved) return;
    unlockAudio();
    sfx.click();
    try {
      this.run = Run.restore(saved);
    } catch {
      localStorage.removeItem(SAVE_KEY);
      return;
    }
    const wasCheated = localStorage.getItem(CHEAT_KEY) === '1';
    const s = this.run.state;
    if (s.phase === 'traced') {
      localStorage.removeItem(SAVE_KEY);
      this.run = null;
      return;
    }
    this.story = null;
    this.devCheated = wasCheated;
    const about = loadRunBoard();
    this.runBoard = about.board;
    this.activeTournament = about.op;
    this.screen = 'run';
    this.overlay = null;
    this.busy = false;
    this.world.drift = 0;
    this.world.syncPool(s.dice);
    this.syncRig();
    this.world.setCorpTheme(this.run.corp.id);
    this.lastCorpId = this.run.corp.id;
    if (s.phase === 'shop') {
      this.market.open();
      music.setMood('market');
      this.hints.checkShop(this.run, this.dialogue, false);
    } else if (s.phase === 'breached') {
      this.beginNodePresentation({ resumed: true, skipIntro: true });
      this.world.setIntegrity(0);
      this.hp.set(0, true);
      const { reward, interest } = this.run.breachReward();
      this.overlay = { kind: 'breach', reward, interest, migrated: s.node >= NODES_PER_SERVER, contractDone: false, t: 0 };
      this.busy = false;
    } else {
      const midNode = s.phase !== 'ready' || s.executes < s.maxExecutes || s.enemy.hp < s.enemy.max;
      this.beginNodePresentation({ resumed: true, skipIntro: midNode });
      if (s.phase === 'manip') {
        for (const d of s.dice) {
          this.world.setDieValue(d.id, d.value, false);
          this.world.setLocked(d.id, d.locked);
        }
        this.world.refreshFaces(s.dice);
        this.markRefusals();
        this.updatePreview();
      } else if (s.phase === 'leaking') {
        this.world.setIntegrity(s.enemy.hp / Math.max(1, s.enemy.max));
        this.hp.set(s.enemy.hp, true);
      }
    }
  }

  /** Save the run, so closing the tab never costs it. Sandbox/story/tutorial runs are not saved. */
  private persist(): void {
    const run = this.run;
    if (!run || isSandboxed(this.sandbox) || this.boot || this.story) return;
    if (run.state.phase === 'traced') { clearSave(); return; }
    try {
      localStorage.setItem(SAVE_KEY, JSON.stringify(run.serialize()));
      // A run touched by the dev tools stays unranked across a reload: without
      // this, save → CONTINUE → post would launder it onto the global board.
      if (this.devCheated) localStorage.setItem(CHEAT_KEY, '1'); else localStorage.removeItem(CHEAT_KEY);
      const about: RunBoard = { board: this.runBoard, op: this.activeTournament };
      localStorage.setItem(RUN_BOARD_KEY, JSON.stringify(about));
    } catch { /* storage full or blocked */ }
  }

  private beginNodePresentation(opts: { resumed?: boolean; skipIntro?: boolean } = {}): void {
    const run = this.run!;
    const s = run.state;
    const corpId = run.corp.id;
    this.world.setCorpTheme(corpId);
    this.syncRig();
    this.world.resetNode(!!s.enemy.boss, s.enemy.boss);
    this.world.setIntegrity(s.enemy.hp / Math.max(1, s.enemy.max));
    for (const d of s.dice) this.world.setRefused(d.id, null);
    this.hp.set(s.enemy.hp, true);
    this.hpGhost = s.enemy.hp / Math.max(1, s.enemy.max);
    this.bits.set(0, true); this.mult.set(1, true); this.dmg.set(0, true);
    this.preview = null;
    this.monitor.setBoss(s.enemy.boss);
    // The face lives on the machine across the table; ordinary nodes show their own status screen.
    this.world.setMachineScreen(s.enemy.boss ? this.monitor.canvas : null);
    this.dialogue.observe({ kind: 'node', name: s.enemy.name, corp: run.corp.name, server: s.server, node: s.node, boss: s.enemy.boss });
    if (!this.boot && !isSandboxed(this.sandbox)) recordNodeSeen(run);
    if (s.enemy.boss) sfx.crtOn();
    sfx.modem();
    ambience.spinUp?.(1);
    if (s.enemy.boss) {
      preloadVoice(s.enemy.boss);
      music.sting('bossIntro');
      music.setMood('boss', s.enemy.boss);
    } else music.setMood('node');
    this.updateIntensity();
    if (!s.enemy.boss && !opts.skipIntro) {
      this.showBanner(s.enemy.name, `${run.corp.name} · NODE ${s.node} OF ${NODES_PER_SERVER}`, PAL.bone, 2);
      if (corpId !== this.lastCorpId && !this.boot) this.dialogue.corpSay(corpId, 'greet');
    }
    this.lastCorpId = corpId;
    this.handleNotices(run.takeNotices());
    if (!opts.resumed) this.persist();
    if (s.enemy.boss && !opts.skipIntro) {
      // The protocol introduces itself in the terminal before anyone rolls.
      this.busy = true;
      void this.dialogue.intro().then(() => {
        this.busy = false;
        if (this.run === run) this.hints.checkNode(run, this.dialogue, !!this.boot);
      });
    } else if (!opts.skipIntro) {
      this.hints.checkNode(run, this.dialogue, !!this.boot);
      this.hints.observeTurn(run, this.dialogue);
    }
  }

  /** Music follows tension, not location (v1's formula). */
  private updateIntensity(): void {
    const s = this.run?.state;
    if (!s) return;
    if (s.executes === 1 && (s.phase === 'ready' || s.phase === 'manip')) music.setMood('lastExecute');
    const pressure = 1 - s.executes / Math.max(1, s.maxExecutes);
    const damage = 1 - s.enemy.hp / Math.max(1, s.enemy.max);
    const depth = (s.server - 1) / 5;
    music.setIntensity(Math.min(1, 0.58 + 0.2 * pressure + 0.14 * damage + 0.05 * depth + (s.enemy.boss ? 0.06 : 0)));
  }

  /**
   * Boss rules, as the engine reports them: mark the dice, show what happened,
   * and give the boss its line at the moment the rule visibly fires.
   */
  private handleNotices(notices: Notice[], talk = true): void {
    const { w, h } = this.pipe.vp;
    for (const n of notices) {
      if (!n.fired) continue;
      const core = this.world.coreScreenPos(w, h);
      switch (n.rule) {
        case 'regen':
          this.fx.float(`+${fmt(n.amount ?? 0)} REBUILT`, PAL.red, core.x, core.y + 26, { scale: 2 });
          break;
        case 'restore':
          this.fx.float('RESTORE POINT LOADED', PAL.red, core.x, core.y + 26, { scale: 2, dur: 1.6 });
          this.world.resetNode(true, this.run?.state.enemy.boss ?? null);
          this.fx.shake(0.5);
          break;
        case 'ransom':
          this.fx.float(`-${n.amount ?? 0} ◆ RANSOM`, PAL.amber, w - 40, 30);
          break;
        case 'ransom-unpaid':
          this.fx.float('UNPAID: HALF DAMAGE', PAL.red, core.x, core.y + 26);
          break;
        case 'contain':
          this.fx.float('ABILITIES CONTAINED', PAL.red, w / 2, h - 90);
          break;
        default:
          break;
      }
      if (this.run) this.hp.set(this.run.state.enemy.hp);
      sfx.glitch();
      if (n.rule === 'rate-limit') sfx.printer(2);
      if (n.rule === 'restore') sfx.tape(1.4);
      if (talk) this.dialogue.observe({ kind: 'notice', notice: n });
    }
  }

  /** Mark the dice the boss will not let score. */
  private markRefusals(): void {
    const run = this.run;
    if (!run) return;
    const refused = new Map(run.refusals().map(r => [r.dieId, r.reason]));
    for (const d of run.state.dice) this.world.setRefused(d.id, refused.get(d.id) ?? null);
  }

  private cycleDiff(d: number): void {
    this.diffIndex = (this.diffIndex + d + DIFF_ORDER.length) % DIFF_ORDER.length;
    setSettings({ threat: DIFF_ORDER[this.diffIndex] });
    sfx.click();
  }

  private primary(): void {
    const s = this.run?.state;
    if (!s || this.busy) return;
    if (!this.gate(s.phase === 'ready' ? 'roll' : 'execute')) return;
    if (s.phase === 'ready') this.roll();
    else if (s.phase === 'manip') void this.execute();
  }

  private throwFor(ids: number[], firstRoll: boolean): void {
    const s = this.run!.state;
    const values = new Map(ids.map(id => [id, s.dice.find(d => d.id === id)!.value]));
    this.busy = true;
    this.preview = null;
    for (const d of s.dice) this.world.setRefused(d.id, null);
    const notices = this.run!.takeNotices();
    sfx.throw();
    this.world.throwDice(values, {
      onImpact: i => sfx.clack(i.speed),
      onSettled: () => {
        this.busy = false;
        this.world.refreshFaces(s.dice);
        this.markRefusals();
        this.updatePreview();
        this.dialogue.observe({ kind: 'settle', dice: this.dieViews(), first: firstRoll, notices });
        if (this.run) this.hints.checkRoll(this.run, this.dialogue, !!this.boot);
        this.boot?.event({ t: 'settled' });
        this.handleNotices(notices, false);
      },
    });
  }

  private roll(): void {
    unlockAudio();
    const run = this.run!;
    const first = !run.state.rolledOnce;
    const script = this.boot?.rollScript('roll');
    if (script) run.scriptRolls(script);
    const ids = run.roll();
    if (!ids.length) return;
    this.persist();
    this.bits.set(0, true); this.mult.set(1, true); this.dmg.set(0, true);
    this.dialogue.observe({ kind: 'roll', count: ids.length });
    this.throwFor(ids, first);
  }

  private reroll(): void {
    if (!this.run || this.busy) return;
    if (!this.gate('reroll')) return;
    const script = this.boot?.rollScript('reroll');
    if (script && this.run.state.phase === 'manip' && this.run.state.rerolls > 0) this.run.scriptRolls(script);
    const ids = this.run.reroll();
    if (!ids) { sfx.deny(); return; }
    this.persist();
    this.throwFor(ids, false);
    this.dialogue.observe({ kind: 'reroll', dieIds: ids, rerollsUsed: this.run.state.rerollsSpent, rerollsLeft: this.run.state.rerolls });
  }

  private toggleLock(id: number): void {
    if (!this.run || this.busy || !this.gate('lock')) return;
    const locked = this.run.toggleLock(id);
    if (locked === null) return;
    this.persist();
    sfx.lock(locked);
    this.updatePreview();
    const die = this.dieViews().find(d => d.id === id);
    if (die) this.dialogue.observe({ kind: 'lock', die, locked });
    this.boot?.event({ t: 'locked' });
  }

  private updatePreview(): void {
    if (!this.run || this.run.state.phase !== 'manip') { this.preview = null; return; }
    // Bits and Mult show live; the damage stays hidden until EXECUTE (that is the suspense),
    // so nothing here, the bosses included, reads the total out before the hit.
    this.preview = this.run.preview(this.world.payoutOrder());
    this.bits.set(this.preview.bits);
    this.mult.set(this.preview.mult);
    this.dmg.set(0, true);
    if (this.preview.pattern?.seen) this.hints.trigger('firstSeen', this.dialogue, !!this.boot);
  }

  /** The dice as the director sees them: in payout order, with what they score. */
  private dieViews(): DieView[] {
    const s = this.run!.state;
    return this.world.payoutOrder()
      .map(id => s.dice.find(d => d.id === id))
      .filter((d): d is Die => !!d)
      .map(d => ({ id: d.id, type: d.type, value: d.scoringValue, locked: d.locked }));
  }

  private async execute(): Promise<void> {
    const run = this.run!;
    const pre = run.preview(this.world.payoutOrder());
    const out = run.execute(this.world.payoutOrder());
    if (!out) return;
    // Commit the spent execute and damage BEFORE playback so exiting/reloading
    // mid-animation can never refund a free execution.
    this.persist();
    this.dialogue.observe({ kind: 'execute', bits: pre.bits, mult: pre.mult, rerollsUsed: run.state.rerollsSpent });
    this.busy = true;
    this.scoring = true;
    this.preview = null;
    this.bits.set(0, true); this.mult.set(1, true); this.dmg.set(0, true);
    try {
      await this.playback(out);
    } finally {
      this.scoring = false;
    }
    this.afterExecute(out);
  }

  /**
   * Payout pacing: the animation-speed setting, times 3 while the player holds
   * Space or the mouse to fast-forward.
   */
  private get animScale(): number {
    return getSettings().animSpeed * this.timeScale * (this.holdFF && this.scoring ? 3 : 1);
  }

  private wait(ms: number): Promise<void> { return sleep(ms / this.animScale); }

  /** Screen centre of the dice on the table (the pattern call-out rises from here). */
  private diceCentre(vw: number, vh: number): { x: number; y: number } {
    const pts = (this.run?.state.dice ?? []).map(d => this.world.dieScreenPos(d.id, vw, vh)).filter((p): p is { x: number; y: number } => !!p);
    if (!pts.length) return this.center(this.boxes.mult);
    return { x: pts.reduce((a, p) => a + p.x, 0) / pts.length, y: pts.reduce((a, p) => a + p.y, 0) / pts.length };
  }

  private center(r: Rect) { return { x: r.x + r.w / 2, y: r.y + r.h / 2 }; }

  private async playback(out: ExecuteOutcome): Promise<void> {
    const { vp } = this.pipe;
    let step = 0;
    const flights: Promise<void>[] = [];
    for (const e of out.result.events) {
      await this.playEvent(e, step++, flights, vp.w, vp.h);
    }
    await Promise.all(flights);
    // The slam: totals lock in, then the payload launches at the firewall.
    const total = out.result.total;
    this.dmg.set(total);
    sfx.slam();
    this.fx.shake(0.15);
    await this.wait(380);
    const from = this.center(this.boxes.dmg);
    const to = this.world.coreScreenPos(vp.w, vp.h);
    const pulse = Math.min(1, out.damage / Math.max(1, this.run!.state.enemy.max));
    sfx.cablePulse(pulse);
    this.world.pulseCables(0.4 + pulse);
    await this.fx.fly(fmt(total), PAL.amber, from, to, { scale: 2, dur: 0.42, arc: 50 });
    const enemy = this.run!.state.enemy;
    const share = Math.min(1, out.damage / enemy.max);
    this.world.hitFirewall(0.6 + share);
    this.world.setIntegrity(enemy.hp / enemy.max);
    sfx.hit(share);
    sfx.machineHit(share);
    if (share > 0.15) sfx.sparks();
    this.fx.shake(0.25 + share * 0.9);
    this.fx.burst(to.x, to.y, PAL.amber, 14 + Math.round(share * 40), 70 + share * 120);
    this.fx.float(`-${fmt(out.damage)}`, share > 0.3 ? PAL.amber : PAL.bone, to.x, to.y + 26, { scale: share > 0.3 ? 3 : 2, dur: 1.2, rise: 22 });
    this.hp.set(enemy.hp);
    await this.wait(600);
  }

  private async playEvent(e: ScoreEvent, step: number, flights: Promise<void>[], vw: number, vh: number): Promise<void> {
    const pace = Math.max(70, 210 - step * 12);
    switch (e.t) {
      case 'die':
        this.world.popDie(e.dieId);
        if (e.pass !== 'normal') {
          const p = this.world.dieScreenPos(e.dieId, vw, vh);
          if (p) this.fx.float(e.pass === 'again' ? 'AGAIN' : 'LOOP', PAL.lime, p.x, p.y - 10);
        }
        await this.wait(pace * 0.5);
        return;
      case 'refuse': {
        const p = this.world.dieScreenPos(e.dieId, vw, vh);
        if (p) this.fx.float(e.reason.toUpperCase(), PAL.red, p.x, p.y - 10);
        sfx.deny();
        await this.wait(pace);
        return;
      }
      case 'effect': {
        const srcKind = e.source.kind;
        let src: { x: number; y: number } | null = null;
        if (e.source.kind === 'die') src = this.world.dieScreenPos(e.source.dieId, vw, vh);
        else if (e.source.kind === 'artifact') { src = this.world.artifactScreenPos(e.source.id, vw, vh); this.world.pulseArtifact(e.source.id); }
        else if (srcKind === 'boss') src = this.world.coreScreenPos(vw, vh);
        else if (e.source.kind === 'pattern') {
          // The pattern calls itself out over the dice, then its Mult flies in.
          src = this.diceCentre(vw, vh);
          const big = ['large', 'four', 'yacht'].includes(e.source.id);
          this.fx.float(e.effect.label ?? '', PAL.lime, src.x, src.y - 18, { scale: big ? 3 : 2, dur: 1.3, rise: 18 });
          if (big) { sfx.ability(); this.fx.shake(0.12); }
          if (e.source.id === 'yacht') { this.showBanner('YACHT', 'FIVE OF A KIND', PAL.lime, 1.4); this.pipe.flash = Math.max(this.pipe.flash, 0.35); }
        }
        const from = src ?? this.center(this.boxes.mult);
        const isBits = e.effect.type === 'bits';
        const target = isBits ? this.boxes.bits : this.boxes.mult;
        const color = isBits ? PAL.cyan : e.effect.type === 'mult' ? PAL.magenta : PAL.violet;
        const text = e.effect.type === 'xmult' ? `×${fmtMult(e.effect.value)}` : `+${fmt(e.effect.value)}`;
        const { bits, mult } = e;
        const kind = e.effect.type;
        flights.push(this.fx.fly(text, color, { x: from.x, y: from.y - 6 }, this.center(target), {
          dur: 0.38, arc: 26, scale: 2,
          onArrive: () => { this.bits.set(bits); this.mult.set(mult); sfx.tick(step, kind); },
        }));
        await this.wait(pace);
        return;
      }
      case 'cap':
        this.fx.float(`CAPPED ${fmt(e.to)}`, PAL.red, this.center(this.boxes.bits).x, this.boxes.bits.y - 8);
        await this.wait(pace);
        return;
      case 'fee':
        this.fx.float(`-${e.amount} ◆ FEE`, PAL.amber, this.center(this.boxes.dmg).x, this.boxes.dmg.y - 10);
        sfx.deny();
        await this.wait(pace);
        return;
      case 'land':
        return;
    }
  }

  private afterExecute(out: ExecuteOutcome): void {
    const run = this.run!;
    const s = run.state;
    this.boot?.event({ t: 'executed', outcome: out.outcome });
    if (out.levelUp) {
      sfx.coin();
      this.toast(`${PATTERN_BY_ID[out.levelUp.id]?.name ?? out.levelUp.id} MATURES · LV ${out.levelUp.level}`);
      this.hints.trigger('firstLevelUp', this.dialogue, !!this.boot);
    }
    // The coffee went down (or was finished): the desk catches up now the payout has played.
    this.syncRig(run);
    this.announceSpent(out.expired.map(id => infoFor('artifact', id).name));
    const notices = run.takeNotices();
    // The hit first (flinch, damage beats, the next story turn), then the rules.
    this.dialogue.observe({ kind: 'hit', damage: out.damage, hp: s.enemy.hp, max: s.enemy.max, moments: out.moments, executesLeft: s.executes });
    if (!s.enemy.boss && !this.boot) {
      if (out.moments.includes('big') || out.moments.includes('critical')) this.dialogue.corpSay(run.corp.id, 'hurt');
      else if (out.moments.includes('weak')) this.dialogue.corpSay(run.corp.id, 'weak');
    }
    if (!this.isScoreBlocked()) {
      this.announceAchievements(checkAchievements('execute', {
        run: s,
        total: out.result.total,
        killed: out.outcome === 'breached',
        firstExecute: out.moments.length >= 0 && !s.firstExecute && s.executes === s.maxExecutes - 1,
        enemy: s.enemy,
      }));
    }
    this.handleNotices(notices);
    this.world.setIntegrity(s.enemy.hp / s.enemy.max);
    this.hp.set(s.enemy.hp);
    if (out.outcome === 'breached') { this.onBreach(); return; }
    if (out.outcome === 'traced') { this.onTraced(); return; }
    this.busy = false;
    this.bits.set(0); this.mult.set(1); this.dmg.set(0);
    for (const d of s.dice) this.world.setRefused(d.id, null);
    this.updateIntensity();
    this.hints.observeTurn(run, this.dialogue);
    if (out.outcome === 'leaking') this.showBanner('MEMORY LEAK', 'OUT OF EXECUTES · THE LEAK IS STILL DRAINING', PAL.lime, 2.2);
    else if (s.executes === 1) this.showBanner('LAST EXECUTE', 'MAKE IT COUNT', PAL.red, 1.4);
    this.persist();
  }

  private onBreach(): void {
    const run = this.run!;
    const s = run.state;
    const wasBoss = !!s.enemy.boss;
    const bossId = s.enemy.boss;
    const contractDone = !!this.story?.checkCompletion(run);
    this.busy = true;
    music.sting('breach');
    music.setMood('breach');
    sfx.powerDown();
    ambience.spinDown?.(1.5);
    {
      this.world.breach();
      sfx.breach();
      this.pipe.flashColor.setRGB(0.65, 1, 0.3);
      this.pipe.flash = 0.5;
      this.fx.shake(0.6);
      const core = this.world.coreScreenPos(this.pipe.vp.w, this.pipe.vp.h);
      this.fx.burst(core.x, core.y, PAL.lime, 60, 180);
      const { reward, interest } = run.breachReward();
      this.dialogue.observe({ kind: 'breach', reward });
      if (!this.boot) {
        if (wasBoss) this.dialogue.corpSay(run.corp.id, 'owned');
        else this.dialogue.corpSay(run.corp.id, 'breach');
      }
      if (this.story && !contractDone) {
        this.story.playIntercept(this.story.nodeIndex, this.dialogue);
      }
      if (!this.boot && !isSandboxed(this.sandbox)) {
        recordBreach(run, { wasBoss, bossId, hit: s.stats.biggest });
      }
      if (!this.isScoreBlocked()) {
        this.announceAchievements(checkAchievements('breach', {
          run: s,
          wasBoss,
          rerollsLeft: s.rerolls,
          rerollsAllowed: run.difficulty.rerolls,
          slots: run.artifactSlots,
        }));
      }
      const show = () => {
        if (contractDone && this.story) {
          this.story.playDebrief(this.dialogue);
          this.showBanner('CONTRACT COMPLETE', this.story.contract.rewardLabel, PAL.lime, 3);
        }
        this.overlay = { kind: 'breach', reward, interest, migrated: s.node >= NODES_PER_SERVER, contractDone, t: 0 };
        this.busy = false;
      };
      if (wasBoss) {
        this.monitor.die();
        void sleep(700).then(() => this.dialogue.outro('defeat')).then(show);
      } else setTimeout(show, 900);
      this.persist();
    }
  }

  private onTraced(): void {
    const run = this.run!;
    const s = run.state;
    this.busy = true;
    music.sting('traced');
    music.setMood('traced');
    {
      sfx.traced();
      this.pipe.flashColor.setRGB(1, 0.2, 0.25);
      this.pipe.flash = 0.45;
      this.fx.shake(0.5);
      this.dialogue.observe({ kind: 'traced' });
      if (!this.boot) this.dialogue.corpSay(run.corp.id, 'traced');
      const score = run.score();
      void this.postRun(run);
      if (!this.boot && !isSandboxed(this.sandbox)) {
        recordRunEnd(run, { score });
      }
      if (!this.isScoreBlocked()) {
        this.announceAchievements(checkAchievements('run', { run: s, reason: 'traced' }));
      }
      const show = () => {
        this.overlay = { kind: 'traced', score, t: 0 };
        this.busy = false;
      };
      if (s.enemy.boss) void sleep(700).then(() => this.dialogue.outro('victory')).then(show);
      else setTimeout(show, 1100);
      this.persist();
    }
  }

  /** MEMORY LEAK drains in real time while the player is idle (v1's rule). */
  private tickLeak(dt: number): void {
    const run = this.run;
    if (!run || !run.state.leak || this.busy || this.overlay) return;
    if (!['ready', 'manip', 'leaking'].includes(run.state.phase)) return;
    const tick = run.drainLeak(dt);
    if (!tick) return;
    if (tick.damage > 0) {
      this.hp.set(tick.hp);
      this.world.setIntegrity(tick.hp / run.state.enemy.max);
      if (this.time > this.leakFloatAt) {
        const core = this.world.coreScreenPos(this.pipe.vp.w, this.pipe.vp.h);
        this.fx.float(`-${fmt(tick.damage)}`, PAL.lime, core.x + 30, core.y);
        this.leakFloatAt = this.time + 0.5;
      }
    }
    if (tick.outcome === 'breached') this.onBreach();
    else if (tick.outcome === 'traced') this.onTraced();
    else if (tick.outcome === 'restored') { this.handleNotices(run.takeNotices()); this.persist(); }
    else if (this.time > this.leakSaveAt) { this.leakSaveAt = this.time + 1; this.persist(); }
  }

  // ---- Abilities and the market ---------------------------------------------

  private useAbility(id: string): void {
    const run = this.run;
    if (!run || this.busy || !this.gate('ability')) return;
    const res = run.useAbility(id);
    const name = ABILITIES[id]?.name ?? id;
    this.dialogue.observe({ kind: 'ability', id, refused: !res.ok });
    if (!res.ok) {
      sfx.deny();
      this.showBanner(name, res.message.toUpperCase(), PAL.red, 1.2);
      this.handleNotices(run.takeNotices());
      return;
    }
    this.persist();
    sfx.click();
    this.showBanner(name, res.message.toUpperCase(), PAL.cyan, 1.4);
    for (const c of res.changes) {
      this.world.setDieValue(c.dieId, run.state.dice.find(d => d.id === c.dieId)?.value ?? c.to, true);
      const p = this.world.dieScreenPos(c.dieId, this.pipe.vp.w, this.pipe.vp.h);
      if (p) this.fx.float(`${c.from}→${c.to}`, PAL.cyan, p.x, p.y - 12);
    }
    if (res.removed) this.world.syncPool(run.state.dice);
    if (res.armed) this.fx.float(`×${fmtMult(res.armed.mult)} ARMED`, PAL.violet, this.center(this.boxes.mult).x, this.boxes.mult.y - 10, { scale: 2 });
    if (res.firewall) { this.hp.set(res.firewall.to); this.world.setIntegrity(res.firewall.to / run.state.enemy.max); }
    if (res.rethrown?.length) { this.throwFor(res.rethrown, false); return; }
    setTimeout(() => { this.world.refreshFaces(run.state.dice); this.markRefusals(); this.updatePreview(); }, 380);
    this.handleNotices(run.takeNotices());
  }

  private buy(index: number): void {
    const run = this.run;
    if (!run || !this.gate('buy')) return;
    const res = run.buy(index);
    if (!res.ok) { sfx.deny(); this.market.say(res.message.toUpperCase(), PAL.red); return; }
    sfx.breach();
    this.market.say(`INSTALLED ${infoFor(res.offer.kind, res.offer.id).name}`, PAL.lime);
    this.boot?.event({ t: 'bought' });
    this.world.syncPool(run.state.dice);
    this.syncRig(run);
    if (!this.boot && !isSandboxed(this.sandbox)) {
      recordItem(res.offer.kind, res.offer.id);
      if (res.offer.edition) recordItem('edition', res.offer.edition);
    }
    this.persist();
  }

  private sell(kind: OfferKind, id: string): void {
    const run = this.run;
    if (!run || !this.gate('sell')) return;
    const res = kind === 'die' ? run.sellDie(Number(id)) : kind === 'artifact' ? run.sellArtifact(id) : run.sellAbility(id);
    if (!res.ok) { sfx.deny(); this.market.say(res.message.toUpperCase(), PAL.red); return; }
    sfx.click();
    this.market.say(`SOLD FOR ◆ ${res.value}`, PAL.amber);
    this.world.syncPool(run.state.dice);
    this.syncRig(run);
    this.persist();
  }

  private refreshShop(): void {
    const run = this.run;
    if (!run || !this.gate('refresh')) return;
    if (!run.refreshShop()) { sfx.deny(); this.market.say('NOT ENOUGH SCRAP TO REFRESH', PAL.red); return; }
    sfx.click();
    if (!this.boot && !isSandboxed(this.sandbox)) recordOffers(run.state.shop);
    this.hints.checkShop(run, this.dialogue, !!this.boot);
    this.persist();
  }

  private leaveMarket(force = false): void {
    const run = this.run;
    if (!run || (!force && !this.gate('leave')) || !run.leaveShop()) return;
    sfx.click();
    const prevCorp = this.lastCorpId;
    const prevServer = Math.max(1, run.state.server - 1);
    if (this.story) this.story.advanceNode(run);
    this.boot?.event({ t: 'node' });
    this.world.syncPool(run.state.dice);
    this.syncRig(run);
    this.beginNodePresentation();
    if (this.lastMigrated && !this.story) {
      if (!this.isScoreBlocked()) {
        this.announceAchievements(checkAchievements('server', { run: run.state }));
      }
      this.openNodeMap('migrate', prevCorp || run.corp.id, prevServer);
    }
    this.lastMigrated = false;
  }

  private continueAfterBreach(): void {
    if (!this.run || this.busy || this.dialogue.inScene) return;
    sfx.click();
    if (this.story?.completed) {
      this.overlay = null;
      this.story = null;
      this.toTitle();
      this.openStory();
      return;
    }
    const res = this.run.advance();
    this.lastMigrated = res.migrated;
    this.announceSpent([...res.spent.map(d => infoFor('die', d.type).name), ...res.expired.map(id => infoFor('artifact', id).name)]);
    this.boot?.event({ t: 'breach-continue' });
    if (!this.run) return; // Boot Camp ended and went back to the title
    this.overlay = null;
    this.world.syncPool(this.run.state.dice);
    this.syncRig();
    this.dialogue.setBoss(null);
    this.monitor.setBoss(null);
    this.market.open();
    if (!this.boot && !isSandboxed(this.sandbox)) recordOffers(this.run.state.shop);
    this.hints.checkShop(this.run, this.dialogue, !!this.boot);
    sfx.open();
    music.setMood('market');
    music.setIntensity(null);
    this.persist();
    this.boot?.event({ t: 'market' });
  }

  private showBanner(title: string, sub: string, color: string, dur: number): void {
    this.banner = { title, sub, color, t: 0, dur };
  }

  // ---- Input ----------------------------------------------------------------

  private toVirtual(e: MouseEvent): { x: number; y: number } {
    const dpr = devicePixelRatio || 1;
    return { x: (e.clientX * dpr) / this.pipe.vp.scale, y: (e.clientY * dpr) / this.pipe.vp.scale };
  }

  private bindInput(canvas: HTMLCanvasElement): void {
    canvas.addEventListener('contextmenu', e => e.preventDefault());
    canvas.addEventListener('wheel', e => {
      const p = this.toVirtual(e);
      if (this.devMenu?.wheel(p.x, p.y, -e.deltaY)) { e.preventDefault(); return; }
      if (this.modal?.kind === 'updates') { this.updates.wheel(-e.deltaY); e.preventDefault(); return; }
      if (this.modal?.kind === 'meta') { this.modal.view.wheel(-e.deltaY); e.preventDefault(); return; }
      if (this.screen === 'run' && (this.termOpen || this.dialogue.inScene) && this.dialogue.wheel(p.x, p.y, -e.deltaY)) e.preventDefault();
    }, { passive: false });
    canvas.addEventListener('pointermove', e => {
      this.pointer = this.toVirtual(e);
      this.idle = 0;
      if (this.devMenu?.pointerMove(this.pointer.x, this.pointer.y)) return;
      if (this.modal?.kind === 'menu') { this.modal.menu.pointerMove(this.pointer.x, this.pointer.y); return; }
      if (this.modal?.kind === 'story') { this.storyView.pointerMove(this.pointer.x, this.pointer.y); return; }
      if (this.modal?.kind === 'meta') { this.modal.view.pointerMove(this.pointer.x, this.pointer.y); return; }
      if (this.inMarket) this.market.pointerMove(this.pointer.x, this.pointer.y);
      else if (this.screen === 'run') this.rig.pointerMove(this.pointer.x, this.pointer.y);
    });
    canvas.addEventListener('pointerdown', e => {
      unlockAudio();
      this.pointer = this.toVirtual(e);
      this.idle = 0;
      if (this.devMenu?.pointerDown(this.pointer.x, this.pointer.y)) return;
      if (this.scoring) this.holdFF = true;
      if (this.modal) {
        if (this.modal.kind === 'menu') this.modal.menu.pointerDown(this.pointer.x, this.pointer.y);
        else if (this.modal.kind === 'story') this.storyView.pointerDown(this.pointer.x, this.pointer.y);
        else if (this.modal.kind === 'meta') this.modal.view.pointerDown(this.pointer.x, this.pointer.y);
        else if (this.modal.kind === 'updates') this.updates.pointerDown(this.pointer.x, this.pointer.y);
        return;
      }
      if (this.screen === 'run' && this.termOpen) {
        const r = this.termRect(this.pipe.vp.w, this.pipe.vp.h);
        if (!inRect(r, this.pointer.x, this.pointer.y)) this.toggleTerminal(false);
        else this.dialogue.pointer(this.pointer.x, this.pointer.y);
        return;
      }
      if (this.screen === 'run' && this.dialogue.inScene) { this.dialogue.pointer(this.pointer.x, this.pointer.y); return; }
      const reply = this.replyRects.findIndex(r => inRect(r, this.pointer.x, this.pointer.y));
      if (reply >= 0 && this.dialogue.terminal.pick(reply)) return;
      const b = this.buttons.find(b => b.visible && b.enabled && inRect(b.rect, this.pointer.x, this.pointer.y));
      if (b) { b.pressed = true; this.pressedButton = b; return; }
      if (this.screen === 'title') return;
      if (this.inMarket) { this.market.pointerDown(this.pointer.x, this.pointer.y); return; }
      if (!this.overlay && this.rig.pointerDown(this.pointer.x, this.pointer.y)) return;
      if (!this.overlay && this.run?.state.phase === 'manip' && !this.busy) {
        const id = this.world.pick(this.pointer.x, this.pointer.y, this.pipe.vp.w, this.pipe.vp.h);
        if (id !== null) this.toggleLock(id);
      }
    });
    addEventListener('pointerup', () => {
      this.holdFF = false;
      if (this.modal?.kind === 'menu') this.modal.menu.pointerUp();
      else if (this.modal?.kind === 'story') this.storyView.pointerUp();
      else if (this.modal?.kind === 'meta') this.modal.view.pointerUp();
      if (this.inMarket) this.market.pointerUp();
      else this.rig.pointerUp();
      const b = this.pressedButton;
      this.pressedButton = null;
      if (!b) return;
      b.pressed = false;
      if (b.enabled && inRect(b.rect, this.pointer.x, this.pointer.y)) b.onPress();
    });
    addEventListener('paste', e => {
      if (this.modal?.kind === 'meta' && this.modal.view.paste) {
        const text = e.clipboardData?.getData('text') ?? '';
        if (text && this.modal.view.paste(text)) e.preventDefault();
      }
    });
    addEventListener('keydown', e => {
      unlockAudio();
      this.idle = 0;
      const k = e.key;
      if (this.devMenu) {
        if (k === 'F1' || (k === '`' && !this.devMenu.typing)) {
          e.preventDefault();
          this.devMenu.toggle();
          return;
        }
        if (this.devMenu.open) {
          if (this.devMenu.typing) {
            e.preventDefault();
            this.devMenu.key(k);
            return;
          }
          const repeatable = k === 'ArrowUp' || k === 'ArrowDown' || k === 'PageUp' || k === 'PageDown';
          if ((!e.repeat || repeatable) && this.devMenu.key(k)) {
            e.preventDefault();
            return;
          }
        }
      }
      if (e.key === ' ' && this.scoring) this.holdFF = true;
      if (e.repeat) return;
      if (this.modal) {
        if (this.modal.kind === 'meta' && this.modal.view.typing && (e.ctrlKey || e.metaKey) && k.toLowerCase() === 'v') {
          return; // allow browser paste event to reach the listener
        }
        e.preventDefault();
        if (this.modal.kind === 'menu') this.modal.menu.key(k);
        else if (this.modal.kind === 'story') this.storyView.key(k);
        else if (this.modal.kind === 'meta') this.modal.view.key(k, e.ctrlKey || e.metaKey);
        else this.updates.key(k);
        return;
      }
      if ((k === 'f' || k === 'F') && !this.termOpen) { this.toggleFullscreen(); return; }
      if (this.overlay?.kind === 'breach' && (k === ' ' || k === 'Enter')) { e.preventDefault(); this.continueAfterBreach(); return; }
      if (this.overlay?.kind === 'traced') {
        if (k === ' ' || k === 'Enter') { e.preventDefault(); this.playAgain(); }
        if (k === 'Escape') this.toTitle();
        return;
      }
      if (this.inMarket) {
        if (this.market.key(k)) e.preventDefault();
        else if (k === 'Escape') this.openPause();
        return;
      }
      if (this.screen === 'title') {
        if (k === ' ' || k === 'Enter') { e.preventDefault(); this.bStart.onPress(); }
        if ((k === 'c' || k === 'C') && loadSave()) this.bContinueRun.onPress();
        if (k === 'b' || k === 'B') this.bBootCamp.onPress();
        if (k === 's' || k === 'S') this.bStory.onPress();
        if (k === 'n' || k === 'N') this.askName();
        if (k === 'l' || k === 'L') this.openLeaderboard();
        if (k === 'a' || k === 'A') this.openArchive();
        if (k === 'd' || k === 'D') this.openSeed();
        if (k === 'ArrowLeft') this.cycleDiff(-1);
        if (k === 'ArrowRight') this.cycleDiff(1);
        if (k === 'Escape' || k === 'o' || k === 'O') this.openSettings();
        if (k === 'u' || k === 'U') this.openUpdates();
        return;
      }
      if ((k === 'm' || k === 'M') && !this.termOpen && !this.dialogue.inScene && this.run) {
        this.openNodeMap('inspect');
        return;
      }
      if (k === 'Tab' && !this.dialogue.inScene) { e.preventDefault(); this.toggleTerminal(); return; }
      if (this.termOpen) {
        e.preventDefault();
        if (k === 'Escape') this.toggleTerminal(false);
        else this.dialogue.key(k);
        return;
      }
      if (this.dialogue.key(k)) { e.preventDefault(); return; }
      if (this.devEnabled && this.devKey(k)) { e.preventDefault(); return; }
      if (k === ' ' || k === 'Enter') { e.preventDefault(); this.primary(); }
      else if (k === 'r' || k === 'R') this.reroll();
      else if ((k === 'p' || k === 'P') && this.run?.state.patterns) this.sheetOpen = !this.sheetOpen;
      else if (this.rig.key(k)) { /* ability */ }
      else if (k === 'Escape') { if (!this.boot?.advance()) this.openPause(); }
      else if (/^[1-9]$/.test(k)) {
        const id = this.world.payoutOrder()[Number(k) - 1];
        if (id !== undefined) this.toggleLock(id);
      }
    });
    addEventListener('keyup', e => { if (e.key === ' ') this.holdFF = false; });
    addEventListener('pagehide', () => this.persist());
    document.addEventListener('visibilitychange', () => { if (document.hidden) this.persist(); });
    addEventListener('resize', () => {
      if (this.pipe.resize()) this.world.setAspect(this.pipe.vp.w, this.pipe.vp.h);
    });
  }

  /**
   * Development shortcuts (dev server only):
   *   F2  the next execute is lethal      F4  jump to this server's boss
   *   F3  +50 scrap                       F8  toggle the debug readout
   */
  private devKey(k: string): boolean {
    const run = this.run;
    if (k === 'F8') { this.debugOverlay = !this.debugOverlay; return true; }
    if (!run || this.busy || this.overlay) return false;
    const s = run.state;
    if (k === 'F2') { s.enemy.hp = 1; this.hp.set(1, true); this.showBanner('DEV', 'NEXT EXECUTE IS LETHAL', PAL.violet, 1); return true; }
    if (k === 'F3') { s.scrap += 50; return true; }
    if (k === 'F4' && s.phase === 'ready') { s.node = BOSS_NODE; run.beginNode(); this.beginNodePresentation(); return true; }
    return false;
  }

  private debugOverlay = false;

  private drawDebug(ctx: CanvasRenderingContext2D, w: number): void {
    const s = this.run?.state;
    const lines = [
      `PHASE ${s?.phase ?? '-'}  BUSY ${this.busy}  SCREEN ${this.screen}`,
      s ? `HP ${s.enemy.hp}/${s.enemy.max}  EXEC ${s.executes}/${s.maxExecutes}  RR ${s.rerolls}  SCRAP ${s.scrap}` : '',
      s ? `DICE ${s.dice.map(d => `${d.type}:${d.value}${d.locked ? '*' : ''}`).join(' ')}` : '',
      s ? `ARTIFACTS ${s.artifacts.join(' ') || '-'}` : '',
      `GRID ${this.pipe.vp.w}x${this.pipe.vp.h} @${this.pipe.vp.scale}x`,
    ].filter(Boolean);
    panel(ctx, { x: 6, y: 50, w: Math.min(w - 12, 380), h: lines.length * 9 + 8 }, { fill: PAL.void, edge: PAL.violet, alpha: 0.9 });
    lines.forEach((l, i) => drawText(ctx, l, 10, 54 + i * 9, { color: PAL.violet }));
  }

  // ---- Frame ----------------------------------------------------------------

  frame(dt: number): void {
    this.time += dt;
    // A menu over a run freezes the table (the title keeps its idle animation).
    const frozen = !!this.modal && this.screen === 'run';
    const scaled = frozen ? 0 : dt * this.timeScale;
    if (!frozen) this.idle += dt;
    this.devMenu?.update(dt);
    this.update(scaled);
    if (this.toastMsg && (this.toastMsg.t += dt) > 2.2) {
      const next = this.toastQueue.shift();
      this.toastMsg = next ? { text: next, t: 0 } : null;
    }
    this.keyboard.update();
    this.draw();
    const set = getSettings();
    const [sx, sy] = this.fx.shakeOffset();
    this.pipe.shake.set(Math.round(sx * set.shake), Math.round(sy * set.shake));
    this.pipe.flash = set.flashes ? Math.max(0, this.pipe.flash - dt * 1.6) : 0;
    this.pipe.render(this.world.scene, this.world.camera);
  }

  /** Mirror the session onto the laptop's screen in the scene (a few times a second). */
  private paintLaptop(): void {
    if (this.screen !== 'run' || this.time < this.termPaintAt) return;
    this.termPaintAt = this.time + 0.15;
    const r = this.termRect(this.pipe.vp.w, this.pipe.vp.h);
    const c = this.termCanvas;
    if (c.width !== r.w || c.height !== r.h) {
      c.width = r.w; c.height = r.h;
      this.world.setTerminalScreen(c);
    }
    const ctx = c.getContext('2d')!;
    ctx.imageSmoothingEnabled = false;
    ctx.clearRect(0, 0, c.width, c.height);
    // Same width as the opened window, so lines wrap the same way in both.
    this.dialogue.terminal.draw(ctx, { x: 0, y: 0, w: r.w, h: r.h });
  }

  private update(dt: number): void {
    this.world.update(dt);
    this.paintLaptop();
    this.fx.update(this.scoring ? dt * this.animScale : dt);
    this.dialogue.update(dt * textScale(getSettings()));
    this.monitor.update(dt, this.dialogue.talking);
    if (this.monitor.active && this.run) this.monitor.render(this.run.state.enemy.hp / this.run.state.enemy.max);
    this.boot?.update(dt);
    if (this.modal?.kind === 'story') this.storyView.update(dt);
    for (const c of [this.bits, this.mult, this.dmg, this.hp]) c.update(dt);
    this.rig.update(dt);
    this.rig.locked = this.busy;
    // Counter fire: each counter on its own, against this server's scale.
    const burning = this.screen === 'run' && !!this.run && !this.inMarket && this.showHud;
    const server = this.run?.state.server ?? 1;
    const upB = this.bitsFire.update(dt, this.boxes.bits, burning ? heatOf('bits', this.bits.shown, server) : 0);
    const upM = this.multFire.update(dt, this.boxes.mult, burning ? heatOf('mult', this.mult.shown, server) : 0);
    if (upB || upM) sfx.ignite(Math.max(upB, upM));
    // The dock follows whichever rig view has the pointer: hover lifts, drags preview the new order.
    const rigIn = this.inMarket ? this.market.rig : this.screen === 'run' && !this.overlay ? this.rig : null;
    this.world.setRigHover(rigIn?.hoveredArtifact ?? null);
    this.world.setRigDrag(rigIn?.dragPreview ?? null, this.pipe.vp.w, this.pipe.vp.h);
    this.world.setMarketView(this.inMarket);
    this.world.setRigLocked(!!this.run && this.screen === 'run' && !this.run.canReorder);
    if (this.inMarket) {
      this.market.update(dt);
      if (this.run && !this.modal) this.hints.tickMarket(dt, this.run, this.dialogue);
    }
    this.tickLeak(dt);
    if (this.banner) {
      this.banner.t += dt;
      if (this.banner.t > this.banner.dur) this.banner = null;
    }
    if (this.overlay) this.overlay.t += dt;

    if (this.screen === 'title' && !this.world.throwing && this.time > this.titleThrowAt) {
      const values = new Map([...this.world.views.keys()].map(id => [id, 1 + Math.floor(Math.random() * 6)]));
      this.world.throwDice(values, { fromTitle: true, onImpact: i => sfx.clack(i.speed * 0.5), onSettled: () => { this.titleThrowAt = this.time + 3.5; } });
    }

    const s = this.run?.state;
    if (s) {
      for (const d of s.dice) this.world.setLocked(d.id, d.locked);
      const enemy = s.enemy;
      const frac = this.hp.shown / enemy.max;
      this.hpGhost = this.hpGhost > frac ? Math.max(frac, this.hpGhost - dt * 0.35) : frac;
      if (this.idle > 14 && s.phase !== 'traced') { this.idle = 0; this.dialogue.observe({ kind: 'idle' }); }
    }

    // Hover
    this.bDev.visible = this.devEnabled && this.showHud && !this.devMenu?.open && !this.modal && !this.overlay;
    const overDev = !!this.devMenu?.contains(this.pointer.x, this.pointer.y);
    const canPick = !overDev && this.screen === 'run' && !this.overlay && !this.inMarket && s?.phase === 'manip' && !this.busy && !this.rig.hover && !this.rig.dragging;
    let overButton = false;
    for (const b of this.buttons) {
      const was = b.hover;
      b.hover = !overDev && b.visible && b.enabled && inRect(b.rect, this.pointer.x, this.pointer.y);
      if (b.hover) overButton = true;
      if (b.hover && !was) sfx.hover();
    }
    const hoverDie = canPick && !overButton ? this.world.pick(this.pointer.x, this.pointer.y, this.pipe.vp.w, this.pipe.vp.h) : null;
    this.world.setHover(hoverDie);
    this.hoverDie = hoverDie;
    const overRig = !overDev && !!this.rig.hover;
    this.pipe.canvas.style.cursor = overDev ? 'default' : this.rig.dragging ? 'grabbing' : overButton || hoverDie !== null || overRig ? 'pointer' : 'default';
  }

  private draw(): void {
    const ctx = this.pipe.ui;
    const { w, h } = this.pipe.vp;
    ctx.clearRect(0, 0, w, h);
    if (this.screen === 'title') this.drawTitle(ctx, w, h);
    else if (this.showHud) this.drawRun(ctx, w, h);
    // Talk: an intro/outro is its own scene; otherwise speech is a caption, and
    // the full session only appears when the player opens it.
    this.replyRects = [];
    if (this.inMarket) {
      this.market.draw(ctx, w, h, this.time);
      this.market.drawOfferTooltip(ctx, w, h);
    }
    this.fx.draw(ctx);
    if (this.overlay) this.drawOverlay(ctx, w, h);
    if (this.screen === 'run' && this.showTerminal) {
      if (this.dialogue.inScene) this.dialogue.draw(ctx, w, h, { terminal: this.termRect(w, h) });
      else if (this.termOpen) {
        ctx.fillStyle = 'rgba(11,10,18,0.72)';
        ctx.fillRect(0, 0, w, h);
        this.dialogue.draw(ctx, w, h, { terminal: this.termRect(w, h) });
        drawText(ctx, 'TAB / ESC CLOSE · WHEEL SCROLLS · 1-3 REPLY', w / 2, h - 58, { color: PAL.dust, align: 'center' });
      } else this.drawCaption(ctx, w, h);
    }
    // The pattern sheet: P, or hovering the call-out. Sits above the score plate.
    const tagHover = !!this.patternTag && inRect(this.patternTag, this.pointer.x, this.pointer.y);
    if (this.screen === 'run' && this.run?.state.patterns && !this.overlay && !this.inMarket && !this.termOpen && !this.dialogue.inScene && (this.sheetOpen || tagHover)) {
      const sy = Math.max(4, this.boxes.bits.y - 18 - sheetHeight());
      drawPatternSheet(ctx, Math.round(w / 2 - SHEET_W / 2), sy, this.run.state, this.preview?.pattern?.id ?? null);
    }
    // Rig tooltips over the caption: artifacts open downward, over the tray; ability chips upward.
    if (this.screen === 'run' && !this.overlay && !this.inMarket && !this.termOpen && !this.dialogue.inScene && this.rig.hover) {
      const tip = this.rig.tooltipLines();
      if (tip) drawTooltip(ctx, this.rig.hover.rect, w, h, tip, (t, width) => wrap(t, width), this.rig.hover.kind === 'artifact');
    }
    // Boot Camp's channel sits over everything, the market included.
    if (this.boot && this.screen === 'run') {
      this.boot.draw(ctx, w, this.inMarket ? this.market.dockBottom + 6 : 46, h, this.inMarket);
      this.bSkipBoot.label = "I'VE PLAYED BEFORE";
      this.bSkipBoot.layout(w / 2 - 50, this.inMarket ? 4 : 44, 100, 14).draw(ctx, this.time);
    }
    if (this.toastMsg) {
      const a = this.toastMsg.t > 1.8 ? 1 - (this.toastMsg.t - 1.8) / 0.4 : 1;
      const tw = Math.min(w - 16, measure(this.toastMsg.text) + 16);
      panel(ctx, { x: Math.round(w / 2 - tw / 2), y: 58, w: tw, h: 15 }, { fill: PAL.void, edge: PAL.cyan, alpha: a });
      drawText(ctx, this.toastMsg.text, w / 2, 62, { color: PAL.cyan, align: 'center', alpha: a });
    }
    // Menus sit over everything.
    if (this.modal) {
      if (this.modal.kind === 'menu') {
        ctx.fillStyle = 'rgba(11,10,18,0.7)';
        ctx.fillRect(0, 0, w, h);
        this.modal.menu.draw(ctx, w, h, this.time);
      } else if (this.modal.kind === 'story') {
        this.storyView.draw(ctx, w, h, this.time);
      } else if (this.modal.kind === 'meta') {
        this.modal.view.draw(ctx, w, h, this.time);
      } else this.updates.draw(ctx, w, h);
    }
    if (this.debugOverlay) this.drawDebug(ctx, w);
    if (this.devEnabled && this.showHud && !this.devMenu?.open && !this.modal && !this.overlay) {
      const portrait = w < h;
      const dx = this.screen === 'title' ? 8 : this.inMarket ? w - 42 : portrait ? w - 42 : 104;
      const dy = this.screen === 'title' ? 28 : this.inMarket ? 6 : portrait ? 30 : 39;
      this.bDev.layout(dx, dy, 34, 13).draw(ctx, this.time);
    }
    this.devMenu?.draw(ctx, w, h, this.time);
    if (this.screen === 'run' && isSandboxed(this.sandbox) && !this.devMenu?.open) drawText(ctx, 'SANDBOX', w - 8, 37, { color: PAL.violet, align: 'right', alpha: 0.8 });
  }

  private drawTitle(ctx: CanvasRenderingContext2D, w: number, h: number): void {
    // Darken the top so the logo sits on something.
    const grd = ctx.createLinearGradient(0, 0, 0, h * 0.56);
    grd.addColorStop(0, 'rgba(11,10,18,0.94)');
    grd.addColorStop(0.55, 'rgba(11,10,18,0.52)');
    grd.addColorStop(1, 'rgba(11,10,18,0)');
    ctx.fillStyle = grd;
    ctx.fillRect(0, 0, w, h * 0.56);

    const cx = w / 2;
    const portrait = w < h;
    (this.logoOverride ?? drawTitleLogo)(ctx, w, h, this.time);

    // Threat level selector + start.
    const diff = DIFFICULTIES[DIFF_ORDER[this.diffIndex]];
    const color = DIFF_COLORS[diff.id];
    const saved = loadSave();
    this.bContinueRun.visible = !!saved;
    this.bStart.pulse = 1;
    this.bBootCamp.pulse = bootCampDone() ? 0 : 1;

    if (portrait) {
      const sw = Math.min(200, w - 76);
      const by = h - 166;
      panel(ctx, { x: cx - sw / 2, y: by, w: sw, h: 30 }, { fill: PAL.void, edge: mix(PAL.gun3, color, 0.4) });
      drawText(ctx, 'THREAT LEVEL', cx, by + 4, { color: PAL.dust, align: 'center' });
      drawText(ctx, diff.name, cx, by + 15, { color, align: 'center' });
      for (let i = 0; i < 4; i++) {
        ctx.fillStyle = i <= this.diffIndex ? color : PAL.gun3;
        ctx.fillRect(cx + sw / 2 - 30 + i * 6, by + 5, 4, 4);
      }
      this.bDiffL.layout(cx - sw / 2 - 26, by + 3, 22, 24).draw(ctx, this.time);
      this.bDiffR.layout(cx + sw / 2 + 4, by + 3, 22, 24).draw(ctx, this.time);
      drawText(ctx, diff.tagline, cx, by + 35, { color: PAL.dust, align: 'center' });
      const bw = Math.min(180, w - 40);
      this.bStart.layout(cx - bw / 2, h - 114, bw, 32).draw(ctx, this.time);
      const rowY = h - 72;
      const hw = saved ? Math.floor((w - 36) / 3) : Math.floor((w - 28) / 2);
      if (saved) {
        this.bBootCamp.layout(12, rowY, hw, 28).draw(ctx, this.time);
        this.bStory.layout(12 + hw + 6, rowY, hw, 28).draw(ctx, this.time);
        this.bContinueRun.layout(12 + (hw + 6) * 2, rowY, hw, 28).draw(ctx, this.time);
      } else {
        this.bBootCamp.layout(12, rowY, hw, 28).draw(ctx, this.time);
        this.bStory.layout(12 + hw + 6, rowY, hw, 28).draw(ctx, this.time);
      }
      // Top utility strip split compactly on portrait
      const uGap = 4;
      const uw = Math.floor((w - 16 - uGap * 4) / 5);
      const topBtns = [this.bRanks, this.bArchive, this.bSeed, this.bUpdates, this.bSettings];
      topBtns.forEach((b, i) => b.layout(8 + i * (uw + uGap), 8, uw, 16).draw(ctx, this.time));
      this.drawNameButton(ctx, w);
    } else {
      const by = h - 94;
      const sw = 200;
      panel(ctx, { x: cx - sw / 2, y: by, w: sw, h: 30 }, { fill: PAL.void, edge: mix(PAL.gun3, color, 0.4) });
      drawText(ctx, 'THREAT LEVEL', cx, by + 4, { color: PAL.dust, align: 'center' });
      drawText(ctx, diff.name, cx, by + 15, { color, align: 'center' });
      for (let i = 0; i < 4; i++) {
        ctx.fillStyle = i <= this.diffIndex ? color : PAL.gun3;
        ctx.fillRect(cx + sw / 2 - 30 + i * 6, by + 5, 4, 4);
      }
      this.bDiffL.layout(cx - sw / 2 - 26, by + 3, 22, 24).draw(ctx, this.time);
      this.bDiffR.layout(cx + sw / 2 + 4, by + 3, 22, 24).draw(ctx, this.time);
      drawText(ctx, diff.tagline, cx, by + 35, { color: PAL.dust, align: 'center' });

      // Primary action row
      const rowY = h - 46;
      const gap = 8;
      const specs: [Button, number][] = [
        [this.bBootCamp, 96],
        [this.bStart, 128],
        [this.bStory, 82],
      ];
      if (saved) specs.push([this.bContinueRun, 94]);
      const rowW = specs.reduce((s, [, bw]) => s + bw, 0) + gap * (specs.length - 1);
      let rx = Math.round(cx - rowW / 2);
      for (const [b, bw] of specs) { b.layout(rx, rowY, bw, 30).draw(ctx, this.time); rx += bw + gap; }

      // Top utility buttons
      this.bRanks.layout(8, 8, 62, 16).draw(ctx, this.time);
      this.bArchive.layout(8 + 66, 8, 68, 16).draw(ctx, this.time);
      this.bSeed.layout(8 + 66 + 72, 8, 56, 16).draw(ctx, this.time);
      this.bSettings.layout(w - 8 - 74, 8, 74, 16).draw(ctx, this.time);
      this.bUpdates.layout(w - 8 - 74 - 6 - 74, 8, 74, 16).draw(ctx, this.time);
      this.drawNameButton(ctx, w);
    }

    drawText(ctx, `V${LATEST_VERSION.toUpperCase()}`, w - 6, h - 12, { color: PAL.gun4, align: 'right', shadow: null });
    if (getSettings().seenVersion !== LATEST_VERSION) {
      const bx = this.bUpdates.rect.x + this.bUpdates.rect.w - 8;
      panel(ctx, { x: bx, y: 3, w: 24, h: 10 }, { fill: PAL.red, edge: PAL.red, shadow: false });
      drawText(ctx, 'NEW', bx + 12, 4, { color: PAL.void, align: 'center', shadow: null });
    }
  }

  /** Who the scores go to, top right; press it (or N) to change it. */
  private drawNameButton(ctx: CanvasRenderingContext2D, w: number): void {
    this.bName.label = this.playerName ? `NAME: ${this.playerName}` : 'SET YOUR NAME';
    const bw = measure(this.bName.label) + 14;
    this.bName.layout(w - 8 - bw, 29, bw, 16).draw(ctx, this.time);
  }

  private drawRun(ctx: CanvasRenderingContext2D, w: number, h: number): void {
    const s = this.run!.state;
    const m = 8;
    const portrait = w < h;
    // ---- Top strip
    const topH = portrait ? 78 : 52;
    const topGrd = ctx.createLinearGradient(0, 0, 0, topH);
    topGrd.addColorStop(0, 'rgba(11,10,18,0.95)');
    topGrd.addColorStop(0.65, 'rgba(11,10,18,0.75)');
    topGrd.addColorStop(1, 'rgba(11,10,18,0)');
    ctx.fillStyle = topGrd;
    ctx.fillRect(0, 0, w, topH);
    drawText(ctx, this.run!.corp.name, m, m, { color: PAL.dust });
    drawText(ctx, this.story ? this.story.progressLabel : `SERVER ${s.server}`, m, m + 10, { color: PAL.bone });
    for (let i = 1; i <= NODES_PER_SERVER; i++) {
      const x = m + (i - 1) * 9;
      const y = m + 21;
      const boss = i === BOSS_NODE;
      ctx.fillStyle = i < s.node ? PAL.lime : i === s.node ? (boss ? PAL.red : PAL.bone) : PAL.gun3;
      if (boss) { ctx.fillRect(x + 2, y, 3, 7); ctx.fillRect(x, y + 2, 7, 3); } else ctx.fillRect(x, y, 7, 7);
    }
    this.bTerminal.label = this.termOpen ? 'CLOSE' : portrait ? 'TERM' : 'TERMINAL · TAB';
    this.bTerminal.layout(m, m + 31, portrait ? 48 : 92, 13).draw(ctx, this.time);
    this.bMap.layout(m + (portrait ? 52 : 96), m + 31, 34, 13).draw(ctx, this.time);

    const bw = portrait ? w - 32 : Math.min(260, Math.round(w * 0.42));
    const bx = Math.round((w - bw) / 2);
    const by = portrait ? 56 : m + 11;
    const title = s.enemy.boss ? `${BOSS_VOICES[s.enemy.boss]?.persona ?? ''} · ${s.enemy.name}` : s.enemy.name;
    drawText(ctx, title, w / 2, portrait ? 45 : m, { color: s.enemy.boss ? PAL.red : PAL.bone, align: 'center' });
    panel(ctx, { x: bx - 2, y: by - 2, w: bw + 4, h: 14 }, { fill: PAL.void, edge: PAL.gun3 });
    const frac = Math.max(0, this.hp.shown / s.enemy.max);
    ctx.fillStyle = PAL.bone;
    ctx.fillRect(bx, by, Math.round(bw * this.hpGhost), 10);
    ctx.fillStyle = PAL.red;
    ctx.fillRect(bx, by, Math.round(bw * frac), 10);
    ctx.fillStyle = mix(PAL.red, '#ffffff', 0.35);
    ctx.fillRect(bx, by, Math.round(bw * frac), 1);
    ctx.fillStyle = PAL.void;
    for (let x = bx + 8; x < bx + bw; x += 8) ctx.fillRect(x, by, 1, 10);
    drawText(ctx, `${fmt(Math.ceil(this.hp.shown))} / ${fmt(s.enemy.max)}`, w / 2, by + 15, { color: PAL.dust, align: 'center' });

    drawText(ctx, `◆ ${s.scrap}`, w - m, m, { color: PAL.amber, scale: portrait ? 1 : 2, align: 'right' });
    drawText(ctx, `SEED ${s.seed}`, w - m, portrait ? m + 10 : m + 19, { color: PAL.gun4, align: 'right' });

    // ---- Bottom HUD: stacked on portrait phones, single strip on landscape
    const botH = portrait ? 132 : 64;
    const botGrd = ctx.createLinearGradient(0, h - botH, 0, h);
    botGrd.addColorStop(0, 'rgba(11,10,18,0)');
    botGrd.addColorStop(1, 'rgba(11,10,18,0.92)');
    ctx.fillStyle = botGrd;
    ctx.fillRect(0, h - botH, w, botH);

    const ready = s.phase === 'ready';
    const manip = s.phase === 'manip';
    const projecting = !!this.preview && !this.scoring;
    this.bPrimary.label = ready ? 'ROLL' : 'EXECUTE';
    this.bPrimary.color = ready ? PAL.cyan : PAL.amber;
    this.bPrimary.enabled = !this.busy && (ready || manip) && !this.overlay;
    this.bPrimary.pulse = this.bPrimary.enabled && ready ? 1 : 0;
    this.bReroll.enabled = !this.busy && manip && s.rerolls > 0 && s.dice.some(d => !d.locked);
    this.bReroll.label = manip ? `REROLL ${s.rerolls}` : 'REROLL';

    let py: number;
    let plateW: number;
    let px: number;
    let dmgW: number;

    if (portrait) {
      // Bottom row: actions + clock pips
      const actY = h - m - 32;
      const rw = 82;
      const pw = 112;
      this.bPrimary.layout(w - m - pw, actY, pw, 32).draw(ctx, this.time);
      this.bReroll.layout(w - m - pw - 6 - rw, actY, rw, 32).draw(ctx, this.time);

      drawText(ctx, 'EXEC', m, actY + 2, { color: PAL.dust });
      for (let i = 0; i < s.maxExecutes; i++) {
        const on = i < s.executes;
        ctx.fillStyle = on ? (s.executes === 1 ? PAL.red : PAL.amber) : PAL.gun3;
        ctx.fillRect(m + 28 + i * 9, actY + 2, 7, 5);
      }
      const rr = s.phase === 'manip' ? s.rerolls : this.run!.difficulty.rerolls;
      drawText(ctx, 'RR', m, actY + 18, { color: PAL.dust });
      for (let i = 0; i < this.run!.difficulty.rerolls; i++) {
        ctx.fillStyle = i < rr ? PAL.cyan : PAL.gun3;
        ctx.fillRect(m + 28 + i * 9, actY + 18, 6, 6);
      }

      // Middle row: score plate centred across the full width
      const boxW = Math.min(82, Math.floor((w - 60) * 0.31));
      dmgW = Math.min(110, Math.floor((w - 60) * 0.38));
      const gap = 12;
      plateW = boxW * 2 + dmgW + gap * 2;
      px = Math.round((w - plateW) / 2);
      py = actY - 38;
      this.boxes.bits = { x: px, y: py, w: boxW, h: 30 };
      this.boxes.mult = { x: px + boxW + gap, y: py, w: boxW, h: 30 };
      this.boxes.dmg = { x: px + boxW * 2 + gap * 2, y: py, w: dmgW, h: 30 };
      this.drawBox(ctx, this.boxes.bits, 'BITS', fmt(this.bits.shown), PAL.cyan, this.bits.bump);
      drawText(ctx, '×', px + boxW + gap / 2, py + 11, { color: PAL.dust, align: 'center' });
      this.drawBox(ctx, this.boxes.mult, 'MULT', fmtMult(Math.round(this.mult.shown * 100) / 100), PAL.magenta, this.mult.bump);
      drawText(ctx, '=', px + boxW * 2 + gap * 1.5, py + 11, { color: PAL.dust, align: 'center' });
      this.drawBox(ctx, this.boxes.dmg, 'DAMAGE', projecting ? '???' : fmt(this.dmg.shown), PAL.amber, this.dmg.bump);

      if (!this.inMarket) {
        this.rig.chips = { x: m, y: py - 34 };
        this.rig.draw(ctx, this.time);
      }
    } else {
      const pipsY = h - m - 30;
      drawText(ctx, 'EXECUTES', m, pipsY, { color: PAL.dust });
      for (let i = 0; i < s.maxExecutes; i++) {
        const on = i < s.executes;
        ctx.fillStyle = on ? (s.executes === 1 ? PAL.red : PAL.amber) : PAL.gun3;
        ctx.fillRect(m + i * 10, pipsY + 10, 8, 5);
        if (on) { ctx.fillStyle = mix(s.executes === 1 ? PAL.red : PAL.amber, '#ffffff', 0.4); ctx.fillRect(m + i * 10, pipsY + 10, 8, 1); }
      }
      const rr = s.phase === 'manip' ? s.rerolls : this.run!.difficulty.rerolls;
      drawText(ctx, 'REROLLS', m, pipsY + 18, { color: PAL.dust });
      for (let i = 0; i < this.run!.difficulty.rerolls; i++) {
        ctx.fillStyle = i < rr ? PAL.cyan : PAL.gun3;
        ctx.fillRect(m + 46 + i * 8, pipsY + 18, 6, 6);
      }

      const compact = w < 620;
      const boxW = compact ? 56 : 70;
      dmgW = compact ? 70 : 88;
      const gap = 14;
      plateW = boxW * 2 + dmgW + gap * 2;
      px = Math.round((w - plateW) / 2) - (compact ? 20 : 0);
      py = h - m - 30;
      this.boxes.bits = { x: px, y: py, w: boxW, h: 30 };
      this.boxes.mult = { x: px + boxW + gap, y: py, w: boxW, h: 30 };
      this.boxes.dmg = { x: px + boxW * 2 + gap * 2, y: py, w: dmgW, h: 30 };
      this.drawBox(ctx, this.boxes.bits, 'BITS', fmt(this.bits.shown), PAL.cyan, this.bits.bump);
      drawText(ctx, '×', px + boxW + gap / 2, py + 11, { color: PAL.dust, align: 'center' });
      this.drawBox(ctx, this.boxes.mult, 'MULT', fmtMult(Math.round(this.mult.shown * 100) / 100), PAL.magenta, this.mult.bump);
      drawText(ctx, '=', px + boxW * 2 + gap * 1.5, py + 11, { color: PAL.dust, align: 'center' });
      this.drawBox(ctx, this.boxes.dmg, 'DAMAGE', projecting ? '???' : fmt(this.dmg.shown), PAL.amber, this.dmg.bump);

      if (!this.inMarket) {
        this.rig.chips = { x: m, y: py - 36 };
        this.rig.draw(ctx, this.time);
      }
      const pw = compact ? 84 : 96;
      const rw = compact ? 66 : 76;
      this.bPrimary.layout(w - m - pw, h - m - 30, pw, 30).draw(ctx, this.time);
      this.bReroll.layout(w - m - pw - 6 - rw, h - m - 30, rw, 30).draw(ctx, this.time);
    }

    // Fire first, so the combo tags stay readable over the flames.
    this.bitsFire.draw(ctx);
    this.multFire.draw(ctx);
    this.patternTag = null;
    if (this.preview?.pattern && !this.scoring) {
      // The best pattern on the table, and what it pays: hover it (or press P) for the sheet.
      const label = patternLabel(this.preview.pattern);
      const tw = measure(label);
      this.patternTag = { x: Math.round(px + plateW / 2 - tw / 2) - 2, y: py - 13, w: tw + 4, h: 11 };
      drawText(ctx, label, px + plateW / 2, py - 11, { color: patternColor(this.preview.pattern), align: 'center' });
    } else if (this.preview?.tags.length && !this.scoring) {
      drawText(ctx, this.preview.tags.join(' · '), px + plateW / 2, py - 11, { color: PAL.lime, align: 'center' });
    }

    // Contextual hint, quiet, until the player has shown they know.
    if (getSettings().hints && manip && !this.busy && s.dice.every(d => !d.locked) && s.rerolls === this.run!.difficulty.rerolls && s.firstExecute) {
      drawText(ctx, 'CLICK DICE TO KEEP THEM · REROLL THE REST', w / 2, py - 58, { color: PAL.dust, align: 'center', alpha: 0.6 + 0.4 * Math.sin(this.time * 3) });
    }

    this.drawBanner(ctx, w, h);
    this.drawDieTooltip(ctx, w, h);
  }

  /** Hover a die: what it is, what it shows, and what it does. */
  private drawDieTooltip(ctx: CanvasRenderingContext2D, w: number, h: number): void {
    if (!getSettings().dieTooltips || this.hoverDie === null || this.busy || this.termOpen || this.modal) return;
    const die = this.run?.state.dice.find(d => d.id === this.hoverDie);
    const p = die ? this.world.dieScreenPos(die.id, w, h) : null;
    if (!die || !p) return;
    const info = infoFor('die', die.type);
    const lines = [
      { text: `SHOWING ${die.scoringValue}${die.locked ? ' · LOCKED' : ''}`, color: die.locked ? PAL.lime : PAL.cyan },
      { text: info.desc, color: PAL.bone },
      ...dieLines(die),
      { text: die.locked ? 'CLICK TO UNLOCK' : 'CLICK TO KEEP', color: PAL.gun4 },
    ];
    drawTooltip(ctx, { x: Math.round(p.x - 10), y: Math.round(p.y - 24), w: 20, h: 20 }, w, h, { title: info.name, color: info.color, lines }, (t, width) => wrap(t, width));
  }

  /**
   * Who is talking, docked outside the dice tray play zone (and outside the
   * market offer cards / rig), plus any replies on offer.
   */
  private drawCaption(ctx: CanvasRenderingContext2D, w: number, h: number): void {
    const term = this.dialogue.terminal;
    const c = getSettings().captions ? term.caption() : null;
    const options = term.offered;
    if (!c && !options.length) return;
    const portrait = w < h;
    const fitLines = (raw: string[], maxLines: number): string[] => {
      if (raw.length <= maxLines) return raw;
      const kept = raw.slice(0, maxLines);
      kept[maxLines - 1] = kept[maxLines - 1].length > 1 ? `${kept[maxLines - 1].slice(0, -1)}…` : '…';
      return kept;
    };

    let cw: number;
    let x: number;
    let y: number;
    let maxLines: number;
    let stackReplies: boolean;

    if (this.overlay) {
      // Post-breach / traced overlay: sit neatly above the centered card.
      cw = Math.min(400, w - 24);
      x = Math.round((w - cw) / 2);
      y = 8;
      maxLines = 2;
      stackReplies = false;
    } else if (this.inMarket) {
      // Market: sit cleanly between the rig/dice row and the bottom buttons/status line.
      cw = Math.min(440, w - 24);
      x = Math.round((w - cw) / 2);
      y = h - 62; // bottom anchor (shifted up by box height below)
      maxLines = 2;
      stackReplies = false;
    } else if (!portrait && w >= 520) {
      // Mid-battle landscape: pin to the upper-left wall/pegboard clear of both
      // the boss machine screen (center) and the entire dice tray (lower half).
      cw = Math.min(212, Math.floor(w * 0.34));
      x = 8;
      y = 56;
      maxLines = 4;
      stackReplies = true;
    } else {
      // Mid-battle portrait / narrow: sit in the empty wall band under the HP bar.
      cw = w - 16;
      x = 8;
      y = portrait ? 82 : 56;
      maxLines = 3;
      stackReplies = false;
    }

    let boxBottom = y;
    if (c) {
      const fullLines = fitLines(wrap(c.text, cw - 14), maxLines);
      const typedLines = fitLines(wrap(c.typed, cw - 14), maxLines);
      const fade = c.done ? Math.max(0, 1 - Math.max(0, c.age - 1.8) / 0.7) : 1;
      const ch = 15 + fullLines.length * 9 + 3;
      if (this.inMarket) y = h - 62 - ch;
      boxBottom = y + ch;
      panel(ctx, { x, y, w: cw, h: ch }, { fill: PAL.void, edge: mix(PAL.void, c.tagColor, 0.7), alpha: 0.9 * fade });
      drawText(ctx, c.tag.replace(/[<>:]+$/, '').toUpperCase(), x + 7, y + 4, { color: c.tagColor, alpha: fade });
      typedLines.forEach((l, i) => drawText(ctx, l, x + 7, y + 15 + i * 9, { color: PAL.bone, alpha: fade }));
    }
    if (options.length) {
      if (stackReplies) {
        options.forEach((o, i) => {
          const r = { x, y: (c ? boxBottom + 4 : y) + i * 18, w: cw, h: 15 };
          this.replyRects.push(r);
          const hov = inRect(r, this.pointer.x, this.pointer.y);
          panel(ctx, r, { fill: hov ? mix(PAL.void, PAL.lime, 0.25) : PAL.void, edge: PAL.lime });
          const label = o.label.length > 26 ? `${o.label.slice(0, 25)}…` : o.label;
          drawText(ctx, `> ${label}`, r.x + 5, r.y + 4, { color: PAL.lime });
        });
      } else {
        const bw = Math.min(150, Math.floor((cw - (options.length - 1) * 6) / options.length));
        const total = options.length * bw + (options.length - 1) * 6;
        const oy = this.inMarket ? (c ? y - 19 : h - 77) : (c ? boxBottom + 4 : y);
        options.forEach((o, i) => {
          const r = { x: Math.round(x + (cw - total) / 2) + i * (bw + 6), y: oy, w: bw, h: 15 };
          this.replyRects.push(r);
          const hov = inRect(r, this.pointer.x, this.pointer.y);
          panel(ctx, r, { fill: hov ? mix(PAL.void, PAL.lime, 0.25) : PAL.void, edge: PAL.lime });
          const label = o.label.length > 26 ? `${o.label.slice(0, 25)}…` : o.label;
          drawText(ctx, `> ${label}`, r.x + 5, r.y + 4, { color: PAL.lime });
        });
      }
    }
  }

  private drawBox(ctx: CanvasRenderingContext2D, r: Rect, label: string, value: string, color: string, bump: number): void {
    const projecting = !!this.preview && !this.scoring;
    const fire = r === this.boxes.bits ? this.bitsFire : r === this.boxes.mult ? this.multFire : null;
    const glow = fire?.glow ?? 0;
    const edge = projecting ? mix(color, PAL.void, 0.45) : color;
    panel(ctx, r, { fill: mix(mix(PAL.void, color, 0.1), '#3a1408', glow * 0.6), edge: glow > 0 ? mix(edge, fire!.edge, glow) : edge });
    drawText(ctx, label, r.x + 4, r.y + 3, { color: mix(color, PAL.void, 0.2), shadow: null });
    const scale = measure(value, 2) <= r.w - 8 ? 2 : 1;
    const y = r.y + 14 - Math.round(bump * 3);
    drawText(ctx, value, r.x + r.w / 2, y, { color: bump > 0.5 ? '#ffffff' : projecting ? mix(color, PAL.bone, 0.5) : color, scale, align: 'center' });
  }

  private drawBanner(ctx: CanvasRenderingContext2D, w: number, h: number): void {
    const b = this.banner;
    if (!b) return;
    const k = b.t / b.dur;
    const inK = Math.min(1, b.t * 5);
    const outK = k > 0.8 ? (k - 0.8) / 0.2 : 0;
    const a = inK * (1 - outK);
    // Over the empty middle of the tray, below the rig dock and its labels.
    const dock = this.world.rigDockRect(w, h);
    const y = Math.round(Math.max(h * 0.34, dock.y + dock.h + 18));
    ctx.fillStyle = `rgba(11,10,18,${(0.75 * a).toFixed(2)})`;
    const bandH = 44;
    ctx.fillRect(0, y - 6, w, bandH);
    ctx.fillStyle = b.color;
    ctx.globalAlpha = a;
    ctx.fillRect(0, y - 6, Math.round(w * inK), 1);
    ctx.fillRect(w - Math.round(w * inK), y - 6 + bandH - 1, Math.round(w * inK), 1);
    ctx.globalAlpha = 1;
    const slide = Math.round((1 - inK) * 30);
    const scale = measure(b.title, 3) < w - 40 ? 3 : 2;
    drawText(ctx, b.title, w / 2 - slide, y, { color: b.color, scale, align: 'center', alpha: a });
    drawText(ctx, b.sub, w / 2 + slide, y + 7 * scale + 6, { color: PAL.dust, align: 'center', alpha: a });
  }

  private drawOverlay(ctx: CanvasRenderingContext2D, w: number, h: number): void {
    const o = this.overlay!;
    const s = this.run!.state;
    const a = Math.min(1, o.t * 4);
    ctx.fillStyle = `rgba(11,10,18,${(0.7 * a).toFixed(2)})`;
    ctx.fillRect(0, 0, w, h);
    const pw = Math.min(300, w - 40);
    const ph = 130;
    const x = Math.round((w - pw) / 2);
    const y = Math.round((h - ph) / 2 - (1 - a) * 12);
    if (o.kind === 'breach') {
      panel(ctx, { x, y, w: pw, h: ph }, { fill: PAL.gun1, edge: PAL.lime, alpha: a });
      drawText(ctx, o.contractDone ? 'CONTRACT COMPLETE' : s.enemy.boss ? 'PROTOCOL DOWN' : 'NODE BREACHED', w / 2, y + 12, { color: PAL.lime, scale: o.contractDone ? 1 : 2, align: 'center', alpha: a });
      drawText(ctx, s.enemy.name, w / 2, y + 32, { color: PAL.dust, align: 'center', alpha: a });
      drawText(ctx, `+${o.reward} SCRAP`, w / 2, y + 50, { color: PAL.amber, scale: 2, align: 'center', alpha: a });
      const extra = [`${s.executes} UNUSED EXECUTE${s.executes === 1 ? '' : 'S'} PAID`, o.interest ? `+${o.interest} INTEREST` : ''].filter(Boolean).join(' · ');
      drawText(ctx, extra, w / 2, y + 70, { color: PAL.dust, align: 'center', alpha: a });
      const next = o.contractDone ? 'BACK TO CONTRACT BOARD' : o.migrated ? 'NEXT: A DEEPER SERVER' : 'NEXT: BLACK MARKET';
      drawText(ctx, next, w / 2, y + 82, { color: PAL.gun4, align: 'center', alpha: a });
      this.bContinue.layout(w / 2 - 60, y + ph - 38, 120, 28).draw(ctx, this.time);
    } else {
      const th = ph + 28;
      const ty = Math.round((h - th) / 2 - (1 - a) * 12);
      panel(ctx, { x, y: ty, w: pw, h: th }, { fill: PAL.gun1, edge: PAL.red, alpha: a });
      drawText(ctx, 'TRACED', w / 2, ty + 10, { color: PAL.red, scale: 3, align: 'center', alpha: a });
      const st = s.stats;
      const rows: [string, string][] = [
        ['SCORE', fmt(o.score)],
        ['REACHED', `SERVER ${s.server} · NODE ${s.node}`],
        ['NODES BREACHED', String(st.nodes)],
        ['BIGGEST HIT', fmt(st.biggest)],
      ];
      rows.forEach(([k, v], i) => {
        drawText(ctx, k, x + 16, ty + 40 + i * 12, { color: PAL.dust, alpha: a });
        drawText(ctx, v, x + pw - 16, ty + 40 + i * 12, { color: i === 0 ? PAL.amber : PAL.bone, align: 'right', alpha: a });
      });
      const { text, color } = this.postStatus;
      wrap(text, pw - 24).slice(0, 2).forEach((line, i) => {
        drawText(ctx, line, w / 2, ty + 94 + i * 10, { color, align: 'center', alpha: a });
      });
      const by = ty + th - 36;
      this.bRetry.layout(x + 16, by, pw / 2 - 22, 26).draw(ctx, this.time);
      this.bTitle.layout(x + pw / 2 + 6, by, pw / 2 - 22, 26).draw(ctx, this.time);
    }
  }
}

