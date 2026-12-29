import { query } from "$lib/stats";

const PAGE_SIZE = 50;
const CONTEXT_SIZE = 25;

// Chat browser for admins. Unlisted route (not in the nav), no auth.

const SELECT = `
  SELECT r.started_at + m.tick / 30.0 AS ts,
         coalesce(h.handle, 'server') AS handle,
         m.chat_message AS message, r.map, r.stem,
         g.series_key, s.series_name
  FROM replays r
  CROSS JOIN messages m ON m.replay_key = r.replay_key
  LEFT JOIN player_key_handle pkh
    ON pkh.replay_key = m.replay_key AND pkh.player_key = m.player_key
  LEFT JOIN handles h ON h.handle_key = pkh.handle_key
  LEFT JOIN games g ON g.replay_key = r.replay_key
  LEFT JOIN series s ON s.series_key = g.series_key
`;

const TS = "r.started_at + m.tick / 30.0";

function numParam(url: URL, name: string): number | null {
  const raw = url.searchParams.get(name);
  if (raw === null) return null;
  const n = Number(raw);
  return Number.isFinite(n) ? n : null;
}

// Escape LIKE wildcards so the search term is matched literally.
function escapeLike(term: string): string {
  return term.replace(/[\\%_]/g, (c) => "\\" + c);
}

export async function load({ url }) {
  const around = numParam(url, "around");
  const before = numParam(url, "before");
  const after = numParam(url, "after");
  // The context view always shows the full chat around the target message.
  const q = around !== null ? "" : (url.searchParams.get("q") || "").trim();

  const searchCondition = q
    ? "(m.chat_message LIKE '%' || ? || '%' ESCAPE '\\'" +
      " OR h.handle LIKE '%' || ? || '%' ESCAPE '\\')"
    : "";
  const searchArgs = q ? [escapeLike(q), escapeLike(q)] : [];

  if (around !== null) {
    const [beforeRows, targetRows, afterRows] = await Promise.all([
      query(
        `${SELECT} WHERE ${TS} < ? ORDER BY ts DESC LIMIT ${CONTEXT_SIZE + 1}`,
        { args: [around] },
      ),
      query(
        `${SELECT} WHERE r.started_at <= ? AND r.started_at + r.duration / 30.0 >= ? AND ${TS} = ? ORDER BY ts ASC`,
        { args: [around, around, around] },
      ),
      query(
        `${SELECT} WHERE r.started_at + r.duration / 30.0 > ? AND ${TS} > ? ORDER BY ts ASC LIMIT ${CONTEXT_SIZE + 1}`,
        { args: [around, around] },
      ),
    ]);
    const before = beforeRows.slice(0, CONTEXT_SIZE).reverse();
    const after = afterRows.slice(0, CONTEXT_SIZE);
    const rows = [...before, ...targetRows, ...after];
    return {
      q: "",
      around,
      rows,
      olderCursor:
        beforeRows.length > CONTEXT_SIZE && rows.length
          ? String(rows[0].ts)
          : null,
      newerCursor:
        afterRows.length > CONTEXT_SIZE && rows.length
          ? String(rows[rows.length - 1].ts)
          : null,
    };
  }

  const conditions: string[] = [];
  const args: (number | string)[] = [];
  if (before !== null) {
    // pre-filter by replay start; the exact ts condition then filters per
    // message, since long-running replays can span the cursor
    conditions.push("r.started_at < ?", `${TS} < ?`);
    args.push(before, before);
  }
  if (after !== null) {
    conditions.push("r.started_at + r.duration / 30.0 > ?", `${TS} > ?`);
    args.push(after, after);
  }
  if (q) {
    conditions.push(searchCondition);
    args.push(...searchArgs);
  }
  const where = conditions.length ? conditions.join(" AND ") : "1=1";

  const forward = after !== null && before === null;
  const rows = await query(
    `${SELECT} WHERE ${where} ORDER BY ts ${forward ? "ASC" : "DESC"} LIMIT ${PAGE_SIZE + 1}`,
    { args },
  );

  const page = rows.slice(0, PAGE_SIZE);
  const display = forward ? page : page.slice().reverse();
  const hasMore = rows.length > PAGE_SIZE;

  let olderCursor: string | null = null;
  let newerCursor: string | null = null;
  if (display.length) {
    const oldest = String(display[0].ts);
    const newest = String(display[display.length - 1].ts);
    // after-pages always offer a way back
    olderCursor = after !== null ? oldest : hasMore ? oldest : null;
    // before-pages always offer a way forward; the default view is at the latest
    if (before !== null) newerCursor = newest;
    else if (after !== null) newerCursor = hasMore ? newest : null;
  } else {
    // Empty page: offer a way back toward the cursor that produced it.
    if (before !== null) newerCursor = String(before);
    if (after !== null) olderCursor = String(after);
  }

  return { q, around: null, rows: display, olderCursor, newerCursor };
}
