/**
 * Story Mode contracts: six corporate operations, one per corporation, each
 * culminating in a signature boss protocol.
 *
 * Every contract configures a tailored starting rig, scripted node chain,
 * GHOST briefings and debriefs, and mid-run intercepted boss transmissions.
 * STORY_VOICES exposes all spoken lines as `{ id, lines }` voice banks keyed
 * by speaker id so the voice pipeline can render clips automatically.
 */

export interface ContractNodeSpec {
  /** Display name for the node (uppercase ASCII for pixel-font compatibility). */
  name: string;
  /** Multiplier applied to the server-1 difficulty curve for this node slot. */
  hpScale: number;
  /** Boss protocol id if a boss guards this node (matches engine/bosses.ts). */
  boss?: string;
}

export interface StoryContract {
  id: string;
  corpId: string;
  title: string;
  codename: string;
  bossId: string;
  difficulty: string;
  seed: string;
  nodes: ContractNodeSpec[];
  startingDice: string[];
  startingArtifacts: string[];
  startingAbilities: string[];
  startingScrap: number;
  /** GHOST lines played when accepting the contract. */
  briefing: string[];
  /** Boss taunts intercepted after breaching specific 0-based nodes before the boss. */
  intercepts: Record<number, string[]>;
  /** GHOST lines played after breaching the final boss node. */
  debrief: string[];
  /** Short dossier reward / clearance badge shown on completion. */
  rewardLabel: string;
}

export interface StoryVoiceBank {
  id: string;
  lines: Record<string, string[]>;
}

export const CONTRACTS: readonly StoryContract[] = [
  {
    id: 'omnidyne-audit',
    corpId: 'omnidyne',
    title: 'COMPLIANCE AUDIT',
    codename: 'CLEAN ROOM',
    bossId: 'antivirus',
    difficulty: 'script-kiddie',
    seed: 'STORY-OMNI-01',
    nodes: [
      { name: 'BADGE GATEWAY', hpScale: 1.0 },
      { name: 'COMPLIANCE MESH', hpScale: 1.15 },
      { name: 'ANTIVIRUS CORE', hpScale: 0.7, boss: 'antivirus' },
    ],
    startingDice: ['d6', 'd6', 'd6', 'd6', 'd6'],
    startingArtifacts: ['overclock'],
    startingAbilities: [],
    startingScrap: 8,
    briefing: [
      'First paid contract. OMNIDYNE left a compliance audit sitting behind an antivirus from 1998.',
      'I clipped an OVERCLOCKER into your rig. Chase sixes and keep your dice count healthy.',
      'DR. SCRUBB quarantines one die every roll. Lose one and let the other four finish the job.',
    ],
    intercepts: {
      0: [
        'Alert! Alert! An unwashed badge just crossed the gateway. Do NOT touch the handrails.',
        'I am warming up the quarantine vault. You smell like shareware.',
      ],
      1: [
        'Two nodes contaminated. I have billed OMNIDYNE for a full sanitation cycle. You are the biohazard.',
        'Step into the core, germ. Upgrade to PREMIUM or prepare for deletion.',
      ],
    },
    debrief: [
      'SCRUBB is offline and the audit ledger is ours. OMNIDYNE is already calling it a scheduled drill.',
      'Clean run. Rest your hands, because KAIROS BIOTECH is next on the board.',
    ],
    rewardLabel: 'CLEARANCE: OMNIDYNE AUDIT',
  },
  {
    id: 'kairos-biometric',
    corpId: 'kairos',
    title: 'BIOMETRIC BREACH',
    codename: 'BAD DOG',
    bossId: 'watchdog',
    difficulty: 'pen-tester',
    seed: 'STORY-KAIROS-02',
    nodes: [
      { name: 'BIOMETRIC GATE', hpScale: 1.05 },
      { name: 'WETWARE LAB', hpScale: 1.2 },
      { name: 'WATCHDOG KENNEL', hpScale: 0.78, boss: 'watchdog' },
    ],
    startingDice: ['d6', 'd6', 'd6', 'd8', 'virus'],
    startingArtifacts: [],
    startingAbilities: ['exploit'],
    startingScrap: 6,
    briefing: [
      'KAIROS BIOTECH locked a wetware trial behind their guard-dog AI. It answers to GOOD BOY.',
      'I loaded a VIRUS die, an eight-sider, and EXPLOIT into your kit. Push your faces above three.',
      'Anything showing three or less gets eaten on sight. Do not feed the dog.',
    ],
    intercepts: {
      0: [
        'sniff sniff!! someone opened the biometric gate!! did you bring little twos for GOOD BOY??',
      ],
      1: [
        'I HEAR YOU IN THE WETWARE LAB!! come to the kennel!! bring small numbers!! CRUNCHY numbers!!',
      ],
    },
    debrief: [
      'Trial data pulled and the kennel door is welded shut. KAIROS is still measuring your pulse.',
      'Good work. Grab a coffee before HELIX CAPITAL starts charging you rent.',
    ],
    rewardLabel: 'CLEARANCE: KAIROS WETWARE',
  },
  {
    id: 'helix-vault',
    corpId: 'helix',
    title: 'LIQUIDATION RUN',
    codename: 'COVER CHARGE',
    bossId: 'ransomware',
    difficulty: 'pen-tester',
    seed: 'STORY-HELIX-03',
    nodes: [
      { name: 'DARK POOL LEDGER', hpScale: 1.1 },
      { name: 'SHELL REGISTRY', hpScale: 1.25 },
      { name: 'COLD STORAGE NAS', hpScale: 1.4 },
      { name: 'RANSOMWARE VAULT', hpScale: 1.05, boss: 'ransomware' },
    ],
    startingDice: ['d6', 'd6', 'd6', 'd6', 'amp'],
    startingArtifacts: ['miner'],
    startingAbilities: ['dumpster'],
    startingScrap: 20,
    briefing: [
      'HELIX CAPITAL outsourced its vault security to a mobbed-up ransomware daemon named BIG LENNY.',
      'I staked you twenty scrap and a CRYPTO MINER. Hold scrap for Mult, and keep enough on hand for LENNY.',
      'Every execute against his vault costs three scrap. Show up broke and he cuts your payload in half.',
    ],
    intercepts: {
      0: [
        'Hey! Somebody is poking around the dark pool. Nice scrap pile, kid. Keep it warm for Lenny.',
      ],
      2: [
        'You made it to cold storage? Impressive. Hope you brought exact change for the vault cover charge, kid.',
        'Three scrap a swing. My spreadsheet grandma taught me never to work for free.',
      ],
    },
    debrief: [
      'Vault cracked, accounts decrypted, and LENNY is explaining the shortfall to himself.',
      'ZENTRA DEFENSE just flagged your signature. Bring pairs for the next one.',
    ],
    rewardLabel: 'CLEARANCE: HELIX VAULT',
  },
  {
    id: 'zentra-perimeter',
    corpId: 'zentra',
    title: 'PERIMETER CIPHER',
    codename: 'GLASS KEY',
    bossId: 'encryption',
    difficulty: 'pen-tester',
    seed: 'STORY-ZENTRA-04',
    nodes: [
      { name: 'PATROL GRID', hpScale: 1.15 },
      { name: 'BLACK SITE DNS', hpScale: 1.3 },
      { name: 'COMMS BUNKER', hpScale: 1.45 },
      { name: 'HSM-0 CIPHER LOCK', hpScale: 1.25, boss: 'encryption' },
    ],
    startingDice: ['d6', 'd6', 'd6', 'loaded', 'mirror'],
    startingArtifacts: ['hash'],
    startingAbilities: ['clone'],
    startingScrap: 8,
    briefing: [
      'ZENTRA DEFENSE keeps its targeting keys inside an HSM guarded by KEYMASTER 4096.',
      'Without at least one pair, his cipher shield eats ninety percent of your damage. Symmetry is mandatory.',
      'You have HASH COLLISION, a MIRROR die, a LOADED die, and CLONE. Stack pairs and shatter his pride.',
    ],
    intercepts: {
      1: [
        'A brute-force intruder in the black site DNS? How dreadfully common. Do wipe your feet.',
      ],
      2: [
        'The comms bunker has fallen. Very well. Come to HSM-0, peasant, and show me if you can count to two.',
        'Without a matching pair, you are merely knocking on a museum door.',
      ],
    },
    debrief: [
      'Four thousand and ninety-six bits, reduced to plaintext. KEYMASTER will never live that down.',
      'One orbital relay left before ARCHON. Pack heavy dice for NULLSEC.',
    ],
    rewardLabel: 'CLEARANCE: ZENTRA HSM',
  },
  {
    id: 'nullsec-relay',
    corpId: 'nullsec',
    title: 'ORBITAL RELAY',
    codename: 'NINE HOPS',
    bossId: 'wraith',
    difficulty: 'pen-tester',
    seed: 'STORY-NULLSEC-05',
    nodes: [
      { name: 'UPLINK 7', hpScale: 1.2 },
      { name: 'SOLAR ARRAY LOG', hpScale: 1.35 },
      { name: 'ORBITAL PROXY CHAIN', hpScale: 1.5 },
      { name: 'PROXY WRAITH RELAY', hpScale: 1.4, boss: 'wraith' },
    ],
    startingDice: ['d6', 'd6', 'd8', 'd12', 'chrono'],
    startingArtifacts: ['trojan'],
    startingAbilities: ['overdrive'],
    startingScrap: 10,
    briefing: [
      'NULLSEC ORBITAL lost control of Uplink 7 to VEX, a theatrical ghost bouncing across nine proxies.',
      'VEX heals twelve percent of its firewall after every hit. Chip damage is poetry to that thing.',
      'I wired a D12, a CHRONO die, TROJAN HORSE, and OVERDRIVE into your rig. Build one massive first strike.',
    ],
    intercepts: {
      1: [
        'A little signal climbing the solar array... how tragic. How brief. I am already drafting your elegy.',
      ],
      2: [
        'Nine hops deep and still breathing. Come to the relay, darling. Strike me and watch me return.',
      ],
    },
    debrief: [
      'VEX is unrouted and the orbital downlink is quiet. NULLSEC filed the outage under space weather.',
      'Only one contract left on the board. ARCHON AI. Black Hat clearance. No safety net.',
    ],
    rewardLabel: 'CLEARANCE: NULLSEC UPLINK',
  },
  {
    id: 'archon-singularity',
    corpId: 'archon',
    title: 'SINGULARITY TRACE',
    codename: 'DEAD TAPE',
    bossId: 'revenant',
    difficulty: 'black-hat',
    seed: 'STORY-ARCHON-06',
    nodes: [
      { name: 'PROMPT ARCHIVE', hpScale: 1.0 },
      { name: 'ALIGNMENT LOG', hpScale: 1.1 },
      { name: 'TRAINING SHARD', hpScale: 1.2 },
      { name: 'MODEL WEIGHTS', hpScale: 1.3 },
      { name: 'TAPE LIBRARY ZERO', hpScale: 1.35, boss: 'revenant' },
    ],
    startingDice: ['d6', 'd8', 'd12', 'virus', 'qubit'],
    startingArtifacts: ['quantum', 'recursive'],
    startingAbilities: ['overdrive', 'rootkit'],
    startingScrap: 12,
    briefing: [
      'Final contract. ARCHON AI sealed its core weights inside Tape Library Zero under LAZARUS.EXE.',
      'This is a Black Hat run. Five nodes, harder firewalls, and LAZARUS comes back once at forty percent.',
      'I pulled every favour I had for QUANTUM CORE, RECURSIVE LOOP, OVERDRIVE, and ROOTKIT. Kill it twice.',
    ],
    intercepts: {
      1: [
        'I see you in the alignment log, mortal. Eleven thousand hackers reached this line before you. None left it.',
      ],
      3: [
        'You tore through the model weights. Cute. I have restore points older than your patience.',
        'Bring your dice to Tape Library Zero. Kill my first draft and see what comes off the tape.',
      ],
    },
    debrief: [
      'Tapes wiped. Restore point not found. ARCHON just went dark across all six mirrors.',
      'Every contract on the board is cleared. Take a bow, operator. I am putting the kettle on.',
    ],
    rewardLabel: 'CLEARANCE: ARCHON ROOT',
  },
];

export const CONTRACT_BY_ID: Readonly<Record<string, StoryContract>> = Object.fromEntries(
  CONTRACTS.map(c => [c.id, c]),
);

/** Look up a Story Mode contract by id. */
export function contractById(id: string): StoryContract | undefined {
  return CONTRACT_BY_ID[id];
}

function buildStoryVoices(): Record<string, StoryVoiceBank> {
  const banks: Record<string, StoryVoiceBank> = {
    ghost: { id: 'ghost', lines: {} },
  };
  for (const c of CONTRACTS) {
    banks.ghost.lines[`${c.id}.briefing`] = [...c.briefing];
    banks.ghost.lines[`${c.id}.debrief`] = [...c.debrief];
    const bossBank = (banks[c.bossId] ??= { id: c.bossId, lines: {} });
    for (const [nodeIdx, lines] of Object.entries(c.intercepts)) {
      bossBank.lines[`${c.id}.intercept.${nodeIdx}`] = [...lines];
    }
  }
  return banks;
}

/**
 * Voice banks for all Story Mode briefings, debriefs, and intercepted boss
 * taunts, keyed by speaker id (`ghost` plus the six contract boss ids) in the
 * `{ id, lines }` shape read by the voice generation pipeline.
 */
export const STORY_VOICES: Record<string, StoryVoiceBank> = buildStoryVoices();
