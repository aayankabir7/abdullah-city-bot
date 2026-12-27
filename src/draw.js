// Shared look and helpers for the images the bot draws.
export const NAVY = '#0B1B3A';
export const RED = '#FF4D5E';
export const WHITE = '#FFFFFF';
export const ORANGE = '#FF9F1C';
export const MUTED = '#A9B7D4';
export const LINE = '#24365C';
export const FONT = '"Segoe UI", Arial, sans-serif';

// Shortens text with an ellipsis until it fits.
export function fit(ctx, text, width) {
  if (ctx.measureText(text).width <= width) return text;
  let cut = [...text];
  while (cut.length && ctx.measureText(`${cut.join('')}…`).width > width) cut = cut.slice(0, -1);
  return `${cut.join('')}…`;
}

// Draws text as large as fits between two sizes, shortening it only at the smallest.
export function drawFitted(ctx, text, x, y, { width, max, min, weight = 700 }) {
  let size = max;
  const font = () => { ctx.font = `${weight} ${size}px ${FONT}`; };
  font();
  while (size > min && ctx.measureText(text).width > width) { size -= 2; font(); }
  ctx.fillText(fit(ctx, text, width), x, y);
  return size;
}
