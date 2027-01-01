// Plays the game's sounds for what happens between two moments of the match.
import { BALL, isPlane, PLANES } from './match.js';

const FIRE = {
	20: 'planes/loopy/tracking_fire', 21: 'planes/loopy/tracking_fire', 22: 'planes/loopy/emp_fire', 24: 'planes/loopy/emp_fire', 30: 'planes/bomber/grenade_fire', 31: 'planes/bomber/flak_tailgun_fire',
	32: 'planes/bomber/tailgun_fire', 33: 'planes/bomber/bomb_fire', 40: 'planes/biplane/basic_gun_fire', 41: 'planes/biplane/machine_gun_fire', 42: 'planes/biplane/heavy_cannon_fire', 50: 'planes/explodet/rocket_fire',
	51: 'planes/explodet/rocket_fire', 52: 'planes/explodet/mine_fire', 53: 'planes/explodet/mine_fire', 60: 'planes/miranda/laser_fire', 61: 'planes/miranda/laser_fire', 62: 'planes/miranda/laser_fire',
	70: 'powerup/homing_missile_fire', 71: 'powerup/wall_fire', 72: 'powerup/shield_fire', 73: 'powerup/big_bomb_falling', 77: 'map/turret/turret_fire', 78: 'powerup/ball_fire',
};
const END = {
	22: 'planes/loopy/emp_burst', 24: 'planes/loopy/acid', 30: 'planes/bomber/bomb_explode', 31: 'planes/bomber/bomb_explode', 33: 'planes/bomber/bomb_explode', 50: 'planes/explodet/rocket_explode',
	51: 'planes/explodet/rocket_explode', 52: 'planes/explodet/mine_explode', 53: 'planes/explodet/mine_explode', 70: 'powerup/homing_missile_explosion', 73: 'powerup/big_bomb_explode',
	75: 'map/base/base_explode', 76: 'map/turret/turret_explode', 77: 'map/turret/turret_shot_explode', 78: 'map/base/base_explode',
};
const ENGINES = { loopy: 'planes/loopy/engine_loop', bomber: 'planes/bomber/engine_loop', explodet: 'planes/explodet/engine_loop', biplane: 'planes/biplane/engine_loop', miranda: 'planes/miranda/engine_loop' };
const DEATH = 'planes/plane_explode';
const GOAL = 'map/mode/goal_scored';
const PICKUP = 'powerup/pickup';
const BALL_PICKUP = 'powerup/ball_pickup';
const BALL_FIRE = 'powerup/ball_fire';
const BOUNCE = 'powerup/ball_bounce';
const HEAL = 'powerup/heal';
const EMP = 'planes/loopy/emp_disable';
const WARP = 'planes/miranda/teleport_activated';
const AFTERBURNER = 'planes/afterburner';
const AWARD = 'experience_system/challenge_xp/award_winner_shown';
const EXPLOSIONS = new Set([DEATH, ...Object.values(END)]);
// a repair drone gives less at a time, and makes no sound
const HEALTH_PACK = 30;
const FALLOFF = 400;
const AT_ONCE = 4;
const MOST_MOMENTS = 6;
const part = (value, from, to) => Math.min(1, Math.max(0, (value - from) / (to - from)));

export class Sound {
	constructor(view) {
		this.view = view;
		this.volume = 0;
		this.buffers = new Map();
		this.playing = new Map();
		this.loops = new Map();
		this.heard = -1;
	}

	// the browser only lets a page make noise after a click
	setVolume(volume) {
		this.volume = volume;
		if (volume && !this.context) {
			this.context = new AudioContext();
			this.output = this.context.createGain();
			this.output.connect(this.context.destination);
			const names = [...Object.values(FIRE), ...Object.values(ENGINES), ...EXPLOSIONS, GOAL, PICKUP, BALL_PICKUP, BALL_FIRE, BOUNCE, HEAL, EMP, WARP, AFTERBURNER, AWARD];
			for (const name of new Set(names)) this.load(name);
		}
		if (this.context) this.output.gain.value = volume;
		if (volume) this.context.resume();
		else this.quiet();
	}

	async load(name) {
		const response = await fetch(`sounds/${name.replaceAll('/', '-')}.mp3`);
		if (response.ok) this.buffers.set(name, await this.context.decodeAudioData(await response.arrayBuffer()));
	}

	quiet() {
		for (const name of [...this.loops.keys()]) this.stopLoop(name);
		this.heard = -1;
	}

	// call for every frame; after a jump in time nothing of what was skipped is heard. The ears are a place and a zoom
	update(match, index, followed, running, ears) {
		this.ears = ears;
		if (!this.volume) return;
		if (!running) {
			this.quiet();
			return;
		}
		if (this.heard >= 0 && index > this.heard && index - this.heard <= MOST_MOMENTS) {
			for (const event of soundsBetween(match, this.heard, index, followed)) this.play(event);
		}
		this.heard = index;
		const plane = [...match.objects(index).values()].find(object => isPlane(object) && object.owner === followed);
		const engine = plane && !plane.stalled ? ENGINES[PLANES[plane.type]] : null;
		for (const name of [...this.loops.keys()]) if (name !== engine && !(name === AFTERBURNER && plane?.afterburner)) this.stopLoop(name);
		if (engine) this.loop(engine, 0.3, 0.8 + (0.4 * plane.throttle) / 1000);
		if (plane?.afterburner) this.loop(AFTERBURNER, 0.35, 1);
	}

	// as loud as in the game: full in its window, then fading out over 400 units; explosions also fade towards the edge
	gainAt({ name, x, y, gain }) {
		if (x === undefined) return gain;
		const { ears } = this, { width, height } = this.view;
		const beside = Math.max(0, Math.abs(x - ears.x) - width / ears.zoom / 2);
		const above = Math.max(0, Math.abs(y - ears.y) - height / ears.zoom / 2);
		const far = Math.hypot(x - ears.x, y - ears.y);
		const distance = EXPLOSIONS.has(name) ? 1 - 0.5 * part(far, 100, 700) : 0.9 - 0.17 * part(far, 80, 700);
		return gain * distance * (1 - part(Math.hypot(beside, above), 0, FALLOFF));
	}

	// a sound of the page itself, not of a place on the map
	once(name) {
		if (this.volume) this.play({ name, gain: 1 });
	}

	play(event) {
		const buffer = this.buffers.get(event.name);
		const count = this.playing.get(event.name) ?? 0;
		const gain = this.gainAt(event);
		if (!buffer || gain < 0.02 || count >= AT_ONCE) return;
		const source = new AudioBufferSourceNode(this.context, { buffer });
		const loudness = new GainNode(this.context, { gain: gain * 0.6 });
		const side = event.x === undefined ? 0 : (event.x - this.ears.x) / (this.view.width / this.ears.zoom);
		const pan = new StereoPannerNode(this.context, { pan: Math.min(0.7, Math.max(-0.7, side)) });
		source.connect(loudness).connect(pan).connect(this.output);
		source.onended = () => this.playing.set(event.name, this.playing.get(event.name) - 1);
		this.playing.set(event.name, count + 1);
		source.start();
	}

	loop(name, gain, rate) {
		const buffer = this.buffers.get(name);
		if (!buffer) return;
		if (!this.loops.has(name)) {
			const source = new AudioBufferSourceNode(this.context, { buffer, loop: true, loopStart: 0.06, loopEnd: buffer.duration - 0.06 });
			source.connect(new GainNode(this.context, { gain })).connect(this.output);
			source.start(0, 0.06);
			this.loops.set(name, source);
		}
		this.loops.get(name).playbackRate.value = rate;
	}

	stopLoop(name) {
		this.loops.get(name).stop();
		this.loops.delete(name);
	}
}

// what can be heard after one moment, up to and including another; as in the game, only the followed player's own pickups and healing
export function soundsBetween(match, from, to, followed = null) {
	const sounds = [];
	for (let index = from + 1; index <= to; index++) {
		const before = match.objects(index - 1);
		const now = match.objects(index);
		const tick = match.moments[index].tick;
		const add = (name, { x, y } = {}, gain = 1) => sounds.push({ name, x, y, gain });
		for (const object of now.values()) {
			const last = before.get(object.id);
			if (!last) {
				if (FIRE[object.type]) add(FIRE[object.type], object, object.charge === undefined ? 1 : 0.5 + object.charge / 2000);
			} else if (isPlane(object)) {
				const own = object.owner === followed;
				if (own && object.powerup !== undefined && last.powerup === undefined) add(object.powerup === BALL ? BALL_PICKUP : PICKUP, object);
				if (object.powerup === undefined && last.powerup === BALL) add(BALL_FIRE, object);
				if (own && (object.healing ?? 0) - (last.healing ?? 0) > HEALTH_PACK) add(HEAL, object);
				if (object.emp && !last.emp) add(EMP, object);
				if (PLANES[object.type] === 'miranda' && Math.hypot(object.x - last.x, object.y - last.y) > 100) add(WARP, object);
			} else if (object.type === BALL) {
				const older = index > 1 ? match.objects(index - 2).get(object.id) : null;
				const change = older ? Math.hypot(object.x - 2 * last.x + older.x, object.y - 2 * last.y + older.y) : 0;
				if (change > 3) add(BOUNCE, object, 0.4 + 0.6 * part(change, 3, 20));
			}
		}
		for (const object of before.values()) {
			if (now.has(object.id)) continue;
			if (END[object.type]) add(END[object.type], object);
			else if (isPlane(object) && match.killedAt(object.owner, tick)) add(DEATH, object);
		}
		if (match.goals.some(goal => goal.tick > match.moments[index - 1].tick && goal.tick <= tick)) add(GOAL);
	}
	return sounds;
}

