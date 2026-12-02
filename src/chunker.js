export const CHUNK_LIMIT = 3500;

/**
 * Split `text` into WhatsApp-friendly chunks of about `limit` characters.
 * Prefers paragraph breaks, then line breaks, then spaces, then hard cuts.
 */
export function splitText(text, limit = CHUNK_LIMIT) {
  const chunks = [];
  let rest = String(text ?? "");
  while (rest.length > limit) {
    let cut = lastIndexOfAny(rest, limit, "\n\n", "\n", " ");
    if (cut <= 0) cut = limit;
    chunks.push(rest.slice(0, cut).trimEnd());
    rest = rest.slice(cut).trimStart();
  }
  if (rest.length) chunks.push(rest);
  return chunks;
}

function lastIndexOfAny(text, from, ...separators) {
  let best = -1;
  for (const sep of separators) {
    const i = text.lastIndexOf(sep, from);
    if (i > best) best = i;
  }
  return best;
}
