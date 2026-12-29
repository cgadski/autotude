BEGIN;

DROP TABLE IF EXISTS series;
CREATE TABLE series (
    series_key INTEGER PRIMARY KEY,
    series_name TEXT
);

INSERT INTO series
VALUES
    -- games from 2025 until the 16-20/12/2026 server update
    (0, 'Ladder (''25-''26)'),
    -- 25/1/2026
    (1, 'Top Dog Bowl I'),
    -- 14/3/2026
    (2, 'Top Dog Bowl II'),
    -- 14/11/2026
    (3, 'Rekindling Cup'),
    -- ladder servers updated 16-20/12/2026 (new host + server software)
    (4, 'Ladder (season 19)')
;

DROP TABLE IF EXISTS games;
CREATE TABLE games (
    replay_key INTEGER PRIMARY KEY REFERENCES replays (replay_key),
    series_key INTEGER
);

-- The ladder servers were updated over 16-20/12/2026: they moved to a new host
-- and the server software changed. Among other things, the vote-pass message
-- format changed (so replays_wide.start_messages, which only matches the old
-- format, is 0 for all new replays), and short "waiting for players /
-- automatic restart" warmup sessions on the game map were introduced between
-- the lobby vote and the game itself. Games played under the old software are
-- series 0; games under the new software are series 4. There are no replays
-- between the last old-software replay (17/12) and the first new-software
-- replay (20/12 00:16 UTC), so the boundary used below is exact.

--
-- ladder games (old server software)
--
INSERT INTO games
SELECT a.replay_key, 0
FROM replays_wide a NATURAL JOIN replays
LEFT JOIN replays_wide next ON (next.replay_key = a.next_key)
JOIN replays_wide prev ON (prev.replay_key = a.prev_key)
WHERE
-- conditions for a game to be a ladder game:
server LIKE '%Ranked%'
AND started_at < CAST(strftime('%s', '2026-12-20 00:00:00') AS INTEGER)
AND (prev.start_messages > 0 OR a.restart_messages > 0) -- started
AND coalesce(next.stop_messages, 0) < 1 -- not stopped
AND coalesce(next.restart_messages, 0) < 1 -- not restarted
AND a.n_left = 4 -- 4 total vapors on left team
AND a.n_right = 4 -- 4 total vapors on right team
AND a.n_goals > 0; -- at least one goal scored

--
-- ladder games (new server software, "Season 19")
--
-- Anchor each candidate game on the most recent lobby replay on the same
-- server, which must contain a passed Start Ranked vote (matched
-- format-agnostically by prefix, since the message format changed with the
-- update). This looks back past any number of warmup sessions, and also
-- covers restarted games (no lobby occurs between a vote and its game).
-- Warmup sessions themselves are excluded by their "Automatic restart"
-- messages, and manual changeMap games by the absence of a Start Ranked vote.
--

-- nearest preceding lobby replay on the same server, for every replay
DROP TABLE IF EXISTS temp.prev_lobby;
CREATE TEMP TABLE prev_lobby AS
SELECT
    replay_key,
    MAX(CASE WHEN map LIKE 'lobby%' THEN started_at END) OVER (
        PARTITION BY server
        ORDER BY started_at
        ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING
    ) AS prev_lobby_started_at
FROM replays;

INSERT INTO games
SELECT a.replay_key, 4
FROM replays_wide a
NATURAL JOIN replays r
JOIN prev_lobby pl ON (pl.replay_key = a.replay_key)
JOIN replays L ON (L.server = r.server AND L.started_at = pl.prev_lobby_started_at)
LEFT JOIN replays_wide next ON (next.replay_key = a.next_key)
WHERE
r.server LIKE '%Ranked%'
AND r.started_at >= CAST(strftime('%s', '2026-12-20 00:00:00') AS INTEGER)
AND r.map NOT LIKE 'lobby%' -- game map, not the lobby
AND L.map LIKE 'lobby%'
AND EXISTS ( -- the lobby had a passed Start Ranked vote (any message format)
    SELECT 1 FROM messages m
    WHERE m.replay_key = L.replay_key
    AND m.player_key IS NULL
    AND m.chat_message LIKE 'Start Ranked vote passed%'
)
AND coalesce(next.stop_messages, 0) < 1 -- not stopped
AND coalesce(next.restart_messages, 0) < 1 -- not restarted
AND a.n_left = 4 -- 4 total vapors on left team
AND a.n_right = 4 -- 4 total vapors on right team
AND a.n_goals > 0 -- at least one goal scored
AND NOT EXISTS ( -- not a pre-game warmup session
    SELECT 1 FROM messages m
    WHERE m.replay_key = a.replay_key
    AND m.player_key IS NULL
    AND m.chat_message LIKE '%Automatic restart%'
);

--
-- top dog bowl I on 25/1/2026
--
INSERT INTO games
SELECT replay_key, 1
FROM replays_wide NATURAL JOIN replays
WHERE server LIKE '%League%'
AND n_left >= 4 AND n_right >= 4 AND n_goals > 0
AND day_bin = '2026-01-25';

--
-- top dog bowl II on 14/3/2026
--
INSERT INTO games
SELECT replay_key, 2
FROM replays_wide NATURAL JOIN replays
WHERE server LIKE '%League%'
AND n_left >= 4 AND n_right >= 4 AND n_goals > 0
AND day_bin = '2026-03-14';

--
-- rekindling cup on 14/11/2026
--
INSERT INTO games
SELECT replay_key, 3
FROM replays_wide NATURAL JOIN replays
WHERE server LIKE '%The Re-Kindling%'
AND n_left >= 4 AND n_right >= 4 AND n_goals > 0
AND day_bin = '2026-11-14'
AND duration >= 6 * 60 * 30 -- at least 6 minutes
AND started_at <= (
    SELECT started_at FROM replays
    WHERE stem = 'e444a2f9-c86a-42d1-b7b7-ce9625bdb9fc' -- last game
);

COMMIT;
