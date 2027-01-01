package autotude;

import autotude.proto.GameObject;
import autotude.proto.ObjectType;
import autotude.proto.Update;

@:structInit private class PlaneTick {
	public final tick:Int;
	public final plane:GameObject;
	public final update:Update;
}

/**
	Takes the jumps out of the planes' paths, using the positions the server
	sent (`server_position_x` etc., recorded since 0.3.5). In between the
	recorder guessed how a plane flew on, and slid or jumped to the right place
	when the next one came. Here the error it had by then is spread over the
	ticks before it instead.
**/
class SmoothPaths {
	static final SLIDE_TICKS = 7; // ticks left of the game's slide to a new position (8 in Plane.setupInterpolate) once recorded

	public static function apply(updates:Array<Update>, ticks:Array<Int>, mapWidth:Int) {
		final paths:Map<Int, Array<PlaneTick>> = [];
		for (i in 0...updates.length) {
			for (o in updates[i].objects) {
				if (o.type == null || o.type > ObjectType.MIRANDA)
					continue;
				final path = paths[o.uid] ?? [];
				if (path.length > 0 && path[path.length - 1].tick == ticks[i])
					continue;
				path.push({tick: ticks[i], plane: o, update: updates[i]});
				paths[o.uid] = path;
			}
		}
		final width = 2.0 * mapWidth; // half pixels, as positions
		for (path in paths) {
			final known = [for (i in 0...path.length) if (path[i].plane.hasServerPositionX()) i];
			if (known.length == 0)
				continue;
			final xs = correct(path, known, o -> o.positionX, o -> o.serverPositionX, width);
			final ys = correct(path, known, o -> o.positionY, o -> o.serverPositionY);
			final angles = correct(path, known, o -> o.angle, o -> o.serverAngle, 3600);
			for (i in 0...path.length)
				move(path[i], wrap(xs[i], width), Math.round(Math.max(0, ys[i])), wrap(angles[i], 3600));
		}
	}

	// one coordinate of a plane, corrected; `range` is where it wraps around, if it does
	static function correct(path:Array<PlaneTick>, known:Array<Int>, recorded:GameObject->Int, server:GameObject->Int,
			?range:Float):Array<Float> {
		final values = [for (p in path) (recorded(p.plane) : Float)];
		final offsets = [for (i in known) shortest(server(path[i].plane) - values[i], range)];

		// without the slide: as if the plane had been put in the right place at once
		for (k in 0...known.length) {
			final end = k + 1 < known.length ? known[k + 1] : path.length;
			for (i in known[k]...end)
				values[i] += offsets[k] * slideLeft(path[i].tick - path[known[k]].tick);
		}

		for (k in 1...known.length) {
			final from = known[k - 1], to = known[k];
			final length = path[to].tick - path[from].tick;
			final speed = to - 1 > from ? slope(path, values, to - 2, range) : 0;

			// how far off the plane was when the next position came
			var error:Float;
			// no offset: the plane was put there at once, or was already right; a Miranda may also have warped there
			if (offsets[k] != 0 || path[to].plane.type == ObjectType.MIRANDA)
				error = offsets[k] * (SLIDE_TICKS + 1) / SLIDE_TICKS - offsets[k - 1] * slideLeft(length - 1);
			else
				error = shortest(values[to] - values[to - 1] - speed * (path[to].tick - path[to - 1].tick), range);

			// come in at the speed the plane goes on with, without overshooting
			final end = k + 1 < known.length ? known[k + 1] : path.length;
			final change = to + 1 < end ? shortest(slope(path, values, to, range) - speed, range) : 0;
			final steepest = 3 * error / length;
			final arrive = Math.max(Math.min(0, steepest), Math.min(Math.max(0, steepest), change));
			for (i in from + 1...to) {
				final u = (path[i].tick - path[from].tick) / length;
				values[i] += u * u * ((3 - 2 * u) * error + (u - 1) * length * arrive);
			}
		}
		return values;
	}

	static function slideLeft(ticks:Int):Float {
		return Math.max(0, 1 - ticks / SLIDE_TICKS);
	}

	static function slope(path:Array<PlaneTick>, values:Array<Float>, i:Int, range:Null<Float>):Float {
		return shortest(values[i + 1] - values[i], range) / (path[i + 1].tick - path[i].tick);
	}

	static function shortest(difference:Float, range:Null<Float>):Float {
		return range == null ? difference : difference - range * Math.round(difference / range);
	}

	static function wrap(value:Float, range:Float):Int {
		final v = Math.round(value) % range;
		return Std.int(v < 0 ? v + range : v);
	}

	// moves a plane, with the shield or laser it is holding
	static function move(at:PlaneTick, x:Int, y:Int, angle:Int) {
		final plane = at.plane;
		final turn:Int = angle - plane.angle; // Int, as the fields are unsigned
		final cos = Math.cos(turn * Math.PI / 1800), sin = Math.sin(turn * Math.PI / 1800);
		for (o in at.update.objects) {
			if (o.owner != plane.owner || (o.type != ObjectType.SHIELD && o.type != ObjectType.LASER))
				continue;
			final dx:Int = o.positionX - plane.positionX, dy:Int = o.positionY - plane.positionY;
			o.positionX = x + Math.round(dx * cos - dy * sin);
			o.positionY = y + Math.round(dx * sin + dy * cos);
			final held:Int = o.angle;
			o.angle = wrap(held + turn, 3600);
		}
		plane.positionX = x;
		plane.positionY = y;
		plane.angle = angle;
	}
}
