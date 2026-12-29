// Every color the bot uses. Change them here.

// Club colors, for the card and graph images.
export const NAVY = '#0B1B3A'; // background
export const RED = '#E81F3E'; // card border, shirt, stat bars, graph lines, top strip
export const WHITE = '#FFFFFF';
export const ORANGE = '#FF9F1C'; // only a line color in the team graph
export const MUTED = '#A9B7D4'; // small labels and axis text
export const LINE = '#24365C'; // grid lines and the empty part of stat bars
export const PANEL = '#14284F'; // stripe behind the shirt

// Line colors in graphs, in the order players take them. Red is darker on the
// navy than the others, so its lines are drawn thicker.
export const GRAPH_LINES = [
  { color: RED, width: 4.5 },
  { color: WHITE, width: 2.5 },
  { color: ORANGE, width: 2.5 },
];

// The colored edge of Discord messages.
const edge = (hex) => Number.parseInt(hex.slice(1), 16);
export const EMBED = {
  win: edge('#2ECC71'),
  loss: edge(RED),
  draw: edge('#95A5A6'),
  matches: edge('#3498DB'), // also /form
  leaderboard: edge('#F1C40F'),
  lineups: edge('#1ABC9C'), // also session recaps
  season: edge('#9B59B6'),
  tonight: edge('#5865F2'),
  opponent: edge(WHITE),
  milestone: edge(WHITE),
  help: edge('#5865F2'),
};
