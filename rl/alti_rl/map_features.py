"""
Position-dependent features computed from a map's obstacle polygons: the `MapGeometry` the server sends in its
`map_load` event (`BotServer.map_geometry`, or `data["map_geometry"]` in data saved by `fly_solo`).

    feats = MapFeatures.cached(geometry)
    d = feats.clearance(pos)               # N: signed distance to the nearest obstacle (< 0 inside one)
    r = feats.rays(pos, angle, n_rays=16)  # N 16: free distance along directions spread around the nose

Units: positions and the distances returned are in the units of `GameObject.position_x/y` (half-pixels), like the
rest of the training data. `angle` is `GameObject.angle` (1/10 degrees). `MapGeometry` is in whole pixels; the
conversion happens here.

How it works: the signed distance to the nearest obstacle edge is computed exactly at the nodes of a grid (spacing
`cell`, default 8 half-pixels = 4 pixels) once per map, and `clearance` interpolates it bilinearly. `rays` marches
along each ray using that field (sphere tracing), so both run as plain batched tensor ops, on any device. The grid
for a 2880x1280 pixel map is about 1 MB and takes a few seconds to build; `cached` keeps built grids on disk.

Compared with the server's `clear_distances` (enabled with `clearDistances="true"`): the server walks a 16 pixel
occupancy grid along three parallel lines (the plane's centre and +-bounding radius), capped at 220 pixels, every
2 degrees from the nose, and reports 1000 * distance / 220. `rays` is the exact single-line distance instead, so it
reads somewhat longer. `server_style_rays` reproduces the server's numbers from the geometry, which lets you compute
them for data that was recorded without them.
"""

from __future__ import annotations

import hashlib
import math
from pathlib import Path

import torch

from .proto.map_geometry_pb2 import MapGeometry

UNITS_PER_PIXEL = 2  # GameObject positions are in half-pixels


def _polygons(geometry: MapGeometry) -> list[torch.Tensor]:
    polys = []
    for ob in geometry.obstacles:
        if len(ob.vertices_x) >= 3:
            v = torch.tensor([list(ob.vertices_x), list(ob.vertices_y)], dtype=torch.float64).T
            polys.append(v * UNITS_PER_PIXEL)
    return polys


def _signed_distance(pts: torch.Tensor, polys: list[torch.Tensor], chunk: int = 2048) -> torch.Tensor:
    """N: exact signed distance from points (N 2) to the union of the polygons; negative inside."""
    segs = torch.cat([torch.cat([p, p.roll(-1, 0)], 1) for p in polys]).to(pts)  # E 4
    owner = torch.cat([torch.full((len(p),), i) for i, p in enumerate(polys)]).to(pts.device)
    a, ab = segs[:, :2], segs[:, 2:] - segs[:, :2]
    ab2 = (ab * ab).sum(1).clamp_min(1e-12)
    out = torch.empty(len(pts), dtype=pts.dtype, device=pts.device)
    for i in range(0, len(pts), chunk):
        p = pts[i : i + chunk, None, :]  # n 1 2
        t = (((p - a) * ab).sum(-1) / ab2).clamp(0, 1)
        d = (p - (a + t[..., None] * ab)).square().sum(-1).min(1).values.sqrt()
        # inside test: even-odd rule per polygon, inside the union if inside any polygon
        py, px = p[..., 1], p[..., 0]
        y0, y1 = segs[:, 1], segs[:, 3]
        straddle = (y0 > py) != (y1 > py)
        dy = torch.where(y1 == y0, torch.ones_like(y1), y1 - y0)
        xc = segs[:, 0] + (py - y0) * (segs[:, 2] - segs[:, 0]) / dy
        cross = (straddle & (px < xc)).to(torch.int32)  # n E
        counts = torch.zeros(len(p), len(polys), dtype=torch.int32, device=pts.device)
        counts.index_add_(1, owner, cross)
        inside = (counts % 2 == 1).any(1)
        out[i : i + chunk] = torch.where(inside, -d, d)
    return out


class MapFeatures:
    def __init__(self, geometry: MapGeometry, cell: float = 8.0, device: str | torch.device = "cpu"):
        self._setup(geometry, cell)
        ny, nx = self.shape
        gx = torch.arange(nx, dtype=torch.float64) * self.cell
        gy = torch.arange(ny, dtype=torch.float64) * self.cell
        nodes = torch.stack(torch.meshgrid(gx, gy, indexing="xy"), -1).reshape(-1, 2)
        if self.polys:
            grid = _signed_distance(nodes, self.polys).reshape(ny, nx)
        else:
            grid = torch.full((ny, nx), 1e6, dtype=torch.float64)
        self.grid = grid.float().to(device)  # ny nx, half-pixels

    def _setup(self, geometry: MapGeometry, cell: float):
        self.geometry = geometry
        self.cell = float(cell)
        self.extent = torch.tensor([geometry.max_x, geometry.max_y], dtype=torch.float32) * UNITS_PER_PIXEL
        self.polys = _polygons(geometry)
        self.shape = (math.ceil(self.extent[1].item() / self.cell) + 1, math.ceil(self.extent[0].item() / self.cell) + 1)

    @classmethod
    def cached(cls, geometry: MapGeometry, cell: float = 8.0, cache_dir: Path | None = None, device="cpu"):
        """Like the constructor, but keeps built grids in `ALTI_HOME/map_features`, keyed by geometry and cell."""
        from .paths import ALTI_HOME

        cache_dir = Path(cache_dir) if cache_dir is not None else ALTI_HOME / "map_features"
        key = hashlib.sha1(geometry.SerializeToString(deterministic=True) + str(cell).encode()).hexdigest()[:16]
        path = cache_dir / f"{key}.pt"
        if path.exists():
            self = cls.__new__(cls)
            self._setup(geometry, cell)
            self.grid = torch.load(path).to(device)
            return self
        self = cls(geometry, cell, device)
        cache_dir.mkdir(parents=True, exist_ok=True)
        torch.save(self.grid.cpu(), path)
        return self

    @classmethod
    def from_bytes(cls, data: bytes, **kwargs) -> "MapFeatures":
        g = MapGeometry()
        g.ParseFromString(data)
        return cls.cached(g, **kwargs)

    def exact_clearance(self, pos: torch.Tensor) -> torch.Tensor:
        """N: exact signed distance (no grid), for checking `clearance`. Much slower."""
        return _signed_distance(pos.reshape(-1, 2).to(torch.float64).cpu(), self.polys).float()

    def clearance(self, pos: torch.Tensor) -> torch.Tensor:
        """Signed distance to the nearest obstacle, bilinear in the grid. pos: ... 2 -> ...; off-map clamps to the edge."""
        g = self.grid
        ny, nx = g.shape
        p = pos.to(g.device, torch.float32) / self.cell
        x = p[..., 0].clamp(0, nx - 1.001)
        y = p[..., 1].clamp(0, ny - 1.001)
        x0, y0 = x.floor().long(), y.floor().long()
        fx, fy = x - x0, y - y0
        top = g[y0, x0] * (1 - fx) + g[y0, x0 + 1] * fx
        bottom = g[y0 + 1, x0] * (1 - fx) + g[y0 + 1, x0 + 1] * fx
        return top * (1 - fy) + bottom * fy

    def rays(
        self,
        pos: torch.Tensor,
        angle: torch.Tensor,
        n_rays: int = 16,
        max_dist: float = 440.0,
        radius: float = 0.0,
        steps: int = 96,
        eps: float = 1.0,
    ) -> torch.Tensor:
        """
        N n_rays: free distance (half-pixels, capped at max_dist and at the map edge) from each position along n_rays
        directions, ray k at heading + k * 360 / n_rays degrees (counting the way `GameObject.angle` does, like
        `clear_distances`). With `radius` > 0 (half-pixels) it is how far a disc of that radius can travel before
        touching an obstacle, which is closer to what crashing means than a thin ray.

        Within a couple of half-pixels of the exact answer for most rays. A ray that skims within about `eps` plus the
        grid's interpolation error (up to ~4 half-pixels) of a corner counts as touching it, and so can read much
        shorter than the exact thin ray; a ray can also clip a thin sliver of a corner and read longer. At random
        positions on ffa_cave and ball_4ice, about 0.6% of rays differ from the exact thin ray by more than 10
        half-pixels, mostly shorter.
        """
        dev = self.grid.device
        p = pos.to(dev, torch.float32).reshape(-1, 1, 2)
        theta = angle.to(dev, torch.float32).reshape(-1, 1) * (math.pi / 1800) + torch.arange(
            n_rays, device=dev, dtype=torch.float32
        ) * (2 * math.pi / n_rays)
        direction = torch.stack([theta.cos(), theta.sin()], -1)  # N K 2
        # distance to the map edge along each ray (rays end there: the grid has nothing to say beyond it)
        extent = self.extent.to(dev)
        safe = torch.where(direction.abs() < 1e-9, torch.full_like(direction, 1e-9), direction)
        to_edge = torch.where(direction > 0, extent - p, -p) / safe
        to_edge = torch.where(direction.abs() < 1e-9, torch.full_like(to_edge, float("inf")), to_edge)
        limit = to_edge.min(-1).values.clamp(min=0, max=max_dist)  # N K

        t = torch.zeros(theta.shape, device=dev)
        hit = self.clearance(p.expand_as(direction)) - radius <= eps
        for _ in range(steps):
            d = self.clearance(p + t[..., None] * direction) - radius
            hit |= d <= eps
            t = torch.where(hit, t, torch.minimum(t + d, limit))
            if bool(((t >= limit) | hit).all()):
                break
        return torch.minimum(t, limit)

    def server_style_rays(self, pos: torch.Tensor, angle: torch.Tensor, radius: float = 32.0) -> torch.Tensor:
        """
        N 180: the server's `clear_distances` (0..1000), recomputed from the geometry the way NavigationHelper does it.
        `radius` is the plane's bounding radius in pixels (32 matched a loopy on ffa_cave). For offline use.
        """
        size, max_px = 16, 220.0
        w, h = int(self.geometry.max_x) // size + 1, int(self.geometry.max_y) // size + 1
        if not hasattr(self, "_occ"):
            self._occ = self._occupancy(w, h, size)
        dev = self.grid.device
        full = self._occ.to(dev)
        p = pos.to(dev, torch.float32).reshape(-1, 1, 2) / UNITS_PER_PIXEL
        theta = angle.to(dev, torch.float32).reshape(-1, 1) * (math.pi / 1800) + torch.deg2rad(
            torch.arange(180, device=dev, dtype=torch.float32) * 2
        )
        c, s = theta.cos(), theta.sin()
        clear = torch.full(theta.shape, max_px, device=dev)
        for side in (0.0, 1.0, -1.0):
            x0 = p[..., 0] - s * radius * side
            y0 = p[..., 1] + c * radius * side
            for k in range(1, math.ceil(max_px / size) + 1):
                dist = float(k * size)
                gx = (x0 + c * dist).long() >> 4  # the server truncates towards zero, then shifts
                gy = (y0 + s * dist).long() >> 4
                ok = (gx >= 0) & (gx < w) & (gy >= 0) & (gy < h)
                blocked = ok & full[gy.clamp(0, h - 1), gx.clamp(0, w - 1)]
                clear = torch.where(blocked, clear.clamp(max=dist - size), clear)
        return (1000 * clear / max_px).round()

    def _occupancy(self, w: int, h: int, size: int) -> torch.Tensor:
        """h w bool: the server's navigation grid (a cell is full if it touches an obstacle)."""
        if not self.polys:
            return torch.zeros(h, w, dtype=torch.bool)
        centres = torch.stack(
            torch.meshgrid(torch.arange(w) * size + size / 2, torch.arange(h) * size + size / 2, indexing="xy"), -1
        ).reshape(-1, 2).double() * UNITS_PER_PIXEL
        full = (_signed_distance(centres, self.polys) < 0).reshape(h, w)
        for poly in self.polys:  # cells crossed by an edge
            a, b = poly / UNITS_PER_PIXEL, poly.roll(-1, 0) / UNITS_PER_PIXEL
            for i in range(len(a)):
                n = int((b[i] - a[i]).norm() // 2) + 2
                pts = a[i] + torch.linspace(0, 1, n, dtype=torch.float64)[:, None] * (b[i] - a[i])
                g = (pts / size).floor().long()
                ok = (g[:, 0] >= 0) & (g[:, 0] < w) & (g[:, 1] >= 0) & (g[:, 1] < h)
                full[g[ok, 1], g[ok, 0]] = True
        return full


def read_recording(path: str):
    """Updates from a recording (gzip, varint-delimited `Update`s), as written by the server's `record` option."""
    import gzip

    from google.protobuf.internal.decoder import _DecodeVarint  # type: ignore

    from .proto.update_pb2 import Update

    data = gzip.open(path).read()
    i = 0
    while i < len(data):
        n, i = _DecodeVarint(data, i)
        u = Update()
        u.ParseFromString(data[i : i + n])
        i += n
        yield u


if __name__ == "__main__":
    # python -m alti_rl.map_features recording.pb [--png field.png]: build features for the recording's map, check them
    # against exact geometry and (if the recording has them) against the server's clear_distances.
    import argparse
    import time

    parser = argparse.ArgumentParser()
    parser.add_argument("recording")
    parser.add_argument("--png")
    args = parser.parse_args()

    updates = list(read_recording(args.recording))
    geometry = next(e.map_load.map for u in updates for e in u.events if e.HasField("map_load"))
    start = time.time()
    feats = MapFeatures(geometry)
    print(f"grid {tuple(feats.grid.shape)} built in {time.time() - start:.1f}s")

    sample = torch.rand(20000, 2) * feats.extent
    err = (feats.clearance(sample) - feats.exact_clearance(sample)).abs()
    print(f"clearance vs exact (half-pixels): mean {err.mean():.2f}, max {err.max():.2f}")

    planes = [o for u in updates for o in u.objects if o.type < 5 and len(o.clear_distances) == 180]
    if planes:
        planes = planes[:: max(1, len(planes) // 2000)]
        pos = torch.tensor([[o.position_x, o.position_y] for o in planes], dtype=torch.float32)
        angle = torch.tensor([o.angle for o in planes])
        server = torch.tensor([list(o.clear_distances) for o in planes], dtype=torch.float32)
        diff = (feats.server_style_rays(pos, angle) - server).abs()
        print(f"server_style_rays vs server clear_distances: {(diff == 0).float().mean():.1%} equal, "
              f"{(diff <= 73).float().mean():.1%} within one cell ({len(planes)} planes)")
        exact = feats.rays(pos, angle, n_rays=180, max_dist=440) / 440 * 1000
        print(f"rays vs server: rays longer by {(exact - server).median():.0f}/1000 at the median "
              "(the server counts the plane's width and a coarse grid)")

    if args.png:
        import matplotlib.pyplot as plt

        plt.figure(figsize=(12, 12 * feats.grid.shape[0] / feats.grid.shape[1]))
        plt.imshow(feats.grid.clamp(-50, 400).cpu(), origin="lower", cmap="magma")
        plt.colorbar(label="clearance (half-pixels)")
        plt.savefig(args.png, dpi=100, bbox_inches="tight")
        print(f"wrote {args.png}")
