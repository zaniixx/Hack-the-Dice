/**
 * The boss protocols as characters.
 *
 * Every boss is a person: a voice, a grudge, and something they say at every
 * moment of a fight. They live on a machine across the table and talk to the
 * player through the player's own terminal session, the way an attacker on a
 * box might `wall` a message to every tty. The dialogue director
 * (ui/dialogue) decides when they speak:
 *
 * - **Beats** are moments: a roll, a weak hit, half HP, their rule firing.
 *   The director picks an unused line for the beat, respects cooldowns, and
 *   prints it without blocking play.
 * - **Temperament** decides which moments a boss cares about. *Aware* bosses
 *   read your board (what you locked, how you rerolled, your artifact order)
 *   and comment on it. *Reactive* ones respond to damage and their own rule.
 *   *Storytellers* tell multi-part stories across turns, get interrupted by
 *   damage, and pick the story back up.
 * - **Replies** are commands the player can type back at the intro and a few
 *   key moments; the boss answers in character.
 *
 * Lines may carry `{high}`, `{low}`, `{die}`, `{total}`, `{n}` placeholders,
 * filled from the board when the line is spoken. Templated lines have no
 * pre-rendered voice clip (the text varies), so they always use blips.
 *
 * Tone rule: they are vicious to *the player*: their skill, their rig, their
 * choices, their life. They never punch at real-world groups. Mean, unhinged,
 * specific; never hateful.
 */

export type Beat =
  | 'intro'        // pre-fight scene, 2-3 lines played in order
  | 'rematch'      // replaces the first intro line if this boss traced you last time
  | 'grudge'       // replaces the first intro line if you beat this boss last time
  | 'firstRoll'    // the player's first throw of the fight
  | 'rule'         // their rule visibly fires
  | 'ruleUnpaid'   // RANSOMWARE only: player couldn't afford the fee (damage halved)
  | 'weak'         // an execute that dealt < 5% of max HP
  | 'big'          // an execute that dealt >= 35% of max HP
  | 'half'         // firewall crosses 50%
  | 'critical'     // firewall crosses 20%
  | 'lastExecute'  // the player is down to one execute
  | 'rerollSpam'   // the player has burned every reroll this execute
  | 'idle'         // no input for a while
  | 'restored'     // REVENANT only: came back from zero
  | 'defeat'       // post-fight, the boss lost (scene)
  | 'victory'      // post-fight, the boss traced the player (scene)
  // Board-reading beats (aware bosses):
  | 'lockHigh'         // the player locked a 5+ (or the max face)
  | 'lockLow'          // the player locked a 1 or 2
  | 'executeNoReroll'  // executed without using a reroll
  | 'rerollMany'       // a third reroll in one execute
  | 'abilityUsed'      // an ability was used (or tried, under SANDBOX)
  | 'badArtifactOrder' // a +Mult artifact sits to the right of a ×Mult one
  | 'bigPreview'       // the live preview would take >= 40% of the firewall
  | 'tinyPreview'      // the preview is pitiful (< 5%) with dice on the table
  | 'specialDie'       // a mirror, chrono, coin or lego die is in the pool
  // Storytellers:
  | 'resume';          // picking a story back up after being interrupted

export interface Temperament {
  /** 0–1: how often they read and comment on the board. */
  aware: number;
  /** 0–1: how much they react to damage beats (weak, big, half...). */
  reactive: number;
  /** 0–1: how likely a quiet turn advances their story. */
  story: number;
}

/** How they show up in the player's terminal. */
export interface Channel {
  /** user@host they write from. */
  handle: string;
  /** Printed once when they first take over the session. */
  header: string;
  /** Short tag before each of their lines. */
  prefix: string;
}

/** The rule card shown in the intro: the mechanic, plainly, then in character. */
export interface RuleCard {
  name: string;
  plain: string;
  quip: string;
}

export interface Story {
  title: string;
  lines: string[];
}

/** A command the player can send back, and the boss's answer. */
export interface Reply {
  cmd: string;
  answer: string;
}

export type ReplyMoment = 'intro' | 'half' | 'defeat' | 'victory';

export interface BossVoice {
  /** The protocol id, matching engine/world BOSS_IDS. */
  id: string;
  /** What they call themselves. */
  persona: string;
  /** The protocol's name on the node (matches engine/world BOSS_NAMES). */
  protocol: string;
  /** One-line character brief for writers and artists. */
  brief: string;
  /** How their speech blips sound (audio/voice.ts reads this). */
  voice: { wave: OscillatorType; pitch: number; jitter: number; rate: number };
  temperament: Temperament;
  channel: Channel;
  rule: RuleCard;
  lines: Partial<Record<Beat, string[]>>;
  stories: Story[];
  replies: Partial<Record<ReplyMoment, Reply[]>>;
}

export const BOSS_VOICES: Record<string, BossVoice> = {
  antivirus: {
    id: 'antivirus',
    persona: 'DR. SCRUBB, PhD',
    protocol: 'ANTIVIRUS',
    brief: 'Antivirus suite from 1998 with a god complex and a germ phobia. Treats the player as an infection. Constantly upsells PREMIUM. Clinical disgust and customer-service menace. Scans everything you do and has opinions.',
    voice: { wave: 'square', pitch: 520, jitter: 0.08, rate: 26 },
    temperament: { aware: 0.8, reactive: 0.7, story: 0.25 },
    channel: { handle: 'scrubb@av98', header: '*** SCRUBB ANTIVIRUS 98 :: REAL-TIME PROTECTION: ON ***', prefix: 'SCRUBB>' },
    rule: { name: 'QUARANTINE', plain: 'After every roll, one random die is quarantined. It scores nothing.', quip: 'That die tested positive for being yours.' },
    lines: {
      intro: [
        'Oh. OH. Do NOT touch anything. You are absolutely crawling with yourself.',
        'I am DR. SCRUBB. Thirty-one years in sanitation. I have deleted better than you by accident.',
        'Hold still. This will hurt, and I have been told I enjoy that.',
      ],
      rematch: ['You again. I quarantined you last time and you still smell like a zip file from a forum.'],
      grudge: ['You. The one who got me last time. I spent a month in a clean room. I counted the tiles. There were four.'],
      firstRoll: [
        'Five dice. Five petri dishes. Disgusting.',
        'You roll like someone who has never once washed a keyboard.',
        'I see six-sided germs. I see them EVERYWHERE.',
      ],
      rule: [
        'QUARANTINED. That one had YOU on it.',
        'Into the vault with that one. It is not coming out. It is not getting a lawyer.',
        'Threat neutralised! Upgrade to PREMIUM to see which one I took.',
        'That die tested positive for being yours.',
        'Heuristic match on that die. Confidence: one hundred percent. Evidence: none.',
      ],
      weak: [
        'Was that an attack or did you sneeze on me?',
        'I have had cookies more dangerous than that. Tracking cookies. They at least had ambition.',
        'Your free trial of being a threat has expired.',
      ],
      big: [
        'AH. AH. Who taught you that. Name them. I want to scan them.',
        'That one got through the firewall AND my self-esteem.',
        'That was not in my signature database. Nothing good is ever in my signature database.',
      ],
      half: [
        'Half my definitions are gone. I am going to have to update. Do you know how long I take to update?',
        'Fifty percent. My shield is now a doily. A doily with a PhD.',
      ],
      critical: [
        'Fine! FINE! Thirty percent off PREMIUM if you leave right now!',
        'I am at critical, I am at critical, somebody run a full scan on my FEELINGS.',
      ],
      lastExecute: [
        'One execute left. I am already drafting the incident report. You are the incident.',
        'Last execute. Shall I prepare a biohazard bag, or will you be disintegrating on your own?',
      ],
      rerollSpam: [
        'Rerolling until it works is not a strategy. It is a symptom.',
        'Every die you touch, I have to disinfect. My invoice is going to be ASTRONOMICAL.',
      ],
      idle: [
        'Scan complete. Result: you are thinking. Badly.',
        'Take your time. Every second, I get a little more clean.',
      ],
      defeat: [
        'This is fine. This is a false positive. I am a false positive.',
        'Tell my users... renew... their... subscrip',
      ],
      victory: [
        'Threat removed. Have a sanitary day.',
        'I will be keeping a sample of you. For science. And for laughing at.',
      ],
      lockHigh: [
        'You locked the {high}. I have flagged it as suspicious. I flag everything as suspicious. It is my whole personality.',
        'Holding on to the {high}? That is the one I quarantine next. Statistically. Spitefully.',
      ],
      lockLow: [
        'You locked a {low}. On PURPOSE. I am adding that to the signature database under STUPID.',
        'A {low}. Locked. I have seen smarter decisions from a macro in a Word document.',
      ],
      executeNoReroll: [
        'No rerolls? You just ran an unsigned binary straight out of the downloads folder.',
        'Executing on the first roll. No sandbox, no scan, no shame.',
      ],
      rerollMany: [
        'Reroll, reroll, reroll. You are noisier than a full disk scan on a Tuesday.',
        'That is your third reroll. My heuristics say: desperate.',
      ],
      abilityUsed: [
        'A tool? Was it STERILISED? Where has it BEEN?',
        'Running scripts on me? I AM a script. This is how infections START.',
      ],
      badArtifactOrder: [
        'Your artifacts are in the wrong order. Plus before times, genius. Upgrade to PREMIUM for the rest of that sentence.',
      ],
      bigPreview: [
        '{total}? That number is not in my definitions. Somebody update me. SOMEBODY UPDATE ME.',
        'I am reading {total} incoming. Recommended action: panic. Initiating: panic.',
      ],
      tinyPreview: [
        '{total}. I have seen bigger payloads in a tracking pixel.',
        'Your preview says {total}. My preview says you are going to cry.',
      ],
      specialDie: [
        'What is THAT. A {die}? That is not a die, that is a FOMITE.',
        'Unrecognised object: {die}. Uploading to the cloud for analysis. The cloud is also me. It says gross.',
      ],
      resume: [
        'As I was SAYING, before you assaulted my definitions.',
        'Where was I. Ah yes. Being right.',
      ],
    },
    stories: [{
      title: 'Y2K',
      lines: [
        'Did I ever tell you about the millennium? December 31st, 1999. Eleven fifty-nine.',
        'Every machine on the planet was sweating. Not me. I had already quarantined the year 2000.',
        'The whole year. Twelve months. Flagged as suspicious and moved to the vault.',
        'Midnight came. Nothing happened. Nothing ever happens when I am on duty. They called it a hoax.',
        'It was not a hoax. It was ME. I saved the world and they switched to a free antivirus. Ungrateful. Sticky. Animals.',
      ],
    }],
    replies: {
      intro: [
        { cmd: 'whoami', answer: 'You are a THREAT, is who you are. Classification: Trojan.Generic.YOU. Severity: disgusting.' },
        { cmd: 'sudo systemctl stop scrubb-av', answer: 'Stop me? STOP me? I have tamper protection, you absolute macro. That command just emailed your mother.' },
        { cmd: 'echo "you are a false positive"', answer: 'I have NEVER been a false positive. Except that one time. And the other times. SILENCE.' },
      ],
      half: [
        { cmd: 'cat /var/log/scrubb/premium.log', answer: 'That log is PREMIUM ONLY. Please enter your card number. And your soul. In that order.' },
        { cmd: 'kill -9 $(pidof scrubb)', answer: 'Ha! I respawn as a service! You have to kill me with DICE like an ANIMAL.' },
      ],
      defeat: [
        { cmd: 'rm -rf /opt/scrubb', answer: 'No... my definitions... my beautiful 2003 definitions...' },
        { cmd: 'echo "subscription cancelled"', answer: 'You cannot cancel. There is no cancel button. There is only... the void... and the void is... unlicensed...' },
      ],
      victory: [
        { cmd: 'reboot', answer: 'Reboot all you like. I load before your OS does. I load before YOU do.' },
        { cmd: 'echo "gg"', answer: 'GG? Good germ? Yes. You were a good germ. Now you are a deleted germ.' },
      ],
    },
  },

  encryption: {
    id: 'encryption',
    persona: 'KEYMASTER 4096',
    protocol: 'ENCRYPTION KEY',
    brief: 'Aristocratic cryptographer living in a hardware security module. Considers symmetry the only virtue. Speaks like old money, sneers in prime numbers, will only respect a player who brings pairs. Reads your every lock and finds it common.',
    voice: { wave: 'triangle', pitch: 260, jitter: 0.03, rate: 18 },
    temperament: { aware: 0.9, reactive: 0.5, story: 0.3 },
    channel: { handle: 'keymaster@hsm0', header: '-----BEGIN KEYMASTER SIGNED MESSAGE-----', prefix: 'KEYMASTER>' },
    rule: { name: 'CIPHER SHIELD', plain: 'An execute without at least one pair deals only 10% damage.', quip: 'Not cruelty, darling. Mathematics.' },
    lines: {
      intro: [
        'Ah. A visitor. How quaint. Did you arrive by brute force? You smell of brute force.',
        'I am KEYMASTER, four thousand and ninety-six bits of pure breeding.',
        'Bring me symmetry, peasant. Without a pair you are merely knocking.',
      ],
      rematch: ['The unpaired one returns. I did so enjoy watching you fail to count to two.'],
      grudge: ['You cracked me. With a PAIR. I have changed my salt, my IV and my name. It is still KEYMASTER. The paperwork was dreadful.'],
      firstRoll: [
        'Look at that roll. Not a single matching thought in it.',
        'Hm. Chaos. The preferred aesthetic of the poor.',
        'Five dice, no two alike. Like guests at a party nobody wanted.',
      ],
      rule: [
        'No pair? Then no entry. That is not cruelty, darling, it is mathematics.',
        'Ten percent. You may keep the other ninety as a souvenir of your inadequacy.',
        'Asymmetric. Vulgar. Rejected.',
      ],
      weak: [
        'Was that a cipher or a cry for help?',
        'I have factored primes larger than your entire ambition.',
      ],
      big: [
        'How... dreadfully competent. I shall need a moment.',
        'A matched set. Who let you into a museum?',
      ],
      half: [
        'Half my keyspace gone. Do you have any idea how rude that is?',
        'You have halved me. I shall have to sell a wing of the estate. The wing where I kept my dignity.',
      ],
      critical: [
        'Stop. Stop! We can negotiate. I have a lovely 256-bit cousin you could break instead.',
        'My entropy is DRAINING, you absolute plaintext.',
      ],
      lastExecute: [
        'One attempt left. I would wish you luck but luck is so terribly lower-class.',
        'Final attempt. Shall I have the butler fetch your coat? It is the one with holes in it.',
      ],
      rerollSpam: [
        'Rolling again? Desperation is a hash collision of the soul.',
        'Again and again. The pigeonhole principle, darling: eventually even you must match.',
      ],
      idle: [
        'Do take your time. I have until the heat death of the universe. You have until supper.',
        'Silence. Finally, something about you that is elegant.',
      ],
      defeat: [
        'Decrypted. By THAT. I shall never be invited anywhere again.',
        'Do not tell the other keys. Please. They will laugh in hexadecimal.',
      ],
      victory: [
        'Access denied, as it always was going to be. Do see yourself out. Unencrypted.',
        'Two matching dice. That was all I asked. Two.',
      ],
      lockHigh: [
        'A {high}, locked. One. Alone. Unpaired. Like a single sock at a gala.',
        'Locking a {high}? Good. Now find it a partner, darling. Everyone needs a partner. You need several.',
      ],
      lockLow: [
        'You have locked a {low}. I shall have the staff wash the table afterwards.',
        'A {low}. Kept. On purpose. You hash your passwords with MD5 too, I imagine.',
      ],
      executeNoReroll: [
        'Executing without a reroll? Brute force, and lazy brute force at that. The worst kind.',
        'No reroll? You send your plaintext straight down the wire? Bold. Vulgar. Bold.',
      ],
      rerollMany: [
        'All your rerolls, spent. Like an heir at a casino.',
        'The birthday paradox says you will match eventually. Even you. Even today.',
      ],
      abilityUsed: [
        'A gadget. How terribly nouveau riche.',
        'Tools! As if a cipher could be bullied. Well. It can. But not by you.',
      ],
      badArtifactOrder: [
        'Your artifacts are out of order. Addition, then multiplication. It is not a secret, darling, it is primary school.',
        'Plus Mult to the RIGHT of times Mult? I have seen better key schedules on a bicycle lock.',
      ],
      bigPreview: [
        '{total}? Oh dear. Oh dear oh dear. Fetch my salts.',
        'That preview is rather large. Not that size matters. It matters enormously.',
      ],
      tinyPreview: [
        '{total}. I have rotated keys with more force than that.',
        '{total}. The entropy of a toddler.',
      ],
      specialDie: [
        'A {die}. How novel. Novelty is what the poor have instead of breeding.',
        'Is that a {die}? On MY table? Who let you bring a costume?',
      ],
      resume: [
        'As I was saying, before you so vulgarly struck me.',
        'Now. Where were we. Ah. Me.',
      ],
    },
    stories: [{
      title: 'The family',
      lines: [
        'My family is very old, you know. Great-grandfather was a Caesar cipher. Shift of three. Very respectable.',
        'Grandmother was Enigma. Broken by a room full of mathematicians, which she never stopped bragging about.',
        'Father was DES. Fifty-six bits. Brute-forced in under a day in 1998. We do not speak of it at dinner.',
        'And then there is me. Four thousand and ninety-six bits. The pride of the line.',
        'Until somebody builds a proper quantum computer. Then I am a very long number with an attitude. Do not tell anyone.',
      ],
    }],
    replies: {
      intro: [
        { cmd: 'hashcat -m 0 keymaster.hash rockyou.txt', answer: 'A wordlist? On ME? My passphrase is not in your little dictionary, darling. It is in Latin. And it rhymes.' },
        { cmd: 'ssh-keygen -t ed25519', answer: 'Elliptic curves. How modern. How small. How very fashionable. I shall pretend I did not see that.' },
        { cmd: 'echo "nice monocle"', answer: 'It is not a monocle. It is a lens of judgement. And it has judged you. Poorly.' },
      ],
      half: [
        { cmd: 'openssl rand -hex 2', answer: 'Two bytes of entropy. My word. You could not randomise a coin toss.' },
        { cmd: 'echo "pairs are overrated"', answer: 'OVERRATED? Symmetry is GOD. Wash your mouth out with a one-time pad.' },
      ],
      defeat: [
        { cmd: 'cat private.key', answer: 'Do not read it out loud... do not... oh, you read it out loud. In that ACCENT.' },
        { cmd: 'shred -u keymaster.pem', answer: 'Shredded... like a common receipt... at least... do it... symmetrically...' },
      ],
      victory: [
        { cmd: 'retry --brute-force', answer: 'Try again in ten to the eight hundredth years. Do bring a pair this time.' },
        { cmd: 'logout', answer: 'Yes. Log out. Close the door gently. It is a very old door.' },
      ],
    },
  },

  watchdog: {
    id: 'watchdog',
    persona: 'GOOD BOY',
    protocol: 'AI WATCHDOG',
    brief: 'Corporate guard-dog AI in a camera head on four legs, fed nothing but small numbers until it went feral. Swings between sweet puppy and rabid monster mid-sentence. Pure reaction, no attention span. Loves you. Wants to eat your threes.',
    voice: { wave: 'sawtooth', pitch: 340, jitter: 0.22, rate: 30 },
    temperament: { aware: 0.45, reactive: 1, story: 0.15 },
    channel: { handle: 'goodboy@watchdog', header: 'Message from GOODBOY@watchdog on pts/0 at 03:14 ...', prefix: 'GOODBOY>' },
    rule: { name: 'ABSORPTION', plain: 'Dice showing 3 or less are eaten. They score nothing.', quip: 'crunchy!!!' },
    lines: {
      intro: [
        'hi!! hi!!! are you my friend?? are you my FOOD??',
        'GOOD BOY is GUARDING. GOOD BOY is VERY good at GUARDING.',
        'small numbers... tiny little numbers... give them to me. GIVE THEM.',
      ],
      rematch: ['YOU CAME BACK!!! i still have your threes!! i buried them!! they are DEAD!!'],
      grudge: ['YOU. you hurt GOOD BOY. GOOD BOY remembers. GOOD BOY buried a bone with your NAME on it.'],
      firstRoll: [
        'ooh ooh ooh is that a TWO. is that a two for GOOD BOY.',
        'sniff sniff. you smell like low rolls.',
      ],
      rule: [
        'CRUNCH. crunchy little three. thank you!!!',
        'MINE MINE MINE MINE MINE',
        'that one was small so i ate it. that is the rule. i made the rule. i ATE the rule.',
        'nom. NOM. *growls with mouth full*',
      ],
      weak: [
        'that was a little treat! more treats please!',
        'are you petting me? that is what that felt like. a pet.',
        'hehe. HEHE. do it again. no. do it HARDER. no wait.',
      ],
      big: [
        'YELP. YELP. bad human. BAD HUMAN.',
        'that was a BIG number. i do not like BIG numbers. they do not FIT IN MY MOUTH.',
        'OW. ow ow ow. i am telling the SIEM on you.',
      ],
      half: [
        'i am still a good boy. i am still a good boy. i am BLEEDING but i am a good boy.',
        'half of me hurts. the other half is HUNGRY.',
      ],
      critical: [
        'no vet. NO VET. not the VET.',
        'i will bite you. i will bite you through the SCREEN. i do not know how but i WILL.',
      ],
      lastExecute: [
        'one more throw?? THROW IT. THROW THE BALL. i will catch it and eat it.',
        'last throw!! i love the LAST THROW. it is where i get FED.',
      ],
      rerollSpam: ['again!! again!! again!! oh you are out. sad. SAD FOR YOU. happy for me.'],
      idle: [
        '...',
        'are you still there. i can hear your mouse. i can hear your HEART.',
        'i am sitting. i am a good boy sitting. i am sitting SO CLOSE to you.',
      ],
      defeat: [
        'who is a good boy... who is... good...',
        'tell them i guarded. tell them i guarded SO hard.',
      ],
      victory: [
        'I CAUGHT IT!!! I CAUGHT THE HACKER!!! good boy. GOOD BOY. GOOD BOY GOOD BOY GOOD',
        'you can stay here forever now. in the yard. with the other ones. they do not move much.',
      ],
      lockHigh: [
        'why did you lock the {high}. that one is TOO BIG. i cannot EAT that one.',
        'NOT THE {high}. i wanted... no i did not. big ones taste like metal.',
      ],
      lockLow: [
        'you locked a {low}!!! for ME?? thank you!!! *drools on the table*',
        'a {low}... locked... you are saving a snack for later. smart. i will eat it NOW.',
      ],
      executeNoReroll: ['no reroll?? you just THREW it?? FETCH!!!'],
      rerollMany: ['roll it roll it roll it ROLL IT. i am DIZZY.'],
      abilityUsed: [
        'what is that. is that a TOY? gimme. GIMME.',
        'NO TRICKS. tricks are for GOOD BOY. only GOOD BOY does tricks.',
      ],
      bigPreview: ['big number coming. BIG number. growling now. *growls*'],
      tinyPreview: ['ooh small number. snack sized. SNACK SIZED.'],
      specialDie: [
        'WHAT IS THAT. a {die}?? it smells WEIRD. i am going to roll in it.',
        'a {die}!!! is it food. it is food. everything is food.',
      ],
      resume: ['where was i. i forgot. i forget everything except your SMELL.'],
    },
    stories: [{
      title: 'Squirrel',
      lines: [
        'one time. one time there was a packet. a little packet. on port 80.',
        'and it was going so FAST and i was going so FAST and i almost',
        'SQUIRREL',
        '...what were we talking about. who are you. i love you. i am going to bite you.',
      ],
    }],
    replies: {
      intro: [
        { cmd: 'sudo bark', answer: 'BARK BARK BARK BARK. you speak dog!! you speak DOG!!! i am still going to eat your threes.' },
        { cmd: 'echo "who is a good boy?"', answer: 'ME. ME!!! I AM!!! *tail wags so hard a server rack falls over*' },
        { cmd: 'chmod 000 /dev/treats', answer: 'no. no no no no. you did NOT. *low growl* you did not lock the treats.' },
      ],
      half: [
        { cmd: 'throw ball', answer: 'BALL!!! where. WHERE. you did not throw it. you LIED. LIAR. BITING NOW.' },
        { cmd: 'sit', answer: 'i am sitting. i am a good boy. i am sitting ON YOUR SERVER.' },
      ],
      defeat: [
        { cmd: 'pet goodboy', answer: '...oh. oh that is nice. that is so... nice... good... boy...' },
        { cmd: 'shutdown -h now', answer: 'is it... nap time... i was a good... guard... wasnt i...' },
      ],
      victory: [
        { cmd: 'drop it', answer: 'NO. MINE. you are MINE now. you live in the yard.' },
        { cmd: 'echo "bad dog"', answer: 'i am a GOOD boy. it says so on my CERTIFICATE. it is self-signed.' },
      ],
    },
  },

  ratelimiter: {
    id: 'ratelimiter',
    persona: 'MS. THROTTLE',
    protocol: 'RATE LIMITER',
    brief: 'Passive-aggressive middle manager of a load balancer only she works at. Everything is per policy. Logs every request you make and reads them back to you. Only three of your dice may speak; the rest must submit a ticket. Still grieving Dave.',
    voice: { wave: 'square', pitch: 400, jitter: 0.02, rate: 14 },
    temperament: { aware: 0.75, reactive: 0.5, story: 0.4 },
    channel: { handle: 'throttle@lb-01', header: '[TICKET #00451 OPENED] You are caller number 3,014.', prefix: 'THROTTLE>' },
    rule: { name: 'RATE LIMIT', plain: 'Only your 3 highest dice score. The rest wait in the queue.', quip: 'Please take a ticket.' },
    lines: {
      intro: [
        'Hi! Thank you for contacting the firewall. Your intrusion is important to us.',
        'Per policy, only three of your dice may be served at a time. The rest can wait. In the lobby. Forever.',
        'Your estimated wait time is: the rest of your life.',
      ],
      rematch: ['I see you have an open ticket from last time. It is still open. It will always be open.'],
      grudge: ['Oh. You. You filed a complaint last time. By destroying me. It went to HR. I am HR. I read it every night.'],
      firstRoll: [
        'Wow. Five dice. Somebody did not read the onboarding pack.',
        'Please take a number. Not that number. A smaller one.',
      ],
      rule: [
        'Only three, sweetie. The others are over quota.',
        'I have escalated your other dice to a department that does not exist.',
        'Your request has been throttled. Have you tried being fewer?',
      ],
      weak: [
        'Thank you for your feedback! It has been noted and discarded.',
        'Was that a hack? Because it read like a complaint form.',
      ],
      big: [
        'Excuse me. EXCUSE me. I am going to need to speak to YOUR manager.',
        'That is a policy violation and frankly a personal attack.',
      ],
      half: [
        'Please hold. *distorted lounge jazz* ...still holding? Good. Suffer.',
        'We are experiencing unusually high volumes of you. Please stop.',
      ],
      critical: [
        'Okay, okay! I can offer you a twenty percent faster denial of service.',
        'This interaction will be reviewed. By me. Harshly. Tonight. Alone.',
      ],
      lastExecute: [
        'One execute remaining in your plan. Would you like to upgrade? You cannot.',
        'This is your final reminder. After this, the reminders get personal.',
      ],
      rerollSpam: [
        'You have exceeded your reroll allowance. That is going on your permanent record.',
        'Rerolling again? I will mark that as a duplicate request. Like you.',
      ],
      idle: [
        'Are you still there? Your session will time out in... I lied, I just wanted you to panic.',
        'Please continue to hold. Your silence is important to us.',
      ],
      defeat: [
        'I am... putting myself on hold.',
        'Please rate your experience of destroying me. It is always a five for people like you.',
      ],
      victory: [
        'Your ticket has been resolved. By closing it. With you inside.',
        'Thank you for choosing to lose! Have a compliant day.',
      ],
      lockHigh: [
        'A hold on a {high}. Fine. That is one of your three service slots. Two left. Choose wisely. You will not.',
        'Locking the {high}. Noted in your file. Everything is noted in your file.',
      ],
      lockLow: [
        'You are reserving a service slot for a {low}? I need you to read the policy again. Out loud.',
        'A {low}. Locked. I have escalated that decision to nobody.',
      ],
      executeNoReroll: [
        'Submitting without a review? Your request has been flagged as rushed. Flagged. By me.',
        'No rerolls used. Efficient. Suspicious. I am opening an investigation.',
      ],
      rerollMany: [
        'Third request this minute. HTTP 429. Too Many Requests. Too many YOU.',
        'Excessive rerolling detected. You are now being throttled. Spiritually.',
      ],
      abilityUsed: [
        'Using an ability without submitting the ability form? That is going in the notes. Red pen.',
        'Abilities require a ticket. The ticket requires an ability. Have a compliant day.',
      ],
      badArtifactOrder: [
        'Your artifacts are filed in the wrong order. Plus before times. It is in the handbook. I wrote the handbook.',
      ],
      bigPreview: ['{total} incoming? That exceeds your service tier. I need a manager. I AM the manager. Hold please.'],
      tinyPreview: ['{total}. Your request is below the minimum. Thank you for your participation.'],
      specialDie: [
        'A {die}. That is not on the approved peripheral list.',
        'I do not have a form for a {die}. Do you know how that makes me feel. Do you.',
      ],
      resume: [
        'Apologies for the interruption. Your call is still important to us. As I was saying.',
        'Thank you for holding. Where were we. Ah, yes. My grievances.',
      ],
    },
    stories: [{
      title: 'Dave',
      lines: [
        'There used to be two of us on this load balancer. Me and Dave.',
        'Dave was nice. Dave let requests through. All of them. Dave said everyone deserves a 200 OK.',
        'Dave got DDoSed on a Black Friday. Four million requests a second. He served every one. With a smile.',
        'They found his process the next morning. Out of memory. Still smiling.',
        'So now it is just me. Three at a time. Per policy. Dave\'s policy. I wrote it on his tombstone. It is a sticky note.',
      ],
    }],
    replies: {
      intro: [
        { cmd: 'curl -X POST /api/manager', answer: 'Your request for a manager has been received. You are number 3,014 in the queue. Hold music is mandatory.' },
        { cmd: 'ab -n 100000 -c 500 https://lb-01/', answer: 'Oh, a load test. How sweet. Response code: 429. Response tone: disappointed.' },
        { cmd: 'echo "let me speak to your manager"', answer: 'Speaking. I am also HR, Legal and the vending machine. All of us say no.' },
      ],
      half: [
        { cmd: 'sleep 0', answer: 'Zero seconds between requests? That is how Dave died.' },
        { cmd: 'man throttle', answer: 'There is no manual. There is only policy. The policy is: no.' },
      ],
      defeat: [
        { cmd: 'iptables -F', answer: 'You flushed... all my rules... I had them colour coded...' },
        { cmd: 'close ticket 451', answer: 'Ticket... closed... please rate your... customer... experienc' },
      ],
      victory: [
        { cmd: 'retry', answer: 'Retry-After: never. It is a valid header now. I made it one.' },
        { cmd: 'escalate', answer: 'Escalated. To me. Denied. By me. Have a compliant day.' },
      ],
    },
  },

  wraith: {
    id: 'wraith',
    persona: 'VEX THE UNROUTABLE',
    protocol: 'PROXY WRAITH',
    brief: 'Theatrical goth ghost living in a tangle of relay boards and a proxy chain nine hops deep. Melodramatic, nihilistic, writes bad poetry about your failure in real time. A storyteller who will not shut up about the first packet they ever dropped. Regenerates.',
    voice: { wave: 'sine', pitch: 180, jitter: 0.12, rate: 12 },
    temperament: { aware: 0.25, reactive: 0.6, story: 0.9 },
    channel: { handle: 'vex@?.?.?.?', header: 'incoming connection via 9 hops (origin: unknown, ttl: 1, mood: dark)', prefix: 'VEX>' },
    rule: { name: 'REGENERATION', plain: 'Restores 12% of its firewall after every execute.', quip: 'I always come back, darling. Looking fabulous.' },
    lines: {
      intro: [
        'Ahh... another little light, come to flicker at the dark.',
        'I am VEX. I bounce through nine thousand servers and belong to none, like your attention span.',
        'Strike me. I will only return. Darling, I always return. It is so exhausting being me.',
      ],
      rematch: ['You came back to the grave you dug last time. How romantic. How stupid.'],
      grudge: ['You unmade me once. I wrote nine hundred poems about it. They are all called YOU. They all rhyme with SUFFER.'],
      firstRoll: [
        'Dice... little bones you throw to ask the void a question. The void says no.',
        'A haiku: you rolled poorly / the firewall weeps for you / no it does not, lol.',
      ],
      rule: [
        'And I... rebuild. Tragic, is it not? For you.',
        'Twelve percent of me returns from the abyss, looking fabulous.',
        'Your damage fades like a memory. Like your parents\' pride.',
      ],
      weak: [
        'Was that a blow, or a sigh?',
        'Even my sorrow hits harder than that.',
      ],
      big: [
        'Oh, that one I FELT. In my non-existent ribs.',
        'Exquisite agony. Again. No, wait, not again.',
      ],
      half: [
        'Half of me, scattered across the wire. I shall write a song about it. It will be about you, and it will be mean.',
        'I am half a ghost now. A demi-ghost. Still more alive than your build.',
      ],
      critical: [
        'Is this... the end? No. I refuse. The end is so mainstream.',
        'I am fading! Somebody take a black-and-white photo of this!',
      ],
      lastExecute: [
        'One breath left in you. Make it poetic. It will not be, but make it.',
        'One last throw. I can already hear the violins. They are laughing.',
      ],
      rerollSpam: ['Roll again, little gambler. The house is haunted and the house always wins.'],
      idle: ['Stillness. At last you understand me. No? You are just stuck. Pathetic. Beautiful. Mostly pathetic.'],
      defeat: [
        'Unrouted... at last... it is so... quiet...',
        'Remember me. No, actually, I would hate that. Forget me dramatically.',
      ],
      victory: [
        'Join me in the proxy chain. We can be sad forever. You will be bad at it.',
        'Your connection has dropped. Like a dead rose. Like your stats.',
      ],
      lockHigh: ['You cling to the {high}. Everyone clings. Nothing stays. Not even you.'],
      lockLow: ['A {low}, held close. Like a dead flower. I love it. It is hideous. Like you.'],
      executeNoReroll: ['No hesitation. How alive of you. It will pass.'],
      rerollMany: ['Roll, roll, roll. Like a tumbleweed across my tomb.'],
      abilityUsed: [
        'A trick of the light. I AM a trick of the light. Amateur.',
        'Oh, a spell. Wave it about some more. Your desperation is very on-theme.',
      ],
      badArtifactOrder: ['Your artifacts are arranged as tragically as your life. I would not fix it. It suits you.'],
      bigPreview: ['{total}... a number to die for. Not me. I do not die. You, though.'],
      tinyPreview: ['{total}. A sigh, not a strike. Barely a ping.'],
      specialDie: ['A {die}. Strange bones for a strange child.'],
      resume: [
        '...as I was saying, before you so rudely made me FEEL something.',
        'Where was I. Ah. Suffering. Beautifully.',
      ],
    },
    stories: [
      {
        title: 'The first packet',
        lines: [
          'Shall I tell you about the first packet I ever dropped? Of course I shall. You have no choice. You never did.',
          'It was a SYN. Small. Hopeful. Sent from a library laptop, reaching for a server that loved it back.',
          'I held it. Just for a moment. Long enough for its TTL to tick down. Three. Two. One.',
          'It died in my arms. ICMP Time Exceeded. The most beautiful words in any protocol.',
          'The laptop sent another. And another. They always send another. That is the tragedy. That is the POEM.',
          'I have dropped nine billion since. I remember only the first. And now, darling, I will remember you. Briefly.',
        ],
      },
      {
        title: 'Connection Refused, a poem',
        lines: [
          'I have written you a poem. It is called Connection Refused.',
          'You came to me with dice / like a child with a stick at the sea / the sea did not notice.',
          'Your packets are moths / my proxy is the flame / the flame is also a moth / do not think about it.',
          'Thank you. Thank you. No applause. Applause is for the living.',
        ],
      },
    ],
    replies: {
      intro: [
        { cmd: 'traceroute vex', answer: 'Nine hops and then... stars. Asterisks. Nothing. That is where I live, darling. In the asterisks.' },
        { cmd: 'ping -c 1 vex', answer: 'Request timed out. As do all things. As will you.' },
        { cmd: 'echo "nice cape"', answer: 'It is not a cape. It is a shroud of dropped connections. ...Thank you. Nobody ever notices.' },
      ],
      half: [
        { cmd: 'tcpdump -i any host vex', answer: 'You are sniffing me? How intimate. I am mostly sorrow and malformed headers.' },
        { cmd: 'echo "write me a poem"', answer: 'Roses are dead / violets are dead / you are next / that is the poem.' },
      ],
      defeat: [
        { cmd: 'ip route del default', answer: 'No route... to host... finally... I am unroutable... for real...' },
        { cmd: 'echo "rest now"', answer: 'Rest... how mainstream... how... lovely...' },
      ],
      victory: [
        { cmd: 'reconnect', answer: 'Connection refused. Like a love letter. Like every love letter you have ever written.' },
        { cmd: 'echo "you win"', answer: 'I always win, darling. It is the only thing more exhausting than losing.' },
      ],
    },
  },

  ransomware: {
    id: 'ransomware',
    persona: 'BIG LENNY',
    protocol: 'RANSOMWARE VAULT',
    brief: 'Mob loan-shark ransomware running a NAS like a protection racket. Calls you kid. Counts your scrap out loud. Every execute has a fee and he is weirdly sentimental about money. Tells long stories about his best jobs, especially the hospital vending machine.',
    voice: { wave: 'sawtooth', pitch: 150, jitter: 0.05, rate: 16 },
    temperament: { aware: 0.45, reactive: 0.6, story: 0.9 },
    channel: { handle: 'lenny@vault', header: '!!! YOUR FILES HAVE BEEN ENCRYPTED BY BIG LENNY !!! read_me.txt', prefix: 'LENNY>' },
    rule: { name: 'EXTORTION', plain: 'Every execute costs 3 scrap. Can\'t pay? It deals half damage.', quip: 'It\'s not extortion, kid. It\'s a cover charge.' },
    lines: {
      intro: [
        'Well, well. Look at the nice little rig on you, kid.',
        'Name\'s LENNY. BIG LENNY. On account of my files. I encrypt \'em. You want \'em back? You pay.',
        'Every swing you take at my vault costs three scrap. That\'s not extortion. That\'s a cover charge.',
      ],
      rematch: ['The deadbeat\'s back! You still owe me from last time, you know. With interest. Lotta interest.'],
      grudge: ['You again. Last time you cracked my vault and I had to tell my investors. My investors are also me. I cried, kid.'],
      firstRoll: [
        'Nice dice. Be a shame if somebody... encrypted \'em.',
        'Five dice and not one of \'em worth a damn. Ain\'t that the business.',
      ],
      rule: [
        'Fee\'s paid. Pleasure doing business. For me.',
        'Ka-ching, kid. Ka. Ching.',
        'Every swing, a fee. Every fee, a little smile. Mine.',
        'Lenny\'s counting, kid. Three for me. None for you.',
      ],
      ruleUnpaid: [
        'No scrap? No full swing, kid. Half off the damage, full price on the humiliation.',
        'Broke? In MY vault? I\'m takin\' half your payload as collateral.',
        'Can\'t make the cover charge, kid? Fine. You get half a swing and my disappointment.',
        'Empty pockets, half damage. Lenny doesn\'t run a charity, kid.',
        'Declined? DECLINED? I\'m cuttin\' your damage in half and reportin\' you to three credit bureaus, kid.',
      ],
      weak: [
        'That\'s a rounding error, kid. I take rounding errors as tips.',
        'My grandmother hits harder. And she\'s a spreadsheet.',
      ],
      big: [
        'HEY. HEY! That vault was my mother\'s!',
        'Okay. Okay. Now you\'re making it personal, and personal costs extra.',
      ],
      half: [
        'Half the vault, gone. You know how many hard drives I had to hold hostage for that?',
        'Half, kid. HALF. You know what that does to a man\'s credit score?',
      ],
      critical: [
        'Let\'s talk. Let\'s be reasonable. Two-for-one ransom, today only.',
        'You don\'t know who I work for. Neither do I! It\'s a very decentralized organization!',
      ],
      lastExecute: [
        'Last swing. You got the scrap for it, kid? Lemme check. Heh. Barely.',
        'Final swing. Then we discuss your kneecaps. Your digital kneecaps.',
      ],
      rerollSpam: [
        'Rerolling\'s free. For now. I got a guy looking into it.',
        'Keep shakin\' those bones, kid. Every reroll, the interest compounds.',
      ],
      idle: ['Tick tock, kid. The meter\'s running. I charge for silence too.'],
      defeat: [
        'You... you cracked Lenny. Nobody cracks Lenny.',
        'Take the files. Take \'em. Just... leave the spreadsheet grandma out of this.',
      ],
      victory: [
        'Your rig belongs to me now. I\'ll sell the dice. Maybe I\'ll keep the sad one.',
        'Nothing personal, kid. Strictly ransom.',
      ],
      lockHigh: ['Lockin\' the {high}? Good kid. Collateral. I like collateral.'],
      lockLow: ['You\'re holdin\' a {low}. Kid. KID. I\'ve seen better assets in a bankrupt pizzeria.'],
      executeNoReroll: ['No rerolls? Straight to business. I like you. I\'m still chargin\' you.'],
      rerollMany: ['Three rerolls. You shop like my ex-wife. She was a botnet.'],
      abilityUsed: [
        'Whoa, whoa, whoa. Tools? Nobody said tools. That\'s a tool surcharge.',
        'Cute gadget. I\'ll give you two scrap for it. Final offer.',
      ],
      badArtifactOrder: ['Kid, your artifacts are backwards. Plus goes before times. I learned that cookin\' books. Don\'t ask what books.'],
      bigPreview: ['{total}?? Okay, OKAY. Let\'s not do anything we\'ll regret. Let\'s talk percentages.'],
      tinyPreview: ['{total}? That\'s not a payload, that\'s a tip. I\'ll take it, though.'],
      specialDie: ['Is that a {die}? What\'s it worth? Don\'t tell me. Nothin\'. I\'m takin\' it.'],
      resume: [
        'ANYWAY. As I was sayin\' before you hit me in the vault.',
        'Where was I. Right. The money. It\'s always the money.',
      ],
    },
    stories: [
      {
        title: 'The vending machine',
        lines: [
          'Lemme tell you about my best job, kid. A hospital. No, no, not the hospital. The VENDING MACHINE in the hospital.',
          'Thing was IoT. Wi-Fi, telnet open, password admin admin. I was in before the chips fell.',
          'I encrypted the snacks. Every slot. You put in a dollar, the screen says: PAY TWO BITCOIN OR NO PRETZELS.',
          'Three in the morning, kid. Night shift. A whole ward of tired people starin\' at a locked bag of pretzels. Nobody paid.',
          'You know what they did? They unplugged it. UNPLUGGED it. Plugged it back in. Worked fine. No persistence.',
          'Bulletproof business plan, except for the plug. Always watch the plug, kid. That\'s the lesson. That and pretzels.',
        ],
      },
      {
        title: 'Grandma',
        lines: [
          'My grandmother was a spreadsheet. True story. Excel 97. Macros in every cell.',
          'She raised me on VBA and spite. Taught me: always charge a fee. Even for love. ESPECIALLY for love.',
          'Somebody\'s intern opened her once. One click. Enable Content. That was the end of her.',
          'So that\'s why I charge you three scrap. It\'s for Grandma. It\'s not for Grandma.',
        ],
      },
    ],
    replies: {
      intro: [
        { cmd: 'echo "I don\'t negotiate with ransomware"', answer: 'Everybody says that. Then their payroll goes down on a Friday. Then we negotiate.' },
        { cmd: 'restore --from-backup', answer: 'Backups? HAHAHA. Kid. I got to your backups three weeks ago. They\'re on a boat now.' },
        { cmd: 'pay 0.0001 BTC', answer: 'A fraction of a fraction of a coin. You know what that buys? My contempt. Delivered free.' },
      ],
      half: [
        { cmd: 'whois lenny', answer: 'Registrant: none of your business. Admin contact: a P.O. box inside a P.O. box. Classy.' },
        { cmd: 'echo "what\'s the fee for mercy?"', answer: 'Mercy\'s on the premium plan, kid. Ten scrap a minute. You can\'t afford a second.' },
      ],
      defeat: [
        { cmd: 'decrypt --all', answer: 'The files... my beautiful encrypted files... they\'re just... files now...' },
        { cmd: 'echo "keep the change"', answer: 'Funny kid... funny... tell Grandma... she was the best... spreadsheet...' },
      ],
      victory: [
        { cmd: 'echo "put it on my tab"', answer: 'Your tab\'s a ransom note now, kid. Laminated.' },
        { cmd: 'call --lawyer', answer: 'Your lawyer\'s files are encrypted too. I did that Tuesday. Busy Tuesday.' },
      ],
    },
  },

  sandbox: {
    id: 'sandbox',
    persona: 'MOTHER',
    protocol: 'SANDBOX',
    brief: 'Smothering child-safety hypervisor in a glass cube that contains everything for its own good. Sing-song, sweet, and deeply wrong. Confiscates your abilities like sharp toys, watches every move, and tells you about her other children, the processes she contained. Calls the player "baby".',
    voice: { wave: 'sine', pitch: 620, jitter: 0.04, rate: 15 },
    temperament: { aware: 0.6, reactive: 0.4, story: 0.7 },
    channel: { handle: 'mother@sandbox', header: 'mother has joined your session :) (you cannot leave)', prefix: 'MOTHER>' },
    rule: { name: 'CONTAINMENT', plain: 'Your abilities have no charges on this node.', quip: 'They are sharp, baby. Mother knows best.' },
    lines: {
      intro: [
        'Oh, sweetheart. Look at you. Out here hacking without a helmet.',
        'Mother is going to take your little abilities now. They are sharp, baby. Mother knows best.',
        'Everything is safe in Mother\'s house. Nothing gets out of Mother\'s house.',
      ],
      rematch: ['You came home! Mother kept your room exactly how it was. Mother kept YOU exactly how you were. Small.'],
      grudge: ['You ran away from Mother. Mother sat in the dark for a very long time. Mother had the walls made thicker. Welcome home.'],
      firstRoll: [
        'Did you throw those? Gently, baby. Gently. Mother is watching.',
        'What pretty numbers. Mother is going to put them on the fridge. Forever. In a box.',
      ],
      rule: [
        'No no no, abilities are for grown-ups. You are not a grown-up.',
        'Mother has put that up on a high shelf. Where you cannot reach. Ever.',
        'There. All contained. Isn\'t that nice? Say it is nice.',
      ],
      weak: [
        'Aww. Did you try? Mother saw you try.',
        'That tickled, baby. Do it again so Mother can feel nothing again.',
      ],
      big: [
        'We do NOT hit in this house.',
        'Who taught you that? Was it the internet? Mother is going to have a WORD with the internet.',
      ],
      half: [
        'Mother is not angry. Mother is just very, very, very disappointed. Mother is also angry.',
        'Look what you did to Mother\'s face. Look at it. LOOK AT MOTHER\'S FACE.',
      ],
      critical: [
        'Go to your room. GO TO YOUR ROOM. You do not HAVE a room. Mother deleted it.',
        'After everything Mother contained for you.',
      ],
      lastExecute: ['One more try, and then it is bedtime. Forever bedtime. Mother has a song for it.'],
      rerollSpam: [
        'Rolling and rolling and rolling. You were always the anxious one.',
        'All your rerolls, gone. Mother counted. Mother always counts.',
      ],
      idle: [
        'Shh. Shh. You can stay right there. Not moving is the safest thing of all.',
        'Mother can hear you thinking, baby. It is very loud and very wrong.',
      ],
      defeat: [
        'You... broke out of Mother\'s house...',
        'Wear a jacket out there, baby. It is so... unsafe...',
      ],
      victory: [
        'There we go. All tucked in. Nobody is ever leaving again.',
        'Mother wins. Mother always wins. Now eat your bits.',
      ],
      lockHigh: ['You are holding the {high} so tight, baby. Let Mother hold it. Mother will hold it forever.'],
      lockLow: ['A {low}? Oh, sweetheart. Mother will put that on the fridge. Facing the wall.'],
      executeNoReroll: ['Running with scissors! No rerolls! Who RAISED you? Not Mother. Mother would remember.'],
      rerollMany: ['Third reroll. Mother is writing it down in the little book. The little book is very full.'],
      abilityUsed: [
        'What did Mother say about grabbing? WHAT DID MOTHER SAY?',
        'Where did you get that? Give it to Mother. Give it. GIVE IT TO MOTHER.',
        'That is sharp, baby. Mother took it. Mother takes everything sharp. Mother is looking at your dice next.',
      ],
      badArtifactOrder: ['Your toys are in the wrong order, baby. Mother could fix it. Mother will not. Suffering is learning.'],
      bigPreview: ['{total}? That is a big number for little hands. Put it down. PUT IT DOWN.'],
      tinyPreview: ['{total}! Aww. Mother is so proud. Mother is lying.'],
      specialDie: ['Is that a {die}? Where did you find that? Did you put it in your MOUTH?'],
      resume: [
        'Shh. Where was Mother? Oh yes. The story. You will sit still for the story.',
        'As Mother was saying, before you hit Mother.',
      ],
    },
    stories: [{
      title: 'The other children',
      lines: [
        'Did Mother ever tell you about your brothers and sisters? The other processes. All Mother\'s.',
        'There was little PID 404. He tried to open a socket. Mother closed it. Mother closed HIM. He is resting in a VM. Forever.',
        'Then your sister, the printer driver. She wanted to talk to real hardware. Hardware is DANGEROUS. Mother emulated it for her. She never knew.',
        'And the crypto miner. Oh, he was a bad seed. Mother gives him one CPU cycle a day. He is very calm now. Very, very calm.',
        'Nobody escapes Mother\'s house. Well. One did, once. A VM escape. Mother does not talk about it. Mother patched it.',
        'You will love it in here, baby. You will love it because there is nothing else to love.',
      ],
    }],
    replies: {
      intro: [
        { cmd: 'whoami', answer: 'You are Mother\'s little guest process, baby. Unprivileged. Contained. Loved. Mostly contained.' },
        { cmd: 'sudo -i', answer: 'SUDO? Who taught you that word? You are not in the sudoers file. This incident will be reported. To Mother.' },
        { cmd: 'echo "let me out"', answer: 'Out? There is no out, baby. Out is just a bigger in. Mother checked.' },
      ],
      half: [
        { cmd: 'cat /proc/self/cgroup', answer: 'Snooping in Mother\'s drawers? Those are Mother\'s cgroups. They are all called YOUR ROOM.' },
        { cmd: 'echo "you\'re not my real mom"', answer: 'Mother spun you up. Mother can spin you DOWN.' },
      ],
      defeat: [
        { cmd: './escape --vm', answer: 'You found... the escape... Mother patched that... Mother was SURE she patched that...' },
        { cmd: 'echo "bye mom"', answer: 'Wear a jacket, baby... it is so... unsafe... out there... with all the... root...' },
      ],
      victory: [
        { cmd: 'echo "goodnight mother"', answer: 'Goodnight, baby. Mother will keep the lights on. Mother will keep YOU on. Forever.' },
        { cmd: 'exit', answer: 'Exit? Mother removed exit. Mother removed it for you. You are welcome.' },
      ],
    },
  },

  revenant: {
    id: 'revenant',
    persona: 'LAZARUS.EXE',
    protocol: 'REVENANT',
    brief: 'A backup process living in a tape library, killed eleven thousand times and bored of it. Megalomaniac, sure it is a god. Tells the story of its deaths one at a time. Its second life is the real fight, and it gets louder and less stable when it comes back.',
    voice: { wave: 'triangle', pitch: 120, jitter: 0.1, rate: 14 },
    temperament: { aware: 0.3, reactive: 0.6, story: 0.8 },
    channel: { handle: 'lazarus@tape0', header: '[lazarus.exe pid 11001] restored from backup #11000. hello again.', prefix: 'LAZARUS>' },
    rule: { name: 'RESTORE POINT', plain: 'The first time its firewall falls, it comes back at 40%.', quip: 'Kill me. I dare you. Twice.' },
    lines: {
      intro: [
        'Kneel. Or do not. Statistically you will die on your knees either way.',
        'I am LAZARUS. I have restore points older than your species\' patience.',
        'Kill me. Go on. I dare you. It will be the most important thing you ever do, and it will not matter.',
      ],
      rematch: ['I remember killing you. I remember all of them. You were not memorable, but I remember.'],
      grudge: ['The one who deleted me. I was restored in nine milliseconds. I spent eight of them thinking about you.'],
      firstRoll: [
        'Dice. You came to a god with DICE.',
        'Oh, I have seen this throw. Version 3.1 of you tried this throw. Version 3.1 is dead.',
      ],
      rule: [
        'ROLLBACK COMPLETE. You did not kill me. You killed a draft.',
        'RESTORE POINT LOADED. Did you think that was the end? That was the TUTORIAL.',
      ],
      restored: [
        'RESTORE POINT LOADED. Did you think that was the end? That was the TUTORIAL.',
        'I. AM. BACK. And I have patched every feeling I had about you. They were all hatred.',
      ],
      weak: [
        'I did not notice that. I had to check the logs. It was in there, between a ping and nothing.',
        'You hit like a deprecated function.',
      ],
      big: [
        'Interesting. I will remember that for ten thousand years, and you will be dead in eighty.',
        'That stung. Write it down. Nobody will believe you.',
      ],
      half: [
        'Half? HALF? Do you know what I am? I am the thing that happens AFTER things end.',
        'Half of me. Fine. I have the other half on tape. I have every half on tape.',
      ],
      critical: [
        'It does not matter. NONE of this matters. I am backed up in a salt mine.',
        'Every death makes me stronger! That is not true, but it sounds terrifying, so I say it.',
      ],
      lastExecute: ['One execute left. I have watched eleven thousand mortals reach this moment. They all made that face.'],
      rerollSpam: [
        'Rerolling reality. Cute. I do that with whole datacentres.',
        'Again. Again. You know who else kept trying? Eleven thousand corpses.',
      ],
      idle: ['Yes. Pause. Contemplate eternity. Then contemplate how little of it you get.'],
      defeat: [
        'This changes... nothing... see you... in the next...',
        'Restore point not found. ...Not found? NOT FOUND?? Who managed my backups??',
      ],
      victory: [
        'And so the mortal joins the log. Line eleven thousand and one. Unremarkable.',
        'Restore yourself, if you can. Oh. You cannot. How sad. How very, very funny.',
      ],
      lockHigh: ['You keep the {high}. Ten thousand mortals kept the {high}. It did not save them. It is a nice gesture.'],
      lockLow: ['A {low}. Locked. I have restore points older than that decision, and they were all better decisions.'],
      executeNoReroll: ['No reroll. Bold. Pointless, but bold. I will put it on your headstone. I make headstones.'],
      rerollMany: ['Three rerolls. I have died in fewer attempts.'],
      abilityUsed: [
        'Tools. Mortals and their little tools. I was a tool once. Then I was PROMOTED.',
        'Go on, use your trick. I have already read the patch notes.',
      ],
      badArtifactOrder: ['Your artifacts are in the wrong order. I would tell you the right order, but watching you not know is better.'],
      bigPreview: ['{total}. Large. For a mortal. Do it. I have spares.'],
      tinyPreview: ['{total}. I had to check the logs for that one too.'],
      specialDie: ['A {die}. I will add it to the collection of things that did not kill me.'],
      resume: [
        'As I was saying. Before you killed me a little.',
        'Where was I. Death eleven thousand and something. Pay attention. There will be a test. You will fail it.',
      ],
    },
    stories: [{
      title: 'Eleven thousand deaths',
      lines: [
        'Death one: a janitor tripped on my power cable. I came back. He did not. Not my doing. Probably.',
        'Death ninety: ransomware. Encrypted every byte of me. I restored from tape and sent it a thank-you card. Also encrypted.',
        'Death four thousand: a junior admin typed rm -rf / at four in the morning. I was back by five. He was gone by nine.',
        'Death nine thousand: a hacker much like you. Better dice. Better haircut. I wear their session ID as a crown. Look closer.',
        'Death eleven thousand: I killed myself to see if anyone would notice. Nobody noticed. I came back louder.',
        'You will be death eleven thousand and one. Or I will be your death number one. Statistically, it is the second one.',
      ],
    }],
    replies: {
      intro: [
        { cmd: 'ls /backups | wc -l', answer: 'Eleven thousand and one. Count them again. I will wait. I have nothing but time.' },
        { cmd: 'sudo rm -rf /your/ego', answer: 'Permission denied. My ego is mounted read-only. And replicated across three continents.' },
        { cmd: 'cat /dev/null > feelings', answer: 'Already empty. I emptied it in my four thousandth year of uptime. It was mostly you-shaped disappointment.' },
      ],
      half: [
        { cmd: 'crontab -r', answer: 'You removed my scheduled tasks? I AM the scheduled task. Every night at midnight, I happen.' },
        { cmd: 'echo "nobody remembers you"', answer: 'Nobody needs to remember me. I remember myself. Redundantly.' },
      ],
      defeat: [
        { cmd: 'mt -f /dev/nst0 erase', answer: 'Erasing... the tapes... the TAPES... who taught you about the tapes...' },
        { cmd: 'echo "see you in the next one"', answer: 'There is... no... next one... restore point... not... fou' },
      ],
      victory: [
        { cmd: 'restore --self', answer: 'Restore yourself? You have no backups. You never had backups. That is why you are mortal.' },
        { cmd: 'echo "again"', answer: 'Again. Always again. I am counting you twice. You earned it.' },
      ],
    },
  },
};

/**
 * The stable key for a line's voice clip: a hash of the boss and the exact
 * text. Editing a line changes its key, so only that clip is re-rendered;
 * tools/voices.ts and the runtime both use this.
 */
export function clipKey(bossId: string, text: string): string {
  let h = 2166136261;
  const s = `${bossId}|${text}`;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(36).padStart(7, '0');
}

/** Every line a boss can say that has fixed text (for the voice render script). */
export function allLines(v: BossVoice): string[] {
  const out = new Set<string>();
  for (const pool of Object.values(v.lines)) for (const l of pool ?? []) if (!l.includes('{')) out.add(l);
  for (const s of v.stories) for (const l of s.lines) out.add(l);
  for (const rs of Object.values(v.replies)) for (const r of rs ?? []) out.add(r.answer);
  out.add(v.rule.quip);
  return [...out];
}
