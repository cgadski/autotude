import { query } from "$lib/stats";
import { error } from "@sveltejs/kit";

export type QueryParams = {
  series: number;
  period: string | null;
};

type TimeBin = {
  time_bin_key: number;
  time_bin: string;
};

async function getGamesForPeriod(seriesKey: number, timeBinKey: number) {
  return query(
    `
    SELECT *
      FROM games
      NATURAL JOIN replays_wide
      NATURAL JOIN replays
      WHERE series_key = ?
      AND time_bin_key = ?
      ORDER BY started_at
    `,
    { args: [seriesKey, timeBinKey], parse: ["teams"] },
  );
}

export async function load({ url }) {
  // ongoing series first, then one-day events, newest first within each
  // group; the first row is the default when no ?series= is given
  const seriesRows = await query(
    `
    SELECT s.*, COALESCE(g.days, 0) AS days
    FROM series s
    LEFT JOIN (
      SELECT series_key, COUNT(DISTINCT day_bin) AS days
      FROM games NATURAL JOIN replays_wide
      GROUP BY series_key
    ) g USING (series_key)
    ORDER BY (COALESCE(g.days, 0) <= 1), s.series_key DESC
    `,
  );

  const seriesParam = url.searchParams.get("series");
  const series: number = seriesParam
    ? parseInt(seriesParam)
    : seriesRows[0].series_key;

  const timeBins: TimeBin[] = await query(
    `
    SELECT time_bin, time_bin_key, count() AS ct
    FROM replays_wide JOIN games USING (replay_key)
    WHERE series_key = ?
    GROUP BY time_bin, time_bin_key
    HAVING ct > 0
    ORDER BY time_bin DESC
    `,
    { args: [series] },
  );

  // one-day event view (no calendar) when all games fall in a single day bin
  const selected = seriesRows.find((row: any) => row.series_key === series);
  const isTourny = (selected?.days ?? 0) <= 1;

  const params = {
    series: series,
    period: url.searchParams.get("period") || timeBins[0]?.time_bin || null,
  };

  const timeBinKey: number | undefined = params.period
    ? timeBins.find((tb) => tb.time_bin === params.period)?.time_bin_key
    : undefined;

  if (timeBinKey === undefined && timeBins.length > 0) {
    error(404, { message: `No period found for ${params.period}` });
  }

  return {
    params,
    timeBins,
    isTourny,
    series: seriesRows,
    handles: (
      await query(
        "SELECT DISTINCT handle FROM handles NATURAL JOIN players_wide",
      )
    ).map((h: any) => h.handle),
    games:
      timeBinKey === undefined
        ? []
        : await getGamesForPeriod(params.series, timeBinKey),
    gameCountsByMonth: await query(
      `
      SELECT time_bin, COUNT(*) as game_count
      FROM replays_wide
      NATURAL JOIN games
      WHERE series_key = ?
      GROUP BY time_bin
      ORDER BY time_bin DESC
      `,
      { args: [params.series] },
    ),
    globalStats: await query(
      `
      SELECT query_name, description, stat
      FROM stats
      NATURAL JOIN global_stats
      ORDER BY stat_order
    `,
    ),
  };
}
