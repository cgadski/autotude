#!/usr/bin/env python3
"""Writes the game lists, the players' totals and a file per game for the viewer's home page.

Only reads the statistics database; cron runs it. Usage: make-data.py <stats.db> <folder>
"""
import json
import os
import re
import sqlite3
import sys
import time
import zlib

# The site keeps seasons 16 to 18 as one series. These dates are from the players' chat.
LADDER = 0
SEASONS = [(16, None), (17, "2025-05-12"), (18, "2025-12-01")]
# raise this when the files in the folder game should be written again
FORMAT = 1
RED, BLUE = 3, 4
SERIES = {1: "Top Dog Bowl I", 2: "Top Dog Bowl II", 3: "Rekindling Cup", 4: "Season 19"}


def season_sql():
    cases = "".join(f" WHEN series_key = {key} THEN '{name}'" for key, name in SERIES.items())
    for number, start in reversed(SEASONS):
        when = f"series_key = {LADDER}" + (f" AND day_bin >= '{start}'" if start else "")
        cases += f" WHEN {when} THEN 'Season {number}'"
    return f"CASE{cases} ELSE series_name END"


def menu_order(season):
    """Seasons by their number, newest first, then the cups by their last game."""
    name, last = season
    number = re.fullmatch(r"Season (\d+)", name)
    return (0, -int(number[1])) if number else (1, -last)


def write(folder, name, data):
    """Replaces the file in one step, and only when something changed."""
    path, text = os.path.join(folder, name), json.dumps(data, ensure_ascii=False, separators=(",", ":"))
    try:
        with open(path, encoding="utf-8") as file:
            if file.read() == text:
                return 0
    except FileNotFoundError:
        pass
    with open(path + ".tmp", "w", encoding="utf-8") as file:
        file.write(text)
    os.chmod(path + ".tmp", 0o644)
    os.replace(path + ".tmp", path)
    return len(text)


def one_game(db, key, season):
    """What the page of one game shows; None while the site is still working the game out."""
    name, start, ticks, left, right, winner = db.execute("""
        SELECT map, started_at, duration, points_left, points_right, winner
        FROM replays JOIN replays_wide USING (replay_key) WHERE replay_key = ?""", (key,)).fetchone()
    players = db.execute("""
        SELECT h.handle, p.team, p.plane, g.red_perk, g.green_perk, g.blue_perk, g.kills, g.deaths, g.goals, g.points, g.pos
        FROM game_stats g JOIN players_short p USING (replay_key, handle_key) JOIN handles h USING (handle_key)
        WHERE replay_key = ? ORDER BY p.team, g.kills DESC, h.handle""", (key,)).fetchall()
    if not players:
        return None
    place = {handle: index for index, (handle, *_) in enumerate(players)}
    names = dict(db.execute("SELECT player_key, handle FROM player_key_handle JOIN handles USING (handle_key) WHERE replay_key = ?", (key,)))
    spans = db.execute("SELECT player_key, team, start_tick, end_tick FROM players_wide WHERE replay_key = ?", (key,)).fetchall()

    def team_at(player, tick):
        return next((team for who, team, since, until in spans if who == player and since <= tick and (until is None or tick < until)), None)

    kills = db.execute("SELECT tick, who_killed, who_died FROM kills WHERE replay_key = ? AND who_killed IS NOT NULL", (key,)).fetchall()
    counts = {}
    for _, killer, victim in kills:
        pair = place.get(names.get(killer)), place.get(names.get(victim))
        if None not in pair:
            counts[pair] = counts.get(pair, 0) + 1
    fights = [(tick, team_at(killer, tick)) for tick, killer, victim in kills if team_at(victim, tick) is not None]
    held = [(since, until, team_at(player, since)) for player, since, until in
            db.execute("SELECT player_key, start_tick, end_tick FROM possession WHERE replay_key = ?", (key,))]

    messages = db.execute("SELECT tick, player_key, chat_message FROM messages WHERE replay_key = ? ORDER BY tick, rowid", (key,)).fetchall()
    ends = [(tick, team, names.get(player), points) for tick, team, player, points in
            db.execute("SELECT tick, team, player_key, points FROM temp.goal WHERE replay_key = ?", (key,))]
    ends += [(tick, 0, None, 0) for tick, player, text in messages if player is None and text.startswith("Sudden Death:")]
    # the time up to each goal: who scored, and how long the teams had the ball and how many they shot
    parts, since = [], 0
    for tick, team, name_of, points in sorted(ends, key=lambda end: end[:2]):
        ball = [sum(max(0, min(until, tick) - max(begin, since)) for begin, until, whose in held if whose == side) for side in (RED, BLUE)]
        shot = [sum(since <= at < tick and whose == side for at, whose in fights) for side in (RED, BLUE)]
        parts.append([tick, team, name_of, points, *ball, *shot])
        since = tick

    people = db.execute("SELECT nick, handle, rating FROM temp.person WHERE replay_key = ?", (key,)).fetchall()
    teams = dict(db.execute("SELECT player_key, team FROM players WHERE replay_key = ?", (key,)))
    return {
        "map": name, "start": start, "ticks": ticks, "points": [left, right], "winner": winner, "season": season,
        "players": players, "people": people, "parts": parts, "kills": [[*pair, count] for pair, count in sorted(counts.items())],
        "chat": [[tick, names.get(player), teams.get(player), text] for tick, player, text in messages if player is not None],
    }


def write_games(db, folder):
    """A file per game, only for the games that are new or whose players or numbers changed."""
    os.makedirs(os.path.join(folder, "game"), exist_ok=True)
    marks = {}
    for row in db.execute("SELECT replay_key, handle, team, goals, points, kills, deaths, pos FROM game_stats JOIN handles USING (handle_key) ORDER BY 1, 2"):
        marks[row[0]] = zlib.crc32(repr(row).encode(), marks.get(row[0], FORMAT))
    for key, name in db.execute("SELECT DISTINCT replay_key, handle FROM player_key_handle JOIN handles USING (handle_key) ORDER BY 1, 2"):
        if key in marks:
            marks[key] = zlib.crc32(name.encode(), marks[key])
    # the names of everybody who played, whose they are, and the ladder rating before the game
    db.execute("""CREATE TEMP TABLE temp.person AS
        WITH rated AS (SELECT replay_key, handle_key, max(rating) AS rating FROM ladder_ratings JOIN replays USING (stem)
            JOIN player_key_handle USING (replay_key, player_key) GROUP BY 1, 2)
        SELECT DISTINCT replay_key, nick, handle, rating FROM players JOIN player_key_handle USING (replay_key, player_key)
        JOIN handles USING (handle_key) LEFT JOIN rated USING (replay_key, handle_key) WHERE team IN (3, 4)""")
    db.execute("CREATE INDEX temp.person_replay ON person (replay_key)")
    for row in db.execute("SELECT replay_key, nick, handle, rating FROM temp.person ORDER BY 1, 2, 3"):
        if row[0] in marks:
            marks[row[0]] = zlib.crc32(repr(row).encode(), marks[row[0]])
    try:
        with open(os.path.join(folder, "made.json"), encoding="utf-8") as file:
            before = json.load(file)
    except FileNotFoundError:
        before = {}
    db.execute("CREATE TEMP TABLE temp.goal AS SELECT * FROM goals_wide")
    db.execute("CREATE INDEX temp.goal_replay ON goal (replay_key)")
    made, count, yesterday = {}, 0, time.time() - 86400
    for key, stem, start, season in db.execute("SELECT replay_key, stem, started_at, season FROM temp.season JOIN replays USING (replay_key)").fetchall():
        if key not in marks or not re.fullmatch(r"[\w-]+", stem):
            continue
        mark = zlib.crc32(season.encode(), marks[key])
        # the site works a new game out in steps, so those of the last day are looked at every time
        if before.get(stem) != mark or start > yesterday:
            game = one_game(db, key, season)
            if game is None:
                continue
            count += write(os.path.join(folder, "game"), stem + ".json", game) > 0
        made[stem] = mark
    write(folder, "made.json", made)
    return count


def main(database, folder):
    os.makedirs(folder, exist_ok=True)
    db = sqlite3.connect(f"file:{database}?mode=ro", uri=True, timeout=10)
    # one picture of the database for all the questions below
    db.execute("BEGIN")
    db.execute("CREATE TEMP TABLE temp.season AS SELECT replay_key, time_bin, " + season_sql() +
               " AS season FROM games JOIN series USING (series_key) JOIN replays_wide USING (replay_key)")
    db.execute("CREATE UNIQUE INDEX temp.season_replay ON season (replay_key)")

    found = db.execute("SELECT season, max(started_at) FROM temp.season JOIN replays USING (replay_key) GROUP BY season").fetchall()
    if not found:
        # the site is building its tables again: keep the files of the last time
        sys.exit("no games in the database")
    seasons = [name for name, _ in sorted(found, key=menu_order)]

    players = db.execute("""
        SELECT h.handle_key, h.handle, n.nicks, l.last_played
        FROM last_played l JOIN handles h USING (handle_key) LEFT JOIN handle_nicks n USING (handle_key)
        ORDER BY l.last_played DESC, h.handle""").fetchall()
    number = {key: index for index, (key, *_) in enumerate(players)}
    accounts = {}
    for key, account in db.execute("SELECT handle_key, vapor FROM vapor_handle NATURAL JOIN vapors ORDER BY 1, 2"):
        accounts.setdefault(key, []).append(account)

    months = [row[0] for row in db.execute("SELECT DISTINCT time_bin FROM temp.season ORDER BY time_bin DESC")]
    totals = {}
    for handle, plane, season, month, *sums in db.execute("""
            SELECT handle_key, plane, season, time_bin, sum(kills), sum(deaths), sum(goals), sum(time_alive), sum(time_with_ball), sum(team_kills)
            FROM players_wide JOIN temp.season USING (replay_key) GROUP BY 1, 2, 3, 4"""):
        totals[handle, plane, season, month] = [round(value or 0) for value in sums] + [0, 0]
    # a game counts for the plane that was flown longest in it
    for handle, plane, season, month, played, won in db.execute("""
            SELECT handle_key, plane, season, time_bin, count(*), sum(won)
            FROM players_short JOIN temp.season USING (replay_key) GROUP BY 1, 2, 3, 4"""):
        totals.setdefault((handle, plane, season, month), [0] * 8)[6:] = [played, won or 0]
    rows = sorted([number[handle], plane, seasons.index(season), months.index(month), *sums]
                  for (handle, plane, season, month), sums in totals.items() if handle in number)

    flown = {(game, name): plane for game, name, plane in
             db.execute("SELECT replay_key, handle, plane FROM players_short JOIN handles USING (handle_key)")}

    def planes(game, names):
        return "".join("-" if flown.get((game, name)) is None else str(flown[game, name]) for name in names)

    written, counts = 0, []
    for index, season in enumerate(seasons):
        games = []
        for key, stem, name, start, ticks, left, right, winner, teams in db.execute("""
                SELECT replay_key, stem, map, started_at, duration, points_left, points_right, winner, teams
                FROM temp.season JOIN replays USING (replay_key) JOIN replays_wide USING (replay_key)
                WHERE season = ? ORDER BY started_at DESC""", (season,)):
            sides = json.loads(teams) if teams else {}
            reds, blues = sides.get("3", []), sides.get("4", [])
            games.append([stem, name, start, ticks, left, right, winner, reds, blues, planes(key, reds), planes(key, blues)])
        counts.append(len(games))
        written += write(folder, f"games-{index}.json", games)
    written += write(folder, "recent.json", db.execute("""
        SELECT started_at, duration FROM temp.season JOIN replays USING (replay_key)
        WHERE started_at > strftime('%s', 'now', 'start of day', '-91 days') + 0 ORDER BY started_at""").fetchall())
    written += write(folder, "totals.json", {
        "seasons": seasons, "games": counts, "months": months,
        "players": [[handle, json.loads(nicks) if nicks else [], last, accounts.get(key, [])] for key, handle, nicks, last in players],
        "ticks": db.execute("SELECT sum(duration) FROM temp.season JOIN replays USING (replay_key)").fetchone()[0],
        "totals": rows,
    })
    made = write_games(db, folder)
    print(f"{made} game pages, {sum(counts)} games, {len(players)} players, {len(rows)} totals, {written} characters written")


if __name__ == "__main__":
    main(*sys.argv[1:])
