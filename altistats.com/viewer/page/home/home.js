// The home page on altistats.com: games, players and their stats around the viewer. main.js starts it.
import { around, byMonth, flownByMonth, games, HOUR, latestGames, oneGame, PLANES, ranking, recent, servers, STATS, sumsOf, totals } from './data.js';
import { choice as colourChoice, onColours, seen, teamOf } from '../js/colours.js';
import { hideTip, ladderTimes, online, overTime, scale, strip } from './charts.js';

const $ = id => document.getElementById(id);
const AT_ONCE = 60;
const PERKS = ['Tracker', 'Double Fire', 'Acid Bomb', 'Suppressor', 'Bombs', 'Flak Tailgun', 'Director', 'Thermobarics', 'Remote Mine', 'Dogfighter', 'Recoilless Gun', 'Heavy Cannon',
	'Trickster', 'Laser', 'Time Anchor', 'Rubberized Hull', 'Heavy Armor', 'Repair Drone', 'Flexible Wings', 'Turbocharger', 'Ultracapacitor', 'Reverse Thrust', 'Ace Instincts'];
const COLOURS = { 3: 'red', 4: 'blue' };
const teamName = team => teamOf(team, [3, 4]).name;
const PICTURES = ['loopy', 'bomber', 'whale', 'biplane', 'miranda'];
let make, viewer;
let shown = null;
let drawing = 0;
// how far down each page was when it was left
const places = new Map();
// what the list next to a replay shows: the last list that was looked at
let list = {};

// --- small helpers ---

const mood = part => (Array.isArray(part) ? make('i', { className: part[1] }, part[0]) : part);
const number = value => value.toLocaleString();
const clock = ticks => `${Math.floor(ticks / 1800)}:${String(Math.floor(ticks / 30) % 60).padStart(2, '0')}`;
const timeOf = start => new Date(start * 1000).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
const dayName = (day, year) => new Date(day + 'T12:00').toLocaleDateString('en', { weekday: 'long', month: 'long', day: 'numeric', ...(year ? { year: 'numeric' } : {}) });
const monthName = month => new Date(month + '-15T12:00').toLocaleDateString('en', { month: 'long', year: 'numeric' });
const games1 = count => `${number(count)} ${count === 1 ? 'game' : 'games'}`;
const mapName = name => name.replace(/^ball_4?/, '').replace(/^./, letter => letter.toUpperCase());
const playersOf = game => [...game.red, ...game.blue];
const planeOf = (game, name) => { const flown = (game.red.includes(name) ? game.redPlanes?.[game.red.indexOf(name)] : game.bluePlanes?.[game.blue.indexOf(name)]) ?? '-'; return flown === '-' ? null : Number(flown); };
const flewPlane = (game, { flier, plane }, names) => !names.includes(flier) || plane === null || planeOf(game, flier) === plane;
const wonBy = (game, name) => (game.winner === 3 ? game.red : game.winner === 4 ? game.blue : []).includes(name);
function ago(start) {
	const hours = Math.max(0, Date.now() / 1000 - start) / 3600;
	return hours < 1 ? 'just now' : hours < 48 ? `${Math.floor(hours)}h ago` : `${Math.floor(hours / 24)}d ago`;
}
// an address of this page; what is empty is left out
function address(values) {
	const query = new URLSearchParams();
	for (const [name, value] of Object.entries(values)) for (const one of [value].flat()) if (one !== null && one !== undefined && one !== '') query.append(name, one);
	return '?' + query;
}
const pageOf = stem => ({ p: 'game', game: stem });
const link = (values, props, ...children) => make('a', { href: address(values), ...props }, ...children);
// a link that is a choice on the same page
const chooses = values => event => {
	if (opensElsewhere(event)) return;
	event.preventDefault();
	go(address(values), true);
};
const tab = (values, on, label) => link(values, { className: 'tab', 'aria-current': on }, label);
// one of a few, all of them in sight: [values for the address, name, number behind it, chosen]
const picks = (label, rows) => make('div', { className: 'picks', role: 'group', 'aria-label': label }, ...rows.map(([values, name, count, on]) => link(values, { onclick: chooses(values), 'aria-current': on }, name, count === undefined ? null : make('small', {}, number(count)))));
const chip = (name, off) => make('button', { className: 'chip', title: 'Remove', onclick: off }, name);
const head = (title, small, ...more) => make('div', { className: 'head' }, make('h2', {}, title), small ? make('small', {}, small) : null, ...more);
const box = (className, ...children) => make('div', { className }, ...children);
// groups: [label, [[value, name], ...]], without a label for the first ones
function choice(label, value, groups, change) {
	const options = ([name, items]) => {
		const made = items.map(([key, words]) => make('option', { value: key, selected: key === value }, words));
		return name ? [make('optgroup', { label: name }, ...made)] : made;
	};
	return make('select', { 'aria-label': label, onchange: event => change(event.target.value) }, ...groups.flatMap(options));
}

// --- games ---

const points = game => make('b', { className: 'points' }, make('i', { className: 'red' }, game.left), make('i', { className: 'blue' }, game.right));
const picture = game => make('img', { src: `home/maps/${game.map}.webp`, alt: '', loading: 'lazy', onerror: event => event.target.classList.add('none') });
const team = (game, side, names) => make('span', { className: `team ${side} ${game.winner === (side === 'red' ? 3 : 4) ? 'won' : ''}` }, ...game[side].flatMap(name => [make('span', { className: names.includes(name) ? 'who' : '' }, name), ' ']));
// replay: in the list next to a replay a click plays the game, everywhere else it opens the page of the game
function gameRow(game, { names = [], now, replay }) {
	return make('li', { className: 'game' + (game.stem === now ? ' now' : '') },
		link(replay ? watch(game.stem) : pageOf(game.stem), { className: 'over', 'aria-label': `${replay ? 'Watch ' : ''}${mapName(game.map)}, ${game.left} to ${game.right}, ${playersOf(game).join(', ')}` }),
		picture(game), make('span', { className: 'map' }, mapName(game.map)), team(game, 'red', names), points(game), team(game, 'blue', names),
		make('span', { className: 'long' }, clock(game.ticks)),
		make('span', { className: 'when' }, names.length === 1 ? result(game, names[0]) : timeOf(game.start)),
		link(watch(game.stem), { className: 'button play' }, 'Watch'));
}

const result = (game, name) => (wonBy(game, name) ? 'Won' : game.left === game.right ? 'Draw' : 'Lost');
// a part per day; more days follow when the end comes into view. Next to a replay it starts near the game that plays
function gameList(found, options = {}) {
	const { names = [], now } = options, element = box('days'), end = box('more');
	const year = new Date().getFullYear();
	const dayStart = i => found.findIndex(({ day }) => day === found[i].day);
	let first = found.length ? dayStart(Math.max(0, found.findIndex(game => game.stem === now) - 20)) : 0, next = first;
	const partsOf = (from, until) => {
		const parts = [];
		while (from < until) {
			const { day } = found[from], start = from;
			while (from < found.length && found[from].day === day) from++;
			const played = found.slice(start, from);
			parts.push(head(dayName(day, !day.startsWith(year)), games1(played.length) + (names.length === 1 ? `, ${played.filter(game => wonBy(game, names[0])).length} won` : '')), make('ol', { className: 'games' }, ...played.map(game => gameRow(game, options))));
		}
		return [parts, from];
	};
	const more = until => {
		const [parts, to] = partsOf(next, Math.min(until, found.length));
		next = to;
		end.before(...parts);
		if (next >= found.length) end.remove();
	};
	if (first) {
		const newer = make('button', { onclick: () => {
			const until = first;
			first = dayStart(Math.max(0, first - AT_ONCE));
			newer.after(...partsOf(first, until)[0]);
			if (!first) newer.remove();
		} }, 'Newer Games');
		element.append(newer);
	}
	element.append(end);
	more(first + AT_ONCE);
	if (!found.length) element.append(make('p', { className: 'quiet' }, 'No games found.'));
	else if (next < found.length) new IntersectionObserver(seen => seen.some(({ isIntersecting }) => isIntersecting) && more(next + AT_ONCE)).observe(end);
	return element;
}

// a name or a nickname of a player; the first choice is taken with Enter
function playerSearch(data, label, without, pick) {
	const input = make('input', { type: 'search', placeholder: label, 'aria-label': label, autocomplete: 'off', spellcheck: false }), found = make('ol', { className: 'found', hidden: true });
	let choices = [], marked = 0;
	const draw = () => {
		const words = input.value.trim().toLowerCase();
		const rank = ({ name, nicks }) => (name.toLowerCase().startsWith(words) ? 0 : name.toLowerCase().includes(words) ? 1 : nicks.some(nick => nick.toLowerCase().includes(words)) ? 2 : 3);
		choices = words ? data.players.filter(player => !without.includes(player.name)).map(player => [rank(player), player]).filter(([at]) => at < 3).sort(([a], [b]) => a - b).slice(0, 8) : [];
		marked = Math.max(0, Math.min(marked, choices.length - 1));
		found.hidden = !choices.length;
		found.replaceChildren(...choices.map(([at, { name, nicks }], i) => make('li', { className: i === marked ? 'now' : '', onpointerdown: event => { event.preventDefault(); pick(name); } }, name, at === 2 ? make('small', {}, ' ' + nicks.find(nick => nick.toLowerCase().includes(words))) : null)));
	};
	input.oninput = () => { marked = 0; draw(); };
	input.onblur = () => (found.hidden = true);
	input.onfocus = draw;
	input.onkeydown = event => {
		if (event.key === 'Enter' && choices.length) pick(choices[marked][1].name);
		else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
			marked = (marked + (event.key === 'ArrowDown' ? 1 : choices.length - 1)) % (choices.length || 1);
			event.preventDefault();
			draw();
		}
	};
	return box('search', input, found);
}

const seasonChoices = data => [['', [['all', 'All Seasons'], ...data.seasons.filter(({ name }) => name.startsWith('Season')).map(({ key, name }) => [key, name])]], ['Cups', data.seasons.filter(({ name }) => !name.startsWith('Season')).map(({ key, name }) => [key, name])]];
const seasonOf = (data, key) => data.seasons.find(season => season.key === key) ?? null;

const planeFrom = query => (PLANES[query.get('plane')] ? Number(query.get('plane')) : null);
// reads what a list should show from an address
function listFrom(query, data) {
	const key = query.get('season');
	return { season: seasonOf(data, key)?.key ?? 'all', plane: planeFrom(query), map: query.get('map'), month: query.get('month'), day: query.get('day'), with: query.getAll('with') };
}

// the choices above a list and the games they leave; change gets the new choices. fixed: the player whose page this is
async function listOf(state, change, { fixed, now, replay } = {}) {
	const data = await totals(), season = seasonOf(data, state.season), all = await games(replay ? season : null);
	const names = fixed ? [fixed, ...state.with] : state.with;
	const maps = [...new Set(all.map(({ map }) => map))].sort();
	const anySeason = all.filter(game => (!state.map || game.map === state.map) && names.every(name => playersOf(game).includes(name)) && flewPlane(game, state, names));
	const some = season ? anySeason.filter(game => game.season === season.index) : anySeason;
	const found = some.filter(({ day }) => (state.day ? day === state.day : !state.month || day.startsWith(state.month)));
	const set = values => change({ ...state, ...values });
	const filters = box('filters',
		replay ? choice('Season', state.season, seasonChoices(data), season => set({ season, map: null })) : null,
		choice('Map', state.map ?? '', [['', [['', 'Any Map'], ...maps.map(map => [map, mapName(map)])]]], map => set({ map })),
		replay && state.plane !== null && names.includes(state.flier) ? chip(PLANES[state.plane], () => set({ plane: null })) : null,
		...state.with.map(name => chip(name, () => set({ with: state.with.filter(other => other !== name) }))),
		state.day || state.month ? chip(state.day ? dayName(state.day) : monthName(state.month), () => set({ month: null, day: null })) : null,
		playerSearch(data, names.length ? 'Add a player' : 'Find a player', names, name => set({ with: [...state.with, name] })));
	return { data, filters, anySeason, some, found, names, set, list: gameList(found, { names, now, replay }) };
}

// the arrows only turn the pages of the calendar; its name and its days choose what is in the list
function calendar(some, state, set, month = state.month ?? state.day?.slice(0, 7) ?? some[0]?.day.slice(0, 7) ?? new Date().toISOString().slice(0, 7), open = !matchMedia('(max-width: 800px)').matches) {
	const counts = new Map();
	for (const { day } of some) counts.set(day, (counts.get(day) ?? 0) + 1);
	const months = [...new Set(some.map(({ day }) => day.slice(0, 7)))], first = new Date(month + '-01T12:00'), long = new Date(first.getFullYear(), first.getMonth() + 1, 0).getDate(), most = Math.max(...counts.values(), 1);
	const days = Array.from({ length: long }, (_, i) => {
		const day = `${month}-${String(i + 1).padStart(2, '0')}`, played = counts.get(day);
		const cell = make('button', { disabled: !played, 'aria-pressed': day === state.day, title: played ? `${dayName(day)}: ${games1(played)}` : '', onclick: () => set(day === state.day ? { day: null } : { day, month: null }) }, i + 1, played ? make('i', {}, played) : null);
		cell.style.setProperty('--much', 0.1 + (0.4 * (played ?? 0)) / most);
		return cell;
	});
	const turn = (to, name, sign) => make('button', { className: 'turn', disabled: !to, title: to ? monthName(to) : '', 'aria-label': name, onclick: () => {
		const other = calendar(some, state, set, to, true);
		element.replaceWith(other);
		const same = other.querySelector(`[aria-label="${name}"]`);
		(same.disabled ? other.querySelector('.name') : same).focus();
	} }, sign);
	const element = make('details', { className: 'calendar', open }, make('summary', {}, 'Calendar'),
		box('month', turn(months.find(other => other < month), 'Earlier', '\u25c0'),
			make('button', { className: 'name', title: 'Show this month', 'aria-pressed': state.month === month, onclick: () => set({ month: state.month === month ? null : month, day: null }) }, monthName(month)),
			turn(months.findLast(other => other > month), 'Later', '\u25b6')),
		box('grid', ...['S', 'M', 'T', 'W', 'T', 'F', 'S'].map(name => make('span', {}, name)), ...Array.from({ length: first.getDay() }, () => make('span')), ...days));
	return element;
}

const seasonPicks = (data, chosen, values, all, counts) => picks('Season', [[values(null), all, counts?.reduce((sum, count) => sum + count, 0), !chosen], ...data.seasons.filter(season => !counts || counts[season.index] || season === chosen).map(season => [values(season.key), season.name, counts?.[season.index], season === chosen])]);
const planePicks = (chosen, values) => picks('Plane', [[values(null), 'All Planes', undefined, chosen === null], ...PLANES.map((name, i) => [values(i), name, undefined, i === chosen])]);

// page: what stays in the address
async function gamesWith(state, page, options = {}) {
	const { flier, ...chosen } = state, to = values => ({ ...page, ...chosen, ...values }), { data, filters, anySeason, some, found, names, set, list: days } = await listOf(state, values => go(address(to({ ...values, flier: null })), true), options);
	const won = names.length === 1 && found.length ? `, ${number(found.filter(game => wonBy(game, names[0])).length)} won` : '';
	const counts = data.seasons.map(({ index }) => anySeason.filter(({ season }) => season === index).length);
	return [filters, box('split', box('', seasonPicks(data, seasonOf(data, state.season), season => to({ season, month: null, day: null }), 'All Seasons', counts),
		options.fixed ? planePicks(state.plane, plane => to({ plane })) : null, calendar(some, state, set), make('p', { className: 'quiet' }, games1(found.length) + won)), days)];
}

// --- the pages ---

function best(found) {
	const day = found.find(game => found.filter(other => other.day === game.day).length >= 5)?.day, taken = [];
	const most = (title, worth) => {
		const game = found.filter(game => game.day === day && !taken.includes(game)).reduce((a, b) => (a && worth(a) >= worth(b) ? a : b), null);
		taken.push(game);
		return game && make('li', {}, link(pageOf(game.stem), { className: 'over', 'aria-label': `${title} game` }), picture(game), make('span', { className: 'why' }, title), points(game), make('span', { className: 'map' }, mapName(game.map)));
	};
	const sum = game => game.left + game.right;
	return day ? [head(`Best of ${dayName(day)}`), make('ol', { className: 'best' }, most('Closest', game => sum(game) - 100 * Math.abs(game.left - game.right)), most('Highest Score', sum), most('Longest', game => game.ticks))] : [];
}

function serverPart() {
	const now = box('servers'), chart = box('chart'), fill = async () => {
		try {
			const { listings, listingsSeries } = await servers();
			// on the ranked servers one of the players is the bot that records
			const bot = ({ name }) => (/Ranked/.test(name) ? 1 : 0);
			const rows = listings.map(server => ({ ...server, people: Math.max(0, server.players - bot(server)) })).sort((a, b) => b.people - a.people || a.name.localeCompare(b.name));
			now.replaceChildren(...rows.map(({ name, map, people }) => box(people ? 'server' : 'server none', make('span', {}, name.replace(/^PlaneBall\.com (4v4 )?Ranked /, ''), ' ', make('small', {}, people ? map : '')), make('b', {}, people))));
			if (!rows.length) now.replaceChildren(make('p', { className: 'quiet' }, 'Nobody is playing.'));
			// at night only the bots are there, so the lowest number is theirs
			const bots = Math.floor(Math.min(...listingsSeries.map(({ players }) => players)));
			if (listingsSeries.length) chart.replaceChildren(online(listingsSeries.map(({ bin, players }) => ({ bin, players: players - bots }))));
		} catch (error) {
			console.warn('No servers', error);
			if (!now.children.length) now.replaceChildren(make('p', { className: 'quiet' }, 'The list of servers is not available.'));
		}
	};
	fill();
	const refresh = setInterval(() => (now.isConnected ? document.hidden || $('start').hidden || fill() : clearInterval(refresh)), 60e3);
	return [head('Servers', 'players now'), now, head('Players Online', 'last 3 days'), chart];
}

// the ladder that these games are from
const planeBall = () => make('a', { className: 'ladder', href: 'https://planeball.com/', target: '_blank', rel: 'noopener' }, make('img', { src: 'home/planeball.png', alt: 'PlaneBall.com' }), box('', make('b', {}, 'Ranked 4v4 Ladder'), make('span', { className: 'button' }, 'PlaneBall.com')));

function allTime(data) {
	const all = [...sumsOf(data, {}).values()], sum = name => all.reduce((sum, one) => sum + one[name], 0);
	return box('all', ...[[data.played.games, 'games'], [data.played.hours, 'hours'], [sum('goals'), 'goals'], [sum('kills'), 'kills']].map(([value, name]) => make('p', {}, make('b', {}, number(value)), make('small', {}, name))));
}

const pages = {
	async home() {
		const data = await totals(), [latest, times] = await Promise.all([games(data.seasons[0]), recent().catch(() => [])]);
		const few = latest.slice(0, Math.max(14, Math.floor((innerHeight - 270) / 40)));
		document.title = 'Altistats';
		return ['Altistats', box('two', box('', ...best(latest), head('Latest Games', few[0] ? dayName(few[0].day) : '', link({ p: 'games' }, { className: 'button right' }, 'All Games')), make('ol', { className: 'games brief' }, ...few.flatMap((game, i) => [i && game.day !== few[i - 1].day ? make('li', { className: 'day' }, dayName(game.day)) : '', gameRow(game, {})]))),
			box('', planeBall(), ...serverPart(), head('Ladder Times', 'last 3 months'), ladderTimes(times), head('All Time'), allTime(data)))];
	},
	async games(query) {
		list = listFrom(query, await totals());
		document.title = 'Games - Altistats';
		const [filters, ...rest] = await gamesWith(list, { p: 'games' });
		filters.append(make('button', { title: 'Watch a replay from your computer', onclick: () => $('file').click() }, 'Open File...'));
		return ['Games', filters, ...rest];
	},
	async game(query) {
		return ['Games', ...await gamePage(await totals(), query.get('game') ?? '')];
	},
	async players(query) {
		const data = await totals(), name = query.get('player');
		if (name) return playerPage(data, name, query);
		document.title = 'Players - Altistats';
		const stat = STATS.find(({ key }) => key === query.get('stat'));
		const time = query.get('time') ?? data.seasons[0].key, season = seasonOf(data, time), plane = planeFrom(query), to = values => ({ p: 'players', stat: stat?.key, time: query.get('time'), plane, ...values });
		const kinds = picks('Stat', [[{ p: 'players' }, 'Everyone', undefined, !stat], ...STATS.map(one => [to({ stat: one.key }), one.name, undefined, one === stat])]);
		const input = make('input', { type: 'search', placeholder: 'Find a player', 'aria-label': 'Find a player', spellcheck: false });
		const rows = make('ol', { className: 'rank' });
		const filterRows = () => {
			const words = input.value.trim().toLowerCase();
			for (const row of rows.children) row.hidden = !row.words.includes(words);
		};
		input.oninput = filterRows;
		const row = (player, ...parts) => Object.assign(make('li', {}, link({ p: 'players', player: player.name }, { className: 'over', 'aria-label': player.name }), ...parts), { words: [player.name, ...player.nicks, ...player.accounts].join('\n').toLowerCase() });
		if (!stat) {
			rows.classList.add('everyone');
			rows.append(...data.players.map(player => row(player, make('span', {}, player.name), make('small', {}, player.nicks.filter(nick => nick !== player.name).join(', ')), make('span', { className: 'when' }, ago(player.last)))));
			return ['Players', box('split', box('', kinds), box('', input, rows))];
		}
		const found = ranking(data, stat, { season: season?.index ?? null, plane }), place = scale(found, stat, 0);
		rows.append(...found.map(({ player, sums, value }, i) => {
			const spot = make('span', { className: 'spot' });
			spot.style.setProperty('--at', place(value));
			return row(player, make('span', { className: 'quiet' }, i + 1), make('span', {}, player.name), make('b', {}, stat.show(value)), spot, make('small', {}, ...stat.about(sums).map(mood)));
		}));
		const words = [season?.name ?? 'All Time', plane === null ? null : PLANES[plane]].filter(Boolean).join(', ');
		return ['Players', box('split', box('', kinds, seasonPicks(data, season, key => to({ time: key ?? 'all' }), 'All Time'), planePicks(plane, plane => to({ plane }))),
			box('', head(stat.name, words), input, found.length ? rows : make('p', { className: 'quiet' }, 'Nobody has played enough for this yet.')))];
	},
};

// a replay starts a little before the moment itself
const watch = (stem, tick) => ({ f: stem + '.pb', t: tick === undefined ? null : Math.max(0, tick - 60) });

async function gamePage(data, stem) {
	const game = await oneGame(stem);
	document.title = 'Game - Altistats';
	if (!game) return [make('p', { className: 'quiet' }, 'The stats of this game are not here yet. A new game needs a few minutes.'), box('tabs', link(watch(stem), { className: 'button' }, 'Watch Replay'))];
	document.title = `${mapName(game.map)} ${game.left} - ${game.right} - Altistats`;
	const known = new Set(data.players.map(({ name }) => name)), season = data.seasons.find(({ name }) => name === game.season), started = new Date(game.start * 1000);
	const person = (name, team) => (known.has(name) ? link({ p: 'players', player: name }, { className: COLOURS[team] ?? 'quiet' }, name) : make('span', { className: COLOURS[team] ?? 'quiet' }, name ?? 'Somebody'));
	const top = box('banner', picture(game), box('', make('h2', {}, mapName(game.map)), make('p', {}, started.toLocaleDateString('en', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' }), ', ', timeOf(game.start)),
		make('p', {}, clock(game.ticks), ' long, ', season ? link({ p: 'games', season: season.key }, {}, game.season) : game.season)), points(game), link(watch(stem), { className: 'button' }, 'Watch Replay'));

	const side = team => make('table', { className: 'side ' + COLOURS[team] },
		make('tr', {}, make('th', {}, teamName(team) + ' Team', game.winner === team ? make('b', {}, 'Won') : null), ...['Kills', 'Deaths', 'Goals', 'Points'].map(name => make('th', {}, name)), make('th', { title: 'Share of all the time of possession, both teams together' }, 'Ball')),
		...game.players.filter(player => player.team === team).map(({ name, plane, perks, kills, deaths, goals, points, ball }) => make('tr', {},
			make('td', {}, box('who', PICTURES[plane] ? make('img', { className: 'flew', src: `home/planes/${PICTURES[plane]}-${seen(team, [3, 4])}.webp`, alt: PLANES[plane], title: PLANES[plane] }) : null, person(name),
				make('span', { className: 'perks' }, ...perks.filter(perk => PERKS[perk]).map(perk => make('img', { src: `home/perks/${perk}.webp`, alt: PERKS[perk], title: PERKS[perk] }))))),
			make('td', { className: 'good' }, kills), make('td', { className: 'bad' }, deaths), make('td', {}, goals || ''), make('td', {}, points || ''), make('td', {}, Math.round(ball ?? 0) + '%'))));

	return [top, box('sides', side(3), side(4)), goalLine(game, stem), box('sides under', box('', head('Goals and Chat'), saidIn(game, stem, person)),
		box('numbers', head('Whole Game'), duel('Time of Possession', game, 'ball', clock), duel('Kills', game, 'kills'), head('Who Killed Who'), ...killsOf(game, person)))];
}

// the goals with the points after each
function withPoints(game) {
	const sum = { 3: 0, 4: 0 };
	return game.parts.map(part => {
		if (part.team) sum[part.team] += part.points;
		return { ...part, left: sum[3], right: sum[4] };
	});
}

// how much each team had of something in the whole game, as a bar between two numbers
function duel(name, game, key, show = number) {
	const [red, blue] = [0, 1].map(team => game.parts.reduce((all, part) => all + part[key][team], 0)), bar = make('i', { className: red + blue ? '' : 'none' });
	bar.style.setProperty('--part', red + blue ? red / (red + blue) : 0.5);
	return make('p', { className: 'duel' }, make('small', {}, name), make('span', {}, show(red)), bar, make('span', {}, show(blue)));
}

// the whole game as a line, with a mark for each goal
function goalLine(game, stem) {
	return game.parts.length ? box('line', ...game.parts.map(part => {
		const mark = link(watch(stem, part.tick), { className: COLOURS[part.team] ?? '', title: `${clock(part.tick)} ${part.team ? `${part.name} scored` : 'Sudden Death'}`, 'aria-label': `Watch ${clock(part.tick)}` });
		mark.style.setProperty('--at', Math.min(1, part.tick / game.ticks));
		return mark;
	})) : null;
}

function killsOf(game, person) {
	const count = new Map(game.kills.map(([killer, victim, kills]) => [killer + ' ' + victim, kills])), most = Math.max(1, ...count.values());
	const grid = team => {
		const killers = game.players.filter(player => player.team === team), victims = game.players.filter(player => player.team !== team);
		const killed = (by, who) => by.reduce((all, a) => all + who.reduce((sum, b) => sum + (count.get(a.index + ' ' + b.index) ?? 0), 0), 0);
		const cell = (killer, victim) => {
			const kills = killed([killer], [victim]), element = make('td', { title: `${killer.name} killed ${victim.name}: ${kills}` }, kills || '');
			element.style.setProperty('--much', kills / most);
			return element;
		};
		return box('', make('table', { className: 'killed' }, make('tr', {}, make('th', {}, make('small', {}, teamName(team) + ' killed')), ...victims.map(victim => make('th', {}, person(victim.name, victim.team))), make('th', {}, 'All')),
			...killers.map(killer => make('tr', {}, make('th', {}, person(killer.name, team)), ...victims.map(victim => cell(killer, victim)), make('td', { className: 'sum' }, killed([killer], victims)))),
			make('tr', {}, make('th', {}, 'All'), ...victims.map(victim => make('td', { className: 'sum' }, killed(killers, [victim]))), make('td', { className: 'sum' }, killed(killers, victims)))));
	};
	return [grid(3), grid(4)];
}

function saidIn(game, stem, person) {
	const lines = [...game.chat, ...withPoints(game).map(part => ({ ...part, goal: true }))].sort((a, b) => a.tick - b.tick);
	if (!lines.length) return make('p', { className: 'quiet' }, 'Nobody scored or said anything.');
	const time = tick => link(watch(stem, tick), { className: 'quiet', title: 'Watch this moment' }, clock(tick));
	return make('ol', { className: 'said' }, ...lines.map(line => (line.goal
		? make('li', { className: 'goal' }, link(watch(stem, line.tick), { className: 'over', title: 'Watch this moment', 'aria-label': `Watch ${clock(line.tick)}` }), make('span', { className: 'quiet' }, clock(line.tick)),
			make('span', { className: 'what' }, ...(line.team ? [person(line.name, line.team), line.points > 1 ? ` scored ${line.points} points` : ' scored'] : ['Sudden Death'])), line.team ? points(line) : null)
		: make('li', {}, time(line.tick), make('span', {}, person(line.name, line.team), ': ', line.text)))));
}

async function playerPage(data, name, query) {
	const player = data.players.find(player => player.name === name);
	if (!player) return ['Players', make('p', { className: 'quiet' }, 'There is no player with this name.')];
	document.title = `${name} - Altistats`;
	const season = seasonOf(data, query.get('season')), plane = planeFrom(query), filter = { season: season?.index ?? null, plane }, inGames = query.get('view') === 'games';
	const stat = STATS.find(({ key, aside }) => key === query.get('stat') && !aside) ?? STATS.find(({ key }) => key === 'kd');
	const me = { p: 'players', player: name, view: inGames ? 'games' : null, season: season?.key, plane, stat: query.get('stat') }, sums = sumsOf(data, filter).get(player.index) ?? { won: 0, played: 0, kills: 0, deaths: 0, alive: 0 };
	const about = (title, ...parts) => make('p', {}, title, make('b', {}, ...parts.map(mood)));
	const nicks = player.nicks.filter(nick => nick !== name), few = nicks.slice(0, 3).join(', ');
	const top = box('about', make('h2', {}, name), about('Games', [number(sums.won), 'good'], ` won of ${number(sums.played)}`), about('Kills and Deaths', [number(sums.kills), 'good'], ' / ', [number(sums.deaths), 'bad']), about('Time Played', number(Math.round(sums.alive / HOUR)), ' hours'),
		nicks.length ? make('p', { title: nicks.join(', ') }, nicks.length > 1 ? 'Nicknames' : 'Nickname', nicks.length > 3 ? make('details', {}, make('summary', {}, few, make('small', {}, ` and ${nicks.length - 3} more`)), nicks.slice(3).join(', ')) : make('b', {}, few)) : null);
	const chosen = [season?.name, PLANES[plane]].filter(Boolean).join(', ');
	const tabs = box('tabs', tab({ ...me, view: null }, !inGames, 'Stats'), tab({ ...me, view: 'games' }, inGames, 'Games'), chosen ? chip(chosen, () => go(address({ ...me, season: null, plane: null }), true)) : null,
		player.accounts.length ? make('small', { className: 'accounts' }, player.accounts.length > 1 ? 'Account IDs ' : 'Account ID ', ...player.accounts.map(id => make('code', {}, id))) : null);
	if (inGames) {
		const state = { ...listFrom(query, data), flier: name };
		list = { ...state, with: [name, ...state.with] };
		return ['Players', top, tabs, ...await gamesWith(state, me, { fixed: name })];
	}
	const line = (title, one, filter, values, on) => {
		const found = ranking(data, one, filter), at = found.findIndex(other => other.player === player), to = { ...me, ...values };
		return link(to, { className: 'stat', onclick: chooses(to), 'aria-current': on }, make('span', {}, title), make('b', {}, at < 0 ? '-' : one.show(found[at].value)), found.length > 1 ? strip(found, one, player) : make('i'), make('small', {}, at < 0 ? '' : `#${at + 1} of ${found.length}`));
	};
	const field = (one, ...parts) => {
		const to = { ...me, season: one === season ? null : one.key }, element = document.createElementNS('http://www.w3.org/2000/svg', 'a');
		element.setAttribute('href', address(to));
		if (one === season) element.setAttribute('aria-current', true);
		element.addEventListener('click', chooses(to));
		element.append(...parts);
		return element;
	};
	const key = (name, label) => make('small', { className: 'key ' + name }, label), title = (name, ...more) => box('title', make('h3', {}, name), ...more);
	const played = await latestGames(data, player, season, plane, game => playersOf(game).includes(name) && flewPlane(game, { flier: name, plane }, [name]), 6).catch(() => []);
	return ['Players', top, tabs, box('facts',
		box('', title('Against Everyone', make('small', {}, 'better is to the right')), ...STATS.filter(({ aside }) => !aside).map(one => line(one.name, one, filter, { stat: one.key }, one === stat))),
		box('', title(stat.name, key('mine', name), key('middle', 'typical player'), link({ p: 'players', stat: stat.key, time: season?.key ?? 'all', plane }, { className: 'right' }, 'Ranking')), overTime(byMonth(data, player, stat, plane), stat, name, season, field) ?? make('p', { className: 'quiet' }, 'Not enough games yet.')),
		box('', title('By Plane', make('small', {}, stat.name)), ...[['All Planes', null], ...PLANES.map((name, i) => [name, i])].map(([title, one]) => line(title, stat, { ...filter, plane: one }, { plane: one }, one === plane))),
		box('', title('Latest Games'), played.length ? make('ol', { className: 'latest' }, ...played.map(game => playerGame(game, name))) : make('p', { className: 'quiet' }, 'No games found.'))), planesByMonth(flownByMonth(data, player, season), name)];
}

function planesByMonth({ months, planes }, name) {
	if (!planes.length) return null;
	const most = Math.max(...planes.flatMap(({ counts }) => counts)), when = month => new Date(month + '-15T12:00');
	const table = make('table', { className: 'flights' }, make('tr', {}, make('th'), ...months.map((month, i) => make('th', {}, when(month).toLocaleDateString('en', { month: 'short' }), make('small', {}, !i || month.endsWith('-01') ? month.slice(0, 4) : '')))),
		...planes.map(({ name: title, plane, counts }) => make('tr', {}, make('th', { title }, make('img', { src: `home/planes/${PICTURES[plane]}.webp`, alt: '' }), title), ...counts.map((count, i) => {
			const cell = make('td', { title: count ? `${title}, ${when(months[i]).toLocaleDateString('en', { month: 'long', year: 'numeric' })}: ${number(count)} game${count === 1 ? '' : 's'}` : '' }, count || '');
			cell.style.setProperty('--much', count ? .15 + .85 * count / most : 0);
			return cell;
		}))));
	return box('hangar', box('title', make('h3', {}, 'Planes by Month'), make('small', {}, 'games')), box('wide', table));
}

// the player's own team comes first, in its color
function playerGame(game, name) {
	const mine = game.red.includes(name) ? 3 : 4, sides = [['red', game.left], ['blue', game.right]], [own, other] = mine === 3 ? sides : sides.reverse();
	const ending = result(game, name), plane = planeOf(game, name);
	return make('li', {}, link(pageOf(game.stem), { className: 'over', 'aria-label': `${mapName(game.map)}, ${ending}` }), picture(game), make('span', {}, mapName(game.map)),
		plane === null ? make('i') : make('img', { className: 'flew', src: `home/planes/${PICTURES[plane]}-${seen(mine, [3, 4])}.webp`, alt: PLANES[plane], title: PLANES[plane] }),
		make('small', { className: 'mates ' + own[0] }, game[own[0]].filter(mate => mate !== name).join('  ')), make('span', { className: { Won: 'good', Lost: 'bad' }[ending] ?? '' }, ending), make('b', { className: 'points' }, ...[own, other].map(([colour, score]) => make('i', { className: colour }, score))), make('small', {}, ago(game.start)));
}

// a click that asks for a new tab or window
const opensElsewhere = event => event.button || event.ctrlKey || event.metaKey || event.shiftKey;

// the colours of the two teams on these pages, when others are chosen; text needs lighter ones
function showTeams() {
	for (const [name, team] of [['red', 3], ['blue', 4]]) {
		const { field } = teamOf(team, [3, 4]), set = (what, value) => (colourChoice().on ? document.documentElement.style.setProperty(what, value) : document.documentElement.style.removeProperty(what));
		set(`--${name}`, `color-mix(in srgb, ${field} 60%, #fff)`);
		set(`--${name}-field`, field);
		set(`--${name}-mark`, `color-mix(in srgb, ${field} 85%, #fff)`);
	}
}

// --- the address, and going from one page to another ---

const labelOf = element => [element.tagName, element.parentElement.className, element.getAttribute('aria-label') ?? (element.querySelector('span, text') ?? element).textContent].join();
// way: 'back' by the browser's own buttons, 'new' by a link, 'stay' by a choice on the same page
async function show(way) {
	const query = new URLSearchParams(location.search), file = query.get('f');
	hideTip();
	// the page scrolls on a phone, and its window on a computer
	const scrolls = [$('home').parentElement, document.scrollingElement];
	if (shown !== null && !$('start').hidden) places.set(shown, scrolls.map(element => element.scrollTop));
	if (file) {
		if (viewer.source() !== file) await viewer.open(file, query.has('t') ? Number(query.get('t')) || 0 : null);
		if (!$('pick').hidden) drawPick();
		return;
	}
	const back = way === 'back' || (!$('player').hidden && shown === location.search);
	if (!$('player').hidden) viewer.close();
	$('problem').hidden = true;
	const held = way === 'stay' && $('home').contains(document.activeElement) ? labelOf(document.activeElement) : null;
	await draw();
	// the page is made anew: the keyboard goes on from the same choice
	if (held) [...$('home').querySelectorAll('a, button, select, input')].find(element => labelOf(element) === held)?.focus({ preventScroll: true });
	if (way === 'stay' || shown !== location.search) return;
	const place = back && places.get(shown);
	scrolls.forEach((element, i) => (element.scrollTop = place ? place[i] : 0));
}

// fills the page; the same page again stays as it is, so that it is still at the same place after a replay
export async function draw() {
	const query = new URLSearchParams(location.search), page = pages[query.get('p')] ? query.get('p') : 'home', turn = ++drawing;
	for (const item of document.querySelectorAll('#start nav a')) item.dataset.page === (page === 'game' ? 'games' : page) ? item.setAttribute('aria-current', 'page') : item.removeAttribute('aria-current');
	if (shown === location.search) return $('home').classList.remove('busy');
	$('home').classList.add('busy');
	try {
		const [title, ...parts] = await pages[page](query);
		if (turn !== drawing) return;
		$('startTitle').textContent = title;
		$('home').replaceChildren(...parts.filter(Boolean));
		// on a phone these are one line that scrolls
		for (const row of $('home').querySelectorAll('.picks')) row.scrollLeft = (row.querySelector('[aria-current="true"]')?.offsetLeft ?? 0) - row.offsetLeft - 60;
		for (const wide of $('home').querySelectorAll('.wide')) wide.scrollLeft = wide.scrollWidth;
		shown = location.search;
	} catch (error) {
		console.error(error);
		if (turn !== drawing) return;
		shown = null;
		$('home').replaceChildren(make('p', { className: 'quiet' }, 'The games could not be loaded. Try again in a moment, or use the '), make('a', { href: '/' }, 'old site'));
	}
	$('home').classList.remove('busy');
}

// stay: a choice on the same page, which keeps its place in the history and on the screen
function go(where, stay = false) {
	const url = where === '?' ? location.pathname : where;
	history[stay ? 'replaceState' : 'pushState'](null, '', url);
	show(stay ? 'stay' : 'new');
}

// --- next to a replay ---

let picked = null;
async function drawPick() {
	const data = await totals(), now = viewer.source()?.replace(/\.pb$/, '');
	picked ??= { season: data.seasons[0].key, plane: null, with: [], ...list };
	const change = values => { picked = values; drawPick(); };
	const { filters, list: days } = await listOf({ ...picked, month: null, day: null }, change, { now, replay: true });
	const content = $('pick').querySelector('.content');
	content.replaceChildren(filters, days);
	content.querySelector('.now')?.scrollIntoView({ block: 'center' });
}
export function togglePick(on) {
	if (!on) return;
	picked = null;
	drawPick().catch(error => console.warn('No list of games', error));
}

// the game that was played after this one: in the same list, if it is in it
export async function ended(on) {
	$('next').hidden = true;
	const file = viewer.source();
	if (!on || !file) return;
	const stem = file.replace(/\.pb$/, ''), all = await around(stem).catch(() => []);
	const state = picked ?? list, like = all.filter(game => (!state.map || game.map === state.map) && (state.with ?? []).every(name => playersOf(game).includes(name)) && flewPlane(game, state, state.with ?? []));
	const found = like.some(game => game.stem === stem) ? like : all, next = found[found.findIndex(game => game.stem === stem) - 1];
	if (!next || viewer.source() !== file) return;
	$('next').href = address({ f: next.stem + '.pb' });
	$('next').title = `${mapName(next.map)}, ${timeOf(next.start)}`;
	$('next').hidden = false;
}

// for a replay: each player's page and rating before the game, by name, and what each goal was worth
export async function about(stem) {
	const game = await oneGame(stem);
	return game && {
		people: new Map(game.people.map(([name, player, rating]) => [name, { page: address({ p: 'players', player }), rating }])),
		goals: new Map(game.parts.map(({ tick, team, points }) => [`${tick} ${team}`, points])),
	};
}

// to the page of the game that plays, or home from a file of one's own
export const leave = () => go(viewer.source() ? address(pageOf(viewer.source().replace(/\.pb$/, ''))) : '?');

export function start(given) {
	viewer = given;
	make = given.make;
	showTeams();
	onColours(() => {
		showTeams();
		// the names of the teams are on the page of a game
		shown = null;
		if (!$('start').hidden) draw();
	});
	addEventListener('popstate', () => show('back'));
	// links to another page of this one don't load it again
	document.addEventListener('click', event => {
		const to = event.target.closest('a[href^="?"]');
		if (!to || event.defaultPrevented || opensElsewhere(event)) return;
		event.preventDefault();
		go(to.getAttribute('href'));
	});
	// the numbers of a game come from the server: they are asked for when the mouse gets to its link
	document.addEventListener('pointerover', event => {
		const stem = new URLSearchParams(event.target.closest('a[href^="?p=game&"]')?.getAttribute('href')).get('game');
		if (stem) oneGame(stem).catch(() => {});
	});
	if (!new URLSearchParams(location.search).has('f') || !$('problem').hidden) draw();
}
