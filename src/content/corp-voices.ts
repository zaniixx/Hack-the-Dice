/**
 * The corporations talking back. Ported from v1 (src/data/corps.js voice
 * banks, src/game/voice.js rationing) as plain data.
 *
 * Each corp comments on the run: a greeting when you arrive on its server
 * (node 1), a sneer at a feeble execute, a rattled line when one lands, and a
 * parting line when it loses a node, loses the server, or traces you. The
 * tones differ on purpose (OMNIDYNE is HR, HELIX is rude about money, NULLSEC
 * could not care less) so a server reads as a place, not a number.
 *
 * Bosses are the loud characters (content/boss-voices); corps are the
 * background chatter between them, and should stay quieter.
 *
 * Lines are flavour: pick them with cosmetic randomness, never a seeded engine
 * stream, so flavour can never move the dice.
 */

export type CorpEvent =
  | 'greet'   // arriving on the server (node 1)
  | 'weak'    // an execute that dealt < 5% of max HP (engine Moment 'weak')
  | 'hurt'    // an execute that dealt >= 35% of max HP (engine Moment 'big')
  | 'breach'  // a node of theirs fell
  | 'owned'   // the boss fell and the run migrates off their server
  | 'traced'; // they traced the player: run over

export interface CorpVoice {
  /** Matches engine/world.ts CORPS[].id. */
  id: string;
  name: string;
  tagline: string;
  lines: Record<CorpEvent, string[]>;
}

/** How often an in-fight remark (weak / hurt) actually gets said (v1 BANTER_CHANCE). */
export const BANTER_CHANCE = 0.55;

/** Events that are banter: rationed by BANTER_CHANCE. The rest always speak. */
export const BANTER_EVENTS: readonly CorpEvent[] = ['weak', 'hurt'];

export const CORP_VOICES: Record<string, CorpVoice> = {
  omnidyne: {
    id: 'omnidyne', name: 'OMNIDYNE', tagline: 'Synergy, at scale.',
    lines: {
      greet: [
        'Welcome to OMNIDYNE. This session may be recorded for quality purposes.',
        'OMNIDYNE values your interest in our infrastructure. Please do not touch it.',
      ],
      weak: [
        'Your intrusion did not meet this quarter\'s targets.',
        'That has been logged as a learning opportunity. Yours.',
        'We have filed that under "minor, unscheduled enthusiasm".',
      ],
      hurt: [
        'Escalating. Someone senior has been paged, and they are annoyed.',
        'That will require a memo. A long one.',
      ],
      breach: [
        'We have updated the incident timeline to say this was planned.',
        'The node has been reclassified as a pilot programme.',
        'Nobody panic. Everybody panic quietly, in writing.',
      ],
      owned: ['OMNIDYNE thanks you for your interest and wishes you well elsewhere.'],
      traced: ['Your access has been revoked. Please return your lanyard.'],
    },
  },
  kairos: {
    id: 'kairos', name: 'KAIROS BIOTECH', tagline: 'Better living, eventually.',
    lines: {
      greet: [
        'KAIROS BIOTECH. Your pulse is 104. We have stored that.',
        'Relax. Everything you do here is being measured, for your benefit.',
      ],
      weak: [
        'That registered as mild stress. We recommend hydration.',
        'Interesting. Weak, but interesting. We are taking notes.',
        'Your technique is within normal parameters. Disappointingly normal.',
      ],
      hurt: [
        'Remarkable. We would like a sample of whatever you are running on.',
        'That response was not in the model. We are thrilled and concerned.',
      ],
      breach: [
        'The node has expired. We will grow another.',
        'Tissue rejected. Beginning a fresh culture.',
        'You have contaminated the sample. We will study the contamination.',
      ],
      owned: ['You are now part of our longitudinal study. Indefinitely.'],
      traced: ['Session terminated. The subject is still viable, for now.'],
    },
  },
  helix: {
    id: 'helix', name: 'HELIX CAPITAL', tagline: 'We were always going to win.',
    lines: {
      greet: [
        'HELIX CAPITAL. You cannot afford to be here.',
        'Our systems have priced you already. You came out cheap.',
      ],
      weak: [
        'That is not a breach, that is a rounding error.',
        'We have lost more in a lunch than you just took.',
        'Adorable. Do it 400,000 more times and we might notice.',
      ],
      hurt: [
        'Unacceptable. We are shorting your entire network.',
        'That came out of a bonus. Someone will be furious about this.',
      ],
      breach: [
        'Write it down as a loss. We employ people for exactly this.',
        'The node is gone. The paperwork will say it was never ours.',
        'Fine. It was underperforming anyway.',
      ],
      owned: ['Liquidated. We will see you in a smaller market.'],
      traced: ['Position closed. You were never liquid enough for this.'],
    },
  },
  zentra: {
    id: 'zentra', name: 'ZENTRA DEFENSE', tagline: 'Peace, enforced.',
    lines: {
      greet: [
        'ZENTRA DEFENSE. You are trespassing on a hardened asset.',
        'This network is defended. That was your only warning.',
      ],
      weak: [
        'Impact negligible. Recommend you go home.',
        'Contact registered. Threat level: embarrassing.',
        'That will not get through plate. Try harder or leave.',
      ],
      hurt: [
        'Perimeter compromised. Weapons free.',
        'Direct hit. All units, stop treating this as a drill.',
      ],
      breach: [
        'Node lost. Falling back.',
        'Position abandoned. Regrouping at the next line.',
        'They took it. Somebody is going to answer for that.',
      ],
      owned: ['Command authorised withdrawal. You did not win. We relocated.'],
      traced: ['Target acquired. Trace complete. Do not come back.'],
    },
  },
  nullsec: {
    id: 'nullsec', name: 'NULLSEC ORBITAL', tagline: 'Uptime is a strong word.',
    lines: {
      greet: [
        'NULLSEC ORBITAL, thanks for holding. Your call matters to no one.',
        'You have reached orbital ops. Nobody here is paid enough to stop you.',
      ],
      weak: [
        'Ticket filed. Someone will look at it in 2079.',
        'That did less than the last solar flare, and we ignored that too.',
        'Sorry, was that an attack? The alarm has been broken since March.',
      ],
      hurt: [
        'Okay, that one woke the night shift. Both of them.',
        'Huh. That is going to show up on a report we will never read.',
      ],
      breach: [
        'Node is gone. Honestly it was scheduled for decommission anyway.',
        'Great, now the coffee machine is offline too. Hope you are proud.',
        'Logged as "space weather". Nobody checks.',
      ],
      owned: ['Sure, take it. We have eleven more and none of them work either.'],
      traced: ['Connection terminated. Please rate this experience one to five.'],
    },
  },
  archon: {
    id: 'archon', name: 'ARCHON AI', tagline: 'I have already considered this.',
    lines: {
      greet: [
        'ARCHON. I modelled this intrusion. You lose in most branches.',
        'I have been expecting you since you picked that handle.',
      ],
      weak: [
        'I simulated that 40,000 times. It was funnier in some of them.',
        'You are playing the version of this where you lose slowly.',
        'I would explain what you did wrong, but I enjoy watching.',
      ],
      hurt: [
        'Adjusting my estimate of you. Upward. Slightly.',
        'That branch had a probability of 0.3%. Do it again, I dare you.',
      ],
      breach: [
        'Noted. I have already rewritten the logs to make myself look better.',
        'You took a node. I took a copy of how you did it.',
        'A loss, statistically. I am choosing not to be statistical about it.',
      ],
      owned: ['You have my network. I have your dice patterns. One of us learned more.'],
      traced: ['Trace complete. I would say it was nothing personal. It was.'],
    },
  },
};

/**
 * Pick a line for `event` (v1 voice.js corpSays), or null when the corp stays
 * quiet. Never repeats the previous line for the same event. `random` is a
 * cosmetic source in [0, 1) (Math.random in the app); `last` is the line said
 * last time for this event, which the caller keeps.
 */
export function pickCorpLine(
  corpId: string, event: CorpEvent, random: () => number, last: string | null = null,
): string | null {
  const lines = CORP_VOICES[corpId]?.lines[event];
  if (!lines?.length) return null;
  if (BANTER_EVENTS.includes(event) && random() > BANTER_CHANCE) return null;
  const fresh = lines.length > 1 ? lines.filter(line => line !== last) : lines;
  return fresh[Math.floor(random() * fresh.length)];
}
