// Explosions, sparks, smoke and everything else that a replay does not hold. All of it follows from what the recording
// shows, and always comes out the same, so that jumping to a moment looks like playing up to it. Sizes and times are the game's.
import { isPlane, MIRANDA } from './match.js';

const RADIANS = Math.PI / 180;
const GRAVITY = -0.117;
const KEPT = 150;
const WARPED = 45;
export const PERK = { bomberBombs: 4, timeAnchor: 14, repairDrone: 17, reverseThrust: 21 };
// how long effects and smoke can last, in ticks
const LONGEST_EFFECT = 110;
export const LONGEST_SMOKE = 36;
// a plane smokes when it has less health than this
const HURT = 550;
// how much the smoke of a plane fades in a tick: this little when the plane is badly hurt, dead or healed
export const SLOW_FADE = 0.028;
// a homing missile drops for a moment before its engine starts
export const MISSILE_WAKES = 8;
// far more than a real match has; keeps a made-up file from filling the page with work
const MOST_SIDES = 400;
const MOST_OBJECTS = 500;
const MOST_STARTING = 300;
const MOST_AT_ONCE = 3000;

// the middle of the back, the place that smokes
const SMOKING = [[2, 5], [-1, 1], [-1, 11], [-10, -4], [-15, 1]];
const RADIUS = [31, 36, 39, 28, 33];
export const radiusOf = plane => RADIUS[plane.type] * plane.scale;

// how far the blast of each shot reaches
const BLASTS = { 30: { radius: 78, flash: 0.62 }, 31: { radius: 78, flash: 0.62 }, 33: { radius: 87, flash: 0.62 }, 50: { radius: 93 }, 51: { radius: 93, look: 'blue' }, 52: { radius: 94 }, 53: { radius: 94 },
	70: { radius: 75 }, 73: { radius: 160, ahead: 19 }, 76: { radius: 95 }, 77: { radius: 40, look: 'flak' }, 78: { radius: 170 } };
const BULLETS = { 20: 39, 21: 39, 31: 55, 32: 35, 40: 39, 41: 20, 42: 112, 61: 60, 62: 60 };
const TRAILED = new Set([31, 32, 40, 41, 42]);
const HEAVY = 42;
export const WALL_LENGTH = 63.4;
const TAILGUN = new Set([31, 32]);

const clamp = (value, low, high) => Math.min(high, Math.max(low, value));
const wrap = angle => ((((angle + 180) % 360) + 360) % 360) - 180;
const cos = angle => Math.cos(angle * RADIANS);
const sin = angle => Math.sin(angle * RADIANS);
export const upright = plane => Math.abs(wrap(plane.spin)) <= 90;

// numbers that look random and are the same every time for the same seed
function dice(seed) {
	let state = Math.imul(seed | 0, 2654435761) ^ 0x9e3779b9;
	const roll = (low = 0, high = 1) => {
		state = (state + 0x6d2b79f5) | 0;
		let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
		mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
		return low + (((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296) * (high - low);
	};
	roll.bell = () => Math.sqrt(-2 * Math.log(1 - roll())) * Math.cos(2 * Math.PI * roll());
	return roll;
}
export const random = (seed, low, high) => dice(seed)(low, high);

// the sides of the walls, found by where they are
class Walls {
	constructor({ width, height, walls }) {
		this.size = Math.max(64, width / 128, height / 128);
		this.columns = Math.max(1, Math.ceil(width / this.size));
		this.rows = Math.max(1, Math.ceil(height / this.size));
		this.cells = new Map();
		for (const wall of walls) wall.forEach(([ax, ay], i) => {
			const [bx, by] = wall[(i + 1) % wall.length];
			this.add([ax, ay, bx, by]);
		});
	}

	cell(x, y) {
		return clamp(Math.floor(x / this.size), 0, this.columns - 1) + clamp(Math.floor(y / this.size), 0, this.rows - 1) * this.columns;
	}

	add(side) {
		const [ax, ay, bx, by] = side;
		const steps = Math.min(1024, Math.ceil((4 * Math.hypot(bx - ax, by - ay)) / this.size) + 1);
		let last = -1;
		for (let i = 0; i <= steps; i++) {
			const cell = this.cell(ax + ((bx - ax) * i) / steps, ay + ((by - ay) * i) / steps);
			if (cell === last) continue;
			last = cell;
			if (!this.cells.has(cell)) this.cells.set(cell, []);
			if (this.cells.get(cell).length < MOST_SIDES) this.cells.get(cell).push(side);
		}
	}

	// the first side between two places: how far along it is, and its direction
	hit(x, y, toX, toY) {
		let found = null;
		for (const cell of new Set([this.cell(x, y), this.cell(toX, toY)])) {
			for (const [ax, ay, bx, by] of this.cells.get(cell) ?? []) {
				const sideX = bx - ax;
				const sideY = by - ay;
				const cross = (toX - x) * sideY - (toY - y) * sideX;
				if (Math.abs(cross) < 1e-9) continue;
				const part = ((ax - x) * sideY - (ay - y) * sideX) / cross;
				const along = ((ax - x) * (toY - y) - (ay - y) * (toX - x)) / cross;
				if (part < 0 || part > 1 || along < 0 || along > 1 || (found && part >= found.part)) continue;
				const long = Math.hypot(sideX, sideY);
				const facing = cross > 0 ? 1 : -1;
				found = { part, x: (-sideY / long) * facing, y: (sideX / long) * facing };
			}
		}
		return found;
	}

	near(x, y, reach) {
		for (let i = 0; i < 8; i++) if (this.hit(x, y, x + reach * cos(i * 45), y + reach * sin(i * 45))) return true;
		return false;
	}

	// where something thrown is on each tick; it bounces off walls, or ends there
	fly(x, y, vx, vy, ticks, { drag = 0.985, fall = 2, bounces = true } = {}) {
		const path = [[x, y]];
		for (let i = 0; i < ticks; i++) {
			const hit = this.hit(x, y, x + vx, y + vy);
			if (hit) {
				x += vx * hit.part + hit.x * 0.5;
				y += vy * hit.part + hit.y * 0.5;
				path.push([x, y]);
				if (!bounces) {
					path.landed = i + hit.part;
					break;
				}
				const into = 1.35 * (vx * hit.x + vy * hit.y);
				vx -= into * hit.x;
				vy -= into * hit.y;
			} else {
				path.push([(x += vx), (y += vy)]);
			}
			vx *= drag;
			vy = vy * drag + fall * GRAVITY;
		}
		return path;
	}
}

export function along(path, age) {
	const index = Math.floor(age);
	const from = path[Math.min(index, path.length - 1)];
	const to = path[Math.min(index + 1, path.length - 1)];
	const part = age - index;
	return { x: from[0] + (to[0] - from[0]) * part, y: from[1] + (to[1] - from[1]) * part, angle: Math.atan2(to[1] - from[1], to[0] - from[0]) / RADIANS };
}

export class Effects {
	constructor(match) {
		this.match = match;
		this.walls = new Walls(match.map);
		this.born = new Map();
	}

	// what is still to be seen at this moment, the oldest first
	at(index, tick) {
		const effects = [];
		const smoke = [];
		let first = index;
		for (let left = MOST_AT_ONCE; first > 0 && index - first < LONGEST_EFFECT && left > 0; first--) {
			const born = this.births(first - 1);
			left -= born.effects.length + born.smoke.length;
		}
		const fades = this.fades(index, tick);
		for (let i = first; i < index; i++) {
			const started = this.match.moments[i + 1].tick;
			if (tick - started >= LONGEST_EFFECT) continue;
			const born = this.births(i);
			for (const effect of born.effects) if (tick - started < effect.life) effects.push({ effect, age: tick - started });
			if (tick - started < LONGEST_SMOKE) for (const puff of born.smoke) if (tick - started < puff.life) smoke.push({ puff, age: tick - started, faded: puff.hurt && fades(puff.of, i) });
		}
		return { effects, smoke };
	}

	// How much of its smoke a plane has lost since it was let out: all of it fades as fast as the plane's health says now,
	// not as it did when it came out.
	fades(index, tick) {
		const planes = new Map();
		return (id, from) => {
			let lost = planes.get(id);
			if (!lost) {
				planes.set(id, (lost = []));
				let sum = 0;
				for (let i = index - 1, until = tick; i >= 0 && tick - this.match.moments[i + 1].tick < LONGEST_SMOKE; i--) {
					const plane = this.match.objects(i + 1).get(id);
					const fade = plane && plane.health < HURT ? fadeOf(plane) : SLOW_FADE;
					sum += fade * (until - this.match.moments[i + 1].tick);
					until = this.match.moments[i + 1].tick;
					lost[i] = sum + fade;
				}
			}
			return lost[from];
		};
	}

	// what starts between a moment and the next
	births(index) {
		let born = this.born.get(index);
		if (!born) {
			born = this.find(index);
			this.born.set(index, born);
			if (this.born.size > KEPT) this.born.delete(this.born.keys().next().value);
		}
		return born;
	}

	speed(object, index) {
		const before = index > 0 ? this.match.objects(index - 1).get(object.id) : null;
		if (!before) return { x: 0, y: 0 };
		const ticks = Math.max(1, this.match.moments[index].tick - this.match.moments[index - 1].tick);
		const x = (object.x - before.x) / ticks;
		const y = (object.y - before.y) / ticks;
		return Math.hypot(x, y) > WARPED ? { x: 0, y: 0 } : { x, y };
	}

	// where the recording doesn't say who uses the afterburner, it shows as energy that keeps falling a little
	burning(plane, index) {
		if (this.match.knowsControls) return !!plane.afterburner && plane.energy > 0 && plane.blue !== PERK.reverseThrust;
		if (plane.stalled) return false;
		const before = [1, 2].map(back => this.match.objects(Math.max(0, index - back)).get(plane.id)?.energy ?? 0);
		const falls = (from, to) => from - to > 6 && from - to < 60;
		return plane.blue !== PERK.reverseThrust && falls(before[0], plane.energy) && falls(before[1], before[0]);
	}

	// the size of the flame behind a plane, 0 to 1
	flame(plane, index, part) {
		for (let back = 0; back < 5 && back <= index; back++) {
			const then = back ? this.match.objects(index - back).get(plane.id) : plane;
			if (!then) return 0;
			if (this.burning(then, index - back)) return 1 - (back + part) / 5;
		}
		return 0;
	}

	// for how many ticks something has been there, up to a limit
	age(object, index, most) {
		const now = this.match.moments[index].tick;
		for (let back = 1; back <= most && back <= index; back++) {
			if (!this.match.objects(index - back).has(object.id)) return now - this.match.moments[index - back + 1].tick;
		}
		return most;
	}

	find(index) {
		const now = this.match.objects(index);
		const next = this.match.objects(index + 1);
		const tick = this.match.moments[index + 1].tick;
		const effects = [];
		const smoke = [];
		const planesNext = [...next.values()].filter(isPlane);
		for (const object of [...now.values()].slice(0, MOST_OBJECTS)) {
			if (effects.length > MOST_STARTING) break;
			const then = next.get(object.id);
			const roll = dice(object.id * 31 + index);
			if (!then) {
				if (isPlane(object)) {
					if (this.match.killedAt(object.owner, tick)) effects.push(explosion(object, 70, roll), this.wreck(object, index, roll));
				} else {
					this.end(object, index, planesNext, effects, roll);
				}
			} else if (isPlane(object)) {
				this.change(object, then, index, effects, roll);
			} else if (BULLETS[object.type]) {
				if (then.owner !== object.owner) effects.push(...sparks(then, then.angle, 30, 8, '#00ff00', { x: 0, y: 0 }, 9, roll));
				if (object.type === HEAVY && planesNext.some(plane => plane.team !== object.team && crosses(object, then, plane))) this.pierce(then, effects, roll);
			}
		}
		for (const object of [...next.values()].slice(0, MOST_OBJECTS)) {
			if (effects.length + smoke.length > 2 * MOST_STARTING) break;
			const roll = dice(object.id * 37 + index);
			if (TRAILED.has(object.type) && !now.has(object.id)) this.fire(object, planesNext, index + 1, effects, roll);
			this.smoke(object, index + 1, smoke, effects, roll);
		}
		return { effects, smoke };
	}

	end(object, index, planes, effects, roll) {
		const speed = this.speed(object, index);
		const blast = BLASTS[object.type];
		const there = { x: object.x + speed.x, y: object.y + speed.y };
		if (blast) {
			const place = { ...object, x: object.x + (blast.ahead ?? 0) * cos(object.angle), y: object.y + (blast.ahead ?? 0) * sin(object.angle) };
			effects.push(explosion(place, blast.radius, roll, blast));
			if (blast.look !== 'flak' && blast.look !== 'blue') this.shrapnel(place, Math.round(2 + Math.floor(blast.radius / 16)), effects, roll);
		} else if (object.type === 75) {
			for (let i = 0; i < 6; i++) {
				const place = { x: object.x + 120 * cos(i * 60), y: object.y + 60 * sin(i * 60) };
				effects.push(explosion(place, 170, roll));
				this.shrapnel(place, 6, effects, roll);
			}
		} else if (object.type === 22 || object.type === 24) {
			if (object.type === 22) effects.push({ kind: 'emp', layer: 'blast', life: 7, x: object.x, y: object.y, angle: object.angle, seed: object.id });
			for (let i = 0; i < 6; i++) {
				const angle = object.angle + (i < 2 ? i * 180 : roll(0, 180) * (i % 2 ? -1 : 1));
				this.throw(object, angle, roll(5, 9.5), 45, { name: ['capsuleEnd', 'glass1', 'glass2'][i >> 1] }, effects, roll);
			}
		} else if (object.type === 71) {
			for (const side of [-WALL_LENGTH / 2, WALL_LENGTH / 2]) {
				const place = { x: object.x + side * cos(object.angle + 90), y: object.y + side * sin(object.angle + 90) };
				this.throw(place, object.angle + 90, 0, 45, { name: 'wall', team: this.match.teamOf(object, index), turn: roll(1.5, 2.5) * (roll() < 0.5 ? -1 : 1) }, effects, roll);
			}
		}
		if (BULLETS[object.type]) {
			const target = planes.find(plane => plane.owner !== object.owner && crosses(object, there, plane));
			if (!target) return;
			const from = this.speed(target, index + 1);
			const count = Math.min(6, Math.ceil(BULLETS[object.type] / 20));
			for (let i = 0; i < count; i++) this.streak(target, object.angle + 180 + 15 * roll.bell(), roll(7, 12), from, 'spark_with_trail/spark_effect_blue', 0.72, 21, effects);
		}
	}

	// what a plane does all at once: teleport, turn around, hit a wall, heal
	change(plane, then, index, effects, roll) {
		const step = { x: then.x - plane.x, y: then.y - plane.y };
		const far = Math.hypot(step.x, step.y);
		if (plane.type === MIRANDA) {
			const straight = Math.abs(wrap(Math.atan2(step.y, step.x) / RADIANS - then.angle)) < 25;
			if (far > WARPED * 2 || (far > WARPED && plane.energy - then.energy > 150)) {
				const back = plane.red === PERK.timeAnchor && !straight;
				const start = back ? 0 : radiusOf(plane) + 2;
				effects.push({ kind: 'warp', layer: 'sparks', life: back ? 21 : 10.5, id: plane.id, x: plane.x - start * cos(then.angle), y: plane.y - start * sin(then.angle), turned: back, seed: index });
			} else if (Math.abs(wrap(then.angle - plane.angle)) > 150) {
				effects.push({ kind: 'warp', layer: 'sparks', life: 10.5, id: plane.id, x: plane.x + 40 * cos(plane.angle), y: plane.y + 40 * sin(plane.angle), seed: index });
			}
		}
		const before = this.speed(plane, index);
		const change = Math.hypot(step.x - before.x, step.y - before.y);
		const lost = (plane.health - then.health) / 10;
		if (lost > 5 && change > 3 && far < WARPED && this.walls.near(plane.x, plane.y, radiusOf(plane) + 12)) {
			const away = Math.atan2(step.y - before.y, step.x - before.x) / RADIANS;
			const place = { x: plane.x - 20 * cos(away), y: plane.y - 20 * sin(away) };
			for (let i = 0; i < Math.min(16, Math.round(lost / 6)); i++) this.throw(place, away + 15 * roll.bell(), roll(0, change / 2), 60, { chip: chip(roll, 2, 6) }, effects, roll);
		}
		const healed = (then.healing ?? 0) - (plane.healing ?? 0);
		if (healed > 30) effects.push({ kind: 'heal', layer: 'smoke', life: 21, id: plane.id, drone: false });
		else if (healed > 0 && plane.green === PERK.repairDrone) effects.push({ kind: 'heal', layer: 'smoke', life: 21, id: plane.id, drone: true });
	}

	fire(shot, planes, index, effects, roll) {
		const owner = planes.find(plane => plane.owner === shot.owner);
		if (!owner) return;
		const tail = TAILGUN.has(shot.type);
		effects.push({ kind: 'muzzle', layer: 'muzzle', life: 5, id: owner.id, turn: tail ? shot.angle - owner.angle : 0, tail });
		const speed = this.speed(owner, index);
		const kick = shot.angle + (upright(owner) !== tail ? 90 : 270);
		const back = tail ? 0 : 15;
		const path = this.walls.fly(shot.x - back * cos(shot.angle), shot.y - back * sin(shot.angle), speed.x * 0.85 + 3.5 * cos(kick), speed.y * 0.85 + 3.5 * sin(kick), 57, { drag: 1, fall: 3 });
		const name = shot.type === 32 ? 'big_shell' : shot.type === 31 || shot.type === HEAVY ? 'shell_cannon' : 'shell';
		effects.push({ kind: 'thrown', layer: 'smoke', life: 57, path, angle: shot.angle, turn: upright(owner) ? 15 : -15, name });
	}

	pierce(shot, effects, roll) {
		const count = Math.floor(roll(3, 6));
		for (let i = 0; i < count; i++) this.streak(shot, shot.angle + 15 * roll.bell(), 10 + i * 2.2, { x: 0, y: 0 }, 'spark_with_trail/spark_effect', 1, 25, effects);
	}

	streak(place, angle, fast, speed, name, scale, life, effects) {
		const path = this.walls.fly(place.x, place.y, speed.x + fast * cos(angle), speed.y + fast * sin(angle), life, { bounces: false });
		effects.push({ kind: 'streak', layer: 'streaks', life: path.landed === undefined ? life : Math.min(life, path.landed + life / 4), path, name, scale });
	}

	shrapnel(place, count, effects, roll) {
		for (let i = 0; i < count; i++) this.throw(place, roll(-180, 180), roll(5, 11.5), 30, { chip: chip(roll, 2.5, 8) }, effects, roll);
	}

	throw(place, angle, fast, life, look, effects, roll) {
		const path = this.walls.fly(place.x, place.y, fast * cos(angle), fast * sin(angle), life);
		effects.push({ kind: 'thrown', layer: 'smoke', life, path, angle, turn: roll(-20, 20), ...look });
	}

	// a plane that was shot down falls until it hits something, and explodes again there
	wreck(plane, index, roll) {
		const speed = this.speed(plane, index);
		const path = this.walls.fly(plane.x, plane.y, speed.x, speed.y, 80, { drag: 1, fall: 1, bounces: false });
		const before = index > 0 ? this.match.objects(index - 1).get(plane.id) : null;
		const spinning = before ? wrap(plane.spin - before.spin) : 0;
		const falls = path.landed ?? 80;
		const life = Math.min(LONGEST_EFFECT, falls + LONGEST_SMOKE);
		return { kind: 'wreck', layer: 'planes', life, falls, landed: path.landed !== undefined, path, plane, turn: before ? clamp(wrap(plane.angle - before.angle), -7, 7) : 0,
			spin: Math.abs(spinning) < 10 && roll() < 0.33 ? (spinning < 0 ? -10 : 10) : spinning, seed: plane.id, orientation: roll(0, 360) };
	}

	smoke(object, index, smoke, effects, roll) {
		const behind = distance => ({ x: object.x - distance * cos(object.angle), y: object.y - distance * sin(object.angle) });
		const speed = () => this.speed(object, index);
		const puff = (place, from, look) => smoke.push({ ...place, vx: from.x, vy: from.y, drag: 0.87, life: 12, from: 5, to: 13, alpha: 0.43, picture: index % 2, ...look });
		const wobble = most => {
			const by = roll(-most, most);
			const from = speed();
			return { x: from.x + by * sin(object.angle), y: from.y + by * cos(object.angle) };
		};
		if (object.type === 50 || object.type === 51) {
			puff(behind(31), wobble(1), { from: 4.5, to: 11.7, dark: object.type === 51 });
		} else if (object.type === 70) {
			if (this.age(object, index, MISSILE_WAKES) >= MISSILE_WAKES) puff(behind(25), wobble(0.8), { from: 4, to: 10.4 });
		} else if (object.type === 20 || object.type === 21) {
			puff(behind(11), speed(), { from: 1, to: 4, drag: 0.92, life: 6 });
		} else if (object.type === 60) {
			this.burn(object, index, effects, roll);
		} else if (isPlane(object)) {
			const from = speed();
			if (object.acid) {
				const angle = roll(0, 360);
				const place = { x: object.x + radiusOf(object) * 0.8 * cos(angle), y: object.y + radiusOf(object) * 0.5 * sin(angle) };
				puff(place, { x: from.x, y: from.y + 2 }, { drag: 0.9, alpha: 0.53, tint: '#00e600' });
			}
			if (object.health < HURT) smoke.push(damageSmoke(object, from, index, roll));
			if (object.blue === PERK.reverseThrust && object.afterburner && object.energy > 0) effects.push(...sparks(object, object.angle, 13, 2, '#ffc800', from, 9, roll));
		}
	}

	// a laser throws sparks back from whatever stops it
	burn(recorded, index, effects, roll) {
		const laser = beam(recorded, [...this.match.objects(index).values()]);
		const { length, plane } = this.laser(laser, index);
		if (length >= LASER_LENGTH) return;
		const place = { x: laser.x + (LASER_START + length) * cos(laser.angle), y: laser.y + (LASER_START + length) * sin(laser.angle) };
		effects.push(...sparks(place, laser.angle + 180, 22, 2, null, { x: -3 * cos(laser.angle), y: -3 * sin(laser.angle) }, 8, roll, -1.2));
		if (!plane) return;
		const speed = this.speed(plane, index);
		const surface = laser.angle + (Math.abs(sin(plane.angle - laser.angle)) < 0.5 ? 180 : 2 * wrap(plane.angle - laser.angle));
		effects.push(...sparks(plane, surface, 22, 8, null, { x: speed.x / 2 + 7 * cos(surface), y: speed.y / 2 + 7 * sin(surface) }, 8, roll, -1.2));
	}

	// how far a laser reaches before a wall, a shield or an enemy stops it
	laser(laser, index) {
		const direction = { x: cos(laser.angle), y: sin(laser.angle) };
		const start = { x: laser.x + LASER_START * direction.x, y: laser.y + LASER_START * direction.y };
		let length = LASER_LENGTH;
		for (let at = 0; at < LASER_LENGTH; at += 32) {
			const reach = Math.min(32, LASER_LENGTH - at);
			const hit = this.walls.hit(start.x + at * direction.x, start.y + at * direction.y, start.x + (at + reach) * direction.x, start.y + (at + reach) * direction.y);
			if (!hit) continue;
			length = at + reach * hit.part;
			break;
		}
		let plane = null;
		for (const object of this.match.objects(index).values()) {
			const shield = object.type === 72;
			if ((!isPlane(object) && !shield) || object.team === laser.team) continue;
			const dx = object.x - start.x;
			const dy = object.y - start.y;
			const far = dx * direction.x + dy * direction.y;
			const reach = shield ? 45 : 14 * object.scale;
			const aside = Math.abs(dx * direction.y - dy * direction.x);
			if (aside > reach || far < 0) continue;
			const until = Math.max(0, far - (shield ? 0 : Math.sqrt(reach * reach - aside * aside)));
			if (until >= length) continue;
			length = until;
			plane = shield ? null : object;
		}
		return { length, plane };
	}
}

export const LASER_START = 30;
export const LASER_LENGTH = 262;

const explosion = ({ x, y }, radius, roll, { flash = 0.7, look = 'normal' } = {}) => ({ kind: 'explosion', layer: 'blast', life: look === 'blue' ? 21 : 18, x, y, radius, flash: look === 'flak' ? 0.3 : flash, look, angle: roll(0, 360) });

// a splinter with three corners
const chip = (roll, small, large) => {
	const wide = roll(small, large) / 2;
	const high = roll(small, large) / 2;
	const first = roll(0, 120);
	return [0, 120, 240].map(angle => [wide * cos(first + angle), high * sin(first + angle)]);
};

// colour null: the white dust of a laser
function sparks({ x, y }, angle, fast, count, colour, from, life, roll, fall = 0) {
	return Array.from({ length: count }, (_, i) => {
		const own = angle - 25 + ((i + 0.5) * 50) / count;
		const speed = roll(fast / 5, (fast * 2) / 3);
		return { kind: 'spark', layer: 'sparks', life, x, y, vx: from.x + speed * cos(own), vy: from.y + speed * sin(own), fall, angle: own, colour };
	});
}

const worse = plane => (Math.min(0.95, 1 - plane.health / 1000) - 0.45) / 0.5;
const fadeOf = plane => SLOW_FADE + (1 - worse(plane)) * 0.032;

// the smoke of a badly hurt plane gets thicker as it gets worse
function damageSmoke(plane, speed, index, roll) {
	const alpha = 0.85 + worse(plane) * 0.15;
	const fast = Math.hypot(speed.x, speed.y);
	const [ox, oy] = SMOKING[plane.type];
	const up = oy * cos(plane.spin);
	return { hurt: true, of: plane.id, x: plane.x + (ox * cos(plane.angle) - up * sin(plane.angle)) * plane.scale, y: plane.y + (ox * sin(plane.angle) + up * cos(plane.angle)) * plane.scale,
		vx: speed.x + roll(-0.1, 0.1) * fast, vy: speed.y + roll(-0.1, 0.1) * fast, drag: 0.8, alpha, life: LONGEST_SMOKE, picture: index % 2 };
}

export function wreckSmoke(wreck, at) {
	const place = along(wreck.path, at);
	const next = along(wreck.path, at + 1);
	const plane = { ...wreck.plane, x: place.x, y: place.y, angle: wreck.plane.angle + wreck.turn * at, spin: wreck.plane.spin + wreck.spin * at, health: 0 };
	return damageSmoke(plane, { x: next.x - place.x, y: next.y - place.y }, at, dice(wreck.seed * 41 + at));
}

// The recording holds the direction in which a laser was fired, but it turns along with the nose of its plane.
export function beam(laser, objects) {
	const plane = objects.find(object => isPlane(object) && object.owner === laser.owner);
	if (!plane) return laser;
	const down = -4 * cos(plane.spin);
	return { ...laser, x: plane.x - down * sin(plane.angle), y: plane.y + down * cos(plane.angle), angle: plane.angle };
}

function crosses(from, to, plane) {
	const dx = to.x - from.x;
	const dy = to.y - from.y;
	const long = dx * dx + dy * dy;
	const part = long ? clamp(((plane.x - from.x) * dx + (plane.y - from.y) * dy) / long, 0, 1) : 0;
	return Math.hypot(from.x + part * dx - plane.x, from.y + part * dy - plane.y) < radiusOf(plane);
}

// how far something has come that keeps a part of its speed on every tick
export const slid = (drag, age) => (drag * (1 - drag ** age)) / (1 - drag);
