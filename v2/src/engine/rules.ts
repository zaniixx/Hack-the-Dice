/**
 * Tuning constants for the run structure, ported from v1 (src/data/rules.js)
 * with the same numbers. Anything a balance pass would touch lives here rather
 * than in the flow code that reads it.
 */

/** Rig capacity. Buying past a cap is refused until something is sold. */
export const MAX_DICE = 8;
export const MAX_ABILITIES = 3;
/** The pool may never be sold (or broken) below this, or a roll means nothing. */
export const MIN_DICE = 3;

/** Highest catalog tier; tier N unlocks in the market on server N. */
export const MAX_TIER = 4;

/** Market refresh costs this, plus one scrap per refresh already bought this visit. */
export const SHOP_REFRESH_BASE_COST = 3;

/** Scrap held at a breach pays 1 interest per this many, capped. */
export const INTEREST_PER_SCRAP = 10;
export const MAX_INTEREST = 5;

/** CACHE OVERFLOW multiplies breach rewards by this. */
export const CACHE_SCRAP_BONUS = 1.5;

/** MEMORY LEAK drains this share of the hit per second, for this long. */
export const MEMORY_LEAK_RATE = 0.05;
export const MEMORY_LEAK_SECONDS = 10;

/** STICKY NOTE: node 1 of every server starts at this share of its firewall. */
export const STICKY_NOTE_SCALE = 0.5;

/** ENERGY DRINK is good for this many breaches, then costs an execute. */
export const ENERGY_DRINK_NODES = 3;
/** COLD COFFEE starts at this +Mult, loses one per execute, and is binned at zero (about one server). */
export const COFFEE_START = 10;

// ---- Boss protocols ----------------------------------------------------------

/** AI WATCHDOG absorbs any die scoring this value or less. */
export const WATCHDOG_ABSORB_MAX = 3;
/** ENCRYPTION KEY leaves this fraction of damage when no pair scored. */
export const CIPHER_DAMAGE_MULTIPLIER = 0.1;
/** RATE LIMITER lets this many dice through. */
export const RATE_LIMIT_DICE = 3;
/** PROXY WRAITH restores this share of its firewall after every execute. */
export const WRAITH_REGEN = 0.12;
/** RANSOMWARE VAULT's fee per execute, and what it leaves when the fee goes unpaid. */
export const RANSOM_COST = 3;
export const RANSOM_UNPAID_MULTIPLIER = 0.5;
/** REVENANT comes back at this share of its firewall, once. */
export const REVENANT_RESTORE = 0.4;
