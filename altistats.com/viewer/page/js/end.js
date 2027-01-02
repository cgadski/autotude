// The game's screen at the end of a round: who won, the best player of each team and the awards.
import { BALL, isPlane, SPECTATORS, TICKS } from './match.js';
import { perkPictures } from './art.js';
import { teamOf } from './colours.js';

// the game shows it this long after the last goal, when no plane is left
const PAUSE = 51;
const SHORTEST = 5 * TICKS;
const MULTIKILL = 4 * TICKS;
const LONGEST_BREAK = 15 * TICKS;
const FIRST = 2;
const EVERY = 2.2;
const SOUND = 'experience_system/challenge_xp/award_winner_shown';
const part = (value, from, to) => Math.min(1, Math.max(0, (value - from) / (to - from)));
const best = (list, ...values) => list.reduce((a, b) => { for (const value of values) if (value(a) !== value(b)) return value(b) > value(a) ? b : a; return a; });
const count = (number, word) => `${number} ${word}${number === 1 ? '' : 's'}`;
const long = seconds => [[Math.floor(seconds / 60), 'minute'], [seconds % 60, 'second']].filter(([number]) => number).map(([number, word]) => count(number, word)).join(' ') || '0 seconds';

// the last moment with a plane, or null when the recording stops before the match is over
function lastFlight(match) {
	const { moments } = match;
	let i = moments.length - 1;
	while (i > 0 && ![...match.objects(i).values()].some(isPlane)) i--;
	return i > 0 && match.length - moments[i].tick >= SHORTEST ? moments[i].tick : null;
}

// how long each player lived, what they flew last, and how long each team had the ball
function flights(match, until) {
	const lives = new Map();
	const flown = new Map();
	const held = {};
	let after = null;
	let goal = 0;
	for (let i = 0; i < match.moments.length && match.moments[i].tick <= until; i++) {
		const { tick } = match.moments[i];
		let ball = null;
		let carrier = null;
		for (const object of match.objects(i).values()) {
			if (object.type === BALL) ball = object;
			if (!isPlane(object)) continue;
			if (object.powerup === BALL) carrier = object;
			const list = lives.get(object.owner) ?? lives.set(object.owner, []).get(object.owner);
			if (list.at(-1)?.plane === object.id) list.at(-1).to = tick;
			else list.push({ plane: object.id, from: tick, to: tick });
			flown.set(object.owner, object);
		}
		// after a goal nobody has the ball until there is a new one
		while (match.goals[goal]?.tick <= tick) {
			goal++;
			after = ball?.id ?? null;
		}
		if (carrier) after = null;
		const team = carrier?.team ?? (ball && ball.id !== after ? ball.team : SPECTATORS);
		if (team !== SPECTATORS) held[team] = (held[team] ?? 0) + 1;
	}
	return { lives, flown, held };
}

export function ending(match) {
	const over = lastFlight(match);
	if (over === null) return null;
	const { lives, flown, held } = flights(match, over);
	// the planes are gone on the same tick as the last goal, so the numbers are those of a moment later
	const start = over + PAUSE;
	const statsOf = match.statsAt(start);
	// the server's own numbers, when the recording has them, come with the last goal
	const told = match.awards.findLast(({ tick }) => tick >= over - 2 * TICKS)?.players;
	const players = match.peopleAt(over).filter(person => person.team !== SPECTATORS && flown.has(person.id)).map(person => {
		const joined = match.joinedAt(person.id, over);
		// a goal and sudden death give everyone a new plane, but only a death ends a life
		const mine = [];
		for (const life of lives.get(person.id).filter(life => life.to >= joined)) {
			const before = mine.at(-1);
			const died = before && match.deaths.get(person.id)?.some(({ tick }) => tick > before.from && tick <= life.from);
			if (before && !died && life.from - before.to < LONGEST_BREAK) before.to = life.to;
			else mine.push({ ...life });
		}
		const [kills, assists, , goals, helped, xp] = statsOf(person.id);
		const known = told?.get(person.id) ?? {};
		let streak = 0;
		let multikill = 0;
		for (const life of mine) {
			let row = 0;
			let quick = 0;
			let last = -Infinity;
			const next = mine[mine.indexOf(life) + 1]?.from ?? Infinity;
			for (const { killer, tick } of match.kills) {
				if (killer?.id !== person.id || tick < life.from || tick >= next) continue;
				if (tick <= life.to + 1) streak = Math.max(streak, ++row);
				quick = tick - last > MULTIKILL ? 1 : quick + 1;
				last = tick;
				if (quick > 1) multikill = Math.max(multikill, quick);
			}
		}
		const life = Math.max(0, ...mine.map(({ from, to }) => Math.round((to - from) / TICKS)));
		return { person, plane: flown.get(person.id), kills, assists: known.assists ?? assists, goals, helped, xp: known.experience ?? xp, streak: known.killStreak ?? streak, multikill: known.multikill ?? multikill, life: known.longestLife ?? life };
	});
	if (!players.length) return null;
	const isBall = match.goals.length > 0 || match.mapName.startsWith('ball');
	const worth = player => player.xp ?? player.kills;
	const award = (name, value, text) => {
		const player = best(players, value, worth);
		return { name, player, text: text(value(player)) };
	};
	const points = match.pointsAt(start);
	const teams = match.teams.length === 2 ? [...match.teams].sort((a, b) => (points[b] ?? 0) - (points[a] ?? 0) || a - b) : [];
	const [first, second] = teams;
	const all = (held[first] ?? 0) + (held[second] ?? 0);
	const share = all ? Math.round((100 * (held[first] ?? 0)) / all) : 50;
	return {
		start,
		flown,
		players,
		teams,
		points,
		winner: teams.length && points[first] !== points[second] ? first : null,
		possession: isBall && teams.length ? [share, 100 - share] : null,
		seconds: Math.round((over - match.firstFlight) / TICKS),
		mvps: teams.map(team => players.filter(({ person }) => person.team === team)).filter(list => list.length).map(list => {
			const player = isBall ? best(list, one => one.goals, worth, one => -one.person.id) : best(list, worth, one => -one.person.id);
			const rest = player.xp === null ? count(player.kills, 'kill') : `${player.xp} XP`;
			return { player, text: `MVP: ${isBall ? count(player.goals, 'goal') + ', ' : ''}${rest}` };
		}),
		awards: [
			award('Longest Life', one => one.life, long),
			isBall ? award('Most Goal Assists', one => one.helped, value => count(value, 'goal assist')) : players.some(one => one.assists !== null) ? award('Most Helpful', one => one.assists, value => count(value, 'assist')) : null,
			award('Best Multikill', one => one.multikill, String),
			award('Best Kill Streak', one => one.streak, value => `${count(value, 'kill')} in a row`),
			award('Most Deadly', one => one.kills, value => count(value, 'kill')),
		].filter(Boolean),
	};
}

export class EndScreen {
	constructor(element, make, view, sound) {
		Object.assign(this, { element, make, view, sound });
	}

	// what a player flew last, once the match is over
	planeOf(id) {
		return this.element.hidden ? undefined : this.found.flown.get(id);
	}

	open(match) {
		this.found = ending(match);
		this.element.hidden = true;
		this.element.replaceChildren();
		this.heard = 0;
		this.match = match;
		this.drawn = false;
	}

	// call for every frame; says whether the screen is shown
	update(tick, running) {
		const { found, element } = this;
		const on = !!found && tick >= found.start;
		element.hidden = !on;
		if (!on) {
			this.heard = 0;
			return false;
		}
		if (!this.drawn) this.fill();
		const seconds = (tick - found.start) / TICKS - FIRST;
		this.awards.forEach(({ box, plane, stat }, i) => {
			const at = seconds - i * EVERY;
			box.style.visibility = at < 0 ? 'hidden' : '';
			box.style.setProperty('--away', 1 - part(at, 0, 0.1));
			plane.style.opacity = at < 1.6 ? 1 - 0.667 * part(at, 1.5, 1.6) : 0.333 * (1 - part(at, 1.6, 1.65));
			stat.style.visibility = at < 1.6 ? 'hidden' : '';
			stat.style.setProperty('--away', 1 - part(at, 1.6, 1.7));
		});
		const shown = this.awards.filter((_, i) => seconds >= i * EVERY).length;
		if (running && shown === this.heard + 1) this.sound.once(SOUND);
		this.heard = shown;
		return true;
	}

	fill() {
		const { found, make, match, element } = this;
		this.drawn = true;
		const coloured = (tag, team, text) => make(tag, { style: `color:${teamOf(team).colour}` }, String(text));
		const between = (values, word) => found.teams.flatMap((team, i) => [i ? word : null, coloured('span', team, values(team, i))]);
		const ruler = make('canvas').getContext('2d');
		ruler.font = '700 15px Verdana, "DejaVu Sans", sans-serif';
		// a long name gets smaller letters: the box has room for 162 units
		const name = ({ person }) => make('div', { className: 'box who', style: `color:${teamOf(person.team).colour};--fit:${Math.min(1, 160 / ruler.measureText(person.name).width)}` }, person.name);
		const text = words => make('div', { className: 'box stat' }, words);
		const result = found.teams.length ? [
			found.winner === null ? make('h2', {}, 'Tie!') : coloured('h2', found.winner, `${teamOf(found.winner).name} Wins`),
			Object.keys(found.points).length ? make('p', { className: 'points' }, ...between(team => found.points[team] ?? 0, ' - ')) : null,
			found.possession ? make('p', { className: 'possession' }, 'Possession %', make('br'), ...between((_, i) => found.possession[i], '   ')) : null,
		] : [];
		const mvps = found.mvps.map(({ player, text: words }) => make('div', {}, name(player), this.plane(player), text(words)));
		this.awards = found.awards.map(({ name: title, player, text: words }) => {
			const plane = this.plane(player);
			const stat = text(words);
			return { box: make('div', { className: 'award' }, make('h3', {}, title), name(player), make('div', { className: 'under' }, plane, stat)), plane, stat };
		});
		element.replaceChildren(
			make('div', { className: 'result' }, ...result, make('div', { className: 'mvps' }, ...mvps)),
			make('div', { className: 'awards' }, ...this.awards.map(({ box }) => box)),
			make('p', { className: 'about' }, `Map: ${match.mapName}`, make('br'), `Time: ${long(found.seconds)}`),
		);
	}

	// the plane that a player flew last, with its perks under it
	plane({ plane }) {
		const { art, paint } = this.view;
		const canvas = this.make('canvas', { width: 540, height: 252 });
		const context = canvas.getContext('2d');
		context.scale(3, 3);
		context.save();
		context.translate(90, 33);
		paint.portrait(context, plane);
		context.restore();
		perkPictures(plane).forEach((perk, i) => {
			const [, , width, height] = art.common.places[perk];
			art.common.copy(context, perk, 47 + 30 * i, 56, 26, (26 * height) / width);
		});
		return this.make('div', { className: 'box plane' }, canvas);
	}
}
