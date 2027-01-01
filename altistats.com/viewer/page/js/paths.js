// Where the planes really flew, in recordings that say where the server put them (format 0.3.5 and newer).
// In between, the recorder guessed how a plane flew on, and slid it to the right place when the next position came.
// Here the slide is taken out, and the error it had by then is spread over the time before it.
// The same method as viewer/autotude/SmoothPaths.hx in autotude: change both.
import { planePlaces } from './pb.js';

// what is left of the game's slide of 8 ticks when the moment with the new position is recorded
const SLIDE = 7;
const MIRANDA = 4;
const MOST_PLACES = 2e6;
const MOST_BYTES = 100e6;
// a laser and a shield
const HELD = [60, 72];

const slideLeft = ticks => Math.max(0, 1 - ticks / SLIDE);
const shortest = (difference, range) => (range ? difference - range * Math.round(difference / range) : difference);
const wrap = (value, range) => ((value % range) + range) % range;

// for each moment the corrected places, as a map from a plane's number to [x, y, angle]; null when the file has none
export function realPlaces(bytes, moments, mapWidth) {
	if (bytes.length > MOST_BYTES) return null;
	const paths = new Map();
	let count = 0;
	let known = false;
	for (let index = 0; index < moments.length; index++) {
		const { tick } = moments[index];
		for (const place of planePlaces(bytes, moments[index])) {
			if (!paths.has(place.id)) paths.set(place.id, []);
			const path = paths.get(place.id);
			if (path.at(-1)?.tick === tick) continue;
			path.push({ ...place, index, tick });
			known ||= place.real !== null;
			if (++count > MOST_PLACES) return null;
		}
	}
	if (!known) return null;
	const places = moments.map(() => null);
	for (const [id, path] of paths) {
		const updates = path.flatMap((place, i) => (place.real ? [i] : []));
		if (!updates.length) continue;
		const xs = correct(path, updates, place => place.x, real => real.x, mapWidth);
		const ys = correct(path, updates, place => place.y, real => real.y);
		const angles = correct(path, updates, place => place.angle, real => real.angle, 360);
		path.forEach((place, i) => (places[place.index] ??= new Map()).set(id, [wrap(xs[i], mapWidth), Math.max(0, ys[i]), wrap(angles[i], 360)]));
	}
	return places;
}

// one number of a plane's place, corrected; range is where it starts again from 0, if it does
function correct(path, updates, recorded, real, range) {
	const values = path.map(recorded);
	const offsets = updates.map(i => shortest(real(path[i].real) - values[i], range));
	const speedAt = i => shortest(values[i + 1] - values[i], range) / (path[i + 1].tick - path[i].tick);
	const endOf = k => updates[k + 1] ?? path.length;

	// without the slide: as if the plane had been put in the right place at once
	updates.forEach((from, k) => {
		for (let i = from; i < endOf(k); i++) values[i] += offsets[k] * slideLeft(path[i].tick - path[from].tick);
	});

	for (let k = 1; k < updates.length; k++) {
		const [from, to] = [updates[k - 1], updates[k]];
		const length = path[to].tick - path[from].tick;
		const speed = to - 1 > from ? speedAt(to - 2) : 0;

		// how far off the plane was when the next position came. Without an offset it was put there at once, or it was right already; a Miranda may also have warped there
		const error = offsets[k] !== 0 || path[to].type === MIRANDA
			? (offsets[k] * (SLIDE + 1)) / SLIDE - offsets[k - 1] * slideLeft(length - 1)
			: shortest(values[to] - values[to - 1] - speed * (path[to].tick - path[to - 1].tick), range);

		// arrives at the speed the plane goes on with, without overshooting
		const change = to + 1 < endOf(k) ? shortest(speedAt(to) - speed, range) : 0;
		const steepest = (3 * error) / length;
		const arrive = Math.max(Math.min(0, steepest), Math.min(Math.max(0, steepest), change));
		for (let i = from + 1; i < to; i++) {
			const part = (path[i].tick - path[from].tick) / length;
			values[i] += part * part * ((3 - 2 * part) * error + (part - 1) * length * arrive);
		}
	}
	return values;
}

// puts the planes of one moment in their corrected places, with the shield or laser each one holds
export function putRight(objects, places) {
	const held = [...objects.values()].filter(object => HELD.includes(object.type));
	for (const [id, [x, y, angle]] of places) {
		const plane = objects.get(id);
		if (!plane) continue;
		const turn = angle - plane.angle;
		const [cos, sin] = [Math.cos((turn * Math.PI) / 180), Math.sin((turn * Math.PI) / 180)];
		for (const object of held) {
			if (object.owner !== plane.owner) continue;
			const [dx, dy] = [object.x - plane.x, object.y - plane.y];
			object.x = x + dx * cos - dy * sin;
			object.y = y + dx * sin + dy * cos;
			object.angle = wrap(object.angle + turn, 360);
		}
		Object.assign(plane, { x, y, angle });
	}
}
