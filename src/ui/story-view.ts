/**
 * Story Mode Contract Board UI (`StoryView`).
 *
 * Canvas-drawn pixel dossier board displaying all six corporate contracts with
 * locked / available / completed badges, corporate colour accents, animated
 * target boss CRT previews, scripted node chains, starting rig loadouts, and
 * GHOST briefing excerpts. Driven by keyboard (arrows/WASD, 1-6, Enter, Esc)
 * and mouse (hover + click).
 *
 * Uses only basic ASCII glyphs present in `src/ui/pixel-font.ts`.
 */
import { ABILITIES } from '../engine/abilities';
import { ARTIFACTS } from '../engine/artifacts';
import { DICE } from '../engine/dice';
import { difficultyOf } from '../engine/difficulty';
import { CORPS } from '../engine/world';
import { BOSS_VOICES } from '../content/boss-voices';
import { CONTRACTS, type StoryContract } from '../content/contracts';
import { completedContracts, isContractDone, isContractUnlocked } from '../app/story';
import { corpThemeFor } from '../render/bench/corp-theme';
import { PAL, mix } from '../render/palette';
import { SCREEN_H, SCREEN_W, drawMachineFace, drawNoSignal, faceCanvas } from '../render/portraits/faces';
import { Button, inRect, panel, type Rect } from './kit';
import { drawText, measure, wrap } from './pixel-font';

export type ContractStatus = 'completed' | 'available' | 'locked';
export type StoryFeedback = 'move' | 'select' | 'deny' | 'back';

const DIFF_COLORS: Record<string, string> = {
  'script-kiddie': PAL.lime,
  'pen-tester': PAL.cyan,
  'black-hat': PAL.amber,
  'nation-state': PAL.red,
};

/** Status badge for a contract given current persisted progress. */
export function contractStatus(contract: StoryContract, unlockAll = false): ContractStatus {
  if (isContractDone(contract.id)) return 'completed';
  if (isContractUnlocked(contract.id, unlockAll)) return 'available';
  return 'locked';
}

/** Concise uppercase readout of a starting dice pool, e.g. `3X D6, D8, VIRUS`. */
export function summarizeDice(diceIds: readonly string[]): string {
  if (!diceIds.length) return 'NONE';
  const order: string[] = [];
  const counts = new Map<string, number>();
  for (const id of diceIds) {
    if (!counts.has(id)) order.push(id);
    counts.set(id, (counts.get(id) ?? 0) + 1);
  }
  return order
    .map(id => {
      const n = counts.get(id) ?? 1;
      const shortName = shortDieLabel(id);
      return n > 1 ? `${n}X ${shortName}` : shortName;
    })
    .join(', ');
}

function shortDieLabel(id: string): string {
  const def = DICE[id];
  if (!def) return id.toUpperCase();
  if (/^d\d+$/i.test(id)) return id.toUpperCase();
  return def.name.replace(/\s+DIE$/i, '');
}

/** Concise uppercase readout of starting artifacts or abilities. */
export function summarizeCatalog(
  ids: readonly string[],
  catalog: Record<string, { name: string }>,
): string {
  if (!ids.length) return 'NONE';
  return ids.map(id => catalog[id]?.name ?? id.toUpperCase()).join(', ');
}

function corpDisplayName(corpId: string): string {
  return CORPS.find(c => c.id === corpId)?.name ?? corpId.toUpperCase();
}

/** Clip text cleanly to `maxWidth` with plain ASCII `...`. */
function fitLine(text: string, maxWidth: number, scale = 1): string {
  if (maxWidth <= 0) return '';
  if (measure(text, scale) <= maxWidth) return text;
  const ellipsis = '...';
  let lo = 0;
  let hi = text.length;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (measure(text.slice(0, mid).trimEnd() + ellipsis, scale) <= maxWidth) lo = mid;
    else hi = mid - 1;
  }
  return lo > 0 ? text.slice(0, lo).trimEnd() + ellipsis : ellipsis;
}

/** Crisp pixel corner brackets around a frame. */
function drawCornerBrackets(ctx: CanvasRenderingContext2D, r: Rect, color: string, len = 6): void {
  const { x, y, w, h } = r;
  ctx.fillStyle = color;
  ctx.fillRect(x, y, len, 1);
  ctx.fillRect(x, y, 1, len);
  ctx.fillRect(x + w - len, y, len, 1);
  ctx.fillRect(x + w - 1, y, 1, len);
  ctx.fillRect(x, y + h - 1, len, 1);
  ctx.fillRect(x, y + h - len, 1, len);
  ctx.fillRect(x + w - len, y + h - 1, len, 1);
  ctx.fillRect(x + w - 1, y + h - len, 1, len);
}

export class StoryView {
  index = 0;
  unlockAll = false;

  private hoverCard = -1;
  private cardRects: Rect[] = [];
  private panelRect: Rect = { x: 0, y: 0, w: 0, h: 0 };
  private elapsed = 0;
  private denyFlash = 0;
  private faceBuf: HTMLCanvasElement | null = null;

  private bAccept: Button;
  private bBack: Button;

  constructor(
    private onAccept: (contract: StoryContract) => void,
    private onBack: () => void,
    private feedback: (kind: StoryFeedback) => void = () => {},
  ) {
    this.bAccept = new Button('ACCEPT CONTRACT', () => this.acceptSelected(), 'primary', '', PAL.lime);
    this.bBack = new Button('BACK', () => this.close(), 'secondary', '', PAL.bone);
  }

  /** Currently focused contract dossier. */
  get selected(): StoryContract {
    return CONTRACTS[this.index] ?? CONTRACTS[0];
  }

  /** Open the contract board, focusing the first uncompleted unlocked dossier. */
  open(opts: { unlockAll?: boolean } = {}): void {
    if (opts.unlockAll !== undefined) this.unlockAll = opts.unlockAll;
    this.elapsed = 0;
    this.denyFlash = 0;
    this.hoverCard = -1;
    this.bAccept.hover = false;
    this.bAccept.pressed = false;
    this.bBack.hover = false;
    this.bBack.pressed = false;
    const nextIdx = CONTRACTS.findIndex(c => contractStatus(c, this.unlockAll) === 'available');
    this.index = nextIdx >= 0 ? nextIdx : 0;
  }

  /** Move dossier selection by `delta` (wrapping around all 6 contracts). */
  move(delta: number): void {
    if (!CONTRACTS.length) return;
    const next = (this.index + delta + CONTRACTS.length) % CONTRACTS.length;
    if (next !== this.index) {
      this.index = next;
      this.denyFlash = 0;
      this.feedback('move');
    }
  }

  /** Select a specific dossier index (0..5). */
  select(i: number): void {
    if (i < 0 || i >= CONTRACTS.length) return;
    if (i !== this.index) {
      this.index = i;
      this.denyFlash = 0;
      this.feedback('move');
    }
  }

  /** Attempt to launch the currently selected contract. Returns true if accepted. */
  acceptSelected(): boolean {
    const c = this.selected;
    if (!isContractUnlocked(c.id, this.unlockAll)) {
      this.denyFlash = 0.5;
      this.feedback('deny');
      return false;
    }
    this.feedback('select');
    this.onAccept(c);
    return true;
  }

  private close(): void {
    this.feedback('back');
    this.onBack();
  }

  update(dt: number): void {
    const step = Math.max(0, dt);
    this.elapsed += step;
    if (this.denyFlash > 0) this.denyFlash = Math.max(0, this.denyFlash - step);
  }

  /** Keyboard handler: arrows/WASD select, 1-6 jump, Enter/Space accept, Esc/Backspace back. */
  key(k: string): boolean {
    if (k === 'ArrowUp' || k === 'w' || k === 'W' || k === 'ArrowLeft' || k === 'a' || k === 'A') {
      this.move(-1);
      return true;
    }
    if (k === 'ArrowDown' || k === 's' || k === 'S' || k === 'ArrowRight' || k === 'd' || k === 'D') {
      this.move(1);
      return true;
    }
    if (/^[1-6]$/.test(k)) {
      this.select(Number(k) - 1);
      return true;
    }
    if (k === 'Enter' || k === ' ') {
      this.acceptSelected();
      return true;
    }
    if (k === 'Escape' || k === 'Backspace') {
      this.close();
      return true;
    }
    return false;
  }

  /** Hover tracking. Returns true when hovering an interactive card or button. */
  pointerMove(x: number, y: number): boolean {
    const prevCard = this.hoverCard;
    this.hoverCard = this.cardRects.findIndex(r => inRect(r, x, y));
    if (this.hoverCard >= 0 && this.hoverCard !== prevCard) this.feedback('move');
    this.bAccept.hover = inRect(this.bAccept.rect, x, y);
    this.bBack.hover = inRect(this.bBack.rect, x, y);
    return this.hoverCard >= 0 || (this.bAccept.hover && this.bAccept.enabled) || this.bBack.hover;
  }

  /** Click handler. Returns true when the event was consumed. */
  pointerDown(x: number, y: number): boolean {
    if (this.bAccept.rect.w > 0 && inRect(this.bAccept.rect, x, y)) {
      this.bAccept.pressed = this.bAccept.enabled;
      this.acceptSelected();
      return true;
    }
    if (this.bBack.rect.w > 0 && inRect(this.bBack.rect, x, y)) {
      this.bBack.pressed = true;
      this.close();
      return true;
    }
    const cardIdx = this.cardRects.findIndex(r => inRect(r, x, y));
    if (cardIdx >= 0) {
      this.select(cardIdx);
      return true;
    }
    if (this.panelRect.w > 0 && !inRect(this.panelRect, x, y)) {
      this.close();
      return true;
    }
    return this.panelRect.w > 0;
  }

  pointerUp(): void {
    this.bAccept.pressed = false;
    this.bBack.pressed = false;
  }

  // ---- Drawing -------------------------------------------------------------

  draw(ctx: CanvasRenderingContext2D, vw: number, vh: number, time: number): void {
    const compact = vw < 580 || vh < 320;
    const enter = 0.4 + 0.6 * Math.min(1, this.elapsed * 7);

    ctx.save();
    ctx.fillStyle = `rgba(11,10,18,${(0.86 * enter).toFixed(2)})`;
    ctx.fillRect(0, 0, vw, vh);

    const pw = Math.min(compact ? 540 : 604, vw - 16);
    const ph = Math.min(compact ? 284 : 336, vh - 16);
    const px = Math.round((vw - pw) / 2);
    const py = Math.round((vh - ph) / 2);
    this.panelRect = { x: px, y: py, w: pw, h: ph };

    const selected = this.selected;
    const selectedTheme = corpThemeFor(selected.corpId);
    const selectedStatus = contractStatus(selected, this.unlockAll);
    const frameAccent = selectedStatus === 'locked' ? PAL.gun4 : selectedTheme.accent;

    ctx.globalAlpha = enter;
    panel(ctx, this.panelRect, { fill: PAL.gun1, edge: mix(PAL.gun3, frameAccent, 0.45) });
    this.drawBackdropGrid(ctx, this.panelRect, time);
    drawCornerBrackets(ctx, this.panelRect, frameAccent, compact ? 5 : 7);

    const pad = compact ? 8 : 10;
    const headerH = compact ? 24 : 34;
    const footerH = 14;
    this.drawHeader(ctx, px, py, pw, pad, headerH, compact);

    const bodyY = py + headerH + 5;
    const bodyH = ph - headerH - footerH - 10;
    const innerW = pw - pad * 2;
    const colGap = compact ? 8 : 10;
    const listW = Math.round(innerW * (compact ? 0.4 : 0.39));
    const detailX = px + pad + listW + colGap;
    const detailW = innerW - listW - colGap;

    this.drawRoster(ctx, px + pad, bodyY, listW, bodyH, compact, time);
    this.drawDossier(ctx, detailX, bodyY, detailW, bodyH, selected, selectedStatus, compact, time);

    drawText(
      ctx,
      'ARROWS SELECT - ENTER ACCEPT - ESC BACK',
      px + pw / 2,
      py + ph - 11,
      { color: PAL.gun4, align: 'center', shadow: null },
    );

    ctx.restore();
  }

  private drawBackdropGrid(ctx: CanvasRenderingContext2D, r: Rect, time: number): void {
    ctx.save();
    ctx.fillStyle = 'rgba(58,55,71,0.14)';
    for (let x = r.x + 16; x < r.x + r.w - 4; x += 16) ctx.fillRect(x, r.y + 2, 1, r.h - 4);
    for (let y = r.y + 16; y < r.y + r.h - 4; y += 16) ctx.fillRect(r.x + 2, y, r.w - 4, 1);
    const scanY = r.y + 2 + Math.floor((time * 18) % Math.max(1, r.h - 6));
    ctx.fillStyle = 'rgba(71,229,255,0.04)';
    ctx.fillRect(r.x + 2, scanY, r.w - 4, 2);
    ctx.restore();
  }

  private drawHeader(
    ctx: CanvasRenderingContext2D,
    px: number,
    py: number,
    pw: number,
    pad: number,
    headerH: number,
    compact: boolean,
  ): void {
    const doneIds = new Set(completedContracts());
    const cleared = doneIds.size;

    if (compact) {
      drawText(ctx, 'STORY CONTRACTS', px + pad, py + 6, { color: PAL.amber });
      drawText(ctx, `CLEARED ${cleared} / ${CONTRACTS.length}`, px + pw - pad, py + 6, {
        color: cleared === CONTRACTS.length ? PAL.lime : PAL.bone,
        align: 'right',
      });
      this.drawProgressPips(ctx, px + pw - pad - CONTRACTS.length * 10 + 2, py + 16, doneIds);
    } else {
      drawText(ctx, 'STORY CONTRACTS', px + pad, py + 6, { color: PAL.amber, scale: 2 });
      drawText(ctx, 'CORPORATE DOSSIERS - FIXED RIG OPERATIONS', px + pad, py + 23, {
        color: PAL.dust,
        shadow: null,
      });
      drawText(ctx, `CLEARED ${cleared} / ${CONTRACTS.length}`, px + pw - pad, py + 7, {
        color: cleared === CONTRACTS.length ? PAL.lime : PAL.bone,
        align: 'right',
      });
      this.drawProgressPips(ctx, px + pw - pad - CONTRACTS.length * 11 + 3, py + 19, doneIds);
    }

    ctx.fillStyle = PAL.gun3;
    ctx.fillRect(px + pad, py + headerH - 1, pw - pad * 2, 1);
  }

  private drawProgressPips(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    doneIds: ReadonlySet<string>,
  ): void {
    CONTRACTS.forEach((c, i) => {
      const done = doneIds.has(c.id);
      const unlocked = isContractUnlocked(c.id, this.unlockAll);
      const theme = corpThemeFor(c.corpId);
      const px = x + i * 11;
      ctx.fillStyle = PAL.void;
      ctx.fillRect(px - 1, y - 1, 10, 7);
      ctx.fillStyle = done ? theme.accent : unlocked ? PAL.gun4 : PAL.gun2;
      ctx.fillRect(px, y, 8, 5);
      if (done) {
        ctx.fillStyle = mix(theme.accent, '#ffffff', 0.4);
        ctx.fillRect(px, y, 8, 1);
      }
    });
  }

  private drawRoster(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    w: number,
    h: number,
    compact: boolean,
    time: number,
  ): void {
    const gap = compact ? 3 : 4;
    const count = CONTRACTS.length;
    const cardH = Math.floor((h - gap * (count - 1)) / count);
    this.cardRects = [];

    CONTRACTS.forEach((c, i) => {
      const r: Rect = { x, y: y + i * (cardH + gap), w, h: cardH };
      this.cardRects.push(r);

      const status = contractStatus(c, this.unlockAll);
      const theme = corpThemeFor(c.corpId);
      const sel = i === this.index;
      const hov = i === this.hoverCard;
      const accent = status === 'locked' ? mix(theme.accent, PAL.gun3, 0.7) : theme.accent;

      const fill = sel
        ? mix(PAL.gun1, accent, 0.22)
        : hov
          ? mix(PAL.gun1, accent, 0.1)
          : status === 'locked'
            ? PAL.void
            : mix(PAL.void, PAL.gun1, 0.75);
      const edge = sel
        ? mix(accent, '#ffffff', 0.2 + 0.15 * Math.sin(time * 6))
        : hov
          ? accent
          : status === 'completed'
            ? mix(PAL.lime, PAL.gun3, 0.45)
            : PAL.gun3;

      panel(ctx, r, { fill, edge, shadow: false });

      // Left corp colour bar
      ctx.fillStyle = accent;
      ctx.fillRect(r.x + 2, r.y + 2, 3, r.h - 4);

      const tx = r.x + 8;
      const rightX = r.x + r.w - 5;
      const badge = status === 'completed' ? '[DONE]' : status === 'available' ? '[OPEN]' : '[LOCK]';
      const badgeColor = status === 'completed' ? PAL.lime : status === 'available' ? PAL.cyan : PAL.gun4;
      const badgeW = measure(badge) + 4;

      const row1Y = r.y + (cardH >= 40 ? 5 : 4);
      const row2Y = r.y + (cardH >= 40 ? 17 : 14);
      const row3Y = r.y + (cardH >= 40 ? 29 : 24);

      const num = String(i + 1).padStart(2, '0');
      const marker = sel && Math.sin(time * 8) > 0 ? '> ' : '';
      const corpHead = `${marker}${num} ${corpDisplayName(c.corpId)}`;
      drawText(ctx, fitLine(corpHead, r.w - 14 - badgeW), tx, row1Y, {
        color: status === 'locked' ? PAL.gun4 : accent,
        shadow: null,
      });
      drawText(ctx, badge, rightX, row1Y, { color: badgeColor, align: 'right', shadow: null });

      drawText(ctx, fitLine(c.title, r.w - 14), tx, row2Y, {
        color: status === 'locked' ? PAL.dust : sel ? '#ffffff' : PAL.bone,
      });

      const bossPersona = BOSS_VOICES[c.bossId]?.persona ?? c.bossId.toUpperCase();
      const nodeTxt = `${c.nodes.length} NODES`;
      const nodeW = measure(nodeTxt) + 4;
      drawText(ctx, fitLine(bossPersona, r.w - 14 - nodeW), tx, row3Y, {
        color: status === 'locked' ? PAL.gun4 : mix(PAL.red, PAL.boneDim, 0.35),
        shadow: null,
      });
      drawText(ctx, nodeTxt, rightX, row3Y, {
        color: status === 'locked' ? PAL.gun3 : PAL.dust,
        align: 'right',
        shadow: null,
      });
    });
  }

  private drawDossier(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    w: number,
    h: number,
    c: StoryContract,
    status: ContractStatus,
    compact: boolean,
    time: number,
  ): void {
    const theme = corpThemeFor(c.corpId);
    const locked = status === 'locked';
    const accent = locked ? PAL.gun4 : theme.accent;

    panel(ctx, { x, y, w, h }, {
      fill: mix(PAL.void, PAL.gun1, 0.55),
      edge: mix(PAL.gun3, accent, 0.5),
      shadow: false,
    });

    const pad = compact ? 6 : 8;
    const ix = x + pad;
    const iw = w - pad * 2;
    let cy = y + (compact ? 5 : 6);

    // 1. Dossier Header + Boss CRT Portrait
    const headH = compact ? 42 : 56;
    const showFace = !compact && iw >= 280;
    const faceW = 64;
    const faceH = 48;
    const headTextW = showFace ? iw - faceW - 12 : iw;

    const num = String(this.index + 1).padStart(2, '0');
    const diff = difficultyOf(c.difficulty);
    const diffColor = DIFF_COLORS[diff.id] ?? PAL.cyan;

    drawText(ctx, fitLine(`DOSSIER ${num} / CODENAME: ${c.codename}`, headTextW), ix, cy, {
      color: locked ? PAL.dust : theme.accent,
      shadow: null,
    });

    const titleScale = !compact && measure(c.title, 2) <= headTextW ? 2 : 1;
    drawText(ctx, fitLine(c.title, headTextW, titleScale), ix, cy + 10, {
      color: locked ? PAL.boneDim : PAL.bone,
      scale: titleScale,
    });

    const metaY = cy + (titleScale === 2 ? 27 : 20);
    const corpName = corpDisplayName(c.corpId);
    drawText(ctx, fitLine(`${corpName} - ${diff.name}`, headTextW), ix, metaY, {
      color: locked ? PAL.gun4 : diffColor,
      shadow: null,
    });

    const statusLineY = metaY + 10;
    const statusLabel = status === 'completed'
      ? 'STATUS: COMPLETED'
      : status === 'available'
        ? 'STATUS: AVAILABLE'
        : 'STATUS: LOCKED';
    const statusColor = status === 'completed' ? PAL.lime : status === 'available' ? PAL.cyan : PAL.red;
    drawText(ctx, statusLabel, ix, statusLineY, { color: statusColor, shadow: null });

    if (showFace) {
      this.drawBossPortrait(ctx, ix + iw - faceW - 2, cy + 2, faceW, faceH, c.bossId, locked, time);
    }

    cy += headH + (compact ? 4 : 5);

    // 2. Target Boss & Scripted Node Chain
    const bossH = compact ? 50 : 62;
    const bossBox: Rect = { x: ix, y: cy, w: iw, h: bossH };
    panel(ctx, bossBox, {
      fill: mix(PAL.void, PAL.red, locked ? 0.04 : 0.1),
      edge: locked ? PAL.gun3 : mix(PAL.red, PAL.gun3, 0.35),
      shadow: false,
    });

    const bossVoice = BOSS_VOICES[c.bossId];
    const bossPersona = bossVoice?.persona ?? c.bossId.toUpperCase();
    const bossProto = bossVoice?.protocol ?? c.bossId.toUpperCase();
    const nodesTxt = `${c.nodes.length} NODES`;
    const nodesW = measure(nodesTxt) + 6;
    drawText(ctx, fitLine(`TARGET: ${bossPersona} (${bossProto})`, iw - 12 - nodesW), ix + 6, cy + 5, {
      color: locked ? PAL.dust : PAL.red,
    });
    drawText(ctx, nodesTxt, ix + iw - 6, cy + 5, { color: PAL.amber, align: 'right', shadow: null });

    const rulePlain = bossVoice ? `${bossVoice.rule.name}: ${bossVoice.rule.plain}` : '';
    const ruleLines = wrap(rulePlain, iw - 12).slice(0, compact ? 1 : 2);
    ruleLines.forEach((line, idx) => {
      drawText(ctx, line, ix + 6, cy + 16 + idx * 9, { color: PAL.boneDim, shadow: null });
    });

    const chainY = cy + bossH - (compact ? 15 : 18);
    this.drawNodeChain(ctx, ix + 6, chainY, iw - 12, c, locked, theme.accent);

    cy += bossH + (compact ? 4 : 5);

    // 3. Starting Loadout Summary
    const rigH = compact ? 38 : 48;
    const rigBox: Rect = { x: ix, y: cy, w: iw, h: rigH };
    panel(ctx, rigBox, { fill: PAL.void, edge: PAL.gun3, shadow: false });

    drawText(ctx, 'STARTING LOADOUT', ix + 6, cy + 4, { color: PAL.cyan, shadow: null });
    drawText(ctx, `SCRAP: ${c.startingScrap}`, ix + iw - 6, cy + 4, {
      color: PAL.amber,
      align: 'right',
      shadow: null,
    });

    const diceTxt = `DICE: ${summarizeDice(c.startingDice)}`;
    drawText(ctx, fitLine(diceTxt, iw - 12), ix + 6, cy + 15, { color: PAL.bone, shadow: null });

    const artSummary = summarizeCatalog(c.startingArtifacts, ARTIFACTS);
    const abilSummary = summarizeCatalog(c.startingAbilities, ABILITIES);
    if (compact) {
      const gear = `ART: ${artSummary} / ABIL: ${abilSummary}`;
      drawText(ctx, fitLine(gear, iw - 12), ix + 6, cy + 26, { color: PAL.boneDim, shadow: null });
    } else {
      drawText(ctx, fitLine(`ARTIFACTS: ${artSummary}`, iw - 12), ix + 6, cy + 26, {
        color: PAL.magenta,
        shadow: null,
      });
      drawText(ctx, fitLine(`ABILITIES: ${abilSummary}`, iw - 12), ix + 6, cy + 37, {
        color: PAL.violet,
        shadow: null,
      });
    }

    cy += rigH + (compact ? 4 : 5);

    // 4. GHOST Briefing Excerpt & Reward
    const btnH = compact ? 22 : 24;
    const btnY = y + h - btnH - (compact ? 5 : 6);
    const briefH = Math.max(36, btnY - cy - (compact ? 4 : 5));
    const briefBox: Rect = { x: ix, y: cy, w: iw, h: briefH };
    const flash = this.denyFlash > 0 && Math.floor(time * 20) % 2 === 0;
    const briefEdge = locked
      ? (flash ? PAL.red : PAL.amber)
      : mix(PAL.lime, PAL.gun3, 0.35);

    panel(ctx, briefBox, {
      fill: mix(PAL.void, locked ? PAL.amber : PAL.lime, 0.05),
      edge: briefEdge,
      shadow: false,
    });

    if (locked) {
      const prev = CONTRACTS[Math.max(0, this.index - 1)];
      drawText(ctx, '[LOCKED] CLEARANCE REQUIRED', ix + 6, cy + 4, {
        color: flash ? PAL.red : PAL.amber,
        shadow: null,
      });
      const reqText = `COMPLETE ${prev.title} (${corpDisplayName(prev.corpId)}) TO UNLOCK THIS CONTRACT.`;
      const maxLines = Math.max(1, Math.floor((briefH - 24) / 9));
      wrap(reqText, iw - 12).slice(0, maxLines).forEach((ln, idx) => {
        drawText(ctx, ln, ix + 6, cy + 15 + idx * 9, { color: PAL.boneDim, shadow: null });
      });
    } else {
      drawText(ctx, '[GHOST] BRIEFING', ix + 6, cy + 4, { color: PAL.lime, shadow: null });
      const excerpt = c.briefing.slice(0, 2).join(' ');
      const maxLines = Math.max(1, Math.floor((briefH - 25) / 9));
      wrap(excerpt, iw - 12).slice(0, maxLines).forEach((ln, idx) => {
        drawText(ctx, ln, ix + 6, cy + 15 + idx * 9, { color: PAL.bone, shadow: null });
      });
    }

    drawText(ctx, fitLine(c.rewardLabel, iw - 12), ix + 6, cy + briefH - 10, {
      color: status === 'completed' ? PAL.lime : PAL.amber,
      shadow: null,
    });

    // 5. Action Buttons
    const backW = compact ? 58 : 66;
    const acceptW = iw - backW - 8;
    this.bAccept.label = locked ? 'LOCKED' : 'ACCEPT CONTRACT';
    this.bAccept.enabled = !locked;
    this.bAccept.color = locked ? PAL.gun4 : theme.accent;
    this.bAccept.pulse = locked ? 0 : 0.65;
    this.bAccept.layout(ix, btnY, acceptW, btnH).draw(ctx, time);
    this.bBack.layout(ix + acceptW + 8, btnY, backW, btnH).draw(ctx, time);
  }

  private drawBossPortrait(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    w: number,
    h: number,
    bossId: string,
    locked: boolean,
    time: number,
  ): void {
    // CRT bezel
    ctx.fillStyle = PAL.void;
    ctx.fillRect(x - 2, y - 2, w + 4, h + 4);
    ctx.fillStyle = PAL.gun3;
    ctx.fillRect(x - 1, y - 1, w + 2, h + 2);
    ctx.fillStyle = '#000000';
    ctx.fillRect(x, y, w, h);

    if (typeof document === 'undefined') return;
    this.faceBuf ??= faceCanvas();
    const bctx = this.faceBuf.getContext('2d');
    if (!bctx) return;
    if (locked) {
      drawNoSignal(bctx, SCREEN_W, SCREEN_H, time);
    } else {
      drawMachineFace(bctx, SCREEN_W, SCREEN_H, bossId, 'smug', time, false, { hp: null });
    }
    ctx.save();
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(this.faceBuf, 0, 0, SCREEN_W, SCREEN_H, x, y, w, h);
    ctx.restore();
  }

  private drawNodeChain(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    w: number,
    c: StoryContract,
    locked: boolean,
    accent: string,
  ): void {
    const count = c.nodes.length;
    const linkW = 10;
    const nodeH = 12;
    const nodeW = Math.max(24, Math.floor((w - linkW * (count - 1)) / count));
    const totalW = nodeW * count + linkW * (count - 1);
    const startX = x + Math.floor((w - totalW) / 2);

    c.nodes.forEach((node, i) => {
      const nx = startX + i * (nodeW + linkW);
      const isBoss = Boolean(node.boss);
      const edge = locked ? PAL.gun3 : isBoss ? PAL.red : mix(accent, PAL.gun3, 0.35);
      const fill = locked ? PAL.void : isBoss ? mix(PAL.void, PAL.red, 0.2) : mix(PAL.void, accent, 0.12);

      if (i > 0) {
        ctx.fillStyle = locked ? PAL.gun3 : isBoss ? PAL.red : accent;
        ctx.fillRect(nx - linkW, y + Math.floor(nodeH / 2), linkW, 2);
      }

      ctx.fillStyle = edge;
      ctx.fillRect(nx, y, nodeW, nodeH);
      ctx.fillStyle = fill;
      ctx.fillRect(nx + 1, y + 1, nodeW - 2, nodeH - 2);

      const label = isBoss ? `N${i + 1} BOSS` : `NODE ${i + 1}`;
      drawText(ctx, fitLine(label, nodeW - 4), nx + nodeW / 2, y + 3, {
        color: locked ? PAL.gun4 : isBoss ? PAL.red : PAL.bone,
        align: 'center',
        shadow: null,
      });
    });
  }
}
