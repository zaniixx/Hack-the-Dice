/**
 * GHOST: the player's fixer. Ex-corp security, now freelance; has met every
 * boss protocol before and is unimpressed by all of them. Talks to the player
 * on a separate encrypted channel in the same terminal (`[ghost@sec-chan]`),
 * so they never get confused with whatever is screaming on the other tty.
 *
 * Voice: dry, competent, slightly tired. Short sentences. Never panics on
 * comms. Explains the *why* in one line and gets out of the way. Teases the
 * player, but is on their side; the bosses are the ones who are cruel.
 *
 * Boot Camp lines are keyed by tutorial step (docs/DESIGN.md section 7):
 * `<step>` lines play in order when the step starts (one on screen at a time),
 * `<step>.nudge` when the player stalls or does the wrong thing, and
 * `<step>.done` when the step's action happens. Steps complete on the action,
 * never on a timer.
 */

export const BOOT_CAMP_STEPS = [
  'throw', 'keep', 'reroll', 'execute', 'clock', 'chase', 'mult', 'order', 'market', 'boss', 'graduate',
] as const;
export type BootCampStep = typeof BOOT_CAMP_STEPS[number];

export type GhostKey =
  | BootCampStep | `${BootCampStep}.nudge` | `${BootCampStep}.done`
  | 'welcome' | 'skip' | 'breach' | 'bossDown' | 'traced' | 'market' | 'marketIdle' | 'lastExecute'
  | 'firstBoss' | 'firstEdition' | 'firstJunk' | 'firstSpecial' | 'firstSeen' | 'firstLevelUp'
  | `boss.${string}`;

export interface GhostVoice {
  id: 'ghost';
  persona: string;
  brief: string;
  voice: { wave: OscillatorType; pitch: number; jitter: number; rate: number };
  channel: { handle: string; header: string; prefix: string };
  lines: Partial<Record<GhostKey, string[]>>;
}

export const GHOST: GhostVoice = {
  id: 'ghost',
  persona: 'GHOST',
  brief: 'Your fixer. Ex-corp security turned contractor, on their third coffee. Has seen every boss protocol and is unimpressed by all of them. Dry, competent, slightly tired. Never panics on comms. On your side, mostly.',
  voice: { wave: 'triangle', pitch: 300, jitter: 0.04, rate: 17 },
  channel: { handle: 'ghost@sec-chan', header: '[sec-chan] e2e channel up. fingerprint verified. it\'s me.', prefix: '[ghost]' },
  lines: {
    // ---- Boot Camp -----------------------------------------------------------
    welcome: [
      'Comms up. GHOST here. First job? Thought so. I\'ll walk you through it.',
      'Played before? Say so and I\'ll go back to my coffee.',
    ],
    skip: ['Fine. Go. I\'ll be on this channel when it goes wrong.'],

    throw: [
      'This is a training node. Nothing you break here counts. Try to break it anyway.',
      'Hit ROLL. Throw the dice at the wall.',
    ],
    'throw.nudge': ['ROLL. Bottom right. The big one. I\'ll wait. I\'m very good at waiting.'],
    'throw.done': ['Every number on those dice is Bits. And look at the shape: two sixes, a PAIR. Shapes are patterns, and patterns pay Mult.'],

    keep: ['Lock the two sixes. A third six makes THREE OF A KIND, and that pays more than a pair.'],
    'keep.nudge': [
      'The sixes. Click both. Locked dice stay put.',
      'Not that one. The sixes. The big numbers. Yes. Those.',
    ],
    'keep.done': ['Locked. They won\'t move. Everything else is up for grabs.'],

    reroll: ['Now REROLL. Locked dice stay, the rest get thrown again.'],
    'reroll.nudge': ['REROLL, next to the big button. You only get a few per execute, so they\'re worth something.'],
    'reroll.done': ['Three sixes: THREE OF A KIND. Patterns pay extra Mult, and only your best one counts. Press P for the list.'],

    execute: ['EXECUTE. Dice pay out left to right, Bits stack up, then Bits times Mult hits the wall. You only see the damage when it lands.'],
    'execute.nudge': ['EXECUTE. Big button. Then just watch.'],
    'execute.done': ['Close. The damage only shows when it lands. Bits times Mult: that\'s the whole job.'],

    clock: [
      'See the pips on the left? Executes. Run out before the wall does and they trace you.',
      'Roll again. Same deal: read the shape first.',
    ],
    'clock.nudge': ['Roll again. You\'ve got executes left. Not many. That\'s the point.'],
    'clock.done': ['THREE OF A KIND again, but look: SEEN. This node already took that hit, so it only pays half.'],

    chase: ['Break it up. Lock one 4, the 5 and the 6, then reroll the rest. You\'re chasing a straight.'],
    'chase.nudge': ['One 4, the 5, the 6. Lock those three and reroll. A straight doesn\'t care about the other fours.'],
    'chase.done': [
      'LARGE STRAIGHT. Fresh pattern, full Mult. Five of those nodes and you meet whatever runs the server.',
      'And it took the node down, so it matures: that pattern pays more for the rest of the run.',
    ],

    mult: ['New die for you: VIRUS. It pays Mult instead of Bits. Mult multiplies everything.'],
    'mult.nudge': ['Keep the VIRUS die. Mult is where the real numbers live.'],
    'mult.done': ['Felt that? One die of Mult beat three dice of Bits. Remember that feeling.'],

    order: [
      'See the dock behind your tray? Artifacts stand there, one per bay. They fire left to right, bay by bay.',
      'I put two in the wrong way round. On purpose. Drag BOTNET to the left of QUANTUM CORE before you roll.',
    ],
    'order.nudge': ['Order first, dice second. Grab BOTNET off the dock and drag it left. The dock locks once you roll.'],
    'order.done': ['Plus Mult first, then times Mult. Set the order before a node\'s first roll, or in the market. After that it\'s locked in.'],

    market: [
      'Market. Scrap buys gear. Three kinds: dice, abilities, artifacts. Pick one.',
      'An artifact needs an empty bay on your dock. Count the bays. Full dock, sell one first.',
    ],
    'market.nudge': ['Anything. Pick anything. You can\'t take scrap with you when you\'re traced.'],
    'market.done': ['Good pick. Probably. We\'ll find out.'],

    boss: [
      'Node five is a boss protocol. Every one breaks exactly one rule. Read the card.',
      'This is a training dog. It eats any die showing three or less. Keep the big numbers.',
    ],
    'boss.nudge': ['Low dice get eaten here. Lock the high ones, reroll the rest.'],
    'boss.done': ['Protocol down. The real ones don\'t go that quietly. They talk. A lot.'],

    graduate: [
      'That\'s the job. Aim for shapes, change them up, keep the rig in order. Pick a threat level and go find a real server.',
      'I\'ll be on this channel. Try not to make me listen to you get traced.',
    ],
    'graduate.done': ['Go. I\'ll put the kettle on.'],

    // ---- Contextual hints, once each ------------------------------------------
    firstBoss: ['Boss protocol. One rule, broken on purpose. It\'s on the card. They will also tell you. Loudly.'],
    firstEdition: ['That die has an edition. Foil, holo, whatever it is, it changes what it pays. Hover it.'],
    firstJunk: ['Junk die. Coins, gum, batteries. They bend a rule instead of rolling big. Weird is good.'],
    firstSeen: ['They\'ve seen that pattern on this node. It pays half now. Change it up, or hit it anyway if it\'s still your best.'],
    firstLevelUp: ['That pattern took the node down, so it matures. More Mult every time it lands a breach. Press P to see where you stand.'],
    firstSpecial: ['Mirror, chrono, coin. The odd dice read the others. Order on the table matters with those.'],

    // ---- General ------------------------------------------------------------
    breach: [
      'Node down. Keep moving.',
      'Clean. Do it again.',
      'In and out. Nobody saw. Probably.',
    ],
    bossDown: [
      'Protocol down. That one will remember you. They all do.',
      'Nice. Pull what you can and migrate before their SOC wakes up.',
    ],
    traced: [
      'They\'ve got your session. Jack out. We go again.',
      'Traced. Happens to everyone. Happens to you a lot.',
    ],
    marketIdle: ['Spend it. Scrap in your pocket doesn\'t breach anything.'],
    lastExecute: ['Last execute. Make it count or make your peace.'],

    // ---- After each boss intro: what GHOST knows about them -------------------
    'boss.antivirus': ['SCRUBB. Signature-based, older than you. Quarantines one die every roll, at random. Roll more than you need.'],
    'boss.encryption': ['KEYMASTER. Lives in an HSM, insufferable about it. No pair, ten percent damage. Bring pairs or bring nothing.'],
    'boss.watchdog': ['GOOD BOY eats anything showing three or less. Don\'t feed the dog.'],
    'boss.ratelimiter': ['THROTTLE only lets your three best dice score. Quality over quantity. Like her customer service.'],
    'boss.wraith': ['VEX heals twelve percent after every hit. Don\'t chip at it. Save up and hit once, hard.'],
    'boss.ransomware': ['LENNY takes three scrap per execute. Can\'t pay, half damage. Count your scrap before you swing.'],
    'boss.sandbox': ['MOTHER locks your abilities for the whole fight. Dice only. Don\'t let her get in your head. She will try.'],
    'boss.revenant': ['LAZARUS comes back once at forty percent. You\'re killing it twice. Budget your executes.'],
  },
};
