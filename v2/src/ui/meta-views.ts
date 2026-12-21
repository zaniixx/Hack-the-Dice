/**
 * Canvas pixel UI overlays for meta progression & online boards:
 *   - LeaderboardView  global board (ALL + 4 threat levels) & tournaments
 *   - ArchiveView      tabbed Codex (DICE, ARTIFACTS, ABILITIES, BOSSES, MEDALS)
 *   - SeedModal        custom seed input / random roll to start a run
 *   - HandleModal      callsign prompt on first leaderboard submission
 *   - NodeMapView      compact 5-node server map, corp tagline & migration summary
 *
 * All views draw strictly on the virtual pixel canvas with ui/kit, ui/pixel-font,
 * and PAL. Every rendered string uses glyphs present in pixel-font.ts (no unicode
 * arrows like up/down/left, no em-dashes or smart quotes).
 */
import { ABILITIES } from '../engine/abilities';
import { ARTIFACTS, EDITIONS } from '../engine/artifacts';
import { BOSSES } from '../engine/bosses';
import { DICE } from '../engine/dice';
import { BOSS_NODE, DIFFICULTIES, NODES_PER_SERVER, curveFor, difficultyOf, nodeHP } from '../engine/difficulty';
import { randomSeed } from '../engine/rng';
import type { Run } from '../engine/run';
import type { RunState } from '../engine/types';
import { BOSS_IDS, BOSS_NAMES, bossFor, corpFor, corpName } from '../engine/world';
import { BOSS_VOICES } from '../content/boss-voices';
import { CORP_VOICES } from '../content/corp-voices';
import { PAL, mix } from '../render/palette';
import { editionColor, infoFor } from './catalog-info';
import { Button, fmt, inRect, panel, type Rect } from './kit';
import { drawText, measure, wrap } from './pixel-font';
import {
  ACHIEVEMENT_LIST,
  getUnlockedAchievements,
  type AchievementDef,
} from '../meta/achievements';
import {
  apiGetTournament,
  apiListScores,
  apiListTournamentScores,
  apiListTournaments,
  apiSaveTournament,
  getProfile,
  normaliseHandle,
  saveProfile,
  type LeaderboardEntry,
} from '../meta/api';
import { archiveCounts, getArchive, type ArchiveData } from '../meta/archive';
import {
  DIFFICULTY_ORDER,
  createTournament,
  decodeTournament,
  isOpCode,
  normaliseSeed,
  rememberTournament,
  tournamentRules,
  type Tournament,
} from '../meta/tournaments';

export interface MetaView {
  readonly typing?: boolean;
  draw(ctx: CanvasRenderingContext2D, vw: number, vh: number, time: number): void;
  key(k: string, ctrlOrMeta?: boolean): boolean;
  pointerMove(x: number, y: number): void;
  pointerDown(x: number, y: number): boolean;
  pointerUp(): void;
  wheel(dy: number): void;
  paste?(text: string): boolean;
}

const DIFF_COLORS: Record<string, string> = {
  'script-kiddie': PAL.lime,
  'pen-tester': PAL.cyan,
  'black-hat': PAL.amber,
  'nation-state': PAL.red,
};

const DIFF_SHORT: Record<string, string> = {
  'script-kiddie': 'KIDDIE',
  'pen-tester': 'PENTEST',
  'black-hat': 'BLACK HAT',
  'nation-state': 'NATION',
};

/** Replace characters missing from pixel-font.ts with clean supported equivalents. */
function px(text: string): string {
  return String(text ?? '')
    .replace(/[\u2013\u2014\u2212]/g, '-')
    .replace(/\u2026/g, '...')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/@/g, ' AT ');
}

/** Clip text cleanly to `maxWidth` with `...` if it overflows. */
function fit(text: string, maxWidth: number, scale = 1): string {
  const clean = px(text);
  if (measure(clean, scale) <= maxWidth) return clean;
  const suffix = '...';
  let lo = 0;
  let hi = clean.length;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (measure(clean.slice(0, mid).trimEnd() + suffix, scale) <= maxWidth) lo = mid;
    else hi = mid - 1;
  }
  return lo > 0 ? clean.slice(0, lo).trimEnd() + suffix : suffix;
}

function drawScrollbar(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  h: number,
  scroll: number,
  maxScroll: number,
): void {
  if (maxScroll <= 0 || h <= 16) return;
  const t = Math.max(0, Math.min(1, scroll / maxScroll));
  const thumbH = Math.max(12, Math.round(h * (h / (h + maxScroll))));
  ctx.fillStyle = PAL.gun3;
  ctx.fillRect(x, y, 2, h);
  ctx.fillStyle = PAL.dust;
  ctx.fillRect(x, y + Math.round(t * (h - thumbH)), 2, thumbH);
}

function drawScrim(ctx: CanvasRenderingContext2D, vw: number, vh: number, alpha = 0.82): void {
  ctx.fillStyle = `rgba(11,10,18,${alpha.toFixed(2)})`;
  ctx.fillRect(0, 0, vw, vh);
}

async function readClipboardText(): Promise<string | null> {
  try {
    if (typeof navigator !== 'undefined' && navigator.clipboard?.readText) {
      return await navigator.clipboard.readText();
    }
  } catch {
    // Clipboard denied or unsupported.
  }
  return null;
}

async function writeClipboardText(text: string): Promise<boolean> {
  try {
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Clipboard denied or unsupported.
  }
  return false;
}

function updateButtonsHover(buttons: readonly Button[], x: number, y: number): void {
  for (const b of buttons) b.hover = b.visible && b.enabled && inRect(b.rect, x, y);
}

function pressButtons(buttons: readonly Button[], x: number, y: number): Button | null {
  for (const b of buttons) {
    if (b.visible && b.enabled && inRect(b.rect, x, y)) {
      b.pressed = true;
      return b;
    }
  }
  return null;
}

function releaseButton(pressed: Button | null, x: number, y: number): void {
  if (!pressed) return;
  pressed.pressed = false;
  if (pressed.visible && pressed.enabled && inRect(pressed.rect, x, y)) pressed.onPress();
}

// ============================================================================
// 1. LeaderboardView
// ============================================================================

export type LeaderboardTab = 'global' | 'tournaments';
type TournamentSubView = 'list' | 'host' | 'detail';
type DifficultyFilter = 'all' | (typeof DIFFICULTY_ORDER)[number];

const GLOBAL_FILTERS: readonly DifficultyFilter[] = ['all', ...DIFFICULTY_ORDER];

export interface LeaderboardViewCallbacks {
  onBack: () => void;
  onPlayTournament?: (tournament: Tournament) => void;
}

export class LeaderboardView implements MetaView {
  private onBack: () => void;
  private onPlayTournament?: (tournament: Tournament) => void;

  private tab: LeaderboardTab = 'global';
  private filterIndex = 0;

  // Global state
  private globalLoading = false;
  private globalOffline = false;
  private globalScores: LeaderboardEntry[] = [];
  private globalScroll = 0;
  private globalReqId = 0;

  // Tournaments state
  private subView: TournamentSubView = 'list';
  private tourneyLoading = false;
  private tourneyOffline = false;
  private tournaments: Tournament[] = [];
  private tourneyScroll = 0;
  private tourneyMaxScroll = 0;
  private tourneyReqId = 0;
  private joinInput = '';
  private joinFocused = false;
  private statusMsg = '';
  private statusColor: string = PAL.cyan;

  // Tournament detail state
  private selected: Tournament | null = null;
  private detailLoading = false;
  private detailOffline = false;
  private detailScores: LeaderboardEntry[] = [];
  private detailScroll = 0;
  private detailReqId = 0;

  // Host quick tournament form
  private hostName = 'NIGHT OPS';
  private hostDiffIndex = 1;
  private hostSeed = '';
  private hostFocus: 'name' | 'seed' = 'name';
  private hostSubmitting = false;

  // Interactive hitboxes & buttons
  private panelRect: Rect = { x: 0, y: 0, w: 0, h: 0 };
  private tabRects: { tab: LeaderboardTab; rect: Rect }[] = [];
  private filterRects: { idx: number; rect: Rect }[] = [];
  private rowRects: { tournament: Tournament; rect: Rect }[] = [];
  private joinInputRect: Rect = { x: 0, y: 0, w: 0, h: 0 };
  private hostNameRect: Rect = { x: 0, y: 0, w: 0, h: 0 };
  private hostSeedRect: Rect = { x: 0, y: 0, w: 0, h: 0 };
  private hoverTourneyId: string | null = null;
  private pointer = { x: -1, y: -1 };
  private pressed: Button | null = null;

  private bClose = new Button('CLOSE', () => this.handleClose(), 'ghost', '', PAL.bone);
  private bRefresh = new Button('REFRESH', () => this.refreshCurrent(), 'ghost', '', PAL.cyan);
  private bRetry = new Button('RETRY', () => this.refreshCurrent(), 'secondary', '', PAL.amber);
  private bJoin = new Button('JOIN', () => void this.submitJoin(), 'primary', '', PAL.cyan);
  private bPasteJoin = new Button('PASTE', () => void this.pasteFromClipboard(), 'ghost', '', PAL.bone);
  private bHostOpen = new Button('+ HOST OP', () => this.openHostForm(), 'secondary', '', PAL.lime);
  private bHostDiffL = new Button('<', () => this.cycleHostDiff(-1), 'ghost', '', PAL.bone);
  private bHostDiffR = new Button('>', () => this.cycleHostDiff(1), 'ghost', '', PAL.bone);
  private bHostRollSeed = new Button('ROLL', () => { this.hostSeed = randomSeed(); }, 'ghost', '', PAL.cyan);
  private bHostCreate = new Button('CREATE OP', () => void this.submitHost(), 'primary', '', PAL.lime);
  private bHostCancel = new Button('CANCEL', () => { this.subView = 'list'; this.statusMsg = ''; }, 'secondary', '', PAL.bone);
  private bDetailBack = new Button('BACK', () => { this.subView = 'list'; this.selected = null; this.statusMsg = ''; }, 'ghost', '', PAL.bone);
  private bDetailCopy = new Button('COPY CODE', () => void this.copySelectedCode(), 'secondary', '', PAL.cyan);
  private bDetailPlay = new Button('PLAY OP', () => { if (this.selected) this.onPlayTournament?.(this.selected); }, 'primary', '', PAL.lime);

  constructor(callbacks: (() => void) | LeaderboardViewCallbacks) {
    if (typeof callbacks === 'function') {
      this.onBack = callbacks;
    } else {
      this.onBack = callbacks.onBack;
      this.onPlayTournament = callbacks.onPlayTournament;
    }
  }

  get typing(): boolean {
    if (this.tab !== 'tournaments') return false;
    return this.subView === 'host' || (this.subView === 'list' && this.joinFocused);
  }

  open(initialTab: LeaderboardTab = 'global'): void {
    this.tab = initialTab;
    this.subView = 'list';
    this.selected = null;
    this.joinInput = '';
    this.joinFocused = false;
    this.statusMsg = '';
    this.globalScroll = 0;
    this.tourneyScroll = 0;
    this.detailScroll = 0;
    this.pressed = null;
    this.refreshCurrent();
  }

  private handleClose(): void {
    this.joinFocused = false;
    this.onBack();
  }

  private allButtons(): Button[] {
    return [
      this.bClose, this.bRefresh, this.bRetry,
      this.bJoin, this.bPasteJoin, this.bHostOpen,
      this.bHostDiffL, this.bHostDiffR, this.bHostRollSeed, this.bHostCreate, this.bHostCancel,
      this.bDetailBack, this.bDetailCopy, this.bDetailPlay,
    ];
  }

  private refreshCurrent(): void {
    if (this.tab === 'global') void this.loadGlobal();
    else if (this.subView === 'detail' && this.selected) void this.loadDetailScores(this.selected);
    else void this.loadTournaments();
  }

  private async loadGlobal(): Promise<void> {
    const req = ++this.globalReqId;
    this.globalLoading = true;
    this.globalOffline = false;
    const filter = GLOBAL_FILTERS[this.filterIndex];
    const rows = await apiListScores({ difficulty: filter === 'all' ? null : filter, limit: 100 });
    if (req !== this.globalReqId) return;
    this.globalLoading = false;
    if (!rows) {
      this.globalOffline = true;
      this.globalScores = [];
    } else {
      this.globalOffline = false;
      this.globalScores = rows;
    }
    this.globalScroll = 0;
  }

  private async loadTournaments(): Promise<void> {
    const req = ++this.tourneyReqId;
    this.tourneyLoading = true;
    this.tourneyOffline = false;
    const rows = await apiListTournaments();
    if (req !== this.tourneyReqId) return;
    this.tourneyLoading = false;
    if (!rows) {
      this.tourneyOffline = true;
      this.tournaments = [];
    } else {
      this.tourneyOffline = false;
      this.tournaments = rows;
    }
  }

  private async loadDetailScores(t: Tournament): Promise<void> {
    const req = ++this.detailReqId;
    this.detailLoading = true;
    this.detailOffline = false;
    const rows = await apiListTournamentScores(t.id);
    if (req !== this.detailReqId) return;
    this.detailLoading = false;
    if (!rows) {
      this.detailOffline = true;
      this.detailScores = [];
    } else {
      this.detailOffline = false;
      this.detailScores = rows;
    }
    this.detailScroll = 0;
  }

  private openDetail(t: Tournament): void {
    this.selected = t;
    this.subView = 'detail';
    this.joinFocused = false;
    this.statusMsg = '';
    this.detailScores = [];
    void this.loadDetailScores(t);
  }

  private openHostForm(): void {
    this.subView = 'host';
    this.joinFocused = false;
    this.hostName = 'NIGHT OPS';
    this.hostDiffIndex = 1;
    this.hostSeed = '';
    this.hostFocus = 'name';
    this.hostSubmitting = false;
    this.statusMsg = '';
  }

  private cycleHostDiff(delta: number): void {
    this.hostDiffIndex = (this.hostDiffIndex + delta + DIFFICULTY_ORDER.length) % DIFFICULTY_ORDER.length;
  }

  private setStatus(msg: string, color: string = PAL.cyan): void {
    this.statusMsg = msg;
    this.statusColor = color;
  }

  private async pasteFromClipboard(): Promise<void> {
    const text = await readClipboardText();
    if (text === null) {
      this.setStatus('CLIPBOARD UNAVAILABLE - TYPE CODE OR CTRL+V', PAL.amber);
      return;
    }
    this.paste(text);
  }

  private async copySelectedCode(): Promise<void> {
    if (!this.selected?.code) return;
    const ok = await writeClipboardText(this.selected.code);
    this.setStatus(ok ? 'JOIN CODE COPIED TO CLIPBOARD' : `OP CODE: ${this.selected.id}`, ok ? PAL.lime : PAL.amber);
  }

  private async submitJoin(): Promise<void> {
    const raw = this.joinInput.trim();
    if (!raw) {
      this.setStatus('ENTER AN OP CODE OR HTD- JOIN CODE', PAL.amber);
      return;
    }

    const decoded = decodeTournament(raw);
    if (decoded) {
      rememberTournament(decoded.id);
      this.joinInput = '';
      this.joinFocused = false;
      this.openDetail(decoded);
      // Sync to known list on remote if reachable.
      void apiSaveTournament(decoded).then(() => this.loadTournaments());
      this.setStatus(`JOINED ${decoded.name} (${decoded.id})`, PAL.lime);
      return;
    }

    if (isOpCode(raw)) {
      const code = raw.toUpperCase();
      this.setStatus(`LOOKING UP ${code}...`, PAL.cyan);
      const found = await apiGetTournament(code);
      if (!found) {
        this.setStatus('OP NOT FOUND OR BOARD OFFLINE', PAL.red);
        return;
      }
      rememberTournament(found.id);
      this.joinInput = '';
      this.joinFocused = false;
      this.openDetail(found);
      void this.loadTournaments();
      return;
    }

    this.setStatus('INVALID CODE - NEED 5-CHAR OP OR HTD- CODE', PAL.red);
  }

  private async submitHost(): Promise<void> {
    if (this.hostSubmitting) return;
    this.hostSubmitting = true;
    const host = getProfile().handle || 'ANON';
    const created = createTournament({
      name: this.hostName.trim() || 'UNNAMED OP',
      host,
      difficulty: DIFFICULTY_ORDER[this.hostDiffIndex],
      seed: this.hostSeed,
    });
    this.setStatus('PUBLISHING TOURNAMENT...', PAL.cyan);
    const saved = await apiSaveTournament(created);
    this.hostSubmitting = false;
    this.openDetail(created);
    if (saved) {
      this.setStatus(`OP ${created.id} LIVE - SHARE JOIN CODE`, PAL.lime);
      void this.loadTournaments();
    } else {
      this.setStatus('BOARD OFFLINE - CODE READY LOCALLY', PAL.amber);
    }
  }

  paste(text: string): boolean {
    if (this.tab !== 'tournaments') return false;
    const clean = String(text ?? '').trim();
    if (!clean) return false;
    if (this.subView === 'list') {
      this.joinInput = clean.slice(0, 120);
      this.joinFocused = true;
      this.setStatus('PASTED CODE - PRESS ENTER OR JOIN', PAL.cyan);
      return true;
    }
    if (this.subView === 'host') {
      if (this.hostFocus === 'name') {
        this.hostName = clean.toUpperCase().replace(/[^A-Z0-9 -]/g, '').slice(0, 20);
      } else {
        this.hostSeed = normaliseSeed(clean);
      }
      return true;
    }
    return false;
  }

  wheel(dy: number): void {
    const delta = dy * 0.5;
    if (this.tab === 'global') this.globalScroll -= delta;
    else if (this.subView === 'list') this.tourneyScroll -= delta;
    else if (this.subView === 'detail') this.detailScroll -= delta;
  }

  key(k: string, ctrlOrMeta = false): boolean {
    if (ctrlOrMeta && (k === 'v' || k === 'V')) {
      void this.pasteFromClipboard();
      return true;
    }
    if (k === 'Escape') {
      if (this.tab === 'tournaments' && this.subView !== 'list') {
        this.subView = 'list';
        this.selected = null;
        this.statusMsg = '';
        return true;
      }
      if (this.joinFocused) {
        this.joinFocused = false;
        return true;
      }
      this.handleClose();
      return true;
    }

    if (this.tab === 'tournaments' && this.subView === 'host') {
      if (k === 'Tab') {
        this.hostFocus = this.hostFocus === 'name' ? 'seed' : 'name';
        return true;
      }
      if (k === 'Enter') {
        void this.submitHost();
        return true;
      }
      if (k === 'ArrowLeft') { this.cycleHostDiff(-1); return true; }
      if (k === 'ArrowRight') { this.cycleHostDiff(1); return true; }
      if (k === 'Backspace') {
        if (this.hostFocus === 'name') this.hostName = this.hostName.slice(0, -1);
        else this.hostSeed = this.hostSeed.slice(0, -1);
        return true;
      }
      if (k.length === 1) {
        const up = k.toUpperCase();
        if (this.hostFocus === 'name' && /^[A-Z0-9 -]$/.test(up) && this.hostName.length < 20) {
          this.hostName += up;
          return true;
        }
        if (this.hostFocus === 'seed' && /^[A-Z0-9 -]$/.test(up) && this.hostSeed.length < 12) {
          this.hostSeed += up === ' ' ? '-' : up;
          return true;
        }
      }
      return true;
    }

    if (this.tab === 'tournaments' && this.subView === 'list' && this.joinFocused) {
      if (k === 'Enter') { void this.submitJoin(); return true; }
      if (k === 'Backspace') { this.joinInput = this.joinInput.slice(0, -1); return true; }
      if (k.length === 1 && /^[A-Za-z0-9\-?&#=/:.]$/.test(k) && this.joinInput.length < 120) {
        this.joinInput += k.toUpperCase();
        return true;
      }
      return true;
    }

    if (k === 'Tab') {
      this.tab = this.tab === 'global' ? 'tournaments' : 'global';
      this.subView = 'list';
      this.statusMsg = '';
      this.refreshCurrent();
      return true;
    }
    if (this.tab === 'global') {
      if (k === 'ArrowLeft' || k === 'a' || k === 'A') {
        this.filterIndex = (this.filterIndex - 1 + GLOBAL_FILTERS.length) % GLOBAL_FILTERS.length;
        void this.loadGlobal();
        return true;
      }
      if (k === 'ArrowRight' || k === 'd' || k === 'D') {
        this.filterIndex = (this.filterIndex + 1) % GLOBAL_FILTERS.length;
        void this.loadGlobal();
        return true;
      }
      if (k === 'ArrowDown' || k === 's' || k === 'S') { this.globalScroll += 18; return true; }
      if (k === 'ArrowUp' || k === 'w' || k === 'W') { this.globalScroll -= 18; return true; }
      if (k === 'r' || k === 'R') { void this.loadGlobal(); return true; }
    } else if (this.subView === 'list') {
      if (k === 'ArrowDown' || k === 's' || k === 'S') { this.tourneyScroll += 18; return true; }
      if (k === 'ArrowUp' || k === 'w' || k === 'W') { this.tourneyScroll -= 18; return true; }
    } else if (this.subView === 'detail') {
      if (k === 'ArrowDown' || k === 's' || k === 'S') { this.detailScroll += 18; return true; }
      if (k === 'ArrowUp' || k === 'w' || k === 'W') { this.detailScroll -= 18; return true; }
      if (k === 'Backspace') { this.subView = 'list'; this.selected = null; return true; }
    }
    return false;
  }

  pointerMove(x: number, y: number): void {
    this.pointer = { x, y };
    updateButtonsHover(this.allButtons(), x, y);
    const hit = this.rowRects.find(r => inRect(r.rect, x, y));
    this.hoverTourneyId = hit ? hit.tournament.id : null;
  }

  pointerDown(x: number, y: number): boolean {
    this.pointer = { x, y };
    if (this.panelRect.w > 0 && !inRect(this.panelRect, x, y)) {
      this.handleClose();
      return true;
    }

    const btn = pressButtons(this.allButtons(), x, y);
    if (btn) {
      this.pressed = btn;
      return true;
    }

    for (const t of this.tabRects) {
      if (inRect(t.rect, x, y)) {
        if (this.tab !== t.tab) {
          this.tab = t.tab;
          this.subView = 'list';
          this.joinFocused = false;
          this.statusMsg = '';
          this.refreshCurrent();
        }
        return true;
      }
    }

    if (this.tab === 'global') {
      for (const f of this.filterRects) {
        if (inRect(f.rect, x, y)) {
          if (this.filterIndex !== f.idx) {
            this.filterIndex = f.idx;
            void this.loadGlobal();
          }
          return true;
        }
      }
      return true;
    }

    if (this.subView === 'list') {
      if (inRect(this.joinInputRect, x, y)) {
        this.joinFocused = true;
        return true;
      }
      this.joinFocused = false;
      const row = this.rowRects.find(r => inRect(r.rect, x, y));
      if (row) {
        this.openDetail(row.tournament);
        return true;
      }
    } else if (this.subView === 'host') {
      if (inRect(this.hostNameRect, x, y)) { this.hostFocus = 'name'; return true; }
      if (inRect(this.hostSeedRect, x, y)) { this.hostFocus = 'seed'; return true; }
    }

    return true;
  }

  pointerUp(): void {
    releaseButton(this.pressed, this.pointer.x, this.pointer.y);
    this.pressed = null;
  }

  draw(ctx: CanvasRenderingContext2D, vw: number, vh: number, time: number): void {
    // Hide all conditional buttons before laying out active ones.
    for (const b of this.allButtons()) b.visible = false;
    this.tabRects = [];
    this.filterRects = [];
    this.rowRects = [];

    drawScrim(ctx, vw, vh);
    const pw = Math.min(504, vw - 20);
    const ph = Math.min(316, vh - 16);
    const px0 = Math.round((vw - pw) / 2);
    const py0 = Math.round((vh - ph) / 2);
    this.panelRect = { x: px0, y: py0, w: pw, h: ph };

    panel(ctx, this.panelRect, { fill: PAL.gun1, edge: PAL.gun3 });

    // Header bar
    drawText(ctx, 'LEADERBOARD', px0 + 10, py0 + 8, { color: PAL.amber, scale: 2 });
    this.bClose.visible = true;
    this.bClose.layout(px0 + pw - 50, py0 + 7, 42, 15).draw(ctx, time);
    this.bRefresh.visible = this.subView !== 'host';
    if (this.bRefresh.visible) {
      this.bRefresh.layout(px0 + pw - 104, py0 + 7, 50, 15).draw(ctx, time);
    }

    // Mode tabs
    const tabY = py0 + 27;
    const tabs: { tab: LeaderboardTab; label: string }[] = [
      { tab: 'global', label: 'GLOBAL BOARD' },
      { tab: 'tournaments', label: 'TOURNAMENTS' },
    ];
    let tx = px0 + 10;
    for (const item of tabs) {
      const tw = measure(item.label) + 16;
      const r: Rect = { x: tx, y: tabY, w: tw, h: 15 };
      this.tabRects.push({ tab: item.tab, rect: r });
      const active = this.tab === item.tab;
      panel(ctx, r, {
        fill: active ? mix(PAL.gun2, PAL.cyan, 0.2) : PAL.void,
        edge: active ? PAL.cyan : PAL.gun3,
        shadow: false,
      });
      drawText(ctx, item.label, r.x + r.w / 2, r.y + 4, {
        color: active ? PAL.cyan : PAL.dust,
        align: 'center',
        shadow: null,
      });
      tx += tw + 5;
    }

    ctx.fillStyle = PAL.gun3;
    ctx.fillRect(px0 + 10, tabY + 18, pw - 20, 1);

    const body: Rect = { x: px0 + 10, y: tabY + 23, w: pw - 20, h: ph - (tabY + 23 - py0) - 18 };

    if (this.tab === 'global') {
      this.drawGlobal(ctx, body, time);
    } else if (this.subView === 'host') {
      this.drawHostForm(ctx, body, time);
    } else if (this.subView === 'detail' && this.selected) {
      this.drawTournamentDetail(ctx, body, this.selected, time);
    } else {
      this.drawTournamentList(ctx, body, time);
    }

    const footer = this.tab === 'global'
      ? 'ARROWS SCROLL · LEFT/RIGHT TIER · TAB TOURNAMENTS · ESC BACK'
      : this.subView === 'host'
        ? 'TYPE NAME/SEED · TAB FIELD · LEFT/RIGHT TIER · ENTER CREATE · ESC BACK'
        : this.subView === 'detail'
          ? 'ARROWS SCROLL · BACKSPACE LIST · ESC CLOSE'
          : 'CLICK CODE BOX TO JOIN · TAB GLOBAL · ESC BACK';
    drawText(ctx, fit(footer, pw - 16), px0 + pw / 2, py0 + ph - 11, {
      color: PAL.gun4,
      align: 'center',
      shadow: null,
    });
  }

  private drawGlobal(ctx: CanvasRenderingContext2D, r: Rect, time: number): void {
    // Filter pills
    let fx = r.x;
    GLOBAL_FILTERS.forEach((f, idx) => {
      const label = f === 'all' ? 'ALL' : DIFF_SHORT[f];
      const color = f === 'all' ? PAL.bone : DIFF_COLORS[f];
      const fw = measure(label) + 12;
      const fr: Rect = { x: fx, y: r.y, w: fw, h: 13 };
      this.filterRects.push({ idx, rect: fr });
      const active = this.filterIndex === idx;
      panel(ctx, fr, {
        fill: active ? mix(PAL.void, color, 0.25) : PAL.void,
        edge: active ? color : PAL.gun3,
        shadow: false,
      });
      drawText(ctx, label, fr.x + fr.w / 2, fr.y + 3, {
        color: active ? color : PAL.dust,
        align: 'center',
        shadow: null,
      });
      fx += fw + 4;
    });

    const tableRect: Rect = { x: r.x, y: r.y + 18, w: r.w, h: r.h - 18 };
    this.drawScoreTable(
      ctx,
      tableRect,
      this.globalScores,
      this.globalLoading,
      this.globalOffline,
      GLOBAL_FILTERS[this.filterIndex] === 'all',
      this.globalScroll,
      next => { this.globalScroll = next; },
      time,
    );
  }

  private drawScoreTable(
    ctx: CanvasRenderingContext2D,
    r: Rect,
    scores: readonly LeaderboardEntry[],
    loading: boolean,
    offline: boolean,
    showTier: boolean,
    scrollVal: number,
    setScroll: (scroll: number) => void,
    time: number,
  ): void {
    panel(ctx, r, { fill: PAL.void, edge: PAL.gun3, shadow: false });

    if (loading) {
      drawText(ctx, 'CONNECTING TO BOARD...', r.x + r.w / 2, r.y + r.h / 2 - 4, {
        color: PAL.cyan,
        align: 'center',
      });
      return;
    }

    if (offline) {
      drawText(ctx, 'BOARD OFFLINE', r.x + r.w / 2, r.y + r.h / 2 - 20, {
        color: PAL.red,
        scale: 2,
        align: 'center',
      });
      drawText(ctx, 'UNABLE TO REACH SHARED SERVER', r.x + r.w / 2, r.y + r.h / 2 - 1, {
        color: PAL.dust,
        align: 'center',
        shadow: null,
      });
      this.bRetry.visible = true;
      this.bRetry.layout(r.x + r.w / 2 - 34, r.y + r.h / 2 + 12, 68, 18).draw(ctx, time);
      return;
    }

    if (!scores.length) {
      drawText(ctx, 'NO SCORES POSTED YET', r.x + r.w / 2, r.y + r.h / 2 - 4, {
        color: PAL.dust,
        align: 'center',
        shadow: null,
      });
      return;
    }

    const headY = r.y + 5;
    const colRank = r.x + 8;
    const colHandle = r.x + 34;
    const colScore = r.x + Math.round(r.w * (showTier ? 0.48 : 0.56));
    const colDepth = r.x + Math.round(r.w * (showTier ? 0.64 : 0.74));
    const colHit = r.x + Math.round(r.w * (showTier ? 0.80 : 0.96));
    const colTier = r.x + r.w - 10;

    drawText(ctx, '#', colRank, headY, { color: PAL.gun4, shadow: null });
    drawText(ctx, 'RUNNER', colHandle, headY, { color: PAL.gun4, shadow: null });
    drawText(ctx, 'SCORE', colScore, headY, { color: PAL.gun4, align: 'right', shadow: null });
    drawText(ctx, 'DEPTH', colDepth, headY, { color: PAL.gun4, align: 'right', shadow: null });
    drawText(ctx, 'MAX HIT', colHit, headY, { color: PAL.gun4, align: 'right', shadow: null });
    if (showTier) drawText(ctx, 'TIER', colTier, headY, { color: PAL.gun4, align: 'right', shadow: null });

    ctx.fillStyle = PAL.gun2;
    ctx.fillRect(r.x + 4, headY + 10, r.w - 8, 1);

    const listY = headY + 13;
    const listH = Math.max(20, r.y + r.h - listY - 4);
    const rowH = 13;
    const maxScroll = Math.max(0, scores.length * rowH - listH);
    const clamped = Math.max(0, Math.min(maxScroll, scrollVal));
    setScroll(clamped);

    const myHandle = getProfile().handle;

    ctx.save();
    ctx.beginPath();
    ctx.rect(r.x + 2, listY, r.w - 6, listH);
    ctx.clip();

    scores.forEach((entry, i) => {
      const y = listY + i * rowH - clamped;
      if (y + rowH < listY || y > listY + listH) return;
      const isMe = Boolean(myHandle && entry.handle.toUpperCase() === myHandle);
      if (isMe) {
        ctx.fillStyle = mix(PAL.void, PAL.cyan, 0.16);
        ctx.fillRect(r.x + 4, y, r.w - 12, rowH - 1);
      } else if (i % 2 === 1) {
        ctx.fillStyle = 'rgba(36,34,47,0.35)';
        ctx.fillRect(r.x + 4, y, r.w - 12, rowH - 1);
      }

      const rankColor = i === 0 ? PAL.amber : i === 1 ? PAL.bone : i === 2 ? PAL.cyan : PAL.dust;
      const nameMaxW = colScore - colHandle - 36;
      drawText(ctx, `${i + 1}`, colRank, y + 3, { color: rankColor, shadow: null });
      drawText(ctx, fit(isMe ? `▶ ${entry.handle}` : entry.handle, Math.max(40, nameMaxW)), colHandle, y + 3, {
        color: isMe ? PAL.cyan : PAL.bone,
        shadow: null,
      });
      drawText(ctx, fmt(entry.score), colScore, y + 3, { color: PAL.amber, align: 'right', shadow: null });
      drawText(ctx, `S${entry.server}N${entry.node}`, colDepth, y + 3, { color: PAL.boneDim, align: 'right', shadow: null });
      drawText(ctx, fmt(entry.biggest), colHit, y + 3, { color: PAL.magenta, align: 'right', shadow: null });
      if (showTier) {
        const tLabel = DIFF_SHORT[entry.difficulty] ?? entry.difficulty.toUpperCase();
        drawText(ctx, tLabel, colTier, y + 3, {
          color: DIFF_COLORS[entry.difficulty] ?? PAL.dust,
          align: 'right',
          shadow: null,
        });
      }
    });

    ctx.restore();
    drawScrollbar(ctx, r.x + r.w - 5, listY, listH, clamped, maxScroll);
  }

  private drawTournamentList(ctx: CanvasRenderingContext2D, r: Rect, time: number): void {
    // Top join + host bar
    const hostW = 68;
    const joinW = 38;
    const pasteW = 42;
    const gap = 4;
    const inputW = Math.max(80, r.w - hostW - joinW - pasteW - gap * 3);
    this.joinInputRect = { x: r.x, y: r.y, w: inputW, h: 17 };

    panel(ctx, this.joinInputRect, {
      fill: PAL.void,
      edge: this.joinFocused ? PAL.cyan : PAL.gun3,
      shadow: false,
    });
    const caret = this.joinFocused && Math.sin(time * 7) > 0 ? '_' : '';
    const display = this.joinInput
      ? fit(this.joinInput + caret, inputW - 10)
      : (this.joinFocused ? caret : 'OP CODE OR HTD- JOIN CODE');
    drawText(ctx, display, this.joinInputRect.x + 5, this.joinInputRect.y + 5, {
      color: this.joinInput || this.joinFocused ? PAL.bone : PAL.gun4,
      shadow: null,
    });

    this.bPasteJoin.visible = true;
    this.bPasteJoin.layout(r.x + inputW + gap, r.y, pasteW, 17).draw(ctx, time);
    this.bJoin.visible = true;
    this.bJoin.layout(r.x + inputW + pasteW + gap * 2, r.y, joinW, 17).draw(ctx, time);
    this.bHostOpen.visible = true;
    this.bHostOpen.layout(r.x + r.w - hostW, r.y, hostW, 17).draw(ctx, time);

    let listTop = r.y + 22;
    if (this.statusMsg) {
      drawText(ctx, fit(this.statusMsg, r.w), r.x, listTop, { color: this.statusColor, shadow: null });
      listTop += 11;
    }

    const box: Rect = { x: r.x, y: listTop, w: r.w, h: Math.max(40, r.y + r.h - listTop) };
    panel(ctx, box, { fill: PAL.void, edge: PAL.gun3, shadow: false });

    if (this.tourneyLoading) {
      drawText(ctx, 'LOADING TOURNAMENTS...', box.x + box.w / 2, box.y + box.h / 2 - 4, {
        color: PAL.cyan,
        align: 'center',
      });
      return;
    }

    if (this.tourneyOffline) {
      drawText(ctx, 'BOARD OFFLINE', box.x + box.w / 2, box.y + box.h / 2 - 20, {
        color: PAL.red,
        scale: 2,
        align: 'center',
      });
      drawText(ctx, 'PASTE AN HTD- CODE TO DECODE OFFLINE', box.x + box.w / 2, box.y + box.h / 2 - 1, {
        color: PAL.dust,
        align: 'center',
        shadow: null,
      });
      this.bRetry.visible = true;
      this.bRetry.layout(box.x + box.w / 2 - 34, box.y + box.h / 2 + 12, 68, 18).draw(ctx, time);
      return;
    }

    if (!this.tournaments.length) {
      drawText(ctx, 'NO TOURNAMENTS JOINED YET', box.x + box.w / 2, box.y + box.h / 2 - 8, {
        color: PAL.dust,
        align: 'center',
        shadow: null,
      });
      drawText(ctx, 'ENTER AN OP CODE ABOVE OR CLICK + HOST OP', box.x + box.w / 2, box.y + box.h / 2 + 4, {
        color: PAL.gun4,
        align: 'center',
        shadow: null,
      });
      return;
    }

    const rowH = 26;
    const innerH = box.h - 8;
    this.tourneyMaxScroll = Math.max(0, this.tournaments.length * rowH - innerH);
    this.tourneyScroll = Math.max(0, Math.min(this.tourneyMaxScroll, this.tourneyScroll));

    ctx.save();
    ctx.beginPath();
    ctx.rect(box.x + 2, box.y + 4, box.w - 8, innerH);
    ctx.clip();

    this.tournaments.forEach((t, i) => {
      const ry = box.y + 4 + i * rowH - this.tourneyScroll;
      if (ry + rowH < box.y + 4 || ry > box.y + 4 + innerH) return;
      const rr: Rect = { x: box.x + 5, y: ry, w: box.w - 14, h: rowH - 3 };
      this.rowRects.push({ tournament: t, rect: rr });
      const hov = this.hoverTourneyId === t.id;
      const dColor = DIFF_COLORS[t.difficulty] ?? PAL.cyan;
      panel(ctx, rr, {
        fill: hov ? mix(PAL.gun1, PAL.cyan, 0.16) : PAL.gun1,
        edge: hov ? PAL.cyan : PAL.gun3,
        shadow: false,
      });
      drawText(ctx, fit(t.name, rr.w - 140), rr.x + 6, rr.y + 4, { color: PAL.bone, shadow: null });
      drawText(ctx, `OP ${t.id}`, rr.x + rr.w - 6, rr.y + 4, { color: PAL.amber, align: 'right', shadow: null });
      const meta = [
        `HOST ${t.host}`,
        DIFF_SHORT[t.difficulty] ?? t.difficulty.toUpperCase(),
        t.seed ? `SEED ${t.seed}` : 'OPEN SEED',
      ].join(' · ');
      drawText(ctx, fit(meta, rr.w - 12), rr.x + 6, rr.y + 13, { color: dColor, shadow: null });
    });

    ctx.restore();
    drawScrollbar(ctx, box.x + box.w - 5, box.y + 4, innerH, this.tourneyScroll, this.tourneyMaxScroll);
  }

  private drawHostForm(ctx: CanvasRenderingContext2D, r: Rect, time: number): void {
    panel(ctx, r, { fill: PAL.void, edge: PAL.gun3, shadow: false });
    const x = r.x + 12;
    const w = r.w - 24;
    let y = r.y + 10;

    drawText(ctx, 'HOST QUICK TOURNAMENT', x, y, { color: PAL.lime });
    drawText(ctx, `HOST: ${getProfile().handle || 'ANON'}`, x + w, y, { color: PAL.dust, align: 'right', shadow: null });
    y += 16;

    // Op Name
    drawText(ctx, 'OP NAME', x, y, { color: PAL.dust, shadow: null });
    y += 10;
    this.hostNameRect = { x, y, w, h: 18 };
    panel(ctx, this.hostNameRect, {
      fill: PAL.gun1,
      edge: this.hostFocus === 'name' ? PAL.cyan : PAL.gun3,
      shadow: false,
    });
    const nameCaret = this.hostFocus === 'name' && Math.sin(time * 7) > 0 ? '_' : '';
    drawText(ctx, this.hostName + nameCaret, x + 6, y + 6, { color: PAL.bone, shadow: null });
    drawText(ctx, `${this.hostName.length}/20`, x + w - 6, y + 6, { color: PAL.gun4, align: 'right', shadow: null });
    y += 26;

    // Threat Level
    drawText(ctx, 'THREAT LEVEL', x, y, { color: PAL.dust, shadow: null });
    y += 10;
    const diffId = DIFFICULTY_ORDER[this.hostDiffIndex];
    const diff = difficultyOf(diffId);
    const dColor = DIFF_COLORS[diffId] ?? PAL.cyan;
    this.bHostDiffL.visible = true;
    this.bHostDiffL.layout(x, y, 22, 18).draw(ctx, time);
    panel(ctx, { x: x + 26, y, w: w - 52, h: 18 }, { fill: PAL.gun1, edge: mix(PAL.gun3, dColor, 0.5), shadow: false });
    drawText(ctx, diff.name, x + w / 2, y + 6, { color: dColor, align: 'center', shadow: null });
    this.bHostDiffR.visible = true;
    this.bHostDiffR.layout(x + w - 22, y, 22, 18).draw(ctx, time);
    y += 26;

    // Optional Seed
    drawText(ctx, 'FIXED SEED (OPTIONAL - BLANK FOR OPEN)', x, y, { color: PAL.dust, shadow: null });
    y += 10;
    const rollW = 46;
    this.hostSeedRect = { x, y, w: w - rollW - 6, h: 18 };
    panel(ctx, this.hostSeedRect, {
      fill: PAL.gun1,
      edge: this.hostFocus === 'seed' ? PAL.cyan : PAL.gun3,
      shadow: false,
    });
    const seedCaret = this.hostFocus === 'seed' && Math.sin(time * 7) > 0 ? '_' : '';
    drawText(ctx, this.hostSeed ? this.hostSeed + seedCaret : (this.hostFocus === 'seed' ? seedCaret : 'RANDOM PER RUNNER'), x + 6, y + 6, {
      color: this.hostSeed || this.hostFocus === 'seed' ? PAL.bone : PAL.gun4,
      shadow: null,
    });
    this.bHostRollSeed.visible = true;
    this.bHostRollSeed.layout(x + w - rollW, y, rollW, 18).draw(ctx, time);
    y += 28;

    if (this.statusMsg) {
      drawText(ctx, fit(this.statusMsg, w), x, y, { color: this.statusColor, shadow: null });
    }

    const btnY = r.y + r.h - 28;
    this.bHostCreate.visible = true;
    this.bHostCreate.enabled = !this.hostSubmitting;
    this.bHostCreate.layout(x, btnY, 118, 20).draw(ctx, time);
    this.bHostCancel.visible = true;
    this.bHostCancel.layout(x + 126, btnY, 76, 20).draw(ctx, time);
  }

  private drawTournamentDetail(ctx: CanvasRenderingContext2D, r: Rect, t: Tournament, time: number): void {
    const dColor = DIFF_COLORS[t.difficulty] ?? PAL.cyan;

    // Top summary bar
    this.bDetailBack.visible = true;
    this.bDetailBack.layout(r.x, r.y, 44, 15).draw(ctx, time);
    drawText(ctx, fit(t.name, r.w - 190), r.x + 50, r.y + 4, { color: PAL.bone });
    drawText(ctx, `OP ${t.id}`, r.x + r.w - (this.onPlayTournament ? 132 : 70), r.y + 4, { color: PAL.amber, align: 'right' });

    this.bDetailCopy.visible = true;
    if (this.onPlayTournament) {
      this.bDetailCopy.layout(r.x + r.w - 126, r.y, 62, 15).draw(ctx, time);
      this.bDetailPlay.visible = true;
      this.bDetailPlay.layout(r.x + r.w - 60, r.y, 60, 15).draw(ctx, time);
    } else {
      this.bDetailCopy.layout(r.x + r.w - 66, r.y, 66, 15).draw(ctx, time);
    }

    // Rule & code strip
    const rules = tournamentRules(t);
    const metaY = r.y + 19;
    drawText(ctx, fit(`HOST ${t.host} · ${rules.join(' · ')}`, r.w), r.x, metaY, { color: dColor, shadow: null });
    drawText(ctx, fit(`CODE: ${t.code || t.id}`, r.w), r.x, metaY + 10, { color: PAL.gun4, shadow: null });

    let tableTop = metaY + 21;
    if (this.statusMsg) {
      drawText(ctx, fit(this.statusMsg, r.w), r.x, tableTop, { color: this.statusColor, shadow: null });
      tableTop += 10;
    }

    const tableRect: Rect = { x: r.x, y: tableTop, w: r.w, h: Math.max(48, r.y + r.h - tableTop) };
    this.drawScoreTable(
      ctx,
      tableRect,
      this.detailScores,
      this.detailLoading,
      this.detailOffline,
      false,
      this.detailScroll,
      next => { this.detailScroll = next; },
      time,
    );
  }
}

// ============================================================================
// 2. ArchiveView
// ============================================================================

export type ArchiveTab = 'dice' | 'artifacts' | 'abilities' | 'bosses' | 'medals';

const ARCHIVE_TABS: readonly { id: ArchiveTab; label: string }[] = [
  { id: 'dice', label: 'DICE' },
  { id: 'artifacts', label: 'ARTIFACTS' },
  { id: 'abilities', label: 'ABILITIES' },
  { id: 'bosses', label: 'BOSSES' },
  { id: 'medals', label: 'MEDALS' },
];

interface CodexEntry {
  id: string;
  title: string;
  subtitle: string;
  desc: string;
  color: string;
  discovered: boolean;
  badge: string;
  badgeColor: string;
  extraLines: { text: string; color: string }[];
}

export class ArchiveView implements MetaView {
  private tab: ArchiveTab = 'dice';
  private selectedIndex = 0;
  private scroll = 0;
  private maxScroll = 0;
  private archive: ArchiveData = getArchive();
  private unlocked: Record<string, number> = getUnlockedAchievements();

  private panelRect: Rect = { x: 0, y: 0, w: 0, h: 0 };
  private tabRects: { tab: ArchiveTab; rect: Rect }[] = [];
  private rowRects: { idx: number; rect: Rect }[] = [];
  private pointer = { x: -1, y: -1 };
  private pressed: Button | null = null;
  private bClose = new Button('CLOSE', () => this.onBack(), 'ghost', '', PAL.bone);

  constructor(private onBack: () => void) {}

  open(tab: ArchiveTab = 'dice'): void {
    this.tab = tab;
    this.selectedIndex = 0;
    this.scroll = 0;
    this.pressed = null;
    this.refreshData();
  }

  private refreshData(): void {
    this.archive = getArchive();
    this.unlocked = getUnlockedAchievements();
  }

  private entriesForTab(): CodexEntry[] {
    const a = this.archive;
    if (this.tab === 'dice') {
      return Object.keys(DICE).map(id => {
        const seen = a.dice.includes(id);
        const def = DICE[id];
        const info = infoFor('die', id);
        return {
          id,
          title: seen ? def.name : '???',
          subtitle: seen ? `TIER ${def.tier} · 1-${def.faces} · COST ◆${def.cost}` : 'UNDISCOVERED DIE',
          desc: seen ? def.desc : 'ENCOUNTER THIS DIE IN A RUN OR BLACK MARKET TO LOG IT.',
          color: seen ? info.color : PAL.gun4,
          discovered: seen,
          badge: seen ? `D${def.faces}` : '???',
          badgeColor: seen ? info.color : PAL.gun4,
          extraLines: seen && def.wearsOut ? [{ text: 'WEARS OUT: LOSES 1 FACE PER NODE.', color: PAL.amber }] : [],
        };
      });
    }

    if (this.tab === 'artifacts') {
      const arts: CodexEntry[] = Object.keys(ARTIFACTS).map(id => {
        const seen = a.artifacts.includes(id);
        const def = ARTIFACTS[id];
        const info = infoFor('artifact', id);
        return {
          id,
          title: seen ? def.name : '???',
          subtitle: seen ? `TIER ${def.tier}${def.junk ? ' · JUNK' : ''} · COST ◆${def.cost}` : 'UNDISCOVERED CYBERARTIFACT',
          desc: seen ? def.desc : 'SPOT THIS CYBERARTIFACT IN THE BLACK MARKET TO LOG IT.',
          color: seen ? info.color : PAL.gun4,
          discovered: seen,
          badge: seen ? `T${def.tier}` : '???',
          badgeColor: seen ? info.color : PAL.gun4,
          extraLines: [],
        };
      });
      const eds: CodexEntry[] = Object.keys(EDITIONS).map(id => {
        const seen = a.editions.includes(id);
        const def = EDITIONS[id];
        const col = editionColor(id);
        return {
          id: `ed:${id}`,
          title: seen ? `${def.name} EDITION` : '??? EDITION',
          subtitle: seen ? `STAMP [${def.tag}] · PRICE ×${def.priceScale}` : 'UNDISCOVERED EDITION STAMP',
          desc: seen ? def.desc : 'RARE STAMP FOUND ON MARKET CYBERARTIFACTS.',
          color: seen ? col : PAL.gun4,
          discovered: seen,
          badge: seen ? def.tag : '???',
          badgeColor: seen ? col : PAL.gun4,
          extraLines: [],
        };
      });
      return [...arts, ...eds];
    }

    if (this.tab === 'abilities') {
      return Object.keys(ABILITIES).map(id => {
        const seen = a.abilities.includes(id);
        const def = ABILITIES[id];
        const info = infoFor('ability', id);
        return {
          id,
          title: seen ? def.name : '???',
          subtitle: seen ? `TIER ${def.tier}${def.junk ? ' · JUNK' : ''} · COST ◆${def.cost}` : 'UNDISCOVERED ABILITY',
          desc: seen ? def.desc : 'FIND THIS ABILITY IN THE BLACK MARKET TO LOG IT.',
          color: seen ? info.color : PAL.gun4,
          discovered: seen,
          badge: seen ? `T${def.tier}` : '???',
          badgeColor: seen ? info.color : PAL.gun4,
          extraLines: seen ? [{ text: `${def.charges} CHARGE PER NODE`, color: PAL.cyan }] : [],
        };
      });
    }

    if (this.tab === 'bosses') {
      return BOSS_IDS.map(id => {
        const met = a.bossesMet.includes(id);
        const beaten = a.bossesBeaten.includes(id);
        const def = BOSSES[id];
        const voice = BOSS_VOICES[id];
        const status = beaten ? 'BEATEN' : met ? 'MET' : '???';
        const statusColor = beaten ? PAL.lime : met ? PAL.amber : PAL.gun4;
        return {
          id,
          title: met ? def.name : '???',
          subtitle: met ? `PERSONA: ${voice?.persona ?? def.name}` : 'UNDISCOVERED BOSS PROTOCOL',
          desc: met ? def.rule : 'REACH NODE 5 OF A CORPORATE SERVER TO IDENTIFY THIS PROTOCOL.',
          color: beaten ? PAL.lime : met ? PAL.red : PAL.gun4,
          discovered: met,
          badge: status,
          badgeColor: statusColor,
          extraLines: met && voice
            ? [
                { text: `STATUS: ${beaten ? 'PROTOCOL DEFEATED' : 'ENCOUNTERED - NOT YET BEATEN'}`, color: statusColor },
                { text: `RULE: ${voice.rule.name}`, color: PAL.amber },
              ]
            : [],
        };
      });
    }

    // medals (achievements)
    return ACHIEVEMENT_LIST.map((def: AchievementDef) => {
      const at = this.unlocked[def.id];
      const earned = typeof at === 'number';
      const hidden = Boolean(def.secret && !earned);
      const dateStr = earned ? new Date(at).toISOString().slice(0, 10) : '';
      return {
        id: def.id,
        title: hidden ? '??? CLASSIFIED' : def.name,
        subtitle: earned ? `UNLOCKED ${dateStr}` : hidden ? 'SECRET CONTRACT' : 'LOCKED CONTRACT',
        desc: hidden ? 'HIDDEN OBJECTIVE - DISCOVER THROUGH PLAY.' : def.desc,
        color: earned ? PAL.lime : PAL.gun4,
        discovered: earned,
        badge: earned ? 'DONE' : hidden ? 'SEC' : 'LOCK',
        badgeColor: earned ? PAL.lime : hidden ? PAL.violet : PAL.gun4,
        extraLines: [{ text: `TRIGGER: ${def.at.toUpperCase()}`, color: PAL.dust }],
      };
    });
  }

  private tabCounter(tab: ArchiveTab): string {
    const c = archiveCounts(this.archive);
    if (tab === 'dice') return `${c.dice.seen}/${c.dice.total}`;
    if (tab === 'artifacts') return `${c.artifacts.seen}/${c.artifacts.total}`;
    if (tab === 'abilities') return `${c.abilities.seen}/${c.abilities.total}`;
    if (tab === 'bosses') return `${c.bosses.beaten}/${c.bosses.total}`;
    return `${Object.keys(this.unlocked).length}/${ACHIEVEMENT_LIST.length}`;
  }

  private setTab(next: ArchiveTab): void {
    if (this.tab === next) return;
    this.tab = next;
    this.selectedIndex = 0;
    this.scroll = 0;
  }

  private moveSelection(delta: number, entriesCount: number, listH: number): void {
    if (entriesCount <= 0) return;
    this.selectedIndex = Math.max(0, Math.min(entriesCount - 1, this.selectedIndex + delta));
    const rowH = 14;
    const itemTop = this.selectedIndex * rowH;
    if (itemTop < this.scroll) this.scroll = itemTop;
    else if (itemTop + rowH > this.scroll + listH) this.scroll = itemTop + rowH - listH;
  }

  wheel(dy: number): void {
    this.scroll -= dy * 0.5;
  }

  key(k: string): boolean {
    if (k === 'Escape' || k === 'Backspace') {
      this.onBack();
      return true;
    }
    const tabIdx = ARCHIVE_TABS.findIndex(t => t.id === this.tab);
    if (k === 'ArrowLeft' || k === 'a' || k === 'A') {
      this.setTab(ARCHIVE_TABS[(tabIdx - 1 + ARCHIVE_TABS.length) % ARCHIVE_TABS.length].id);
      return true;
    }
    if (k === 'ArrowRight' || k === 'd' || k === 'D' || k === 'Tab') {
      this.setTab(ARCHIVE_TABS[(tabIdx + 1) % ARCHIVE_TABS.length].id);
      return true;
    }
    if (/^[1-5]$/.test(k)) {
      this.setTab(ARCHIVE_TABS[Number(k) - 1].id);
      return true;
    }
    const count = this.entriesForTab().length;
    if (k === 'ArrowDown' || k === 's' || k === 'S') {
      this.moveSelection(1, count, 180);
      return true;
    }
    if (k === 'ArrowUp' || k === 'w' || k === 'W') {
      this.moveSelection(-1, count, 180);
      return true;
    }
    return false;
  }

  pointerMove(x: number, y: number): void {
    this.pointer = { x, y };
    updateButtonsHover([this.bClose], x, y);
  }

  pointerDown(x: number, y: number): boolean {
    this.pointer = { x, y };
    if (this.panelRect.w > 0 && !inRect(this.panelRect, x, y)) {
      this.onBack();
      return true;
    }
    const btn = pressButtons([this.bClose], x, y);
    if (btn) { this.pressed = btn; return true; }

    for (const t of this.tabRects) {
      if (inRect(t.rect, x, y)) {
        this.setTab(t.tab);
        return true;
      }
    }
    for (const r of this.rowRects) {
      if (inRect(r.rect, x, y)) {
        this.selectedIndex = r.idx;
        return true;
      }
    }
    return true;
  }

  pointerUp(): void {
    releaseButton(this.pressed, this.pointer.x, this.pointer.y);
    this.pressed = null;
  }

  draw(ctx: CanvasRenderingContext2D, vw: number, vh: number, time: number): void {
    this.tabRects = [];
    this.rowRects = [];

    drawScrim(ctx, vw, vh);
    const pw = Math.min(512, vw - 20);
    const ph = Math.min(320, vh - 16);
    const x = Math.round((vw - pw) / 2);
    const y = Math.round((vh - ph) / 2);
    this.panelRect = { x, y, w: pw, h: ph };

    panel(ctx, this.panelRect, { fill: PAL.gun1, edge: PAL.gun3 });
    drawText(ctx, 'ARCHIVE CODEX', x + 10, y + 7, { color: PAL.cyan, scale: 2 });
    this.bClose.visible = true;
    this.bClose.layout(x + pw - 50, y + 6, 42, 15).draw(ctx, time);

    // Career telemetry bar
    const a = this.archive;
    const statsLine = `RUNS ${a.totalRuns} · BREACHES ${a.totalBreaches} · BEST ${fmt(a.bestScore)} · TOP SRV ${a.highestServer} · HIT ${fmt(a.biggestHit)}`;
    drawText(ctx, fit(statsLine, pw - 20), x + 10, y + 25, { color: PAL.dust, shadow: null });

    // Tabs row
    const tabY = y + 36;
    const gap = 4;
    const tabW = Math.floor((pw - 20 - gap * (ARCHIVE_TABS.length - 1)) / ARCHIVE_TABS.length);
    ARCHIVE_TABS.forEach((t, i) => {
      const tr: Rect = { x: x + 10 + i * (tabW + gap), y: tabY, w: tabW, h: 20 };
      this.tabRects.push({ tab: t.id, rect: tr });
      const active = this.tab === t.id;
      panel(ctx, tr, {
        fill: active ? mix(PAL.gun2, PAL.cyan, 0.22) : PAL.void,
        edge: active ? PAL.cyan : PAL.gun3,
        shadow: false,
      });
      drawText(ctx, t.label, tr.x + tr.w / 2, tr.y + 3, {
        color: active ? PAL.cyan : PAL.boneDim,
        align: 'center',
        shadow: null,
      });
      drawText(ctx, this.tabCounter(t.id), tr.x + tr.w / 2, tr.y + 11, {
        color: active ? PAL.amber : PAL.gun4,
        align: 'center',
        shadow: null,
      });
    });

    const entries = this.entriesForTab();
    if (this.selectedIndex >= entries.length) this.selectedIndex = Math.max(0, entries.length - 1);

    const bodyY = tabY + 25;
    const bodyH = Math.max(60, ph - (bodyY - y) - 18);
    const listW = Math.round((pw - 26) * 0.52);
    const detailW = pw - 26 - listW;
    const listRect: Rect = { x: x + 10, y: bodyY, w: listW, h: bodyH };
    const detailRect: Rect = { x: x + 10 + listW + 6, y: bodyY, w: detailW, h: bodyH };

    // Left list
    panel(ctx, listRect, { fill: PAL.void, edge: PAL.gun3, shadow: false });
    const rowH = 14;
    const innerH = listRect.h - 6;
    this.maxScroll = Math.max(0, entries.length * rowH - innerH);
    this.scroll = Math.max(0, Math.min(this.maxScroll, this.scroll));

    ctx.save();
    ctx.beginPath();
    ctx.rect(listRect.x + 2, listRect.y + 3, listRect.w - 8, innerH);
    ctx.clip();

    entries.forEach((entry, idx) => {
      const ry = listRect.y + 3 + idx * rowH - this.scroll;
      if (ry + rowH < listRect.y + 3 || ry > listRect.y + 3 + innerH) return;
      const rr: Rect = { x: listRect.x + 4, y: ry, w: listRect.w - 11, h: rowH - 1 };
      this.rowRects.push({ idx, rect: rr });
      const sel = idx === this.selectedIndex;
      if (sel) {
        ctx.fillStyle = mix(PAL.void, PAL.cyan, 0.2);
        ctx.fillRect(rr.x, rr.y, rr.w, rr.h);
      }
      const prefix = sel ? '▶ ' : '  ';
      drawText(ctx, fit(prefix + entry.title, rr.w - 36), rr.x + 2, rr.y + 3, {
        color: sel ? PAL.bone : entry.discovered ? entry.color : PAL.gun4,
        shadow: null,
      });
      drawText(ctx, entry.badge, rr.x + rr.w - 3, rr.y + 3, {
        color: entry.badgeColor,
        align: 'right',
        shadow: null,
      });
    });

    ctx.restore();
    drawScrollbar(ctx, listRect.x + listRect.w - 5, listRect.y + 3, innerH, this.scroll, this.maxScroll);

    // Right inspector card
    panel(ctx, detailRect, { fill: PAL.void, edge: PAL.gun3, shadow: false });
    const item = entries[this.selectedIndex];
    if (item) {
      const dx = detailRect.x + 8;
      const dw = detailRect.w - 16;
      let dy = detailRect.y + 8;

      const titleScale = measure(px(item.title), 2) <= dw ? 2 : 1;
      drawText(ctx, fit(item.title, dw, titleScale), dx, dy, { color: item.color, scale: titleScale });
      dy += titleScale === 2 ? 18 : 11;

      drawText(ctx, fit(item.subtitle, dw), dx, dy, { color: PAL.amber, shadow: null });
      dy += 12;

      ctx.fillStyle = PAL.gun2;
      ctx.fillRect(dx, dy, dw, 1);
      dy += 7;

      for (const line of wrap(px(item.desc), dw)) {
        if (dy > detailRect.y + detailRect.h - 24) break;
        drawText(ctx, line, dx, dy, { color: item.discovered ? PAL.bone : PAL.dust, shadow: null });
        dy += 10;
      }

      dy += 4;
      for (const extra of item.extraLines) {
        for (const line of wrap(px(extra.text), dw)) {
          if (dy > detailRect.y + detailRect.h - 12) break;
          drawText(ctx, line, dx, dy, { color: extra.color, shadow: null });
          dy += 10;
        }
      }
    }

    if (this.tab === 'artifacts') {
      const c = archiveCounts(this.archive);
      drawText(ctx, `EDITIONS ${c.editions.seen}/${c.editions.total}`, detailRect.x + detailRect.w - 8, detailRect.y + detailRect.h - 11, {
        color: PAL.violet,
        align: 'right',
        shadow: null,
      });
    }

    drawText(ctx, 'LEFT/RIGHT TABS · UP/DOWN BROWSE · ESC BACK', x + pw / 2, y + ph - 11, {
      color: PAL.gun4,
      align: 'center',
      shadow: null,
    });
  }
}

// ============================================================================
// 3. SeedModal
// ============================================================================

export const MAX_CUSTOM_SEED = 16;

export interface SeedModalCallbacks {
  onStart: (seed: string) => void;
  onCancel: () => void;
}

export class SeedModal implements MetaView {
  readonly typing = true;

  private seed = '';
  private status = '';
  private panelRect: Rect = { x: 0, y: 0, w: 0, h: 0 };
  private pointer = { x: -1, y: -1 };
  private pressed: Button | null = null;

  private bRandom = new Button('RANDOM', () => { this.seed = randomSeed(); this.status = ''; }, 'ghost', '', PAL.cyan);
  private bPaste = new Button('PASTE', () => void this.pasteFromClipboard(), 'ghost', '', PAL.bone);
  private bClear = new Button('CLEAR', () => { this.seed = ''; this.status = ''; }, 'ghost', '', PAL.dust);
  private bStart = new Button('JACK IN', () => this.confirm(), 'primary', 'ENTER', PAL.lime);
  private bCancel = new Button('CANCEL', () => this.callbacks.onCancel(), 'secondary', '', PAL.bone);

  constructor(private callbacks: SeedModalCallbacks) {}

  open(initialSeed = ''): void {
    this.seed = normaliseSeed(initialSeed, MAX_CUSTOM_SEED);
    this.status = '';
    this.pressed = null;
  }

  private buttons(): Button[] {
    return [this.bRandom, this.bPaste, this.bClear, this.bStart, this.bCancel];
  }

  private confirm(): void {
    const finalSeed = normaliseSeed(this.seed, MAX_CUSTOM_SEED) || randomSeed();
    this.seed = finalSeed;
    this.callbacks.onStart(finalSeed);
  }

  private async pasteFromClipboard(): Promise<void> {
    const text = await readClipboardText();
    if (text === null) {
      this.status = 'CLIPBOARD BLOCKED - TYPE SEED OR CTRL+V';
      return;
    }
    this.paste(text);
  }

  paste(text: string): boolean {
    const clean = normaliseSeed(text, MAX_CUSTOM_SEED);
    if (!clean) return false;
    this.seed = clean;
    this.status = '';
    return true;
  }

  wheel(_dy: number): void {
    // Non-scrolling modal.
  }

  key(k: string, ctrlOrMeta = false): boolean {
    if (ctrlOrMeta && (k === 'v' || k === 'V')) {
      void this.pasteFromClipboard();
      return true;
    }
    if (k === 'Escape') { this.callbacks.onCancel(); return true; }
    if (k === 'Enter') { this.confirm(); return true; }
    if (k === 'Backspace') { this.seed = this.seed.slice(0, -1); this.status = ''; return true; }
    if (k === 'Delete') { this.seed = ''; this.status = ''; return true; }
    if (k === 'Tab') { this.seed = randomSeed(); this.status = ''; return true; }
    if (k.length === 1 && !ctrlOrMeta) {
      const ch = k === ' ' ? '-' : k.toUpperCase();
      if (/^[A-Z0-9-]$/.test(ch) && this.seed.length < MAX_CUSTOM_SEED) {
        this.seed += ch;
        this.status = '';
        return true;
      }
    }
    return true;
  }

  pointerMove(x: number, y: number): void {
    this.pointer = { x, y };
    updateButtonsHover(this.buttons(), x, y);
  }

  pointerDown(x: number, y: number): boolean {
    this.pointer = { x, y };
    if (this.panelRect.w > 0 && !inRect(this.panelRect, x, y)) {
      this.callbacks.onCancel();
      return true;
    }
    this.pressed = pressButtons(this.buttons(), x, y);
    return true;
  }

  pointerUp(): void {
    releaseButton(this.pressed, this.pointer.x, this.pointer.y);
    this.pressed = null;
  }

  draw(ctx: CanvasRenderingContext2D, vw: number, vh: number, time: number): void {
    drawScrim(ctx, vw, vh);
    const pw = Math.min(340, vw - 24);
    const ph = 156;
    const x = Math.round((vw - pw) / 2);
    const y = Math.round((vh - ph) / 2);
    this.panelRect = { x, y, w: pw, h: ph };

    panel(ctx, this.panelRect, { fill: PAL.gun1, edge: PAL.cyan });
    drawText(ctx, 'CUSTOM SEED', x + pw / 2, y + 10, { color: PAL.cyan, scale: 2, align: 'center' });
    drawText(ctx, 'A-Z, 0-9, DASH (UP TO 16 CHARS)', x + pw / 2, y + 29, {
      color: PAL.dust,
      align: 'center',
      shadow: null,
    });

    // Seed input box
    const box: Rect = { x: x + 16, y: y + 43, w: pw - 32, h: 28 };
    panel(ctx, box, { fill: PAL.void, edge: PAL.cyan, shadow: false });
    const caret = Math.sin(time * 7) > 0 && this.seed.length < MAX_CUSTOM_SEED ? '_' : '';
    const valueText = this.seed ? this.seed + caret : (caret || 'BLANK = RANDOM');
    const textScale = measure(valueText, 2) <= box.w - 16 ? 2 : 1;
    drawText(ctx, valueText, box.x + box.w / 2, box.y + (textScale === 2 ? 7 : 10), {
      color: this.seed ? PAL.bone : PAL.gun4,
      scale: textScale,
      align: 'center',
      shadow: null,
    });
    drawText(ctx, `${this.seed.length}/${MAX_CUSTOM_SEED}`, box.x + box.w - 4, box.y + box.h + 3, {
      color: PAL.gun4,
      align: 'right',
      shadow: null,
    });

    // Utility buttons
    const utilY = y + 81;
    const utilW = Math.floor((pw - 32 - 12) / 3);
    this.bRandom.layout(x + 16, utilY, utilW, 16).draw(ctx, time);
    this.bPaste.layout(x + 16 + utilW + 6, utilY, utilW, 16).draw(ctx, time);
    this.bClear.layout(x + 16 + (utilW + 6) * 2, utilY, utilW, 16).draw(ctx, time);

    if (this.status) {
      drawText(ctx, fit(this.status, pw - 24), x + pw / 2, utilY + 20, {
        color: PAL.amber,
        align: 'center',
        shadow: null,
      });
    }

    // Primary buttons
    const actY = y + ph - 36;
    const actW = Math.floor((pw - 32 - 8) / 2);
    this.bStart.layout(x + 16, actY, actW, 24).draw(ctx, time);
    this.bCancel.layout(x + 16 + actW + 8, actY, actW, 24).draw(ctx, time);
  }
}

// ============================================================================
// 4. HandleModal
// ============================================================================

export interface HandleSubmitOutcome {
  ok: boolean;
  rank?: number | null;
  message?: string;
}

export interface HandleModalSummary {
  score?: number;
  server?: number;
  node?: number;
  difficulty?: string;
  handle?: string;
}

export interface HandleModalCallbacks {
  onSubmit: (handle: string) => Promise<HandleSubmitOutcome | void> | HandleSubmitOutcome | void;
  onClose: () => void;
}

type HandleState = 'idle' | 'submitting' | 'done' | 'error';

export class HandleModal implements MetaView {
  private handle = '';
  private summary: HandleModalSummary | null = null;
  private state: HandleState = 'idle';
  private statusText = '';
  private rank: number | null = null;

  private panelRect: Rect = { x: 0, y: 0, w: 0, h: 0 };
  private pointer = { x: -1, y: -1 };
  private pressed: Button | null = null;

  private bSubmit = new Button('POST SCORE', () => void this.submit(), 'primary', 'ENTER', PAL.lime);
  private bClose = new Button('SKIP', () => this.callbacks.onClose(), 'secondary', '', PAL.bone);

  constructor(private callbacks: HandleModalCallbacks) {}

  get typing(): boolean {
    return this.state === 'idle' || this.state === 'error';
  }

  open(summary: HandleModalSummary | null = null): void {
    this.summary = summary;
    this.handle = normaliseHandle(summary?.handle ?? getProfile().handle);
    this.state = 'idle';
    this.statusText = '';
    this.rank = null;
    this.pressed = null;
  }

  private buttons(): Button[] {
    return [this.bSubmit, this.bClose];
  }

  private async submit(): Promise<void> {
    if (this.state === 'submitting') return;
    if (this.state === 'done') {
      this.callbacks.onClose();
      return;
    }

    const clean = normaliseHandle(this.handle);
    if (!clean) {
      this.state = 'error';
      this.statusText = 'ENTER AT LEAST 1 CHARACTER';
      return;
    }

    this.handle = clean;
    saveProfile({ handle: clean });
    this.state = 'submitting';
    this.statusText = 'UPLOADING SCORE...';

    try {
      const outcome = await this.callbacks.onSubmit(clean);
      if (outcome && outcome.ok === false) {
        this.state = 'error';
        this.statusText = outcome.message || 'BOARD OFFLINE - COULD NOT POST';
        return;
      }
      this.state = 'done';
      this.rank = typeof outcome?.rank === 'number' ? outcome.rank : null;
      this.statusText = outcome?.message
        ?? (this.rank ? `RANK #${this.rank} ON BOARD` : 'SCORE POSTED TO GLOBAL BOARD');
    } catch {
      this.state = 'error';
      this.statusText = 'BOARD OFFLINE - TRY AGAIN';
    }
  }

  paste(text: string): boolean {
    if (!this.typing) return false;
    const clean = normaliseHandle(text);
    if (!clean) return false;
    this.handle = clean;
    if (this.state === 'error') { this.state = 'idle'; this.statusText = ''; }
    return true;
  }

  wheel(_dy: number): void {
    // Non-scrolling modal.
  }

  key(k: string, ctrlOrMeta = false): boolean {
    if (k === 'Escape') {
      if (this.state !== 'submitting') this.callbacks.onClose();
      return true;
    }
    if (this.state === 'done') {
      if (k === 'Enter' || k === ' ') { this.callbacks.onClose(); return true; }
      return true;
    }
    if (this.state === 'submitting') return true;
    if (ctrlOrMeta && (k === 'v' || k === 'V')) {
      void readClipboardText().then(t => { if (t) this.paste(t); });
      return true;
    }
    if (k === 'Enter') { void this.submit(); return true; }
    if (k === 'Backspace') {
      this.handle = this.handle.slice(0, -1);
      if (this.state === 'error') { this.state = 'idle'; this.statusText = ''; }
      return true;
    }
    if (k.length === 1 && !ctrlOrMeta) {
      const up = k.toUpperCase();
      if (/^[A-Z0-9 _-]$/.test(up) && this.handle.length < 16) {
        this.handle += up;
        if (this.state === 'error') { this.state = 'idle'; this.statusText = ''; }
        return true;
      }
    }
    return true;
  }

  pointerMove(x: number, y: number): void {
    this.pointer = { x, y };
    updateButtonsHover(this.buttons(), x, y);
  }

  pointerDown(x: number, y: number): boolean {
    this.pointer = { x, y };
    if (this.panelRect.w > 0 && !inRect(this.panelRect, x, y) && this.state !== 'submitting') {
      this.callbacks.onClose();
      return true;
    }
    this.pressed = pressButtons(this.buttons(), x, y);
    return true;
  }

  pointerUp(): void {
    releaseButton(this.pressed, this.pointer.x, this.pointer.y);
    this.pressed = null;
  }

  draw(ctx: CanvasRenderingContext2D, vw: number, vh: number, time: number): void {
    drawScrim(ctx, vw, vh);
    const pw = Math.min(340, vw - 24);
    const ph = 166;
    const x = Math.round((vw - pw) / 2);
    const y = Math.round((vh - ph) / 2);
    this.panelRect = { x, y, w: pw, h: ph };

    const edge = this.state === 'done' ? PAL.lime : this.state === 'error' ? PAL.red : PAL.amber;
    panel(ctx, this.panelRect, { fill: PAL.gun1, edge });
    drawText(ctx, 'RUNNER CALLSIGN', x + pw / 2, y + 10, { color: PAL.amber, scale: 2, align: 'center' });

    if (this.summary && typeof this.summary.score === 'number') {
      const bits: string[] = [`SCORE ${fmt(this.summary.score)}`];
      if (this.summary.server) bits.push(`S${this.summary.server}N${this.summary.node ?? 1}`);
      if (this.summary.difficulty) bits.push(DIFF_SHORT[this.summary.difficulty] ?? this.summary.difficulty.toUpperCase());
      drawText(ctx, fit(bits.join(' · '), pw - 24), x + pw / 2, y + 29, {
        color: PAL.cyan,
        align: 'center',
        shadow: null,
      });
    } else {
      drawText(ctx, 'IDENTIFY YOURSELF FOR THE GLOBAL BOARD', x + pw / 2, y + 29, {
        color: PAL.dust,
        align: 'center',
        shadow: null,
      });
    }

    const box: Rect = { x: x + 16, y: y + 45, w: pw - 32, h: 28 };
    panel(ctx, box, {
      fill: PAL.void,
      edge: this.state === 'done' ? PAL.lime : PAL.cyan,
      shadow: false,
    });
    const caret = this.typing && Math.sin(time * 7) > 0 && this.handle.length < 16 ? '_' : '';
    const shown = this.handle ? this.handle + caret : (caret || 'TYPE HANDLE');
    const scale = measure(shown, 2) <= box.w - 14 ? 2 : 1;
    drawText(ctx, shown, box.x + box.w / 2, box.y + (scale === 2 ? 7 : 10), {
      color: this.handle ? PAL.bone : PAL.gun4,
      scale,
      align: 'center',
      shadow: null,
    });
    drawText(ctx, `${this.handle.length}/16`, box.x + box.w - 4, box.y + box.h + 3, {
      color: PAL.gun4,
      align: 'right',
      shadow: null,
    });

    // Status message
    const statusY = y + 88;
    if (this.statusText) {
      const sColor = this.state === 'done' ? PAL.lime
        : this.state === 'error' ? PAL.red : PAL.cyan;
      drawText(ctx, fit(this.statusText, pw - 24), x + pw / 2, statusY, {
        color: sColor,
        align: 'center',
      });
    } else {
      drawText(ctx, 'SAVED LOCALLY - NEVER REQUIRED TO PLAY', x + pw / 2, statusY, {
        color: PAL.gun4,
        align: 'center',
        shadow: null,
      });
    }

    // Buttons
    const actY = y + ph - 36;
    if (this.state === 'done') {
      this.bSubmit.visible = true;
      this.bSubmit.enabled = true;
      this.bSubmit.label = 'DONE';
      this.bSubmit.color = PAL.lime;
      this.bSubmit.layout(x + pw / 2 - 58, actY, 116, 24).draw(ctx, time);
      this.bClose.visible = false;
    } else {
      const bw = Math.floor((pw - 32 - 8) / 2);
      this.bSubmit.visible = true;
      this.bSubmit.enabled = this.state !== 'submitting';
      this.bSubmit.label = this.state === 'error' ? 'RETRY' : 'POST SCORE';
      this.bSubmit.color = PAL.lime;
      this.bSubmit.layout(x + 16, actY, bw, 24).draw(ctx, time);

      this.bClose.visible = true;
      this.bClose.enabled = this.state !== 'submitting';
      this.bClose.label = 'SKIP';
      this.bClose.layout(x + 16 + bw + 8, actY, bw, 24).draw(ctx, time);
    }
  }
}

// ============================================================================
// 5. NodeMapView
// ============================================================================

export type NodeMapMode = 'inspect' | 'migrate';

export interface NodeMapOpenOptions {
  mode?: NodeMapMode;
  fromCorp?: string;
  previousServer?: number;
}

/** Draw a 7x7 pixel node icon (checkmark if breached, skull if boss, rack otherwise). */
function drawCompactNodeIcon(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  color: string,
  isBoss: boolean,
  breached: boolean,
): void {
  ctx.fillStyle = color;
  if (breached) {
    ctx.fillRect(x, y + 3, 1, 2);
    ctx.fillRect(x + 1, y + 4, 1, 2);
    ctx.fillRect(x + 2, y + 5, 1, 1);
    ctx.fillRect(x + 3, y + 3, 1, 2);
    ctx.fillRect(x + 4, y + 2, 1, 2);
    ctx.fillRect(x + 5, y + 1, 1, 2);
    ctx.fillRect(x + 6, y, 1, 2);
    return;
  }
  if (isBoss) {
    // 7x7 pixel skull icon
    ctx.fillRect(x + 1, y, 5, 1);
    ctx.fillRect(x, y + 1, 7, 3);
    ctx.fillRect(x + 1, y + 4, 5, 2);
    ctx.fillRect(x + 2, y + 6, 1, 1);
    ctx.fillRect(x + 4, y + 6, 1, 1);
    ctx.fillStyle = PAL.void;
    ctx.fillRect(x + 1, y + 2, 2, 1);
    ctx.fillRect(x + 4, y + 2, 2, 1);
    ctx.fillRect(x + 3, y + 4, 1, 1);
    return;
  }
  // 7x7 server blade icon
  ctx.fillRect(x, y, 7, 2);
  ctx.fillRect(x, y + 3, 7, 2);
  ctx.fillRect(x, y + 6, 7, 1);
  ctx.fillStyle = PAL.void;
  ctx.fillRect(x + 1, y + 1, 1, 1);
  ctx.fillRect(x + 1, y + 4, 1, 1);
}

export class NodeMapView implements MetaView {
  isOpen = false;
  mode: NodeMapMode = 'inspect';

  private state: RunState | null = null;
  private fromCorp = '';
  private previousServer = 0;
  private panelRect: Rect = { x: 0, y: 0, w: 0, h: 0 };
  private pointer = { x: -1, y: -1 };
  private pressed: Button | null = null;
  private bAction = new Button('CLOSE', () => this.close(), 'secondary', '', PAL.cyan);

  constructor(private onClose?: () => void) {}

  open(source: Run | RunState, opts: NodeMapOpenOptions = {}): void {
    const s = 'state' in source ? source.state : source;
    this.state = s;
    this.mode = opts.mode ?? 'inspect';
    this.previousServer = opts.previousServer ?? Math.max(1, s.server - 1);
    this.fromCorp = opts.fromCorp ?? corpName(this.previousServer);
    this.isOpen = true;
    this.pressed = null;

    if (this.mode === 'migrate') {
      this.bAction.label = 'JACK IN';
      this.bAction.variant = 'primary';
      this.bAction.color = PAL.lime;
    } else {
      this.bAction.label = 'CLOSE';
      this.bAction.variant = 'secondary';
      this.bAction.color = PAL.cyan;
    }
  }

  close(): void {
    if (!this.isOpen) return;
    this.isOpen = false;
    this.pressed = null;
    this.onClose?.();
  }

  wheel(_dy: number): void {
    // Non-scrolling compact map.
  }

  key(k: string): boolean {
    if (!this.isOpen) return false;
    if (k === 'Escape') { this.close(); return true; }
    if (this.mode === 'inspect' && (k === 'm' || k === 'M')) { this.close(); return true; }
    if (this.mode === 'migrate' && (k === ' ' || k === 'Enter')) { this.close(); return true; }
    return false;
  }

  pointerMove(x: number, y: number): void {
    if (!this.isOpen) return;
    this.pointer = { x, y };
    updateButtonsHover([this.bAction], x, y);
  }

  pointerDown(x: number, y: number): boolean {
    if (!this.isOpen) return false;
    this.pointer = { x, y };
    if (this.panelRect.w > 0 && !inRect(this.panelRect, x, y)) {
      this.close();
      return true;
    }
    this.pressed = pressButtons([this.bAction], x, y);
    return true;
  }

  pointerUp(): void {
    releaseButton(this.pressed, this.pointer.x, this.pointer.y);
    this.pressed = null;
  }

  draw(ctx: CanvasRenderingContext2D, vw: number, vh: number, time: number): void {
    if (!this.isOpen || !this.state) return;
    const s = this.state;
    const corp = corpFor(s.server);
    const cName = corpName(s.server);
    const tagline = CORP_VOICES[corp.id]?.tagline ?? '';
    const diff = DIFFICULTIES[s.difficulty] ?? difficultyOf(s.difficulty);
    const diffColor = DIFF_COLORS[diff.id] ?? PAL.cyan;
    const bossId = s.node === BOSS_NODE && s.enemy.boss ? s.enemy.boss : bossFor(s.server, s.seed);
    const bossName = BOSS_NAMES[bossId] ?? bossId.toUpperCase();
    const bossPersona = BOSS_VOICES[bossId]?.persona ?? bossName;
    const bossRule = BOSSES[bossId]?.rule ?? '';

    drawScrim(ctx, vw, vh);
    const pw = Math.min(470, vw - 20);
    const ph = this.mode === 'migrate' ? Math.min(252, vh - 16) : Math.min(226, vh - 16);
    const x = Math.round((vw - pw) / 2);
    const y = Math.round((vh - ph) / 2);
    this.panelRect = { x, y, w: pw, h: ph };

    const accent = this.mode === 'migrate' ? PAL.lime : s.node === BOSS_NODE ? PAL.red : PAL.cyan;
    panel(ctx, this.panelRect, { fill: PAL.gun1, edge: accent });

    // Header: Server + Corp + Tagline
    const pad = 10;
    const header = `SERVER ${s.server} · ${cName}`;
    const titleScale = measure(header, 2) <= pw - 140 ? 2 : 1;
    drawText(ctx, fit(header, pw - 140, titleScale), x + pad, y + (titleScale === 2 ? 8 : 10), {
      color: accent,
      scale: titleScale,
    });
    drawText(ctx, fit(tagline, pw - 140), x + pad, y + (titleScale === 2 ? 25 : 20), {
      color: PAL.dust,
      shadow: null,
    });
    drawText(ctx, diff.name, x + pw - pad, y + 9, { color: diffColor, align: 'right' });
    drawText(ctx, `SEED ${s.seed}`, x + pw - pad, y + 20, { color: PAL.gun4, align: 'right', shadow: null });

    let curY = y + 36;
    ctx.fillStyle = PAL.gun3;
    ctx.fillRect(x + pad, curY, pw - pad * 2, 1);
    curY += 6;

    // Migration summary strip
    if (this.mode === 'migrate') {
      const migBox: Rect = { x: x + pad, y: curY, w: pw - pad * 2, h: 24 };
      panel(ctx, migBox, { fill: mix(PAL.void, PAL.lime, 0.14), edge: PAL.lime, shadow: false });
      const route = `SERVER ${this.previousServer} (${this.fromCorp}) → SERVER ${s.server} (${cName})`;
      drawText(ctx, fit(route, migBox.w - 12), migBox.x + 6, migBox.y + 4, { color: PAL.lime, shadow: null });
      drawText(ctx, `BREACHED ${s.stats.nodes} NODES · SCRAP ◆${s.scrap} · FIREWALLS ESCALATED`, migBox.x + 6, migBox.y + 14, {
        color: PAL.boneDim,
        shadow: null,
      });
      curY += 30;
    }

    // 5-Node visual map
    const mapW = pw - pad * 2;
    const gap = 12;
    const cardW = Math.floor((mapW - gap * (NODES_PER_SERVER - 1)) / NODES_PER_SERVER);
    const cardH = 66;
    const startX = x + pad + Math.floor((mapW - (cardW * NODES_PER_SERVER + gap * (NODES_PER_SERVER - 1))) / 2);

    // Connecting trace lines between nodes
    const midY = curY + Math.floor(cardH / 2);
    for (let i = 0; i < NODES_PER_SERVER - 1; i++) {
      const lx = startX + i * (cardW + gap) + cardW;
      const breached = i + 1 < s.node || (i + 1 === s.node && s.phase === 'breached');
      const lineColor = breached ? PAL.lime : i + 1 === s.node ? PAL.cyan : PAL.gun3;
      ctx.fillStyle = lineColor;
      ctx.fillRect(lx, midY - 1, gap, 2);
      const pulsePos = Math.floor(((time * 18 + i * 3) % Math.max(1, gap - 2)));
      ctx.fillStyle = breached ? '#ffffff' : lineColor;
      ctx.fillRect(lx + pulsePos, midY - 1, 2, 2);
    }

    // Draw each of the 5 nodes
    for (let i = 1; i <= NODES_PER_SERVER; i++) {
      const nx = startX + (i - 1) * (cardW + gap);
      const nr: Rect = { x: nx, y: curY, w: cardW, h: cardH };
      const isBoss = i === BOSS_NODE;
      const isBreached = i < s.node || (i === s.node && s.phase === 'breached');
      const isCurrent = i === s.node && !isBreached;

      const nodeEdge = isBreached ? PAL.lime
        : isCurrent ? (isBoss ? PAL.red : PAL.cyan)
          : isBoss ? mix(PAL.red, PAL.gun3, 0.45) : PAL.gun3;
      const nodeFill = isBreached ? mix(PAL.void, PAL.lime, 0.14)
        : isCurrent ? mix(PAL.void, isBoss ? PAL.red : PAL.cyan, 0.2)
          : isBoss ? mix(PAL.void, PAL.red, 0.08) : PAL.void;

      if (isCurrent) {
        const pulse = 0.4 + 0.5 * (0.5 + 0.5 * Math.sin(time * 6));
        ctx.strokeStyle = isBoss ? `rgba(255,77,94,${pulse.toFixed(2)})` : `rgba(71,229,255,${pulse.toFixed(2)})`;
        ctx.lineWidth = 1;
        ctx.strokeRect(nr.x - 1.5, nr.y - 1.5, nr.w + 3, nr.h + 3);
      }

      panel(ctx, nr, { fill: nodeFill, edge: nodeEdge, shadow: false });
      drawText(ctx, `N${i}`, nr.x + 4, nr.y + 4, { color: isCurrent ? PAL.bone : PAL.gun4, shadow: null });
      drawCompactNodeIcon(ctx, nr.x + nr.w - 11, nr.y + 4, nodeEdge, isBoss, isBreached);

      const label = isBoss ? 'BOSS' : isCurrent && s.enemy.name ? s.enemy.name : corp.nodes[(i - 1) % corp.nodes.length];
      drawText(ctx, fit(label, nr.w - 6), nr.x + nr.w / 2, nr.y + 21, {
        color: isBreached ? PAL.bone : isCurrent ? '#ffffff' : isBoss ? PAL.red : PAL.dust,
        align: 'center',
        shadow: null,
      });

      const hpVal = isCurrent ? `${fmt(s.enemy.hp)}/${fmt(s.enemy.max)}` : fmt(nodeHP(s.server, i, s.difficulty, curveFor(s)));
      drawText(ctx, fit(hpVal, nr.w - 6), nr.x + nr.w / 2, nr.y + 34, {
        color: isBreached ? PAL.gun4 : PAL.boneDim,
        align: 'center',
        shadow: null,
      });

      const statusTxt = isBreached ? 'BREACHED' : isCurrent ? (s.phase === 'shop' ? 'NEXT' : 'ACTIVE') : isBoss ? 'PROTOCOL' : 'LOCKED';
      drawText(ctx, statusTxt, nr.x + nr.w / 2, nr.y + 52, {
        color: nodeEdge,
        align: 'center',
        shadow: null,
      });
    }

    curY += cardH + 8;

    // Boss protocol strip
    const bossBox: Rect = { x: x + pad, y: curY, w: mapW, h: 38 };
    panel(ctx, bossBox, { fill: mix(PAL.void, PAL.red, 0.12), edge: mix(PAL.red, PAL.gun3, 0.35), shadow: false });
    drawText(ctx, fit(`NODE 5 BOSS: ${bossName} (${bossPersona})`, bossBox.w - 12), bossBox.x + 6, bossBox.y + 5, {
      color: PAL.red,
      shadow: null,
    });
    const ruleLines = wrap(px(bossRule), bossBox.w - 12).slice(0, 2);
    ruleLines.forEach((line, i) => {
      drawText(ctx, line, bossBox.x + 6, bossBox.y + 16 + i * 9, { color: PAL.boneDim, shadow: null });
    });

    // Action button
    const btnW = 128;
    const btnH = 22;
    this.bAction.layout(x + Math.round((pw - btnW) / 2), y + ph - btnH - 9, btnW, btnH).draw(ctx, time);
  }
}
