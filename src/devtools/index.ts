/**
 * In-game developer tools: drawer UI, engine mutations, console parser.
 */
export { DevMenu } from './dev-menu';
export type { DevHost, DevRunOptions } from './host';
export { parseCommand, HELP, PERSONA_ALIASES, type Command, type Parsed } from './commands';
export * as devActions from './actions';
export { TAB_IDS, type TabId } from './tabs';
