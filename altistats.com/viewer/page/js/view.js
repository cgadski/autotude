// Draws a moment of the match on a canvas.
import { isPlane, MIRANDA } from './match.js';
import { isSharp, perkPictures, setDetail } from './art.js';
import { newPicture } from './layers.js';
import { along, beam, Effects, radiusOf } from './effects.js';
import { BALL_TRAIL, isCarrier, Paint } from './paint.js';

const RADIANS = Math.PI / 180;
const BORDER = 90;
const SPAWNING = 75;

export const ZOOM_MIN = 0.12;
export const ZOOM_MAX = 4;
const clamp = (value, low, high) => Math.min(high, Math.max(low, value));

// the height that the bars take above a plane
const BARS = 25;
const isDark = colour => colour.length === 7 && parseInt(colour.slice(1, 3), 16) + parseInt(colour.slice(3, 5), 16) + parseInt(colour.slice(5), 16) < 384;

export class View {
	constructor(canvas) {
		this.canvas = canvas;
		this.context = canvas.getContext('2d', { alpha: false });
		this.camera = { x: 0, y: 0, zoom: 1 };
		this.show = { keys: false, trail: true, skins: true };
		this.bare = false;
		this.covered = 0;
		// a colour for behind the walls instead of the map's pictures: '#rrggbb', 'own' for the map's own, or null
		this.flat = null;
		this.paint = new Paint(this);
		new ResizeObserver(() => this.resize()).observe(canvas);
		this.resize();
	}

	resize() {
		const ratio = Math.min(2, window.devicePixelRatio || 1);
		this.width = this.canvas.clientWidth;
		this.height = this.canvas.clientHeight;
		this.canvas.width = Math.max(1, Math.round(this.width * ratio));
		this.canvas.height = Math.max(1, Math.round(this.height * ratio));
		this.ratio = ratio;
	}

	open(match, art) {
		this.match = match;
		this.art = art;
		this.effects = new Effects(match);
		this.blackSmoke = art.map?.blackSmoke ?? true;
	}

	wholeMap() {
		const { width, height } = this.match.map;
		return { x: width / 2, y: height / 2, zoom: clamp(Math.min(this.width / (width + BORDER), this.height / (height + BORDER)), ZOOM_MIN, ZOOM_MAX) };
	}

	// keeps the map in sight, and in the middle when all of it fits
	keepInside(camera) {
		const { width, height } = this.match.map;
		const inside = (value, size, seen) => (size <= seen ? size / 2 : clamp(value, seen / 2, size - seen / 2));
		camera.x = inside(camera.x, width, this.width / camera.zoom);
		camera.y = inside(camera.y, height, this.height / camera.zoom);
	}

	toMap(x, y) {
		const { camera } = this;
		return { x: camera.x + (x - this.width / 2) / camera.zoom, y: camera.y - (y - this.height / 2) / camera.zoom };
	}

	toScreen(x, y) {
		const { camera } = this;
		return { x: this.width / 2 + (x - camera.x) * camera.zoom, y: this.height / 2 - (y - camera.y) * camera.zoom };
	}

	look(tick) {
		this.tick = tick;
		this.scene = this.match.sceneAt(tick);
	}

	draw(followed) {
		const { context, match, camera, scene, tick } = this;
		context.setTransform(this.ratio, 0, 0, this.ratio, 0, 0);
		setDetail(camera.zoom * this.ratio);
		newPicture();
		context.globalAlpha = 1;
		context.fillStyle = '#0b0e13';
		context.fillRect(0, 0, this.width, this.height);
		context.save();
		const corner = this.toScreen(0, match.map.height);
		context.beginPath();
		context.rect(corner.x, corner.y, match.map.width * camera.zoom, match.map.height * camera.zoom);
		context.clip();
		this.drawViews(true);
		this.drawMatch(followed);
		this.drawViews(false);
		context.restore();
		if (this.bare) return;
		for (const object of scene.objects) this.drawRecorded(object);
		const planes = scene.objects.filter(isPlane);
		for (const { effect, age } of this.wrecks) this.drawName({ ...effect.plane, ...along(effect.path, age) }, true);
		for (const plane of planes) {
			this.drawName(plane);
			this.drawBars(plane, followed);
			if (this.show.keys) this.drawKeys(plane);
		}
		for (const object of scene.objects) if (object.type === 14 || isCarrier(object)) this.drawArrow(object);
	}

	// everything between the background and what hangs in front of the map, in the game's order
	drawMatch(followed) {
		const { scene, tick, paint, effects } = this;
		const { index, part } = scene;
		const kinds = { ground: [], items: [], planes: [], rockets: [], clouds: [], shields: [], shots: [] };
		for (const object of scene.objects) kinds[layerOf(object)].push(object.type === 60 ? beam(object, scene.objects) : object);
		const seen = effects.at(index, tick);
		this.wrecks = seen.effects.filter(({ effect, age }) => effect.kind === 'wreck' && age < effect.falls);
		const layer = name => {
			for (const { effect, age } of seen.effects) if (effect.layer === name) paint.effect(effect, age);
		};
		const { planes } = kinds;
		const lasers = new Set(kinds.shots.filter(shot => shot.type === 60).map(shot => shot.owner));
		if (this.show.trail) this.drawBallTrail(index);
		for (const plane of planes) {
			if (plane.type !== MIRANDA || !plane.afterburner) continue;
			let held = 0;
			while (held < 6 && held < index && this.match.objects(index - held).get(plane.id)?.afterburner) held++;
			this.at(plane, () => paint.teleporting(plane, held - 1 + part));
		}
		for (const plane of planes) if (Math.sin(plane.spin * RADIANS) < 0) this.at(plane, () => paint.carried(plane));
		for (const shot of kinds.rockets) this.at(shot, () => paint.shot(shot));
		layer('planes');
		for (const plane of planes) this.at(plane, () => paint.plane(plane));
		for (const plane of planes) if (plane.type === MIRANDA) this.at(plane, () => paint.charging(plane, lasers.has(plane.owner)));
		layer('muzzle');
		for (const shot of kinds.shots) this.at(shot, () => paint.shot(shot));
		for (const plane of planes) if (Math.sin(plane.spin * RADIANS) >= 0) this.at(plane, () => paint.carried(plane));
		for (const cloud of kinds.clouds) this.at({ ...cloud, angle: 0 }, () => paint.cloud(cloud));
		layer('sparks');
		layer('streaks');
		for (const shot of kinds.rockets) this.at(shot, () => paint.shotFlame(shot));
		layer('blast');
		for (const { puff, age, faded } of seen.smoke) paint.puff(puff, age, faded);
		layer('smoke');
		for (const plane of planes) {
			const flame = plane.type === MIRANDA ? 0 : effects.flame(plane, index, part);
			if (flame > 0) this.at(plane, () => paint.flame(radiusOf(plane) / plane.scale, 0.2 + 0.8 * flame));
		}
		for (const shield of kinds.shields) this.at(shield, () => paint.shield(shield));
		const young = new Map(planes.map(plane => [plane, effects.age(plane, index, SPAWNING) + part]).filter(([, age]) => age < SPAWNING && index > SPAWNING));
		for (const [plane, age] of young) this.at(plane, () => paint.protected(plane, age));
		this.drawLevel(kinds.ground);
		for (const item of kinds.items) this.at(item, () => paint.item(item), true);
		for (const plane of planes) if (plane.emp) this.at(plane, () => paint.emp(plane));
		for (const [plane, age] of young) if (plane.owner === followed) this.at(plane, () => paint.spawn(plane, age));
	}

	// calls draw with the origin at the object and the axes of its picture; flat: the picture doesn't turn along
	at(object, draw, flat = false) {
		const { context, camera } = this;
		const { x, y } = this.toScreen(object.x, object.y);
		const reach = 330 * camera.zoom;
		if (x < -reach || y < -reach || x > this.width + reach || y > this.height + reach) return;
		context.save();
		context.translate(x, y);
		const scale = camera.zoom * (object.scale ?? 1);
		context.scale(scale, scale);
		if (!flat) context.rotate(-object.angle * RADIANS);
		if (object.flipX || object.flipY) context.scale(object.flipX ? -1 : 1, object.flipY ? -1 : 1);
		draw();
		context.restore();
	}

	// the layers behind the match move slower than the map, those in front of it faster, as in the game
	drawViews(behind) {
		const { art, context, camera, match } = this;
		const flat = this.flatColour;
		if (behind && (flat || art.map)) {
			context.fillStyle = flat ?? art.map.background;
			context.fillRect(0, 0, this.width, this.height);
		} else if (behind) this.drawPlainBackground();
		if (flat || !art.map) return;
		for (const layer of art.map.layers) if (layer.side === (behind ? -1 : 1)) this.drawLayer(layer, match.map, camera);
	}

	drawLayer(view, map, camera) {
		const wide = Math.min(map.width, this.width / camera.zoom);
		const high = Math.min(map.height, this.height / camera.zoom);
		const cover = Math.max(1, wide / view.width, high / view.height);
		const place = (at, size, seen, layer) => {
			const start = clamp(at - seen / 2, 0, size - seen);
			const along = size > seen ? start / (size - seen) : 0.5;
			return start - along * (layer * cover - seen);
		};
		const left = place(camera.x, map.width, wide, view.width);
		const bottom = place(camera.y, map.height, high, view.height);
		this.drawPicture(view, left, bottom + view.height * cover, view.width * cover);
	}

	drawPicture(layer, left, top, width) {
		const { context, camera, ratio } = this;
		const from = this.toScreen(left, top);
		if (isSharp()) this.art.map.sharpen();
		context.save();
		context.setTransform(1, 0, 0, 1, 0, 0);
		layer.draw(context, from.x * ratio, from.y * ratio, width * camera.zoom * ratio);
		context.restore();
	}

	get flatColour() {
		return this.flat === 'own' ? this.art.map?.background ?? null : this.flat;
	}

	// a dark name on a dark flat colour would be hard to read
	get nameColour() {
		const own = this.art.map?.nameColor ?? '#ffffff';
		return this.flat && this.flatColour && isDark(this.flatColour) && isDark(own) ? '#ffffff' : own;
	}

	drawPlainBackground() {
		const { context } = this;
		const sky = context.createLinearGradient(0, 0, 0, this.height);
		sky.addColorStop(0, '#31465f');
		sky.addColorStop(1, '#1b2737');
		context.fillStyle = sky;
		context.fillRect(0, 0, this.width, this.height);
	}

	// goals, bases and turrets stand behind the walls, planes too
	drawLevel(ground) {
		const { art, context, match } = this;
		for (const object of ground) this.at(object, () => this.drawGround(object));
		const main = art.map?.layers.find(layer => layer.side === 0);
		if (main) {
			this.drawPicture(main, 0, match.map.height, match.map.width);
			return;
		}
		context.fillStyle = '#5c6b7d';
		context.strokeStyle = '#93a4b8';
		context.lineWidth = 2;
		for (const wall of match.map.walls) {
			context.beginPath();
			for (const [x, y] of wall) {
				const point = this.toScreen(x, y);
				context.lineTo(point.x, point.y);
			}
			context.closePath();
			context.fill();
			context.stroke();
		}
	}

	drawGround(object) {
		const sheet = this.art.team(object.team);
		if (object.type === 74) sheet.draw(this.context, 'goal');
		else if (object.type === 75) {
			sheet.draw(this.context, 'baseBack');
			sheet.draw(this.context, 'baseFront');
		} else if (object.type === 76) {
			this.paint.picture(sheet, 'turretGun', { y: 5, turn: this.aim(object) });
			sheet.draw(this.context, 'turretBase');
		}
	}

	// recordings before version 0.3.3 don't say where a turret points: at the nearest enemy within reach
	aim(turret) {
		if (turret.swivel !== undefined) return !turret.flipX === !turret.flipY ? turret.swivel : -turret.swivel;
		let nearest = 500;
		let aim = 0;
		for (const plane of this.scene.objects) {
			if (!isPlane(plane) || plane.team === turret.team) continue;
			const far = Math.hypot(plane.x - turret.x, plane.y - turret.y);
			if (far >= nearest) continue;
			nearest = far;
			let angle = Math.atan2(plane.y - turret.y, plane.x - turret.x) / RADIANS;
			if (turret.flipX) angle = 180 - angle;
			if (turret.flipY) angle = -angle;
			const turn = (((angle - (turret.flipX || turret.flipY ? -turret.angle : turret.angle) - 90 + 180) % 360) + 360) % 360 - 180;
			aim = clamp(turn, -100, 100);
		}
		return aim;
	}

	// the tail of the loose ball
	drawBallTrail(index) {
		const { match, scene, tick } = this;
		const ball = scene.objects.find(object => object.type === 14);
		if (!ball) return;
		const places = [{ x: ball.x, y: ball.y, age: 0 }];
		for (let at = index; at >= 0 && at > index - BALL_TRAIL; at--) {
			const then = match.objects(at).get(ball.id);
			if (!then || Math.hypot(then.x - places.at(-1).x, then.y - places.at(-1).y) > 150) break;
			places.push({ x: then.x, y: then.y, age: tick - match.moments[at].tick });
		}
		this.paint.ballTrail(places);
	}

	// points at the ball or a bomb, and from the edge of the picture when it is out of sight
	drawArrow(object) {
		const { camera, paint } = this;
		const point = this.toScreen(object.x, object.y);
		const type = object.type === 14 ? 14 : object.powerup;
		const size = clamp(camera.zoom, 0.6, 1.5);
		const inset = 15;
		if (point.x > 0 && point.y > 0 && point.x < this.width && point.y < this.height - this.covered) {
			const away = (isPlane(object) ? radiusOf(object) + 14 : 17) * camera.zoom;
			paint.arrow(point.x, point.y - away - (isPlane(object) ? 14 + BARS * clamp(camera.zoom, 0.65, 1.5) : 0), 90, size, object, type, true);
			return;
		}
		const x = clamp(point.x, inset, this.width - inset);
		const y = clamp(point.y, inset, this.height - this.covered - inset);
		paint.arrow(x, y, Math.atan2(y - this.height / 2, this.width / 2 - x) / RADIANS, size, object, type);
	}

	// the name above the plane, with room for the bars between them
	drawName(plane, wrecked = false) {
		const { context, match } = this;
		const place = this.nextTo(plane);
		if (!place) return;
		const { point, away, size } = place;
		context.save();
		context.translate(point.x, point.y - away - BARS * size);
		context.scale(size, size);
		context.font = '15px Arial, Helvetica, sans-serif';
		context.textAlign = 'center';
		const name = match.person(plane.owner, this.tick)?.name ?? '';
		const colour = this.nameColour;
		context.fillStyle = colour;
		context.strokeStyle = 'rgb(0 0 0 / .55)';
		context.lineWidth = 3;
		context.lineJoin = 'round';
		context.globalAlpha = wrecked ? 0.6 : 1;
		// maps with a light background have dark names, which the game leaves plain
		if (!isDark(colour)) context.strokeText(name, 0, -4);
		context.fillText(name, 0, -4);
		const half = context.measureText(name).width / 2;
		const rows = name && plane.bars ? ((plane.bars - 1) % 3) + 1 : 0;
		for (let i = 0; i < rows; i++) {
			this.paint.picture(this.art.common, `veteran_bars/${plane.bars < 4 ? 'bronze' : plane.bars < 7 ? 'silver' : 'gold'}_bar`, { x: -half - 14, y: 12 - 3 * rows + 6 * i });
		}
		context.restore();
	}

	// where the name and the bars of a plane go, or nothing when it is out of sight
	nextTo(plane) {
		const point = this.toScreen(plane.x, plane.y);
		if (point.x < -80 || point.y < -80 || point.x > this.width + 80 || point.y > this.height + 120) return null;
		return { point, away: radiusOf(plane) * this.camera.zoom, size: clamp(this.camera.zoom, 0.65, 1.5) };
	}

	// the keys the player holds. Files from Altistats never have the fire keys, so those are drawn only while held
	drawKeys(plane) {
		const { context, match } = this;
		const place = this.nextTo(plane);
		if (!place || !match.knowsControls) return;
		context.save();
		context.translate(Math.round(place.point.x), Math.round(place.point.y + place.away));
		context.scale(place.size, place.size);
		for (const [i, x, y, turn] of [[0, 30, 17, 180], [1, 48, 17, 0], [2, 39, 8, -90], [3, 39, 17, 90]]) {
			const held = (plane.controls >> i) & 1;
			context.save();
			context.translate(x, y);
			context.fillStyle = held ? '#ffd201' : 'rgb(0 0 0 / .6)';
			context.fillRect(-4, -4, 8, 8);
			context.rotate(turn * RADIANS);
			context.fillStyle = held ? '#000' : '#aaa';
			context.beginPath();
			context.moveTo(-1.5, -2.5);
			context.lineTo(2, 0);
			context.lineTo(-1.5, 2.5);
			context.fill();
			context.restore();
		}
		for (const [bit, x] of [[16, -30], [32, -39], [64, -48]]) {
			if (!(plane.controls & bit)) continue;
			context.fillStyle = '#ffd201';
			context.fillRect(x - 4, 13, 8, 8);
			context.fillStyle = context.strokeStyle = '#000';
			context.lineWidth = 1.2;
			context.beginPath();
			if (bit === 64) context.rect(x - 2, 15, 4, 4);
			else context.arc(x, 17, 2.2, 0, 2 * Math.PI);
			if (bit === 32) context.stroke();
			else context.fill();
		}
		context.restore();
	}

	// throttle, health and energy above the plane with the item it carries next to them, and below it the perks of the player the camera follows
	drawBars(plane, followed) {
		const { context } = this;
		const place = this.nextTo(plane);
		if (!place) return;
		const { point, away, size } = place;
		context.save();
		context.translate(Math.round(point.x), Math.round(point.y - away));
		context.scale(size, size);
		const health = clamp(plane.health / 1000, 0, 1);
		const bar = (top, ...parts) => {
			context.fillStyle = '#000';
			context.fillRect(-20, top, 40, 6);
			for (const [part, colour] of parts) {
				const long = 38 * clamp(part, 0, 1);
				context.fillStyle = colour;
				context.fillRect(-19, top + 1, long, 4);
				context.fillStyle = 'rgb(255 255 255 / .25)';
				context.fillRect(-19, top + 1, long, 1);
				context.fillStyle = 'rgb(0 0 0 / .3)';
				context.fillRect(-19, top + 4, long, 1);
			}
		};
		bar(-25, [plane.stalled ? 0 : plane.throttle / 1000, '#ff640f']);
		bar(-18, [health + (plane.healing ?? 0) / 1000, '#e0e0e0'], [health, '#0f0']);
		bar(-11, [plane.energy / 1000, '#1a70ff']);
		if (plane.powerup !== undefined && !isCarrier(plane)) {
			context.translate(34, -15);
			this.art.common.draw(context, 'itemCircle');
			this.paint.icon(plane.powerup, plane.team, 9);
		}
		context.restore();
		if (plane.owner !== followed) return;
		context.save();
		context.translate(Math.round(point.x), Math.round(point.y + away));
		context.scale(size, size);
		context.translate(-34, this.show.keys ? 38 : 20);
		context.scale(0.7, 0.7);
		for (const picture of perkPictures(plane)) {
			this.art.common.draw(context, picture);
			context.translate(49, 0);
		}
		context.restore();
	}

	// a ring where the recording has something that is shown somewhere else to smooth over a jump
	drawRecorded(object) {
		if (!object.recorded || Math.hypot(object.recorded.x - object.x, object.recorded.y - object.y) < 8) return;
		const { context, camera } = this;
		const real = this.toScreen(object.recorded.x, object.recorded.y);
		const shown = this.toScreen(object.x, object.y);
		context.save();
		context.strokeStyle = '#ff0';
		context.lineWidth = 1.5;
		context.setLineDash([4, 4]);
		context.beginPath();
		context.moveTo(shown.x, shown.y);
		context.lineTo(real.x, real.y);
		context.stroke();
		context.beginPath();
		context.arc(real.x, real.y, 22 * camera.zoom, 0, 7);
		context.stroke();
		context.restore();
	}


	planeOf(player) {
		return this.scene?.objects.find(object => isPlane(object) && object.owner === player) ?? null;
	}

	// the loose ball, or whoever carries it
	ball() {
		return ballIn(this.scene?.objects ?? []);
	}

	planeNear(x, y) {
		const point = this.toMap(x, y);
		const reach = Math.max(45, 30 / this.camera.zoom);
		const planes = (this.scene?.objects ?? []).filter(isPlane).map(plane => ({ plane, far: Math.hypot(plane.x - point.x, plane.y - point.y) }));
		return planes.filter(({ far }) => far < reach).sort((a, b) => a.far - b.far)[0]?.plane ?? null;
	}
}

function ballIn(objects) {
	for (const object of objects) if (object.type === 14 || (isPlane(object) && object.powerup === 14)) return object;
	return null;
}

function layerOf({ type }) {
	if (type <= 4) return 'planes';
	if (type >= 74 && type <= 76) return 'ground';
	if (type >= 10 && type <= 16) return 'items';
	if (type === 50 || type === 51 || type === 70) return 'rockets';
	return type === 25 ? 'clouds' : type === 72 ? 'shields' : 'shots';
}
