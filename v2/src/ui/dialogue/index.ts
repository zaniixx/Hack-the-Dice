/**
 * The dialogue module: the terminal session, the director that fills it, and
 * boss memory. game.ts needs only `Dialogue` (see director.ts for the API).
 */
export { Dialogue, artifactOrderIsBad, defaultTerminalRect, type BoardEvent, type DialogueLayout, type DieView, type RuleNotice } from './director';
export { Terminal, TERM_COLORS, PROMPT, type SayHooks, type TermOption } from './terminal';
export { bossMemory, type BossRecord } from './memory';
export * as shell from './shell';
