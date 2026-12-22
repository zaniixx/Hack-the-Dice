/**
 * Which leaderboard this build plays for.
 *
 * Scores only compare when they were made under the same rules, so each version
 * of the rules has a board of its own, on the same service. Change this to the
 * new version whenever scoring, dice, artifacts, enemies or difficulty change;
 * leave it alone for releases that only fix or polish. A run that was started
 * under another board (an old save) can be finished, but is not ranked.
 */
export const BOARD_ID = '0.3.1';
