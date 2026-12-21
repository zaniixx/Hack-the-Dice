/**
 * The corporate network map & server migration overlay.
 *
 * Two modes share one canvas-drawn overlay:
 * - 'inspect': opened on demand (M or clicking the node pips) to view the
 *   5-node corporate topology, breached progress, boss protocol preview, and
 *   an intercepted corp transmission.
 * - 'migrate': shown when advancing from Server N to Server N+1, animating
 *   trace hops across a segmented backbone cable into the next corporation.
 */
import type { Run } from '../engine/run';
import { BOSS_NODE, NODES_PER_SERVER, curveFor, nodeHP } from '../engine/difficulty';
import { Rng } from '../engine/rng';
import { BOSS_NAMES, bossFor, corpFor, corpName } from '../engine/world';
import { BOSS_VOICES } from '../content/boss-voices';
import { CORP_VOICES, pickCorpLine, type CorpEvent } from '../content/corp-voices';
import { PAL, mix } from '../render/palette';
import { drawText, measure, wrap } from './pixel-font';
import { Button, fmt, inRect, panel, type Rect } from './kit';

export type NodeMapMode = 'inspect' | 'migrate';
export type NodeStatus = 'breached' | 'current' | 'locked';

export interface TopologyNode {
  index: number;
  name: string;
  isBoss: boolean;
  status: NodeStatus;
  hp: number;
}

export interface ServerTopology {
  server: number;
  corpId: string;
  corpName: string;
  corpTagline: string;
  bossId: string;
  bossName: string;
  bossPersona: string;
  bossRuleName: string;
  bossRulePlain: string;
  nodes: TopologyNode[];
}

const DIFF_COLORS: Record<string, string> = {
  'script-kiddie': PAL.lime,
  'pen-tester': PAL.cyan,
  'black-hat': PAL.amber,
  'nation-state': PAL.red,
};

/**
 * Pure helper: derive the 5-node network topology for the run's current server.
 * Never mutates the run or advances its RNG streams.
 */
export function buildServerTopology(run: Run): ServerTopology {
  const s = run.state;
  const server = s.server;
  const corp = corpFor(server, s.corps);
  const cName = corpName(server, s.corps);
  const corpVoice = CORP_VOICES[corp.id];
  const bossId = s.node === BOSS_NODE && s.enemy.boss
    ? s.enemy.boss
    : bossFor(server, s.seed);
  const bossVoice = BOSS_VOICES[bossId];
  const bossName = BOSS_NAMES[bossId] ?? bossVoice?.protocol ?? bossId.toUpperCase();
  const bossPersona = bossVoice?.persona ?? bossName;
  const bossRuleName = bossVoice?.rule.name ?? '';
  const bossRulePlain = bossVoice?.rule.plain ?? '';

  // Deterministic non-boss node names from the corp pool; keep the active node
  // synced with run.state.enemy.name when currently fighting a non-boss node.
  const activeRegularName = s.node < BOSS_NODE && s.phase !== 'shop' && !s.enemy.boss && s.enemy.name
    ? s.enemy.name
    : null;
  const shuffled = Rng.stream(s.seed, `topology:${server}`).shuffle([...corp.nodes]);
  const pool = activeRegularName ? shuffled.filter(n => n !== activeRegularName) : shuffled;
  let poolCursor = 0;

  const nodes: TopologyNode[] = [];
  for (let index = 1; index <= NODES_PER_SERVER; index++) {
    const isBoss = index === BOSS_NODE;
    let status: NodeStatus;
    if (index < s.node) {
      status = 'breached';
    } else if (index === s.node) {
      status = s.phase === 'breached' ? 'breached' : 'current';
    } else {
      status = 'locked';
    }

    let name: string;
    if (isBoss) {
      name = bossName;
    } else if (activeRegularName && index === s.node) {
      name = activeRegularName;
    } else {
      name = pool[poolCursor++] ?? corp.nodes[(index - 1) % corp.nodes.length];
    }

    nodes.push({
      index,
      name,
      isBoss,
      status,
      hp: nodeHP(server, index, s.difficulty, curveFor(s)),
    });
  }

  return {
    server,
    corpId: corp.id,
    corpName: cName,
    corpTagline: corpVoice?.tagline ?? '',
    bossId,
    bossName,
    bossPersona,
    bossRuleName,
    bossRulePlain,
    nodes,
  };
}

/** Clip text cleanly to maxWidth using '...' if it overflows. */
function fitLine(text: string, maxWidth: number, scale = 1): string {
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

/** Draw a small pixel-art server node icon (7x7). */
function drawNodeIcon(ctx: CanvasRenderingContext2D, x: number, y: number, color: string, isBoss: boolean, breached: boolean): void {
  ctx.fillStyle = color;
  if (breached) {
    // Pixel checkmark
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
    // Pixel skull / hazard crest (7x7)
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
  // Server rack blade (7x7)
  ctx.fillRect(x, y, 7, 2);
  ctx.fillRect(x, y + 3, 7, 2);
  ctx.fillRect(x, y + 6, 7, 1);
  ctx.fillStyle = PAL.void;
  ctx.fillRect(x + 1, y + 1, 1, 1);
  ctx.fillRect(x + 1, y + 4, 1, 1);
}

/** Draw crisp pixel corner brackets around a panel. */
function drawCornerBrackets(ctx: CanvasRenderingContext2D, r: Rect, color: string, len = 6): void {
  const { x, y, w, h } = r;
  ctx.fillStyle = color;
  // Top-left
  ctx.fillRect(x, y, len, 1);
  ctx.fillRect(x, y, 1, len);
  // Top-right
  ctx.fillRect(x + w - len, y, len, 1);
  ctx.fillRect(x + w - 1, y, 1, len);
  // Bottom-left
  ctx.fillRect(x, y + h - 1, len, 1);
  ctx.fillRect(x, y + h - len, 1, len);
  // Bottom-right
  ctx.fillRect(x + w - len, y + h - 1, len, 1);
  ctx.fillRect(x + w - 1, y + h - len, 1, len);
}

export class NodeMapView {
  open = false;
  mode: NodeMapMode = 'inspect';

  private elapsed = 0;
  private fromCorp = '';
  private corpLine = '';
  private lastCorpLine: string | null = null;
  private panelRect: Rect = { x: 0, y: 0, w: 0, h: 0 };
  private nodeRects: Rect[] = [];
  private hoverNode = -1;
  private actionBtn: Button;

  constructor() {
    this.actionBtn = new Button('CLOSE (M / ESC)', () => this.close(), 'secondary', '', PAL.cyan);
  }

  show(mode: NodeMapMode, run: Run, fromCorp?: string): void {
    this.open = true;
    this.mode = mode;
    this.elapsed = 0;
    this.hoverNode = -1;
    this.nodeRects = [];
    this.actionBtn.hover = false;
    this.actionBtn.pressed = false;

    const s = run.state;
    this.fromCorp = fromCorp ?? (s.server > 1 ? corpName(s.server - 1, s.corps) : corpName(1, s.corps));

    const corp = corpFor(s.server);
    const event: CorpEvent = mode === 'migrate' || s.node === 1 ? 'greet' : 'breach';
    const picked = pickCorpLine(corp.id, event, Math.random, this.lastCorpLine);
    this.corpLine = picked ?? CORP_VOICES[corp.id]?.tagline ?? 'SIGNAL INTERCEPTED.';
    this.lastCorpLine = picked;

    if (mode === 'migrate') {
      this.actionBtn.label = 'JACK IN (SPACE)';
      this.actionBtn.variant = 'primary';
      this.actionBtn.color = PAL.lime;
      this.actionBtn.pulse = 0.75;
    } else {
      this.actionBtn.label = 'CLOSE (M / ESC)';
      this.actionBtn.variant = 'secondary';
      this.actionBtn.color = PAL.cyan;
      this.actionBtn.pulse = 0;
    }
  }

  close(): void {
    this.open = false;
    this.actionBtn.hover = false;
    this.actionBtn.pressed = false;
    this.hoverNode = -1;
  }

  update(dt: number): void {
    if (!this.open) return;
    this.elapsed += Math.max(0, dt);
  }

  pointerMove(x: number, y: number): void {
    if (!this.open) return;
    this.actionBtn.hover = inRect(this.actionBtn.rect, x, y);
    this.hoverNode = this.nodeRects.findIndex(r => inRect(r, x, y));
  }

  pointerDown(x: number, y: number): boolean {
    if (!this.open) return false;
    if (inRect(this.actionBtn.rect, x, y)) {
      this.close();
      return true;
    }
    if (this.panelRect.w > 0 && !inRect(this.panelRect, x, y)) {
      this.close();
      return true;
    }
    // Consume clicks inside the modal panel so they don't fall through to the board.
    return true;
  }

  key(k: string): boolean {
    if (!this.open) return false;
    if (k === 'Escape') {
      this.close();
      return true;
    }
    if (this.mode === 'inspect' && (k === 'm' || k === 'M')) {
      this.close();
      return true;
    }
    if (this.mode === 'migrate' && (k === ' ' || k === 'Enter' || k === 'Space')) {
      this.close();
      return true;
    }
    return false;
  }

  draw(ctx: CanvasRenderingContext2D, w: number, h: number, run: Run, time: number): void {
    if (!this.open) return;
    const topo = buildServerTopology(run);
    const compact = h < 300 || w < 590;
    const enter = 0.35 + 0.65 * Math.min(1, this.elapsed * 6);

    ctx.save();
    // Backdrop scrim
    ctx.fillStyle = `rgba(11,10,18,${(0.86 * enter).toFixed(2)})`;
    ctx.fillRect(0, 0, w, h);

    // Main panel frame
    const pw = Math.min(compact ? 536 : 588, w - (compact ? 14 : 24));
    const ph = Math.min(compact ? 244 : 322, h - (compact ? 12 : 22));
    const px = Math.round((w - pw) / 2);
    const py = Math.round((h - ph) / 2);
    this.panelRect = { x: px, y: py, w: pw, h: ph };

    const onBoss = run.state.node === BOSS_NODE && this.mode === 'inspect';
    const frameAccent = this.mode === 'migrate' ? PAL.lime : onBoss ? PAL.red : PAL.cyan;

    ctx.globalAlpha = enter;
    panel(ctx, this.panelRect, { fill: PAL.gun1, edge: mix(PAL.gun3, frameAccent, 0.35) });
    this.drawGridBg(ctx, this.panelRect, time);
    drawCornerBrackets(ctx, this.panelRect, frameAccent, compact ? 5 : 7);

    if (this.mode === 'migrate') {
      this.drawMigrate(ctx, this.panelRect, topo, run, time, compact);
    } else {
      this.drawInspect(ctx, this.panelRect, topo, run, time, compact);
    }

    // Action button
    const btnW = compact ? 148 : 162;
    const btnH = compact ? 22 : 24;
    const btnX = Math.round(px + (pw - btnW) / 2);
    const btnY = py + ph - btnH - (compact ? 7 : 10);
    this.actionBtn.layout(btnX, btnY, btnW, btnH);
    this.actionBtn.draw(ctx, time);

    ctx.restore();
  }

  private drawGridBg(ctx: CanvasRenderingContext2D, r: Rect, time: number): void {
    ctx.save();
    ctx.fillStyle = 'rgba(58,55,71,0.16)';
    for (let x = r.x + 16; x < r.x + r.w - 4; x += 16) {
      ctx.fillRect(x, r.y + 2, 1, r.h - 4);
    }
    for (let y = r.y + 16; y < r.y + r.h - 4; y += 16) {
      ctx.fillRect(r.x + 2, y, r.w - 4, 1);
    }
    // Subtle moving horizontal scan bar
    const scanY = r.y + 2 + Math.floor((time * 22) % Math.max(1, r.h - 6));
    ctx.fillStyle = 'rgba(71,229,255,0.05)';
    ctx.fillRect(r.x + 2, scanY, r.w - 4, 2);
    ctx.restore();
  }

  private drawInspect(
    ctx: CanvasRenderingContext2D,
    r: Rect,
    topo: ServerTopology,
    run: Run,
    time: number,
    compact: boolean,
  ): void {
    const { x, y, w } = r;
    const pad = compact ? 8 : 12;
    const diff = run.difficulty;
    const diffColor = DIFF_COLORS[diff.id] ?? PAL.cyan;
    const breached = topo.nodes.filter(n => n.status === 'breached').length;
    const onBoss = run.state.node === BOSS_NODE;

    // 1. Header
    const headerTitle = `SERVER ${topo.server} · ${topo.corpName}`;
    if (compact) {
      drawText(ctx, fitLine(headerTitle, w - 160), x + pad, y + 7, { color: onBoss ? PAL.red : PAL.cyan });
      drawText(ctx, `TOPOLOGY · ${breached}/${NODES_PER_SERVER} BREACHED`, x + pad, y + 17, { color: PAL.dust, shadow: null });
      drawText(ctx, `SEC: ${diff.name}`, x + w - pad, y + 7, { color: diffColor, align: 'right' });
      drawText(ctx, `SEED ${run.state.seed}`, x + w - pad, y + 17, { color: PAL.gun4, align: 'right', shadow: null });
      ctx.fillStyle = PAL.gun3;
      ctx.fillRect(x + pad, y + 27, w - pad * 2, 1);
    } else {
      const titleScale = measure(headerTitle, 2) <= w - 180 ? 2 : 1;
      drawText(ctx, headerTitle, x + pad, y + (titleScale === 2 ? 9 : 12), {
        color: onBoss ? PAL.red : PAL.cyan,
        scale: titleScale,
      });
      drawText(ctx, `NETWORK TOPOLOGY · ${breached}/${NODES_PER_SERVER} BREACHED`, x + pad, y + 27, { color: PAL.dust, shadow: null });
      drawText(ctx, `SEC TIER: ${diff.name}`, x + w - pad, y + 10, { color: diffColor, align: 'right' });
      drawText(ctx, `SEED ${run.state.seed}`, x + w - pad, y + 24, { color: PAL.gun4, align: 'right', shadow: null });
      ctx.fillStyle = PAL.gun3;
      ctx.fillRect(x + pad, y + 38, w - pad * 2, 1);
    }

    // 2. Network Graph (5 staggered nodes + animated signal pulses)
    const graphTop = compact ? y + 36 : y + 52;
    const cardH = compact ? 64 : 80;
    const stagger = compact ? [-4, 4, -4, 4, 0] : [-7, 7, -6, 6, 0];
    this.drawTopologyGraph(ctx, x + pad, graphTop, w - pad * 2, cardH, stagger, topo, run, time, compact, false);

    // 3. Boss Intel Panel
    const bossY = compact ? y + 114 : y + 154;
    const bossH = compact ? 36 : 46;
    const bossBox: Rect = { x: x + pad, y: bossY, w: w - pad * 2, h: bossH };
    panel(ctx, bossBox, {
      fill: mix(PAL.void, PAL.red, onBoss ? 0.16 : 0.08),
      edge: onBoss ? PAL.red : mix(PAL.red, PAL.gun3, 0.45),
      shadow: false,
    });
    const bossTag = onBoss ? '[!] BOSS ENGAGED' : '[!] NODE 5 BOSS';
    const bossHeader = `${bossTag} · ${topo.bossName} (${topo.bossPersona})`;
    drawText(ctx, fitLine(bossHeader, bossBox.w - 12), bossBox.x + 6, bossBox.y + 5, {
      color: onBoss ? PAL.red : PAL.amber,
    });
    const ruleText = topo.bossRuleName ? `${topo.bossRuleName}: ${topo.bossRulePlain}` : topo.bossRulePlain;
    const ruleLines = wrap(ruleText, bossBox.w - 12).slice(0, compact ? 2 : 2);
    ruleLines.forEach((line, i) => {
      drawText(ctx, line, bossBox.x + 6, bossBox.y + 16 + i * 9, { color: PAL.boneDim, shadow: null });
    });

    // 4. Corp Flavor Transmission
    const corpY = bossY + bossH + (compact ? 5 : 8);
    const corpH = compact ? 36 : 48;
    const corpBox: Rect = { x: x + pad, y: corpY, w: w - pad * 2, h: corpH };
    panel(ctx, corpBox, { fill: PAL.void, edge: PAL.gun3, shadow: false });
    drawText(ctx, `▶ ${topo.corpName} INTERCEPT`, corpBox.x + 6, corpBox.y + 5, { color: PAL.amber, shadow: null });
    if (topo.corpTagline && measure(topo.corpTagline) < corpBox.w - 160) {
      drawText(ctx, topo.corpTagline, corpBox.x + corpBox.w - 6, corpBox.y + 5, {
        color: PAL.gun4,
        align: 'right',
        shadow: null,
      });
    }
    const txLines = wrap(`"${this.corpLine}"`, corpBox.w - 12).slice(0, compact ? 2 : 3);
    txLines.forEach((line, i) => {
      drawText(ctx, line, corpBox.x + 6, corpBox.y + 16 + i * 9, { color: PAL.boneDim, shadow: null });
    });
  }

  private drawMigrate(
    ctx: CanvasRenderingContext2D,
    r: Rect,
    topo: ServerTopology,
    run: Run,
    time: number,
    compact: boolean,
  ): void {
    const { x, y, w } = r;
    const pad = compact ? 8 : 12;
    const prevServer = Math.max(1, topo.server - 1);
    const trace = Math.min(1, this.elapsed / 1.35);

    // 1. Victory Banner: SERVER N BREACHED
    if (compact) {
      drawText(ctx, `SERVER ${prevServer} BREACHED · ${this.fromCorp}`, x + w / 2, y + 7, {
        color: PAL.lime,
        align: 'center',
      });
    } else {
      drawText(ctx, `SERVER ${prevServer} BREACHED`, x + w / 2, y + 10, {
        color: PAL.lime,
        scale: 2,
        align: 'center',
      });
      drawText(ctx, `${this.fromCorp} COMPROMISED · REROUTING BACKBONE`, x + w / 2, y + 28, {
        color: PAL.boneDim,
        align: 'center',
        shadow: null,
      });
    }

    // 2. Segmented Backbone Cable with Animated Trace Hops
    const cableY = compact ? y + 20 : y + 42;
    const cableH = compact ? 28 : 38;
    this.drawBackboneCable(ctx, x + pad, cableY, w - pad * 2, cableH, prevServer, topo.server, trace, time, compact);

    // 3. Destination Header: MIGRATING TO SERVER N+1 · <NEW CORP>
    const destY = cableY + cableH + (compact ? 5 : 8);
    const destText = `MIGRATING TO SERVER ${topo.server} · ${topo.corpName}`;
    const destScale = !compact && measure(destText, 2) <= w - pad * 2 ? 2 : 1;
    drawText(ctx, fitLine(destText, w - pad * 2, destScale), x + w / 2, destY, {
      color: PAL.cyan,
      scale: destScale,
      align: 'center',
    });
    const quoteY = destY + (destScale === 2 ? 17 : 10);
    const quoteLine = fitLine(`"${this.corpLine}"`, w - pad * 2 - 8);
    drawText(ctx, quoteLine, x + w / 2, quoteY, {
      color: PAL.boneDim,
      align: 'center',
      shadow: null,
    });

    // 4. 5 Fresh Target Nodes
    const graphTop = quoteY + (compact ? 16 : 20);
    const cardH = compact ? 54 : 68;
    const stagger = [0, 0, 0, 0, 0];
    this.drawTopologyGraph(ctx, x + pad, graphTop, w - pad * 2, cardH, stagger, topo, run, time, compact, true);

    // 5. Server Boss Protocol Threat Strip
    const bossY = graphTop + cardH + (compact ? 12 : 16);
    const bossH = compact ? 36 : 44;
    const bossBox: Rect = { x: x + pad, y: bossY, w: w - pad * 2, h: bossH };
    panel(ctx, bossBox, {
      fill: mix(PAL.void, PAL.red, 0.14),
      edge: PAL.red,
      shadow: false,
    });
    const bossTitle = `[!] BOSS PROTOCOL · ${topo.bossName} (${topo.bossPersona})`;
    drawText(ctx, fitLine(bossTitle, bossBox.w - 12), bossBox.x + 6, bossBox.y + 5, { color: PAL.red });
    const ruleText = topo.bossRuleName ? `${topo.bossRuleName}: ${topo.bossRulePlain}` : topo.bossRulePlain;
    wrap(ruleText, bossBox.w - 12).slice(0, 2).forEach((line, i) => {
      drawText(ctx, line, bossBox.x + 6, bossBox.y + 16 + i * 9, { color: PAL.boneDim, shadow: null });
    });
  }

  private drawBackboneCable(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    w: number,
    h: number,
    fromServer: number,
    toServer: number,
    trace: number,
    time: number,
    compact: boolean,
  ): void {
    panel(ctx, { x, y, w, h }, { fill: PAL.void, edge: PAL.gun3, shadow: false });

    const endW = compact ? 52 : 62;
    const endH = h - 8;
    const leftEnd: Rect = { x: x + 4, y: y + 4, w: endW, h: endH };
    const rightEnd: Rect = { x: x + w - 4 - endW, y: y + 4, w: endW, h: endH };
    const arrived = trace >= 1;

    // Left endpoint (Breached Server N)
    panel(ctx, leftEnd, { fill: mix(PAL.gun1, PAL.lime, 0.18), edge: PAL.lime, shadow: false });
    drawText(ctx, `SRV ${fromServer}`, leftEnd.x + leftEnd.w / 2, leftEnd.y + Math.floor((endH - 7) / 2), {
      color: PAL.lime,
      align: 'center',
      shadow: null,
    });

    // Right endpoint (Target Server N+1)
    const rightPulse = arrived ? 0.5 + 0.5 * Math.sin(time * 7) : 0;
    const rightColor = arrived ? mix(PAL.cyan, '#ffffff', rightPulse * 0.25) : PAL.gun4;
    panel(ctx, rightEnd, {
      fill: arrived ? mix(PAL.gun1, PAL.cyan, 0.2) : PAL.gun1,
      edge: rightColor,
      shadow: false,
    });
    drawText(ctx, `SRV ${toServer}`, rightEnd.x + rightEnd.w / 2, rightEnd.y + Math.floor((endH - 7) / 2), {
      color: rightColor,
      align: 'center',
      shadow: null,
    });

    // Segmented backbone cable + relay hops between endpoints
    const cableX0 = leftEnd.x + leftEnd.w + 4;
    const cableX1 = rightEnd.x - 4;
    const cableW = Math.max(10, cableX1 - cableX0);
    const midY = y + Math.floor(h / 2);
    const hops = 6;

    // Base dark conduit rail
    ctx.fillStyle = PAL.gun2;
    ctx.fillRect(cableX0, midY - 1, cableW, 3);

    // Segmented dashes along the cable
    const segStep = 6;
    for (let sx = cableX0; sx < cableX1 - 2; sx += segStep) {
      const frac = (sx - cableX0) / cableW;
      const lit = frac <= trace;
      ctx.fillStyle = lit
        ? (frac < 0.35 ? PAL.lime : frac < 0.7 ? PAL.cyan : PAL.magenta)
        : PAL.gun3;
      ctx.fillRect(sx, midY, 4, 1);
    }

    // Relay hop diamonds / squares along the backbone
    for (let i = 1; i <= hops; i++) {
      const frac = i / (hops + 1);
      const hx = Math.round(cableX0 + frac * cableW);
      const reached = trace >= frac;
      const justHit = reached && trace - frac < 0.14;
      const hopColor = !reached ? PAL.gun3 : justHit ? '#ffffff' : frac < 0.5 ? PAL.lime : PAL.cyan;
      ctx.fillStyle = PAL.void;
      ctx.fillRect(hx - 3, midY - 3, 7, 7);
      ctx.fillStyle = hopColor;
      ctx.fillRect(hx - 2, midY - 2, 5, 5);
      ctx.fillStyle = PAL.void;
      ctx.fillRect(hx - 1, midY - 1, 3, 3);
      if (reached) {
        ctx.fillStyle = hopColor;
        ctx.fillRect(hx, midY, 1, 1);
      }
      if (!compact) {
        drawText(ctx, `H${i}`, hx, midY + 5, {
          color: reached ? PAL.dust : PAL.gun3,
          align: 'center',
          shadow: null,
        });
      }
    }

    // Leading trace head during migration sweep, then steady animated stream packets
    if (!arrived) {
      const headX = Math.round(cableX0 + trace * cableW);
      ctx.fillStyle = PAL.cyan;
      ctx.fillRect(Math.max(cableX0, headX - 8), midY - 1, 8, 3);
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(headX - 1, midY - 2, 3, 5);
    } else {
      for (let p = 0; p < 3; p++) {
        const pf = (time * 0.75 + p / 3) % 1;
        const px = Math.round(cableX0 + pf * cableW);
        ctx.fillStyle = pf < 0.4 ? PAL.lime : PAL.cyan;
        ctx.fillRect(Math.max(cableX0, px - 4), midY - 1, 4, 3);
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(px, midY - 1, 2, 3);
      }
    }

    // Top status micro-label inside cable box
    if (!compact) {
      const statusTxt = arrived ? 'UPLINK ESTABLISHED ▶' : `TRACE HOP ${Math.min(hops, Math.floor(trace * hops) + 1)}/${hops}...`;
      drawText(ctx, statusTxt, x + w / 2, y + 3, {
        color: arrived ? PAL.lime : PAL.amber,
        align: 'center',
        shadow: null,
      });
    }
  }

  private drawTopologyGraph(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    w: number,
    cardH: number,
    stagger: readonly number[],
    topo: ServerTopology,
    run: Run,
    time: number,
    compact: boolean,
    isMigrate: boolean,
  ): void {
    const gap = compact ? 12 : 18;
    const cardW = Math.floor((w - gap * (NODES_PER_SERVER - 1)) / NODES_PER_SERVER);
    const totalW = cardW * NODES_PER_SERVER + gap * (NODES_PER_SERVER - 1);
    const startX = x + Math.floor((w - totalW) / 2);

    const rects: Rect[] = topo.nodes.map((_, i) => ({
      x: startX + i * (cardW + gap),
      y: y + (stagger[i] ?? 0) + (compact ? 4 : 7),
      w: cardW,
      h: cardH,
    }));
    this.nodeRects = rects;

    // Draw orthogonal links & animated signal pulses behind cards
    for (let i = 0; i < rects.length - 1; i++) {
      const a = rects[i];
      const b = rects[i + 1];
      const nodeA = topo.nodes[i];
      const nodeB = topo.nodes[i + 1];
      const ax = a.x + a.w;
      const ay = a.y + Math.floor(a.h / 2);
      const bx = b.x;
      const by = b.y + Math.floor(b.h / 2);

      let linkColor: string = PAL.gun3;
      let pulseColor: string = PAL.gun4;
      let speed = 0.45;
      if (nodeA.status === 'breached' && (nodeB.status === 'breached' || nodeB.status === 'current')) {
        linkColor = PAL.lime;
        pulseColor = '#ffffff';
        speed = 1.15;
      } else if (nodeA.status === 'current') {
        linkColor = nodeB.isBoss ? mix(PAL.red, PAL.amber, 0.4) : PAL.cyan;
        pulseColor = nodeB.isBoss ? PAL.red : PAL.cyan;
        speed = 0.85;
      } else if (nodeB.isBoss) {
        linkColor = mix(PAL.red, PAL.gun3, 0.55);
        pulseColor = PAL.red;
        speed = 0.6;
      }

      this.drawOrthogonalLink(ctx, ax, ay, bx, by, linkColor, pulseColor, time * speed + i * 0.27);
    }

    // Draw each node card
    topo.nodes.forEach((node, i) => {
      const nr = rects[i];
      const hovered = this.hoverNode === i;
      // Subtle staggered reveal in migrate mode
      const revealAlpha = isMigrate
        ? Math.min(1, Math.max(0.25, (this.elapsed - 0.15 - i * 0.12) * 3.5))
        : 1;
      ctx.save();
      ctx.globalAlpha *= revealAlpha;
      this.drawNodeCard(ctx, nr, node, run, time, compact, hovered, isMigrate);
      ctx.restore();
    });
  }

  private drawOrthogonalLink(
    ctx: CanvasRenderingContext2D,
    ax: number,
    ay: number,
    bx: number,
    by: number,
    lineColor: string,
    pulseColor: string,
    phase: number,
  ): void {
    const midX = Math.round((ax + bx) / 2);
    const seg1 = Math.max(0, midX - ax);
    const seg2 = Math.abs(by - ay);
    const seg3 = Math.max(0, bx - midX);
    const total = seg1 + seg2 + seg3;

    // Trace lines
    ctx.fillStyle = lineColor;
    ctx.fillRect(ax, ay, seg1 + 1, 2);
    if (seg2 > 0) {
      ctx.fillRect(midX, Math.min(ay, by), 2, seg2 + 2);
    }
    ctx.fillRect(midX, by, seg3 + 1, 2);

    // Port sockets at card edges
    ctx.fillStyle = PAL.void;
    ctx.fillRect(ax - 1, ay - 1, 3, 4);
    ctx.fillRect(bx - 2, by - 1, 3, 4);
    ctx.fillStyle = lineColor;
    ctx.fillRect(ax, ay, 2, 2);
    ctx.fillRect(bx - 1, by, 2, 2);

    if (total <= 0) return;

    // Two animated signal pulses along the polyline
    for (let k = 0; k < 2; k++) {
      const d = ((phase + k * 0.5) % 1) * total;
      let px: number;
      let py: number;
      if (d <= seg1) {
        px = ax + d;
        py = ay;
      } else if (d <= seg1 + seg2) {
        px = midX;
        py = ay + (by >= ay ? 1 : -1) * (d - seg1);
      } else {
        px = midX + (d - seg1 - seg2);
        py = by;
      }
      ctx.fillStyle = pulseColor;
      ctx.fillRect(Math.round(px) - 1, Math.round(py) - 1, 3, 3);
    }
  }

  private drawNodeCard(
    ctx: CanvasRenderingContext2D,
    r: Rect,
    node: TopologyNode,
    run: Run,
    time: number,
    compact: boolean,
    hovered: boolean,
    isMigrate: boolean,
  ): void {
    const isCurrent = node.status === 'current';
    const isBreached = node.status === 'breached';
    const isBoss = node.isBoss;
    const pulse = 0.5 + 0.5 * Math.sin(time * 6);

    let edge: string;
    let fill: string;
    let titleColor: string;
    let statusLabel: string;
    let statusColor: string;

    if (isBreached) {
      edge = PAL.lime;
      fill = mix(PAL.gun1, PAL.lime, hovered ? 0.2 : 0.12);
      titleColor = PAL.bone;
      statusLabel = 'BREACHED';
      statusColor = PAL.lime;
    } else if (isCurrent) {
      const accent = isBoss ? PAL.red : PAL.cyan;
      edge = mix(accent, '#ffffff', pulse * 0.3);
      fill = mix(PAL.gun1, accent, hovered ? 0.26 : 0.18);
      titleColor = '#ffffff';
      statusLabel = isMigrate ? 'ENTRY' : run.state.phase === 'shop' ? 'NEXT' : 'ACTIVE';
      statusColor = accent;
    } else {
      edge = isBoss ? mix(PAL.red, PAL.gun3, 0.4) : hovered ? PAL.gun4 : PAL.gun3;
      fill = isBoss ? mix(PAL.void, PAL.red, 0.08) : PAL.void;
      titleColor = isBoss ? mix(PAL.red, PAL.bone, 0.45) : PAL.dust;
      statusLabel = isBoss ? 'BOSS' : 'LOCKED';
      statusColor = isBoss ? PAL.red : PAL.gun4;
    }

    // Pulsing outer halo for current node
    if (isCurrent) {
      const haloColor = isBoss ? '255,77,94' : '71,229,255';
      ctx.strokeStyle = `rgba(${haloColor},${(0.35 + 0.5 * pulse).toFixed(2)})`;
      ctx.lineWidth = 1;
      ctx.strokeRect(r.x - 2.5, r.y - 2.5, r.w + 5, r.h + 5);
    }

    panel(ctx, r, { fill, edge, shadow: !compact });

    // Boss warning badge perched on top of Node 5
    if (isBoss) {
      const badgeW = Math.min(r.w - 4, 52);
      const badgeX = r.x + Math.floor((r.w - badgeW) / 2);
      const badgeY = r.y - 8;
      const badgeBg = isCurrent ? mix(PAL.red, PAL.amber, pulse * 0.35) : PAL.red;
      ctx.fillStyle = PAL.void;
      ctx.fillRect(badgeX - 1, badgeY - 1, badgeW + 2, 11);
      ctx.fillStyle = badgeBg;
      ctx.fillRect(badgeX, badgeY, badgeW, 9);
      drawText(ctx, '[!] BOSS', badgeX + badgeW / 2, badgeY + 1, {
        color: PAL.void,
        align: 'center',
        shadow: null,
      });
    }

    // Top row: node index + pixel icon
    drawText(ctx, `N0${node.index}`, r.x + 5, r.y + 4, {
      color: isCurrent ? statusColor : isBreached ? PAL.lime : isBoss ? PAL.red : PAL.gun4,
      shadow: null,
    });
    drawNodeIcon(ctx, r.x + r.w - 12, r.y + 4, statusColor, isBoss, isBreached);

    // Subtle divider under header
    ctx.fillStyle = mix(edge, PAL.void, 0.55);
    ctx.fillRect(r.x + 3, r.y + 13, r.w - 6, 1);

    // Node name (up to 2 wrapped lines)
    const nameLines = wrap(node.name, r.w - 8).slice(0, 2);
    const nameTop = r.y + (compact ? 17 : 20);
    nameLines.forEach((line, idx) => {
      drawText(ctx, fitLine(line, r.w - 8), r.x + r.w / 2, nameTop + idx * 9, {
        color: titleColor,
        align: 'center',
        shadow: null,
      });
    });

    // Bottom status / firewall readout
    const bottomY = r.y + r.h - (compact ? 12 : 15);
    if (isCurrent && !isMigrate && run.state.phase !== 'shop') {
      const curHp = Math.max(0, run.state.enemy.hp);
      const maxHp = Math.max(1, run.state.enemy.max);
      const frac = Math.min(1, curHp / maxHp);
      // Mini firewall bar
      const barW = r.w - 10;
      const barX = r.x + 5;
      const barY = bottomY - (compact ? 5 : 7);
      ctx.fillStyle = PAL.void;
      ctx.fillRect(barX, barY, barW, 3);
      ctx.fillStyle = isBoss ? PAL.red : PAL.cyan;
      ctx.fillRect(barX, barY, Math.max(1, Math.round(barW * frac)), 3);
      drawText(ctx, fitLine(`FW ${fmt(curHp)}/${fmt(maxHp)}`, r.w - 6), r.x + r.w / 2, bottomY, {
        color: statusColor,
        align: 'center',
        shadow: null,
      });
    } else if (isBreached) {
      drawText(ctx, statusLabel, r.x + r.w / 2, bottomY, {
        color: statusColor,
        align: 'center',
        shadow: null,
      });
    } else {
      if (!compact) {
        drawText(ctx, statusLabel, r.x + r.w / 2, bottomY - 10, {
          color: statusColor,
          align: 'center',
          shadow: null,
        });
      }
      drawText(ctx, fitLine(`FW ${fmt(node.hp)}`, r.w - 6), r.x + r.w / 2, bottomY, {
        color: isCurrent ? statusColor : isBoss ? mix(PAL.red, PAL.dust, 0.4) : PAL.gun4,
        align: 'center',
        shadow: null,
      });
    }
  }
}
