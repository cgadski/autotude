"""
Load recordings (the server's `record` output, also the format of altistats replays) into flat tensors of plane states,
one row per plane per update, for offline training.

    game = load_planes("recording.pb")
    game["x"], game["y"], game["angle"], game["controls"], ...    # R rows
    game["next"]                                                   # R: row of the same plane at the next update, or -1
    game["meta"]                                                   # map name, geometry bytes, players

Rows are sorted by (owner, t). `t` is the frame number, accounting for `Update.duration`, and `next`/`dt` give the
transition to the same plane's following row (-1 when the plane died, respawned or left), so `(i, game["next"][i])`
pairs are ready-made transitions. Per row, the damage and kill events of that update are folded in: `damage_taken`
(tenths of hp), `terrain_damage` (damage without a source, i.e. crashing into the map), and `died`.

Controls: bot server recordings carry the real controls (bits 0-6, as documented in game_object.proto). In the
altistats ladder replays we looked at, controls only ever have bits 21-23 set, and bits 21 and 22 both go with turning
in either direction; they seem to say that a plane is turning, not which way (the recorder is a spectator, which never
sees other players' keys). Don't train anything that needs real inputs on those.

`python -m alti_rl.recordings DIR OUT --workers 8` converts every recording in DIR into shards of a few hundred
games each (OUT/shard_000.pt, ...), each a dict of concatenated rows plus a `game` index into `games` (per-game meta).
"""

from __future__ import annotations

import argparse
import gzip
import os
from pathlib import Path

import torch
from google.protobuf.internal.decoder import _DecodeVarint  # type: ignore

from .proto.update_pb2 import Update

# GameObject fields copied per plane row (all small integers or bools)
PLANE_FIELDS = {
    "uid": torch.int32,
    "type": torch.int8,
    "owner": torch.int16,
    "team": torch.int8,
    "position_x": torch.int16,
    "position_y": torch.int16,
    "angle": torch.int16,
    "health": torch.int16,
    "ammo": torch.int16,
    "throttle": torch.int16,
    "bars": torch.int8,
    "stalled": torch.bool,
    "pressing_afterburner": torch.bool,
    "controls": torch.int32,  # replays set bits above the 7 documented ones
    "spin": torch.int16,
    "powerup": torch.int16,
    "red_perk": torch.int16,
    "blue_perk": torch.int16,
    "green_perk": torch.int16,
}
RENAME = {"position_x": "x", "position_y": "y"}


def read_updates(path: str | Path):
    """Updates from a recording (gzip, varint-delimited `Update`s)."""
    with gzip.open(path) as f:
        data = f.read()
    i = 0
    while i < len(data):
        n, i = _DecodeVarint(data, i)
        u = Update()
        u.ParseFromString(data[i : i + n])
        i += n
        yield u


def _signed(v: int) -> int:
    return v - (1 << 32) if v >= 1 << 31 else v


def load_planes(path: str | Path) -> dict:
    cols: dict[str, list] = {k: [] for k in PLANE_FIELDS}
    t_col, dmg_col, terrain_col = [], [], []
    kills: list[tuple[int, int, int]] = []  # (t, who_died, who_killed or -1)
    meta = {"path": str(path), "map": None, "map_geometry": None, "players": {}, "goals": [], "goal_objects": {}}
    damage_events: list[tuple[int, int, int, int]] = []  # (t, source or -1, target, amount in tenths of hp)
    ball_rows: list[tuple[int, int, int, int]] = []  # (t, uid, x, y) of loose balls (a carried ball is a plane powerup)
    t = 0
    for u in read_updates(path):
        damage: dict[int, int] = {}
        terrain: dict[int, int] = {}
        for e in u.events:
            kind = e.WhichOneof("event")
            if kind == "damage":
                d = e.damage
                damage[d.target] = damage.get(d.target, 0) + d.amount
                damage_events.append((t, d.source if d.HasField("source") else -1, d.target, d.amount))
                if not d.HasField("source") or d.source == d.target:  # hitting the map is damage from yourself
                    terrain[d.target] = terrain.get(d.target, 0) + d.amount
            elif kind == "kill":
                k = e.kill
                kills.append((t, k.who_died, k.who_killed if k.HasField("who_killed") else -1))
            elif kind == "goal":
                meta["goals"].append((t, list(e.goal.who_scored)))  # scorer first, then assists
            elif kind == "map_load" and meta["map"] is None:
                meta["map"] = e.map_load.name
                meta["map_geometry"] = e.map_load.map.SerializeToString()
            elif kind == "set_player":
                p = e.set_player
                meta["players"][p.id] = {"name": p.name, "team": p.team, "level": p.level, "ace_rank": p.ace_rank, "vapor": p.vapor}
        for o in u.objects:
            if o.type == 14:  # loose ball
                ball_rows.append((t, o.uid, _signed(o.position_x), _signed(o.position_y)))
                continue
            if o.type == 74 and o.uid not in meta["goal_objects"]:  # goals don't move: keep the first sighting
                meta["goal_objects"][o.uid] = {"team": o.team, "x": _signed(o.position_x), "y": _signed(o.position_y),
                                               "angle": o.angle, "scale": o.scale, "flip_x": o.flip_x, "flip_y": o.flip_y}
            if o.type >= 5:  # planes are 0..4
                continue
            for k in PLANE_FIELDS:
                cols[k].append(getattr(o, k))
            t_col.append(t)
            dmg_col.append(damage.get(o.owner, 0))
            terrain_col.append(terrain.get(o.owner, 0))
        t += u.duration

    for k in ("position_x", "position_y"):
        # uint32 on the wire: a plane just past the map's lower edge comes out near 2**32 (the server's recordPosY
        # subtracts minX instead of minY, so y can dip below 0). Read it as signed.
        cols[k] = [v - (1 << 32) if v >= 1 << 31 else v for v in cols[k]]
    out = {RENAME.get(k, k): torch.tensor(v, dtype=PLANE_FIELDS[k]) for k, v in cols.items()}
    out["t"] = torch.tensor(t_col, dtype=torch.int32)
    out["damage_taken"] = torch.tensor(dmg_col, dtype=torch.int32)
    out["terrain_damage"] = torch.tensor(terrain_col, dtype=torch.int32)

    # sort by (owner, t) and link each row to the same plane's next row
    if len(t_col):
        order = torch.argsort(out["owner"].long() * (1 << 32) + out["t"].long())
        out = {k: v[order] for k, v in out.items()}
    same = torch.zeros(len(t_col), dtype=torch.bool)
    if len(t_col) > 1:
        same[:-1] = (out["owner"][1:] == out["owner"][:-1]) & (out["uid"][1:] == out["uid"][:-1])
    idx = torch.arange(len(t_col), dtype=torch.int64)
    out["next"] = torch.where(same, idx + 1, torch.full_like(idx, -1))
    dt = torch.zeros(len(t_col), dtype=torch.int32)
    if len(t_col) > 1:
        dt[:-1] = out["t"][1:] - out["t"][:-1]
    out["dt"] = torch.where(same, dt, torch.zeros_like(dt))

    # A kill event comes in the first update the dead plane is no longer in, so it belongs to that plane's last row:
    # mark the last row of a plane (next == -1) whose owner dies within a few frames after it.
    out["died"] = torch.zeros(len(t_col), dtype=torch.bool)
    out["killer"] = torch.full((len(t_col),), -1, dtype=torch.int16)  # -1: no kill, or a crash with no killer
    ends = torch.nonzero(out["next"] < 0).flatten().tolist()
    by_owner: dict[int, list[tuple[int, int]]] = {}
    for kt, who, killer in kills:
        by_owner.setdefault(who, []).append((kt, killer))
    for i in ends:
        for kt, killer in by_owner.get(int(out["owner"][i]), ()):
            if 0 < kt - int(out["t"][i]) <= 5:
                out["died"][i] = True
                out["killer"][i] = killer
                break
    meta["kills"] = len(kills)
    # per-game event tables (rows: t first). Positions in half-pixels, read as signed.
    meta["kill_events"] = torch.tensor(kills, dtype=torch.int32).reshape(-1, 3)  # t, who_died, who_killed (-1 crash)
    meta["damage"] = torch.tensor(damage_events, dtype=torch.int32).reshape(-1, 4)  # t, source (-1), target, amount
    meta["balls"] = torch.tensor(ball_rows, dtype=torch.int32).reshape(-1, 4)  # t, uid, x, y (loose ball only)
    out["meta"] = meta
    return out


def concat(games: list[dict]) -> dict:
    """Concatenate games into one dict of rows; `game` indexes `games` (meta) and `next` stays valid."""
    keys = [k for k in games[0] if k != "meta"]
    out = {}
    offset = 0
    nexts, game_col = [], []
    for g_i, g in enumerate(games):
        n = len(g["t"])
        nexts.append(torch.where(g["next"] >= 0, g["next"] + offset, g["next"]))
        game_col.append(torch.full((n,), g_i, dtype=torch.int32))
        offset += n
    for k in keys:
        out[k] = torch.cat([g[k] for g in games]) if k != "next" else torch.cat(nexts)
    out["game"] = torch.cat(game_col)
    out["games"] = [g["meta"] for g in games]
    return out


def _load_or_none(path):
    try:
        return load_planes(path)
    except Exception as e:  # truncated or corrupt recordings
        return f"{path}: {e}"


if __name__ == "__main__":
    import multiprocessing as mp

    parser = argparse.ArgumentParser()
    parser.add_argument("src", help="directory of recordings (*.pb)")
    parser.add_argument("out", help="output directory for shard_NNN.pt")
    parser.add_argument("--workers", type=int, default=max(1, (os.cpu_count() or 2) // 2))
    parser.add_argument("--games-per-shard", type=int, default=250)
    parser.add_argument("--limit", type=int, default=0, help="only the first N recordings (sorted by name)")
    args = parser.parse_args()

    paths = sorted(Path(args.src).glob("*.pb"))
    if args.limit:
        paths = paths[: args.limit]
    out_dir = Path(args.out)
    out_dir.mkdir(parents=True, exist_ok=True)
    print(f"{len(paths)} recordings -> {out_dir} with {args.workers} workers")

    with mp.Pool(args.workers) as pool:
        for s in range(0, len(paths), args.games_per_shard):
            chunk = paths[s : s + args.games_per_shard]
            results = pool.map(_load_or_none, chunk, chunksize=4)
            games = [r for r in results if isinstance(r, dict) and len(r["t"])]
            for r in results:
                if isinstance(r, str):
                    print("skipped", r)
            if games:
                path = out_dir / f"shard_{s // args.games_per_shard:03d}.pt"
                torch.save(concat(games), path)
                print(f"{path.name}: {len(games)} games, {sum(len(g['t']) for g in games)} rows")
