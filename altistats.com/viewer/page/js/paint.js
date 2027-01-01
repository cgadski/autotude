// Draws planes, shots, items and effects the way the game does. Everything is drawn around the object's own middle.
import { isPlane, MIRANDA, PLANES } from './match.js';
import { teamOf } from './colours.js';
import { along, LASER_LENGTH, LASER_START, LONGEST_SMOKE, MISSILE_WAKES, PERK, radiusOf, random, slid, SLOW_FADE, upright, WALL_LENGTH, wreckSmoke } from './effects.js';

const RADIANS = Math.PI / 180;
const WRECK = '#737373';
const SHRAPNEL = '#404040';
const LIGHTNING = ['#4bc1ff', '#fff'];
const ITEMS = { 10: 'homing', 11: 'shield', 12: 'wallItem', 13: 'bigBomb', 14: 'ball', 15: 'healthpack' };
// how far each picture reaches in the game's own shape of it, which its size as an item goes by
const REACH = { homing: 14.32, shield: 51.92, wallItem: 41.18, bigBomb: 19.1, ball: 15.23, healthpack: 14.59, drone: 18.03 };
const BOMB_PLACES = [[10, -15], [6, -19], [4, -21], [1, -16], [5, -13]];
const LOOKS = { normal: 'explosion', flak: 'explosion', blue: 'explosion_blue' };
export const BALL_TRAIL = 15;

const clamp = (value, low, high) => Math.min(high, Math.max(low, value));
const mix = (from, to, part) => from + (to - from) * part;
const cos = angle => Math.cos(angle * RADIANS);
const sin = angle => Math.sin(angle * RADIANS);
const wave = (tick, half) => 0.5 - 0.5 * Math.cos((Math.PI * tick) / half);
const chargeSize = charge => 0.12 + 0.55 * charge;

export class Paint {
	constructor(view) {
		this.view = view;
		this.context = view.context;
	}

	get common() {
		return this.view.art.common;
	}

	// a picture around a place next to the middle; y goes up as in the game
	picture(sheet, name, { x = 0, y = 0, turn = 0, wide = 1, high = wide, alpha = 1, glow = false, tint } = {}) {
		if (alpha <= 0) return;
		const { context } = this;
		context.save();
		if (glow) context.globalCompositeOperation = 'lighter';
		context.globalAlpha *= Math.min(1, alpha);
		context.translate(x, -y);
		if (turn) context.rotate(-turn * RADIANS);
		if (wide !== 1 || high !== 1) context.scale(wide, high);
		sheet.draw(context, name, tint);
		context.restore();
	}

	// ------ planes

	plane(plane, tint) {
		const { context } = this;
		const sheet = this.view.art.team(plane.team);
		if (plane.type === 1 && plane.red !== PERK.bomberBombs) {
			this.picture(this.common, 'gun', { x: -17, y: -7 * cos(plane.spin), turn: 180, tint });
		}
		const name = sheet.rolled(PLANES[plane.type], plane.spin);
		sheet.draw(context, name, tint);
		if (plane.skin && this.view.show.skins) this.view.art.skin(plane.skin)?.draw(context, name, tint);
	}

	// a plane flying level on another canvas
	portrait(context, plane) {
		const own = this.context;
		this.context = context;
		this.plane({ ...plane, spin: 0 });
		this.context = own;
	}

	carried(plane) {
		if (plane.powerup !== 13 && plane.powerup !== 78) return;
		const [x, y] = BOMB_PLACES[plane.type];
		const sheet = this.view.art.team(plane.team);
		const place = { x, y: y * cos(plane.spin) };
		if (plane.powerup === 78) this.picture(sheet, 'drone/0', place);
		else this.picture(sheet, sheet.frame('bigBomb', Math.round(plane.spin / 15)), place);
	}

	flame(at, size, blue = false) {
		const name = 'afterburner/afterburner' + (blue ? '_blue' : '1');
		const [, , width] = this.common.places[name];
		this.picture(this.common, name, { x: -at - (width / 2 - 7) * size, turn: 180, wide: size });
	}

	// how the energy of a Miranda gathers in front of it
	charging(plane, laser) {
		const { context, common } = this;
		const { tick } = this.view;
		const charge = laser ? 1 : (plane.planeCharge ?? 0) / 1000;
		if (charge <= 0) return;
		const step = Math.round(charge * 16) / 16;
		const colour = `rgb(${Math.round(128 * (1 - step))} ${charge >= 1 ? 255 : 0} ${Math.round(255 * step)})`;
		const front = { x: 41, y: -4 * cos(plane.spin) };
		context.strokeStyle = colour;
		context.lineWidth = 1;
		context.beginPath();
		for (const side of [-24, 24]) this.lightning([16, -12 * cos(plane.spin) - side * sin(-plane.spin)], [front.x, front.y], 6, 1, tick * 3 + side);
		context.stroke();
		if (!laser) this.picture(common, 'chargeBall', { ...front, turn: random(Math.floor(tick) + plane.id, 0, 360), wide: mix(0.8, 1.2, wave(tick, 7.5)) * chargeSize(charge), tint: charge < 1 ? colour : undefined });
	}

	teleporting(plane, held) {
		this.picture(this.common, 'miranda/teleport_shell', { wide: 1, high: upright(plane) ? 1 : -1, alpha: held / 6 });
	}

	emp(plane) {
		const { context } = this;
		const radius = radiusOf(plane) / plane.scale;
		context.lineWidth = 1.5;
		for (let i = 0; i < 2; i++) {
			const angle = random(Math.floor(this.view.tick) * 7 + i + plane.id, 0, 360);
			const from = [0.9 * radius * cos(angle), 0.4 * radius * sin(angle)];
			LIGHTNING.forEach((colour, layer) => {
				context.strokeStyle = colour;
				context.globalAlpha = layer ? 0.6 : 1;
				context.beginPath();
				this.lightning(from, from.map(way => -way), radius / 2, 3, Math.floor(this.view.tick) * 13 + i + plane.id);
				context.stroke();
			});
		}
		context.globalAlpha = 1;
	}

	// the zigzag the game draws for electricity, as part of a path that has begun
	lightning(from, to, aside, detail, seed) {
		let points = [from, to];
		for (; aside >= detail; aside /= 2) {
			points = points.flatMap(([x, y], i) => {
				if (!i) return [[x, y]];
				const [lastX, lastY] = points[i - 1], own = seed + points.length * 101 + i * 2;
				return [[(x + lastX) / 2 + random(own, -aside, aside), (y + lastY) / 2 + random(own + 1, -aside, aside)], [x, y]];
			});
		}
		points.forEach(([x, y], i) => (i ? this.context.lineTo(x, -y) : this.context.moveTo(x, -y)));
	}

	protected(plane, age) {
		this.picture(this.common, `invuln/${Math.floor(age / 2) % 8}`, { wide: radiusOf(plane) / plane.scale / 25, alpha: (75 - age) / 25 });
	}

	spawn(plane, age) {
		const [, , width] = this.common.places['spawn/shockwave'];
		const wait = 45;
		const far = age < wait ? (1 - age / wait) ** 3 : 0;
		const radius = mix(radiusOf(plane) * 2, 380, far);
		this.picture(this.common, 'spawn/shockwave', { wide: (3 * radius) / width / plane.scale, turn: plane.id * 50 + age, alpha: age > wait ? 1 - ((age - wait) / 30) ** 2 : 1 });
	}

	// ------ shots

	shot(shot) {
		const { context, common } = this;
		const { tick, art } = this.view;
		const sheet = art.team(shot.team);
		const age = tick + shot.id * 7;
		switch (shot.type) {
			case 20:
			case 21:
				return sheet.draw(context, sheet.frame('missile', age));
			case 22:
			case 24: {
				const life = shot.type === 24 ? 18 : 22.5;
				const old = clamp(1 - (shot.left ?? 0) / life, 0, 1);
				common.draw(context, shot.type === 24 ? 'acid_grenade' : 'emp_grenade');
				return this.picture(common, shot.type === 24 ? 'loopy/plasma_green' : 'loopy/plasma', { wide: mix(-0.2, 0.2, wave(old * life, life / 5)) + 0.2 + old, turn: 15 * tick, glow: true });
			}
			case 30:
				return this.picture(sheet, 'mine/0', { wide: 0.55 * 0.8666 });
			case 33:
				return sheet.draw(context, sheet.frame('bomb', age / 3));
			case 31:
			case 42:
				return this.bullet('bullet_cannon', 'biplane/trail_cannon');
			case 32:
			case 40:
			case 41:
				return this.bullet('bullet', 'biplane/trail');
			case 77:
				return common.draw(context, 'turretBullet');
			case 50:
			case 51: {
				const old = this.view.effects.age(shot, this.view.scene.index, 24) + this.view.scene.part;
				if (old < 12) return sheet.draw(context, sheet.frame('rocketOpen', old < 4 ? 0 : old < 6 ? 1 : Math.min(7, old - 4)));
				return sheet.draw(context, sheet.frame('rocket', old < 24 ? (old - 12) / 2 : age));
			}
			case 52:
			case 53:
				return this.mine(shot, sheet);
			case 60:
				return this.laser(shot);
			case 61:
			case 62: {
				const size = 0.18 + 1.15 * chargeSize((shot.charge ?? 300) / 1000);
				return this.picture(common, 'charge_shot', { wide: size, glow: true });
			}
			case 70:
				return sheet.draw(context, sheet.frame('homing', age));
			case 71:
				return this.wall(shot, sheet);
			case 73:
				return sheet.draw(context, sheet.frame('bigBomb', age / 3));
			case 78:
				return sheet.draw(context, 'drone/0');
		}
	}

	bullet(name, trail) {
		const [, , width] = this.common.places[trail];
		this.picture(this.common, trail, { x: 8 - width, wide: 2, high: 1, alpha: 0.3 });
		this.common.draw(this.context, name);
	}

	shotFlame(shot) {
		const { effects, scene } = this.view;
		if (shot.type === 70 && effects.age(shot, scene.index, MISSILE_WAKES) >= MISSILE_WAKES) this.flame(16, 0.48);
		if (shot.type !== 50 && shot.type !== 51) return;
		const old = effects.age(shot, scene.index, 11);
		this.flame(19, (0.2 + (0.8 * old) / 11) * (shot.type === 51 ? 0.61 : 0.54), shot.type === 51);
	}

	// a drone with the mine under it: on a chain that swings behind, or fixed to it for the remote mine
	mine(shot, sheet) {
		const { context, common } = this;
		const { tick, effects, scene } = this.view;
		const remote = shot.type === 52;
		this.picture(sheet, 'drone/0', { turn: -90, wide: 0.85 });
		context.save();
		context.translate(-7, 0);
		const speed = effects.speed(shot, scene.index);
		if (remote) {
			context.rotate(90 * RADIANS);
			context.translate(0, 3);
		} else {
			const swing = clamp(-speed.x * 5, -60, 60) + 5 * Math.sin(tick / 9 + shot.id);
			context.rotate((shot.angle - swing) * RADIANS);
			for (let i = 0; i < 4; i++) this.picture(common, 'explodet/link', { y: -2.5 - i * 5, turn: 90, wide: 5 / 11, high: 1 });
			context.translate(0, 20);
		}
		context.scale(0.55, 0.55);
		context.translate(0, 10);
		this.picture(sheet, 'mine/0', { wide: remote ? 1.2 : 1 });
		context.restore();
		const pulse = ((tick + shot.id * 17) % 51) / 51 / 0.18;
		if (!remote && pulse < 1 && Math.hypot(speed.x, speed.y) < 1) this.picture(common, 'explodet/mine_tracking_pulse', { wide: 0.18 + pulse * 1.3, alpha: 1 - pulse });
	}

	cloud(cloud) {
		const { match, side = match.teams[0] } = this.view;
		const life = 78;
		const old = clamp(1 - (cloud.left ?? 40) / life, 0, 1);
		const alpha = 0.775 * (old > 0.6 ? 1 - (old - 0.6) / 0.4 : 1);
		// pale: harmless for the player that is chased. Without one the left team's is pale, as for a spectator in the game
		const colour = cloud.team === side ? '#99ff99' : '#00e600';
		for (let i = 0; i < 4; i++) {
			const name = `effects/smoke_white${(i % 2) + 1}`;
			const [, , width] = this.common.places[name];
			const turning = random(cloud.id * 4 + i, 0.8, 1.5) * (random(cloud.id * 9 + i, 0, 1) < 0.5 ? -1 : 1);
			const angle = i * 90 + cloud.id * 40;
			this.picture(this.common, name, { x: 34 * cos(angle), y: 34 * sin(angle), turn: random(cloud.id + i, 0, 360) + turning * old * life, wide: (136 * (0.6 + 0.6 * old)) / width, alpha, tint: colour });
		}
	}

	// a picture that repeats along a beam and moves
	beam(name, from, length, move) {
		const { context, common } = this;
		const [, , width, height] = common.places[name];
		context.save();
		context.beginPath();
		context.rect(from, -height, Math.max(0, length), height * 2);
		context.clip();
		for (let at = from - (((move % width) + width) % width); at < from + length; at += width) common.copy(context, name, at, -height / 2, width + 0.5, height);
		context.restore();
	}

	// pieces of lightning along a beam, each stretched by chance
	electricity(name, from, length, seed) {
		const { context, common, view } = this;
		const frame = Math.floor(view.tick / 2) % 3;
		const piece = `${name}/electric_${frame}`;
		const [, , width, height] = common.places[piece];
		for (let at = 0, i = 0; at < length; i++) {
			const long = Math.min(length - at, width * random(seed + Math.floor(view.tick) * 11 + i, 0.4, 1.6));
			common.copy(context, piece, from + at, -height / 2, long, height);
			at += Math.max(1, long - 1);
		}
	}

	laser(laser) {
		const { length } = this.view.effects.laser(laser, this.view.scene.index);
		const free = length >= LASER_LENGTH;
		const seen = free ? length : length + 3;
		this.beam('miranda/beam_texture', LASER_START, seen, -7.04 * this.view.tick);
		this.electricity('miranda', LASER_START, seen, laser.id);
		if (free) this.picture(this.common, 'chargeBall', { x: LASER_START + seen, turn: random(Math.floor(this.view.tick), 0, 360), wide: chargeSize(0.3) });
	}

	wall(wall, sheet) {
		const { context } = this;
		const left = wall.left ?? 100;
		const length = WALL_LENGTH * clamp((150 - left) / 5.4, 0, 1);
		context.save();
		context.rotate(-90 * RADIANS);
		context.globalAlpha = clamp(left / 15, 0, 1);
		this.beam('wall/beam_texture', -length / 2, length, -7.04 * this.view.tick);
		this.electricity('wall', 7 - length / 2, length - 14, wall.id);
		context.globalAlpha = 1;
		this.picture(sheet, 'wall', { x: -length / 2 });
		this.picture(sheet, 'wall', { x: length / 2 });
		context.restore();
	}

	shield(shield) {
		const left = shield.left ?? 30;
		this.picture(this.common, 'shield/shield_' + ((Math.floor(this.view.tick / 3) % 2) * 2 + 1), { x: 7, alpha: Math.min(1, left / 7.5, (75 - left + 1) / 7.5) });
	}

	// ------ items

	item(item) {
		const { context, common } = this;
		const { art, tick } = this.view;
		if (item.type === 16) return;
		if (item.type === 14) {
			this.picture(art.team(item.team), 'mine/0', { wide: 12 / REACH.ball, turn: tick * 4 });
			return;
		}
		if (item.type === 78) {
			this.picture(art.team(item.team), 'drone/0', { turn: item.angle });
			return;
		}
		const alpha = clamp((item.left ?? 100) / 60, 0.15, 1);
		if (item.type === 15) {
			this.picture(common, common.frame('healthpack', tick / 2), { wide: 12 / REACH.healthpack, alpha });
			this.picture(common, 'health/glow', { wide: 0.85, glow: true, tint: '#ff0000', alpha: 0.3 + 0.7 * wave(tick, 15) });
			return;
		}
		context.globalAlpha = alpha;
		common.draw(context, 'powerup/container_under');
		context.save();
		context.rotate(-item.angle * RADIANS);
		this.icon(item.type, item.team, 12);
		context.restore();
		common.draw(context, 'powerup/container_over');
		if (item.team > 2) common.draw(context, 'powerup/container_outline', teamOf(item.team).field);
		context.globalAlpha = 1;
	}

	icon(type, team, radius) {
		const { common } = this;
		const sheet = this.view.art.team(team);
		const kind = ITEMS[type];
		if (kind === 'wallItem') this.picture(common, 'powerup/wall2', { wide: radius / REACH.wallItem });
		else if (kind === 'shield') this.picture(common, 'shield/shield_1', { x: (7 * radius) / REACH.shield, wide: radius / REACH.shield });
		else if (kind === 'ball') this.picture(sheet, 'mine/0', { wide: radius / REACH.ball });
		else if (kind === 'homing') this.picture(sheet, sheet.frame('homing', 0), { turn: 90, wide: radius / REACH.homing });
		else if (kind === 'bigBomb') this.picture(sheet, 'bigBomb/0', { wide: radius / REACH.bigBomb });
		else if (type === 78) this.picture(sheet, 'drone/0', { wide: radius / REACH.drone });
	}

	// ------ effects

	effect(effect, age) {
		const { view, context } = this;
		if (effect.kind === 'explosion') return view.at({ ...effect, scale: effect.radius / 70 }, () => this.explosion(effect, age / effect.life));
		if (effect.kind === 'emp') return view.at({ ...effect, scale: 100 / 45.5 }, () => this.empBurst(effect, age));
		if (effect.kind === 'spark') return this.spark(effect, age);
		if (effect.kind === 'warp') return this.warp(effect, age / effect.life);
		if (effect.kind === 'wreck') return this.wreck(effect, age);
		if (effect.kind === 'streak') return this.streak(effect, age);
		if (effect.kind === 'thrown') {
			const alpha = Math.min(1, (2 * (effect.life - age)) / effect.life);
			return view.at({ ...along(effect.path, age), angle: effect.angle + effect.turn * age }, () => {
				if (effect.name) return this.picture(effect.team === undefined ? this.common : view.art.team(effect.team), effect.name, { alpha });
				context.globalAlpha = alpha;
				context.fillStyle = SHRAPNEL;
				context.beginPath();
				for (const [x, y] of effect.chip) context.lineTo(x, y);
				context.fill();
			});
		}
		const plane = view.scene.objects.find(object => object.id === effect.id);
		if (!plane) return;
		view.at(plane, () => {
			const up = upright(plane) ? 1 : -1;
			if (effect.kind === 'muzzle') {
				const size = 0.2 + 0.8 * (1 - age / effect.life);
				const from = effect.tail ? { x: -16 + 10 * cos(effect.turn), y: -7 * up + 10 * sin(effect.turn) } : { x: 16, y: -7 * cos(plane.spin) };
				const [, , width] = this.common.places['effects/muzzle1'];
				const ahead = (width / 2 - 7) * size;
				this.picture(this.common, 'effects/muzzle1', { x: from.x + ahead * cos(effect.turn), y: from.y + ahead * sin(effect.turn), turn: effect.turn, wide: size });
			} else if (effect.kind === 'heal') {
				const place = effect.drone ? { x: -11, y: -4 * up } : { x: 0, y: (radiusOf(plane) / plane.scale) * up };
				if (effect.drone) this.picture(this.common, 'powerup/glow', { ...place, glow: true, tint: '#ff0000', alpha: 1 - age / effect.life });
				this.picture(this.common, this.common.frame('healthpack', age / 2), { ...place, turn: -plane.angle, wide: (effect.drone ? 7 : 12) / REACH.healthpack, alpha: (effect.life - age) / 7.5 });
			}
		});
	}

	explosion({ flash, look }, part) {
		const folder = LOOKS[look];
		const grow = 0.15;
		this.picture(this.common, folder + '/smoke', { wide: part < grow ? (part / grow) ** 2 : 0.6 + (0.3 * (part - grow)) / (1 - grow), alpha: 1 - part });
		if (part < 0.6) this.picture(this.common, folder + '/blast', { wide: flash * (part < grow ? (part / grow) ** 2 : 1 - ((part - grow) / 0.45) ** 2) });
		const blue = look === 'blue';
		const until = blue ? 0.64 : 0.45;
		if (part >= until) return;
		const ring = blue ? 1 - part / until : part / until;
		this.picture(this.common, folder + '/shockwave_ring', { wide: (blue ? 2.2 : 2) * ring * ring, alpha: ring > 0.6 ? ((1 - ring) / 0.4) ** 2 : 1 });
	}

	empBurst(effect, age) {
		const part = age / effect.life;
		this.picture(this.common, 'loopy/emp_explosion', { wide: Math.min(1, age / 5), turn: random(effect.seed + Math.floor(age), 0, 360), alpha: 0.2 + 0.8 * (1 - part) ** 2 });
		this.picture(this.common, 'loopy/emp_shockwave', { wide: part * part, glow: true, alpha: part < 0.6 ? 1 : (1 - part) / 0.4 });
	}

	spark(effect, age) {
		const place = { x: effect.x + effect.vx * age, y: effect.y + effect.vy * age + (effect.fall * age * (age - 1)) / 2, angle: effect.angle };
		const left = 1 - age / effect.life;
		this.view.at(place, () => {
			if (effect.colour) this.picture(this.common, `spark/spark${(Math.floor(age) % 3) + 1}`, { wide: 1.9, glow: true, tint: effect.colour, alpha: left });
			else this.picture(this.common, 'miranda/dust', { wide: 1.9, alpha: left * 2 });
		});
	}

	streak(effect, age) {
		const place = along(effect.path, Math.min(age, effect.path.length - 1));
		if (age >= effect.path.length - 1) place.angle = along(effect.path, Math.max(0, effect.path.length - 2)).angle;
		const part = age / effect.life;
		const size = part < 0.5 ? 1 : Math.max(0.001, 2 * (1 - part));
		const [, , width] = this.common.places[effect.name];
		const wide = 0.6 * effect.scale * size;
		if (age >= 1) this.view.at(place, () => this.picture(this.common, effect.name, { x: (-width / 2) * wide, wide, high: 0.24 * effect.scale, alpha: size, tint: 'fade' }));
	}

	// the row of planes and the lightning behind a Miranda that has teleported
	warp(effect, part) {
		const { view, context } = this;
		const plane = view.scene.objects.find(object => object.id === effect.id);
		if (!plane) return;
		const length = Math.hypot(plane.x - effect.x, plane.y - effect.y);
		const angle = Math.atan2(plane.y - effect.y, plane.x - effect.x) / RADIANS;
		if (length > 700) return;
		const sheet = view.art.team(plane.team);
		const name = sheet.rolled(PLANES[MIRANDA], plane.spin);
		const width = sheet.places[name][2];
		view.at({ x: effect.x, y: effect.y, angle, scale: 1 }, () => {
			const count = Math.max(2, Math.ceil((2.5 * length) / width));
			for (let i = 0; i < count; i++) {
				this.picture(sheet, name, { x: width / 2 + ((length - width / 2) * i) / (count - 1), turn: effect.turned ? plane.angle - angle : 0, alpha: 0.3 + (0.7 * i) / (count - 1) - part });
			}
			const radius = radiusOf(plane);
			context.strokeStyle = '#0ff';
			context.globalAlpha = 1 - part;
			context.lineWidth = 1.5;
			context.beginPath();
			const seed = Math.floor(view.tick) * 5 + effect.seed;
			this.lightning([0, 0], [length + radius, 0], 25, 10, seed);
			this.lightning([0, 0], [length + radius / 2, radius / 4], 25, 10, seed + 1);
			this.lightning([0, 0], [length + radius / 2, -radius / 4], 25, 10, seed + 2);
			context.stroke();
		});
	}

	wreck(effect, age) {
		const { view } = this;
		const { plane, path, falls } = effect;
		for (let at = Math.max(0, Math.ceil(age) - LONGEST_SMOKE); at < Math.min(falls, age); at++) this.puff(wreckSmoke(effect, at), age - at, SLOW_FADE * (age - at + 1));
		if (age < falls) {
			const wreck = { ...plane, ...along(path, age), angle: plane.angle + effect.turn * age, spin: plane.spin + effect.spin * age };
			view.at(wreck, () => this.plane(wreck, WRECK));
		} else if (effect.landed && age - falls < 18) {
			view.at({ ...along(path, path.length - 1), angle: effect.orientation, scale: 1 }, () => this.explosion({ flash: 0.7, look: 'normal' }, (age - falls) / 18));
		}
	}

	puff(puff, age, faded) {
		if (age < 0 || age >= puff.life) return;
		const { view, common } = this;
		// the smoke of a plane has already moved once, at full speed, when it is first seen
		const far = puff.hurt ? 1 + slid(puff.drag, age) : slid(puff.drag, age);
		const place = view.toScreen(puff.x + puff.vx * far, puff.y + puff.vy * far + 0.05 * age);
		const black = puff.hurt ? view.blackSmoke : puff.dark;
		const name = `effects/smoke${black ? '' : '_white'}${puff.picture + 1}`;
		const alpha = puff.hurt ? puff.alpha - faded : puff.alpha * (1 - age / puff.life);
		const scale = (puff.hurt ? 4.45 + 0.45 * age : mix(puff.from, puff.to, age / puff.life)) / 10;
		const [, , width, height] = common.places[name];
		const { context, camera } = view;
		const wide = width * scale * camera.zoom;
		const high = height * scale * camera.zoom;
		if (alpha <= 0 || place.x < -wide || place.y < -high || place.x > view.width + wide || place.y > view.height + high) return;
		context.globalAlpha = Math.min(1, alpha);
		const tint = puff.tint ?? (puff.hurt && !black ? '#8c8c8c' : null);
		if (tint) context.drawImage(common.tint(name, tint), place.x - wide / 2, place.y - high / 2, wide, high);
		else common.copy(context, name, place.x - wide / 2, place.y - high / 2, wide, high);
		context.globalAlpha = 1;
	}

	// the white tail of the ball
	ballTrail(places) {
		const { context, view } = this;
		context.fillStyle = '#fff';
		for (let i = 1; i < places.length; i++) {
			const [now, before] = [places[i - 1], places[i]];
			const alpha = 0.8 * (1 - before.age / BALL_TRAIL);
			const fromAlpha = 0.8 * (1 - now.age / BALL_TRAIL);
			if (alpha <= 0) break;
			const from = view.toScreen(now.x, now.y);
			const to = view.toScreen(before.x, before.y);
			const long = Math.hypot(to.x - from.x, to.y - from.y);
			if (long < 0.01) continue;
			const side = { x: -(to.y - from.y) / long, y: (to.x - from.x) / long };
			const thick = 6 * (0.66 + fromAlpha * 0.34) * view.camera.zoom;
			const thin = 6 * (0.66 + alpha * 0.34) * view.camera.zoom;
			context.globalAlpha = ((alpha + fromAlpha) / 2) ** 2;
			context.beginPath();
			context.moveTo(from.x + side.x * thick, from.y + side.y * thick);
			context.lineTo(to.x + side.x * thin, to.y + side.y * thin);
			context.lineTo(to.x - side.x * thin, to.y - side.y * thin);
			context.lineTo(from.x - side.x * thick, from.y - side.y * thick);
			context.fill();
		}
		context.globalAlpha = 1;
	}

	// the game's arrow with a circle at whatever everybody should find: the ball and the bombs
	arrow(x, y, angle, size, object, type, inSight) {
		const { context, common } = this;
		context.save();
		context.translate(x, y);
		context.scale(size, size);
		context.save();
		context.rotate(-angle * RADIANS);
		context.fillStyle = '#fff';
		context.beginPath();
		context.arc(38, 0, 17, 0, 7);
		context.fill();
		this.picture(common, inSight ? 'powerup/border_plus_faded_arrow' : 'powerup/border_plus_arrow', { x: 30.5, tint: isPlane(object) ? teamOf(object.team).field : '#000' });
		context.restore();
		context.translate(38 * cos(angle), -38 * sin(angle));
		this.icon(type, object.team, 12);
		context.restore();
	}
}
export const isCarrier = object => isPlane(object) && (object.powerup === 14 || object.powerup === 13 || object.powerup === 78);
