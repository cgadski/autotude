// One replay: what happened when, and where everything is at any moment.
import { putRight, realPlaces } from './paths.js';
import { isGameRecording, objects, ReplayError, scan, tooBig, unpack, visible } from './pb.js';

export const TICKS = 30;
export const SPECTATORS = 2;
const LAST_TEAM = 11;
const MOST_STATS = 500000;
const MOST_SERVERS = 1000;
const LADDER = /^PlaneBall\.com 4v4 Ranked/;
// the clock starts 6 ticks before the first plane is there
const LADDER_TICKS = 6 * 60 * TICKS - 6;
// a recording runs on for about 17 seconds after the goal that ended the match
const AFTERWARDS = 20 * TICKS;
const LONGEST_WAIT = 30 * 60;
const WALL = 71;
const WALL_ITEM = 12;
const WALL_LIFE = 150;
const KEPT_MOMENTS = 240;
const MOST_PEOPLE = 1000;
const LONGEST_NAME = 40;
const SMOOTHED = 8;
const AROUND = 4;

export const PLANES = ['loopy', 'bomber', 'explodet', 'biplane', 'miranda'];
export const BALL = 14;
export const MIRANDA = 4;
export const isPlane = object => object.type <= 4;

const NO_STATS = [0, 0, 0, 0, 0, 0, 0];
const AWARDS = ['damageDealt', 'damageReceived', 'damageToBuildings', 'possession', 'longestLife', 'killStreak', 'multikill', 'experience', 'assists'];
const short = value => (typeof value === 'string' ? visible(value.slice(0, 200)) : '');

const plays = team => team > SPECTATORS && team <= LAST_TEAM;
const turned = (from, to) => ((((to - from) % 360) + 540) % 360) - 180;
const turn = (from, to, part) => from + turned(from, to) * part;

export class Match {
	static async open(data) {
		let bytes;
		try {
			bytes = await unpack(data);
		} catch (error) {
			throw error instanceof ReplayError ? error : new ReplayError('This file is damaged.');
		}
		if (isGameRecording(bytes)) {
			throw new ReplayError('This is a recording for the game itself (.altreplay). Open it in the Replays window of the game.');
		}
		return new Match(bytes);
	}

	constructor(bytes) {
		this.bytes = bytes;
		const { moments, events, length } = scan(bytes);
		this.moments = moments;
		this.length = length;
		this.kept = new Map();
		this.corrected = new Map();
		this.wallTeams = new Map();
		this.smooths = true;
		this.sort(events);
		if (!this.map) throw new ReplayError('This file has no map in it, so it is not a replay.');
		this.places = isSince(this.version, 3, 5) ? realPlaces(bytes, moments, this.map.width) : null;
	}

	get smoothing() {
		return this.smooths;
	}

	set smoothing(on) {
		this.smooths = on;
		this.kept.clear();
		this.corrected.clear();
	}

	sort(events) {
		Object.assign(this, { chat: [], kills: [], goals: [], scores: [], stats: [], awards: [], pings: new Map(), ratings: new Map(), clocks: [], phases: [], servers: [], people: new Map(), deaths: new Map() });
		this.statsLeft = MOST_STATS;
		this.teamChat = null;
		const points = {};
		const settled = new Set(events.filter(event => event.kind === 'score').map(event => `${event.tick} ${event.team}`));
		this.saysScore = settled.size > 0;
		for (const event of events) {
			const { kind, tick } = event;
			if (kind === 'map' && !this.map) {
				Object.assign(this, { map: event.map, mapName: event.name, server: event.server, date: parseDate(event.date), version: event.version, knowsControls: isSince(event.version, 3, 2) });
			} else if (kind === 'player' || kind === 'left') {
				const id = event.id ?? 0;
				if (!this.people.has(id)) {
					if (this.people.size >= MOST_PEOPLE) continue;
					this.people.set(id, []);
				}
				const history = this.people.get(id);
				if (kind === 'left' && history.at(-1)?.gone) continue;
				history.push(kind === 'left' ? { tick, gone: true } : { tick, id, name: (event.name ?? '').slice(0, LONGEST_NAME), team: event.team ?? SPECTATORS, bot: !!event.bot, level: event.level ?? 1, ace: event.ace ?? 0 });
			} else if (kind === 'chat') {
				const person = event.player === undefined ? null : this.person(event.player, tick);
				this.chat.push({ tick, name: (event.name ?? person?.name ?? '').slice(0, LONGEST_NAME), team: event.team ?? person?.team ?? 0, teamOnly: !!event.teamOnly || event.player === this.teamChat, text: event.text ?? '' });
				this.teamChat = null;
			} else if (kind === 'kill') {
				const victim = this.named(event.victim ?? 0, tick);
				if (!this.deaths.has(victim.id)) this.deaths.set(victim.id, []);
				this.deaths.get(victim.id).push({ tick });
				this.kills.push({ tick, killer: event.killer === undefined ? null : this.named(event.killer, tick), victim,
					turretTeam: event.turretTeam, assists: event.assists.map(id => this.named(id, tick)) });
			} else if (kind === 'goal') {
				const players = event.players.map(id => this.named(id, tick));
				const team = event.team ?? this.lastTeam(event.players[0], tick);
				this.goals.push({ tick, players, team });
				// Altistats writes the score only after a goal of two or three points
				if (plays(team) && !settled.has(`${tick} ${team}`)) {
					points[team] = (points[team] ?? 0) + 1;
					this.scores.push({ tick, points: { ...points } });
				}
			} else if (kind === 'score' && plays(event.team)) {
				points[event.team] = event.points ?? 0;
				this.scores.push({ tick, points: { ...points } });
			} else if (kind === 'clock') {
				this.clocks.push({ tick, seconds: event.seconds });
			} else if (kind === 'phase') {
				this.phases.push({ tick, phase: event.phase });
			} else if (kind === 'meta') {
				this.readMeta(event);
			}
		}
		this.teams = [...new Set([...Object.keys(points).map(Number), ...[...this.people.values()].flat().map(person => person.team)])]
			.filter(plays).sort((a, b) => a - b);
		this.noPoints = this.goals.length ? Object.fromEntries(this.teams.map(team => [team, 0])) : {};
		for (const goal of this.goals) goal.points = this.pointsAt(goal.tick);
		this.findSuddenDeath();
	}

	// 4ball ladder games have no clock of their own, and no other mode has sudden death. Six minutes after the start sudden death is due, and it begins once a player touches the ball or scores.
	// The server says when one minute is left and when it begins; a shorter game has neither line
	findSuddenDeath() {
		const said = this.chat.filter(line => !line.name);
		const near = said.find(line => line.text.startsWith('One minute until sudden death'));
		const start = said.map(line => ({ tick: line.tick, points: /^Sudden Death:\s+First team with a point total of (\d{1,3}) wins/.exec(line.text)?.[1] })).find(line => line.points);
		const ladder = LADDER.test(this.server ?? '') && /^ball_4/.test(this.mapName);
		const due = near ? near.tick + 60 * TICKS : ladder ? this.firstFlight + LADDER_TICKS : start?.tick;
		const goal = this.goals.at(-1)?.tick;
		const over = this.length - goal < AFTERWARDS ? goal : Infinity;
		this.suddenDeath = due === undefined ? null : { due, over, start: start?.tick ?? Infinity, points: start?.points };
	}

	readMeta(event) {
		let meta;
		try {
			meta = JSON.parse(event.data);
		} catch {
			return;
		}
		if (!meta?.data) return;
		if (meta.altreplay === 'server' && this.servers.length < MOST_SERVERS) {
			const settings = Object.entries(meta.data.settings ?? {}).filter(([, value]) => ['string', 'number', 'boolean'].includes(typeof value)).slice(0, 60);
			this.servers.push({ tick: event.tick, name: short(meta.data.name), mode: short(meta.data.mode), matchId: short(meta.data.matchId), settings: settings.map(([name, value]) => [short(name), typeof value === 'string' ? short(value) : value]) });
		} else if (meta.altreplay === 'scores') {
			const rows = Object.entries(meta.data);
			this.statsLeft -= rows.length;
			if (this.statsLeft < 0) throw tooBig();
			this.stats.push({ tick: event.tick, players: new Map(rows.map(([id, row]) => [Number(id), Array.from(NO_STATS, (_, i) => Number(row?.[i]) || 0)])) });
		} else if (meta.altreplay === 'teamchat') {
			// who says the next line, which is for the team only
			this.teamChat = Number(Object.keys(meta.data)[0]);
		} else if (meta.altreplay === 'ping' || meta.altreplay === 'rating') {
			const saved = meta.altreplay === 'ping' ? this.pings : this.ratings;
			for (const [id, told] of Object.entries(meta.data)) {
				const value = meta.altreplay === 'ping' ? told : told?.['4BALL'];
				if (!Number.isInteger(value)) continue;
				if (--this.statsLeft < 0) throw tooBig();
				if (!saved.has(Number(id))) saved.set(Number(id), []);
				saved.get(Number(id)).push({ tick: event.tick, value });
			}
		} else if (meta.altreplay === 'awards') {
			const rows = Object.entries(meta.data);
			this.statsLeft -= rows.length;
			if (this.statsLeft < 0) throw tooBig();
			this.awards.push({ tick: event.tick, players: new Map(rows.map(([id, row]) => [Number(id), Object.fromEntries(AWARDS.filter(name => Number.isFinite(row?.[name])).map(name => [name, row[name]]))])) });
		}
	}

	// who had this number at this moment; numbers are used again after someone leaves
	person(id, tick) {
		const found = at(this.people.get(id) ?? [], tick);
		return found && !found.gone ? found : null;
	}

	named(id, tick) {
		const history = this.people.get(id) ?? [];
		const last = lastIndex(history, tick);
		const known = [last, last - 1, 0, 1].map(index => history[index]).find(person => person && !person.gone);
		return { id, name: known?.name ?? 'Someone', team: known?.team ?? SPECTATORS };
	}

	// a player can go to the spectators while the ball is still on its way to the goal
	lastTeam(id, tick) {
		const history = this.people.get(id) ?? [];
		const last = lastIndex(history, tick);
		return history.slice(Math.max(0, last - 5), last + 1).findLast(person => plays(person.team))?.team ?? SPECTATORS;
	}

	peopleAt(tick) {
		return [...this.people.keys()].map(id => this.person(id, tick)).filter(Boolean);
	}

	// kills, assists, deaths, goals, goal assists, experience, ping
	statsAt(tick) {
		const saved = at(this.stats, tick)?.players;
		if (saved) return id => saved.get(id) ?? NO_STATS;
		const counted = new Map();
		const joined = new Map([...this.people.keys()].map(id => [id, this.joinedAt(id, tick)]));
		const add = (person, column, when) => {
			if (!person || when < joined.get(person.id)) return;
			if (!counted.has(person.id)) counted.set(person.id, [0, null, 0, 0, 0, null, null]);
			counted.get(person.id)[column]++;
		};
		for (const kill of this.kills) {
			if (kill.tick > tick) break;
			add(kill.killer, 0, kill.tick);
			add(kill.victim, 2, kill.tick);
		}
		for (const goal of this.goals) {
			if (goal.tick > tick) break;
			goal.players.forEach((person, i) => add(person, i ? 4 : 3, goal.tick));
		}
		return id => counted.get(id) ?? [0, null, 0, 0, 0, null, null];
	}

	pingAt(id, tick) {
		const saved = at(this.pings.get(id) ?? [], tick);
		return saved && saved.tick >= this.joinedAt(id, tick) ? saved.value : null;
	}

	// the first rating of this stay, also for the moments before it was recorded
	ratingOf(id, tick) {
		const joined = this.joinedAt(id, tick);
		return this.ratings.get(id)?.find(saved => this.joinedAt(id, saved.tick) === joined)?.value ?? null;
	}

	// what the server counted, known once the round is over: the numbers of a player by name, or null
	awardsAt(tick) {
		const saved = at(this.awards, tick);
		return saved ? id => (this.joinedAt(id, tick) <= saved.tick && saved.players.get(id)) || {} : null;
	}

	// when whoever had this number before left the game, or -1
	joinedAt(id, tick) {
		return this.people.get(id)?.findLast(person => person.gone && person.tick <= tick)?.tick ?? -1;
	}

	// recordings begin with an empty map: the tick on which the first plane appears
	get firstFlight() {
		return (this.flight ??= this.findFirstFlight());
	}

	findFirstFlight() {
		for (let i = 0; i < Math.min(this.moments.length, LONGEST_WAIT); i++) {
			for (const object of objects(this.bytes, this.moments[i]).values()) if (isPlane(object)) return this.moments[i].tick;
		}
		return 0;
	}

	killedAt(id, tick) {
		return at(this.deaths.get(id) ?? [], tick + 2)?.tick > tick - 3;
	}

	// recordings until August 2025 don't say which goals are worth two points: worth gives them, by "tick team"
	scoreAgain(worth) {
		if (this.saysScore || ![...worth.values()].some(points => points > 1)) return false;
		const points = {};
		this.scores = this.goals.filter(goal => plays(goal.team)).map(({ tick, team }) => {
			points[team] = (points[team] ?? 0) + (worth.get(`${tick} ${team}`) ?? 1);
			return { tick, points: { ...points } };
		});
		for (const goal of this.goals) goal.points = this.pointsAt(goal.tick);
		return true;
	}

	pointsAt(tick) {
		return { ...this.noPoints, ...at(this.scores, tick)?.points };
	}

	serverAt(tick) {
		return at(this.servers, tick) ?? this.servers[0] ?? null;
	}

	// how much of the map players see there: 1 is the usual 1280 x 720
	viewSizeAt(tick) {
		const percent = this.serverAt(tick)?.settings.find(([name]) => name === 'cameraViewPercent')?.[1];
		return percent >= 25 && percent <= 400 ? percent / 100 : 1;
	}

	clockAt(tick) {
		const recorded = at(this.clocks, tick)?.seconds;
		if (recorded !== undefined || !this.suddenDeath) return recorded ?? null;
		return Math.max(0, Math.ceil((this.suddenDeath.due - Math.min(Math.max(tick, this.firstFlight), this.suddenDeath.over)) / TICKS));
	}

	// the points that win once sudden death has begun
	winsAt(tick) {
		return this.suddenDeath && tick >= this.suddenDeath.start ? this.suddenDeath.points : null;
	}

	phaseAt(tick) {
		return at(this.phases, tick)?.phase ?? 0;
	}

	indexAt(tick) {
		return Math.max(0, lastIndex(this.moments, tick));
	}

	objects(index) {
		let found = this.kept.get(index);
		if (!found) {
			found = objects(this.bytes, this.moments[index]);
			if (this.smooths && this.places?.[index]) putRight(found, this.places[index]);
			this.kept.set(index, found);
			if (this.kept.size > KEPT_MOMENTS) this.kept.delete(this.kept.keys().next().value);
		}
		return found;
	}

	// Recordings before version 0.3.3 don't say whose a wall is: that of the nearest plane that just used one up.
	teamOf(object, index) {
		if (object.type !== WALL || object.team !== SPECTATORS) return object.team;
		const known = this.wallTeams.get(object.id);
		if (known && index >= known.first && index <= known.first + WALL_LIFE) return known.team;
		let first = index;
		while (first > 0 && index - first < WALL_LIFE && this.objects(first - 1).get(object.id)?.type === WALL) first--;
		let team = object.team;
		let nearest = Infinity;
		for (let i = Math.max(1, first - 2); i <= Math.min(first + 2, this.moments.length - 1); i++) {
			const now = this.objects(i);
			for (const plane of this.objects(i - 1).values()) {
				const far = Math.hypot(plane.x - object.x, plane.y - object.y);
				if (!isPlane(plane) || plane.powerup !== WALL_ITEM || now.get(plane.id)?.powerup === WALL_ITEM || far >= nearest) continue;
				nearest = far;
				team = plane.team;
			}
		}
		this.wallTeams.set(object.id, { first, team });
		return team;
	}

	// How far a plane or the ball was put somewhere else at this moment, because a player's connection was slow: what
	// is left of its step after taking off the usual one of the nine steps around it. The third number is its direction.
	corrections(index) {
		let found = this.corrected.get(index);
		if (found) return found;
		found = new Map();
		const first = index - AROUND - 1;
		const last = index + AROUND;
		if (first >= 0 && last < this.moments.length && this.moments[last].tick - this.moments[first].tick === last - first) {
			const around = Array.from({ length: last - first + 1 }, (_, i) => this.objects(first + i));
			for (const object of this.objects(index).values()) {
				// a Miranda teleports by any distance, which looks the same as lag, so it stays as recorded
				if (object.type === MIRANDA || (!isPlane(object) && object.type !== BALL)) continue;
				const places = around.map(objects => objects.get(object.id));
				if (places.includes(undefined)) continue;
				const unusual = step => {
					const steps = places.slice(1).map((place, i) => step(places[i], place));
					return steps[AROUND] - steps.toSorted((a, b) => a - b)[AROUND];
				};
				const x = unusual((a, b) => b.x - a.x);
				const y = unusual((a, b) => b.y - a.y);
				const angle = unusual((a, b) => turned(a.angle, b.angle));
				const far = Math.hypot(x, y);
				const moved = far > 4 && far < 400;
				const swung = isPlane(object) && Math.abs(angle) > 14;
				if (moved || swung) found.set(object.id, [moved ? x : 0, moved ? y : 0, swung ? angle : 0]);
			}
		}
		this.corrected.set(index, found);
		if (this.corrected.size > KEPT_MOMENTS) this.corrected.delete(this.corrected.keys().next().value);
		return found;
	}

	// spreads those corrections over the moments around them, so that planes glide instead of jump
	smooth(scene, index, part) {
		const byId = new Map(scene.map(object => [object.id, object]));
		for (let at = Math.max(0, index - SMOOTHED); at <= index + SMOOTHED + 1 && at < this.moments.length; at++) {
			for (const [id, [x, y, angle]] of this.corrections(at)) {
				const object = byId.get(id);
				if (!object) continue;
				const since = index + part - (at - 1);
				const done = Math.min(1, Math.max(0, (since + SMOOTHED) / (2 * SMOOTHED + 1)));
				const share = done * done * (3 - 2 * done) - Math.min(1, Math.max(0, since));
				object.recorded ??= { x: object.x, y: object.y };
				object.x += x * share;
				object.y += y * share;
				object.angle += angle * share;
			}
		}
	}

	// everything as it is between two recorded moments
	sceneAt(tick) {
		const index = this.indexAt(tick);
		const now = this.objects(index);
		const next = index + 1 < this.moments.length ? this.objects(index + 1) : null;
		const from = this.moments[index].tick;
		const until = this.moments[index + 1]?.tick ?? from + 1;
		const part = Math.min(1, Math.max(0, (tick - from) / (until - from)));
		const corrected = this.smoothing && next ? this.corrections(index + 1) : null;
		const scene = [];
		for (const object of now.values()) {
			const then = next?.get(object.id);
			scene.push({ ...(then ? between(object, then, part, until - from, corrected?.get(object.id)?.some((way, i) => i < 2 && way)) : object), team: this.teamOf(object, index) });
		}
		if (this.smoothing) this.smooth(scene, index, part);
		return { index, part, objects: scene };
	}
}

// Something that jumps too far for flying stays where it was until it is there, unless the jump is smoothed over.
function between(a, b, part, ticks, smoothed) {
	const jumped = !smoothed && Math.hypot(b.x - a.x, b.y - a.y) > 45 * ticks;
	if (jumped || a.type !== b.type) return { ...a };
	const mix = (from, to) => from + (to - from) * part;
	const middle = { ...a, x: mix(a.x, b.x), y: mix(a.y, b.y), angle: turn(a.angle, b.angle, part) };
	if (isPlane(a)) {
		middle.spin = turn(a.spin, b.spin, part);
		middle.energy = mix(a.energy, b.energy);
		middle.throttle = mix(a.throttle, b.throttle);
		if (b.health < a.health) middle.health = mix(a.health, b.health);
	}
	if (a.cursorX !== undefined && b.cursorX !== undefined) {
		middle.cursorX = mix(a.cursorX, b.cursorX);
		middle.cursorY = mix(a.cursorY, b.cursorY);
	}
	return middle;
}

// the last entry that isn't later than the tick
function lastIndex(list, tick) {
	let low = 0;
	let high = list.length;
	while (low < high) {
		const middle = (low + high) >> 1;
		if (list[middle].tick <= tick) low = middle + 1;
		else high = middle;
	}
	return low - 1;
}

export const at = (list, tick) => list[lastIndex(list, tick)] ?? null;

// whether a recording is of format version 0.<big>.<small> or newer
function isSince(version, big, small) {
	const [first, second = 0, third = 0] = version.split('.').map(Number);
	return first > 0 || second > big || (second === big && third >= small);
}

function parseDate(date) {
	const parts = /^(\d{4})\D(\d\d)\D(\d\d)\D(\d\d)\D(\d\d)\D(\d\d)/.exec(date);
	return parts ? new Date(Date.UTC(parts[1], parts[2] - 1, ...parts.slice(3))) : null;
}
