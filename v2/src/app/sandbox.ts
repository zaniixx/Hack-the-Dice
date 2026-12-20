/**
 * The test sandbox: set up any run from the URL, so things the normal flow
 * cannot reach yet (or takes ten minutes to reach) can be looked at directly.
 *
 *   ?play                       skip the title, start a run immediately
 *   &dev                        enable the in-game dev menu (even in production builds; does not sandbox)
 *   &seed=ABC123                fixed seed
 *   &threat=black-hat           script-kiddie | pen-tester | black-hat | nation-state
 *   &dice=virus,amp,d20,mirror  starting pool (die ids from engine/dice.ts)
 *   &artifacts=botnet,quantum   installed artifacts, in row order
 *   &abilities=bitshift,exploit abilities owned (ids from engine/abilities.ts)
 *   &server=2&node=5            where to start (node 5 is the boss)
 *   &scrap=99
 *
 * Example: /?play&dice=d6,d6,virus,amp,chrono&artifacts=botnet,quantum&node=5
 *
 * Works in production builds too, on purpose: it is how a tester reproduces a
 * bug from a link. It never touches scores, because there are none yet; when
 * leaderboards land, sandbox runs must be marked and kept off the boards.
 */
export interface SandboxConfig {
  play: boolean;
  dev: boolean;
  seed?: string;
  threat?: string;
  dice?: string[];
  artifacts?: string[];
  abilities?: string[];
  server?: number;
  node?: number;
  scrap?: number;
}

const list = (v: string | null) => (v ? v.split(',').map(s => s.trim()).filter(Boolean) : undefined);
const num = (v: string | null) => (v !== null && v !== '' && isFinite(Number(v)) ? Number(v) : undefined);

export function readSandbox(search = location.search): SandboxConfig {
  const q = new URLSearchParams(search);
  return {
    play: q.has('play'),
    dev: q.has('dev'),
    seed: q.get('seed') ?? undefined,
    threat: q.get('threat') ?? undefined,
    dice: list(q.get('dice')),
    artifacts: list(q.get('artifacts')),
    abilities: list(q.get('abilities')),
    server: num(q.get('server')),
    node: num(q.get('node')),
    scrap: num(q.get('scrap')),
  };
}

/** True when the URL asks for anything non-standard. */
export const isSandboxed = (c: SandboxConfig) =>
  !!(c.seed || c.dice || c.artifacts || c.abilities || c.server || c.node || c.scrap !== undefined);
