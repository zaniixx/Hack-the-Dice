/**
 * What the UI says about a die, artifact or ability: name, description, a
 * colour that encodes kind and tier, and a two-letter cartridge label. One
 * place, so the market, the rig and tooltips never disagree.
 */
import { ABILITIES } from '../engine/abilities';
import { ARTIFACTS, EDITIONS } from '../engine/artifacts';
import { DICE } from '../engine/dice';
import type { OfferKind, RunState } from '../engine/types';
import { PAL } from '../render/palette';

export interface ItemInfo {
  kind: OfferKind;
  id: string;
  name: string;
  desc: string;
  tier: number;
  color: string;
  label: string;
  junk: boolean;
}

const TIER_COLORS = [PAL.dust, PAL.cyan, PAL.lime, PAL.violet, PAL.amber];

export const KIND_NAMES: Record<OfferKind, string> = { artifact: 'CYBERARTIFACT', die: 'DIE', ability: 'ABILITY' };
export const KIND_COLORS: Record<OfferKind, string> = { artifact: PAL.violet, die: PAL.bone, ability: PAL.cyan };

/** Two letters that read on a 30 px cartridge: initials, or the first two letters. */
function labelOf(name: string): string {
  const words = name.replace(/[^A-Z0-9 ]/gi, '').split(/\s+/).filter(Boolean);
  return (words.length > 1 ? words[0][0] + words[1][0] : (words[0] ?? '??').slice(0, 2)).toUpperCase();
}

export function infoFor(kind: OfferKind, id: string): ItemInfo {
  const def = kind === 'artifact' ? ARTIFACTS[id] : kind === 'die' ? DICE[id] : ABILITIES[id];
  const name = def?.name ?? id.toUpperCase();
  const tier = def?.tier ?? 1;
  const junk = !!(def && 'junk' in def && def.junk);
  return {
    kind, id, name, tier, junk,
    desc: def?.desc ?? '',
    color: junk ? PAL.boneDim : TIER_COLORS[Math.min(tier, TIER_COLORS.length - 1)],
    label: labelOf(name),
  };
}

/** Extra lines for a tooltip: edition, live stack readout, charges. */
export function detailLines(kind: OfferKind, id: string, run: RunState | null, edition: string | null = null): { text: string; color: string }[] {
  const out: { text: string; color: string }[] = [];
  const ed = edition ?? (kind === 'artifact' && run ? run.editions[id] ?? null : null);
  if (ed && EDITIONS[ed]) out.push({ text: `${EDITIONS[ed].name}: ${EDITIONS[ed].desc}`, color: editionColor(ed) });
  if (kind === 'artifact' && run) {
    const stack = ARTIFACTS[id]?.stackLabel?.(run);
    if (stack) out.push({ text: `NOW ${stack}`, color: PAL.lime });
  }
  if (kind === 'ability') {
    const charges = run?.charges[id];
    const max = ABILITIES[id]?.charges ?? 1;
    out.push({ text: run && run.abilities.includes(id) ? `CHARGES ${charges ?? 0}/${max} THIS NODE` : `${max} CHARGE PER NODE`, color: PAL.cyan });
  }
  return out;
}

export function editionColor(ed: string): string {
  return ed === 'encrypted' ? PAL.cyan : ed === 'overclocked' ? PAL.magenta : ed === 'prismatic' ? PAL.violet : PAL.bone;
}
