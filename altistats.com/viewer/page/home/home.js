// The home page on altistats.com: games, players and their stats around the viewer. main.js starts it.
import { around, games, oneGame, planesByMonth, PLANES, ranking, recent, servers, STATS, sumsOf, totals } from './data.js';
import { choice as colourChoice, onColours, seen, teamOf } from '../js/colours.js';
import { hideTip, ladderTimes, online, spread } from './charts.js';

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
let refresh = null;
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
const tab = (values, on, label) => link(values, { className: 'button', 'aria-pressed': on }, label);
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
		make('span', { className: 'when' }, names.length === 1 ? (wonBy(game, names[0]) ? 'Won' : 'Lost') : timeOf(game.start)),
		link(watch(game.stem), { className: 'button play' }, 'Watch'));
}

// a part per day; more days follow when the end comes into view
function gameList(found, options = {}) {
	const { names = [], now } = options, element = box('days'), end = box('more');
	const year = new Date().getFullYear();
	let next = 0;
	const more = until => {
		const parts = [];
		while (next < found.length && next < until) {
			const { day } = found[next], from = next;
			while (next < found.length && found[next].day === day) next++;
			const played = found.slice(from, next);
			parts.push(head(dayName(day, !day.startsWith(year)), games1(played.length) + (names.length === 1 ? `, ${played.filter(game => wonBy(game, names[0])).length} won` : '')), make('ol', { className: 'games' }, ...played.map(game => gameRow(game, options))));
		}
		end.before(...parts);
		if (next >= found.length) end.remove();
	};
	element.append(end);
	more(Math.max(AT_ONCE, found.findIndex(game => game.stem === now) + 20));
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

const seasonChoices = (data, all) => [['', [...(all ? [['all', all]] : []), ...data.seasons.filter(({ name }) => name.startsWith('Season')).map(({ key, name }) => [key, name])]], ['Cups', data.seasons.filter(({ name }) => !name.startsWith('Season')).map(({ key, name }) => [key, name])]];
const seasonOf = (data, key) => data.seasons.find(season => season.key === key) ?? null;
const MONTH = /^\d{4}-\d{2}$/;

// reads what a list should show from an address
function listFrom(query, data) {
	const key = query.get('season');
	return { season: key === 'all' ? 'all' : (seasonOf(data, key) ?? data.seasons[0]).key, map: query.get('map'), month: query.get('month'), day: query.get('day'), with: query.getAll('with') };
}

// the choices above a list and the games they leave; change gets the new choices
async function listOf(state, change, { fixed, now, replay } = {}) {
	const data = await totals(), all = await games(state.season === 'all' ? null : seasonOf(data, state.season) ?? data.seasons[0]);
	const names = fixed ? [fixed, ...state.with] : state.with;
	const maps = [...new Set(all.map(({ map }) => map))].sort();
	const some = all.filter(game => (!state.map || game.map === state.map) && names.every(name => playersOf(game).includes(name)));
	const found = some.filter(({ day }) => (state.day ? day === state.day : !state.month || day.startsWith(state.month)));
	const set = values => change({ ...state, ...values });
	const filters = box('filters',
		choice('Season', state.season, seasonChoices(data, 'All Seasons'), season => set({ season, month: null, day: null, map: null })),
		choice('Map', state.map ?? '', [['', [['', 'Any Map'], ...maps.map(map => [map, mapName(map)])]]], map => set({ map })),
		...state.with.map(name => make('button', { className: 'chip', title: 'Remove', onclick: () => set({ with: state.with.filter(other => other !== name) }) }, name)),
		state.day || state.month ? make('button', { className: 'chip', title: 'Remove', onclick: () => set({ month: null, day: null }) }, state.day ? dayName(state.day) : monthName(state.month)) : null,
		playerSearch(data, names.length ? 'Add a player' : 'Find a player', names, name => set({ with: [...state.with, name] })));
	return { filters, some, found, names, set, list: gameList(found, { names, now, replay }) };
}

function calendar(some, state, set) {
	const months = [...new Set(some.map(({ day }) => day.slice(0, 7)))], month = state.month ?? state.day?.slice(0, 7) ?? months[0] ?? new Date().toISOString().slice(0, 7);
	const counts = new Map();
	for (const { day } of some) counts.set(day, (counts.get(day) ?? 0) + 1);
	const first = new Date(month + '-01T12:00'), long = new Date(first.getFullYear(), first.getMonth() + 1, 0).getDate(), most = Math.max(...counts.values(), 1);
	const days = Array.from({ length: long }, (_, i) => {
		const day = `${month}-${String(i + 1).padStart(2, '0')}`, played = counts.get(day);
		const cell = make('button', { disabled: !played, 'aria-pressed': day === state.day, title: played ? `${dayName(day)}: ${games1(played)}` : '', onclick: () => set(day === state.day ? { day: null } : { day, month }) }, i + 1, played ? make('i', {}, played) : null);
		cell.style.setProperty('--much', 0.1 + (0.4 * (played ?? 0)) / most);
		return cell;
	});
	const played = [...counts].filter(([day]) => day.startsWith(month)).reduce((sum, [, count]) => sum + count, 0);
	return make('details', { className: 'calendar', open: !matchMedia('(max-width: 800px)').matches }, make('summary', {}, 'Calendar'),
		box('month', choice('Month', month, [['', (months.includes(month) ? months : [month, ...months]).map(key => [key, monthName(key)])]], key => set({ month: key, day: null })), played === some.length ? null : make('small', {}, games1(played))),
		box('grid', ...['S', 'M', 'T', 'W', 'T', 'F', 'S'].map(name => make('span', {}, name)), ...Array.from({ length: first.getDay() }, () => make('span')), ...days));
}

async function gamesWith(state, change, options) {
	const { filters, some, found, names, set, list: days } = await listOf(state, change, options);
	const won = names.length === 1 && found.length ? `, ${number(found.filter(game => wonBy(game, names[0])).length)} won` : '';
	return [filters, box('split', box('', calendar(some, state, set), make('p', { className: 'quiet' }, games1(found.length) + won)), days)];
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
	return day ? make('ol', { className: 'best' }, most('Closest', game => sum(game) - 100 * Math.abs(game.left - game.right)), most('Highest Score', sum), most('Longest', game => game.ticks)) : null;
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
	refresh = setInterval(() => document.hidden || $('start').hidden || fill(), 60e3);
	return [head('Servers', 'players now'), now, head('Players Online', 'last 3 days'), chart];
}

const pages = {
	async home() {
		const data = await totals(), [latest, times] = await Promise.all([games(data.seasons[0]), recent().catch(() => [])]);
		const few = latest.slice(0, 14);
		document.title = 'Altistats';
		return ['Altistats', box('two', box('', best(latest), head('Latest Games', few[0] ? dayName(few[0].day) : '', link({ p: 'games' }, { className: 'button right' }, `All ${games1(data.games).replace('games', 'Games')}`)), make('ol', { className: 'games brief' }, ...few.map(game => gameRow(game, {})))),
			box('', ...serverPart(), head('Ladder Times', 'last 3 months'), ladderTimes(times)))];
	},
	async games(query) {
		list = listFrom(query, await totals());
		document.title = 'Games - Altistats';
		return ['Games', ...await gamesWith(list, values => go(address({ p: 'games', ...values }), true))];
	},
	async game(query) {
		return ['Games', ...await gamePage(await totals(), query.get('game') ?? '')];
	},
	async players(query) {
		const data = await totals(), name = query.get('player');
		if (name) return playerPage(data, name, query);
		document.title = 'Players - Altistats';
		const stat = STATS.find(({ key }) => key === query.get('stat'));
		const time = query.get('time') ?? data.seasons[0].key, plane = query.has('plane') ? Number(query.get('plane')) : null, kept = { p: 'players', time: query.get('time'), plane: query.get('plane') };
		const tabs = box('tabs', tab({ ...kept, stat: null }, !stat, 'Everyone'), ...STATS.map(({ key, name }) => tab({ ...kept, stat: key }, key === stat?.key, name)));
		const input = make('input', { type: 'search', placeholder: 'Find a player', 'aria-label': 'Find a player', spellcheck: false });
		const rows = make('ol', { className: 'rank' });
		const filterRows = () => {
			const words = input.value.trim().toLowerCase();
			for (const row of rows.children) row.hidden = !row.words.includes(words);
		};
		input.oninput = filterRows;
		const row = (player, ...parts) => Object.assign(make('li', {}, link({ p: 'players', player: player.name }, { className: 'over', 'aria-label': player.name }), ...parts), { words: [player.name, ...player.nicks].join('\n').toLowerCase() });
		if (!stat) {
			rows.classList.add('everyone');
			rows.append(...data.players.map(player => row(player, make('span', {}, player.name), make('small', {}, player.nicks.filter(nick => nick !== player.name).join(', ')), make('span', { className: 'when' }, ago(player.last)))));
			return ['Players', tabs, box('filters', input), rows];
		}
		const season = seasonOf(data, time), month = MONTH.test(time) ? data.months.indexOf(time) : -1;
		const found = ranking(data, stat, { season: season?.index ?? null, month: month < 0 ? null : month, plane });
		const [seasons, cups] = seasonChoices(data, 'All Time');
		const change = values => go(address({ p: 'players', stat: stat.key, time: query.get('time'), plane, ...values }), true);
		rows.append(...found.map(({ player, sums, value }, i) => row(player, make('span', { className: 'quiet' }, i + 1), make('span', {}, player.name), make('b', {}, stat.show(value)), make('small', {}, ...stat.about(sums).map(mood)))));
		return ['Players', tabs, box('filters', choice('When', time, [seasons, cups, ['Months', data.months.map(key => [key, monthName(key)])]], time => change({ time })), choice('Plane', String(plane ?? ''), planeChoices, plane => change({ plane })), input),
			found.length > 2 ? spread(found, stat, player => go(address({ p: 'players', player: player.name }))) : null, found.length ? rows : make('p', { className: 'quiet' }, 'Nobody has played enough for this yet.')];
	},
};
const planeChoices = [['', [['', 'All Planes'], ...PLANES.map((name, i) => [String(i), name])]]];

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
	const view = query.get('view') ?? 'planes', me = { p: 'players', player: name };
	// the numbers at the top follow the choice of the view: a plane on By Season, a season on the others
	const bySeason = view === 'seasons', season = bySeason ? null : seasonOf(data, query.get('season')), plane = bySeason && query.get('plane') ? Number(query.get('plane')) : null;
	const all = sumsOf(data, { season: season?.index ?? null, plane }).get(player.index) ?? { won: 0, played: 0, kills: 0, deaths: 0 };
	const last = season ? (await games(season)).find(game => playersOf(game).includes(name))?.start : player.last;
	const flownLast = plane === null ? null : planesByMonth(data, player.index).find(({ planes }) => planes.some(one => one.plane === plane))?.month;
	const about = (title, ...parts) => make('p', {}, title, make('b', {}, ...parts.map(mood)));
	const nicks = player.nicks.filter(nick => nick !== name), few = nicks.slice(0, 3).join(', ');
	const top = box('about', make('h2', {}, name), about('Games', [number(all.won), 'good'], ' won, ', [number(all.played - all.won), 'bad'], ' lost'), about('Kills and Deaths', [number(all.kills), 'good'], ' / ', [number(all.deaths), 'bad']), about('Last Played', plane !== null ? (flownLast ? monthName(flownLast) : '-') : last ? ago(last) : '-'),
		nicks.length ? make('p', { title: nicks.join(', ') }, nicks.length > 1 ? 'Nicknames' : 'Nickname', nicks.length > 3 ? make('details', {}, make('summary', {}, few, make('small', {}, ` and ${nicks.length - 3} more`)), nicks.slice(3).join(', ')) : make('b', {}, few)) : null);
	const stats = view === 'planes' || view === 'seasons';
	const tabs = box('tabs', tab({ ...me, season: season?.key }, stats, 'Stats'), tab({ ...me, view: 'games', season: season?.key }, view === 'games', 'Games'), tab({ ...me, view: 'flown', season: season?.key }, view === 'flown', 'Planes'));
	const pickSeason = () => choice('Season', season?.key ?? 'all', seasonChoices(data, 'All Time'), season => go(address({ ...me, view: query.get('view'), season: season === 'all' ? null : season }), true));
	if (view === 'games') {
		const state = { ...listFrom(query, data), season: query.get('season') ? listFrom(query, data).season : 'all' };
		list = { ...state, with: [name, ...state.with] };
		return ['Players', top, tabs, ...await gamesWith(state, values => go(address({ ...me, view, ...values }), true), { fixed: name })];
	}
	if (view === 'flown') {
		tabs.append(make('span', { className: 'gap' }), pickSeason());
		return ['Players', top, tabs, flown(data, player, season?.index)];
	}
	tabs.append(make('span', { className: 'gap' }), tab({ ...me, season: season?.key }, !bySeason, 'By Plane'), tab({ ...me, view: 'seasons' }, bySeason, 'By Season'),
		bySeason ? choice('Plane', String(plane ?? ''), planeChoices, plane => go(address({ ...me, view, plane }), true)) : pickSeason());
	// a cup that the player wasn't in would only be an empty tile
	const flownIn = new Set(data.rows.filter(([who]) => who === player.index).map(([, , index]) => index));
	const parts = bySeason ? [['All Time', { season: null, plane }], ...data.seasons.filter(({ index, name }) => name.startsWith('Season') || flownIn.has(index)).map(({ index, name }) => [name, { season: index, plane }])]
		: [[season?.name ?? 'Overall', { season: season?.index ?? null, plane: null }], ...PLANES.map((name, i) => [name, { season: season?.index ?? null, plane: i }])];
	return ['Players', top, tabs, box('sheet', ...STATS.map(stat => make('section', {}, make('h3', {}, stat.name), box(bySeason ? 'tiles seasons' : 'tiles', ...parts.map(([title, filter]) => tile(data, player, stat, title, filter))))))];
}

// from red for the last rank to green for the first
function tile(data, player, stat, title, filter) {
	const found = ranking(data, stat, filter), at = found.findIndex(one => one.player === player);
	if (at < 0) return make('div', { className: 'tile none' }, make('span', {}, title), make('b', {}, '-'));
	const { value, sums } = found[at], season = data.seasons[filter.season]?.key ?? 'all';
	const element = link({ p: 'players', stat: stat.key, time: season, plane: filter.plane }, { className: stat.plain ? 'tile plain' : 'tile', title: 'See the ranking' }, make('span', {}, title), make('b', {}, stat.show(value)), make('small', {}, ...stat.about(sums).map(mood)), make('small', {}, make('em', {}, `#${at + 1}`), ` of ${found.length}`));
	element.style.setProperty('--good', found.length > 1 ? 1 - at / (found.length - 1) : 1);
	return element;
}

function flown(data, player, season) {
	const months = planesByMonth(data, player.index, season), most = Math.max(1, ...months.flatMap(({ planes }) => planes.map(({ played }) => played)));
	if (!months.length) return make('p', { className: 'quiet' }, 'No games found.');
	return make('ol', { className: 'flown' }, ...months.map(({ month, planes }) => make('li', {}, make('span', {}, monthName(month)), box('', ...planes.map(({ plane, played, won }) => {
		const part = make('span', { className: 'plane', title: `${PLANES[plane]}: ${games1(played)}, ${won} won` }, make('img', { src: `home/planes/${PICTURES[plane]}.webp`, alt: PLANES[plane] }), make('b', {}, played), make('small', {}, Math.round((100 * won) / played) + '% won'));
		part.style.setProperty('--much', played / most);
		return part;
	})))));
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
	await draw();
	if (way === 'stay' || shown !== location.search) return;
	const place = back && places.get(shown);
	scrolls.forEach((element, i) => (element.scrollTop = place ? place[i] : 0));
}

// fills the page; the same page again stays as it is, so that it is still at the same place after a replay
export async function draw() {
	const query = new URLSearchParams(location.search), page = pages[query.get('p')] ? query.get('p') : 'home', turn = ++drawing;
	for (const item of document.querySelectorAll('#start nav a')) item.dataset.page === (page === 'game' ? 'games' : page) ? item.setAttribute('aria-current', 'page') : item.removeAttribute('aria-current');
	if (shown === location.search) return;
	$('home').classList.add('busy');
	try {
		clearInterval(refresh);
		const [title, ...parts] = await pages[page](query);
		if (turn !== drawing) return;
		$('startTitle').textContent = title;
		$('home').replaceChildren(...parts.filter(Boolean));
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
	picked ??= { season: data.seasons[0].key, with: [], ...list };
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
	const state = picked ?? list, like = all.filter(game => (!state.map || game.map === state.map) && (state.with ?? []).every(name => playersOf(game).includes(name)));
	const found = like.some(game => game.stem === stem) ? like : all, next = found[found.findIndex(game => game.stem === stem) - 1];
	if (!next || viewer.source() !== file) return;
	$('next').href = address({ f: next.stem + '.pb' });
	$('next').title = `${mapName(next.map)}, ${timeOf(next.start)}`;
	$('next').hidden = false;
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
