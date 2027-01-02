// The games and the players' totals that make-data.py writes, and the stats worked out from them.
const FRESH_MS = 3 * 60e3;
export const HOUR = 30 * 3600;
export const PLANES = ['Loopy', 'Bomber', 'Whale', 'Biplane', 'Miranda'];

const kept = new Map();
async function read(name) {
	const response = await fetch(name);
	if (!response.ok) throw new Error(`${name}: ${response.status}`);
	return response.json();
}
// asks again after a while, for the games that were played since; until then and when that fails the last answer stays
function fresh(name, prepare) {
	const last = kept.get(name);
	if (last && performance.now() - last.at < FRESH_MS) return last.answer;
	const answer = read(name).then(prepare).catch(error => {
		if (last) return last.answer;
		kept.delete(name);
		throw error;
	});
	kept.set(name, { at: performance.now(), answer });
	return answer;
}

export const servers = () => read('/api/listings');
export const recent = () => fresh('data/recent.json', games => games);

const short = name => name.toLowerCase().replace(/^season /, '').replace(/\W+/g, '-');
export const totals = () => fresh('data/totals.json', ({ seasons, months, players, totals: rows, games = [], ticks = 0 }) => ({
	played: { games: games.reduce((sum, count) => sum + count, 0), hours: Math.round(ticks / HOUR) },
	seasons: seasons.map((name, index) => ({ name, index, key: short(name) })),
	months,
	players: players.map(([name, nicks, last, accounts = []], index) => ({ name, nicks, last, accounts, index })),
	rows,
	tables: new Map(),
}));

const dayOf = start => new Date(start * 1000).toLocaleDateString('sv');
const gamesOf = season => fresh(`data/games-${season}.json`, games => games.map(([stem, map, start, ticks, left, right, winner, red, blue, redPlanes, bluePlanes]) =>
	({ stem, map, start, ticks, left, right, winner, red, blue, redPlanes, bluePlanes, season, day: dayOf(start) })));
// one game for its page; null when its numbers are not there yet
export const oneGame = stem => fresh(`data/game/${encodeURIComponent(stem)}.json`, ({ points: [left, right], players, parts, kills, chat, ...game }) => ({
	...game, left, right, kills,
	players: players.map(([name, team, plane, red, green, blue, kills, deaths, goals, points, ball], index) => ({ name, team, plane, perks: [red, green, blue], kills, deaths, goals, points, ball, index })),
	parts: parts.map(([tick, team, name, points, ballRed, ballBlue, killsRed, killsBlue]) => ({ tick, team, name, points, ball: [ballRed, ballBlue], kills: [killsRed, killsBlue] })),
	chat: chat.map(([tick, name, team, text]) => ({ tick, name, team, text })),
})).catch(error => {
	if (error.message.endsWith('404')) return null;
	throw error;
});
// newest first; without a season all of them
export async function games(season) {
	if (season) return gamesOf(season.index);
	const { seasons } = await totals();
	return (await Promise.all(seasons.map(({ index }) => gamesOf(index)))).flat().sort((a, b) => b.start - a.start);
}
// the season that a game is in, and its games
export async function around(stem) {
	for (const season of (await totals()).seasons) {
		const found = await gamesOf(season.index);
		if (found.some(game => game.stem === stem)) return found;
	}
	return [];
}

// --- stats ---

const FIELDS = ['kills', 'deaths', 'goals', 'alive', 'ball', 'teamkills', 'played', 'won'];
const hours = ticks => (ticks / HOUR).toFixed(1) + 'h';
const count = (value, mood) => [value.toLocaleString(), mood];
const fixed = digits => value => value.toFixed(digits);
const percent = value => Math.round(value * 100) + '%';
// enough: for a rank; wide: all seasons together; aside: only in the rankings, not on the page of a player
const anHour = sums => sums.alive >= HOUR;
export const STATS = [
	{ key: 'kill', name: 'Time per Kill', low: true, value: s => s.alive / s.kills / 30, show: v => v.toFixed(1) + 's', about: s => [count(s.kills, 'good'), ' in ' + hours(s.alive)], enough: s => anHour(s) && s.kills > 0 },
	{ key: 'death', name: 'Time per Death', value: s => s.alive / s.deaths / 30, show: v => v.toFixed(1) + 's', about: s => [count(s.deaths, 'bad'), ' in ' + hours(s.alive)], enough: s => anHour(s) && s.deaths > 0 },
	{ key: 'kd', name: 'Kills per Death', value: s => s.kills / s.deaths, show: fixed(2), about: s => [count(s.kills, 'good'), ' / ', count(s.deaths, 'bad')], enough: (s, wide, plane) => s.deaths > 0 && s.kills >= (!wide ? 100 : plane ? 250 : 1000) },
	{ key: 'goals', name: 'Goals per 10 Minutes', value: s => s.goals / s.alive * 18000, show: fixed(1), about: s => [count(s.goals, 'good'), ' in ' + hours(s.alive)], enough: anHour },
	{ key: 'ball', name: 'Time with Ball', value: s => s.ball / s.alive, show: percent, about: s => [hours(s.ball) + ' of ' + hours(s.alive)], enough: anHour },
	{ key: 'ballgoals', name: 'Goals per 10 Minutes with Ball', value: s => s.goals / s.ball * 18000, show: fixed(1), about: s => [count(s.goals, 'good'), ' in ' + hours(s.ball)], enough: s => s.ball >= HOUR / 2 },
	{ key: 'won', name: 'Win Rate', value: s => s.won / s.played, show: percent, about: s => [count(s.won, 'good'), ' of ' + s.played.toLocaleString()], enough: (s, wide, plane) => s.played >= (!wide ? (plane ? 10 : 25) : plane ? 50 : 100) },
	{ key: 'time', aside: true, name: 'Time Played', value: s => s.alive, show: hours, about: s => [s.played.toLocaleString() + ' games'], enough: s => s.alive > 0 },
	// the most are first, which is neither good nor bad
	{ key: 'teamkills', aside: true, name: 'Teamkills per Hour', value: s => s.teamkills / s.alive * HOUR, show: fixed(2), about: s => [count(s.teamkills, 'bad'), ' in ' + hours(s.alive)], enough: (s, wide, plane) => s.teamkills > 0 && s.alive >= (wide && !plane ? 20 : 1) * HOUR },
];

// every player's sums; season, month and plane are numbers, and null is all of them
export function sumsOf(data, { season = null, month = null, plane = null }) {
	const key = [season, month, plane].join();
	if (!data.tables.has(key)) {
		const table = new Map();
		for (const [player, flown, inSeason, inMonth, ...values] of data.rows) {
			if ((season !== null && season !== inSeason) || (month !== null && month !== inMonth) || (plane !== null && plane !== flown)) continue;
			if (!table.has(player)) table.set(player, Object.fromEntries(FIELDS.map(name => [name, 0])));
			const sums = table.get(player);
			FIELDS.forEach((name, i) => (sums[name] += values[i]));
		}
		data.tables.set(key, table);
	}
	return data.tables.get(key);
}

// the players with enough games for this stat, the best first
export function ranking(data, stat, filter) {
	const key = [stat.key, filter.season, filter.month, filter.plane].join();
	if (!data.tables.has(key)) {
		const wide = (filter.season ?? null) === null && (filter.month ?? null) === null, plane = (filter.plane ?? null) !== null;
		const list = [...sumsOf(data, filter)].filter(([, sums]) => stat.enough(sums, wide, plane)).map(([player, sums]) => ({ player: data.players[player], sums, value: stat.value(sums) }));
		data.tables.set(key, list.sort((a, b) => (stat.low ? a.value - b.value : b.value - a.value)));
	}
	return data.tables.get(key);
}

// the newest games of a player, asking only for the seasons they can be in
export async function latestGames(data, player, season, plane, wanted, count) {
	const newest = new Map();
	for (const [who, flown, one, month] of data.rows) if (who === player.index && (season ? one === season.index : true) && (plane === null || flown === plane)) newest.set(one, Math.min(month, newest.get(one) ?? month));
	let found = [];
	for (const [one, month] of [...newest].sort(([, a], [, b]) => a - b)) {
		if (found.length === count && data.months[month] < found.at(-1).day.slice(0, 7)) break;
		found = [...found, ...(await gamesOf(one)).filter(wanted)].sort((a, b) => b.start - a.start).slice(0, count);
	}
	return found;
}

// games per month by the plane flown longest, from the player's first month to the last
export function flownByMonth(data, player, season) {
	const mine = data.rows.filter(([who, , one]) => who === player.index && (!season || one === season.index)), flown = new Map();
	for (const [, plane, , month, ...values] of mine) flown.set(`${plane} ${month}`, (flown.get(`${plane} ${month}`) ?? 0) + values[FIELDS.indexOf('played')]);
	const numbers = mine.map(([, , , month]) => month), last = Math.min(...numbers), months = mine.length ? Array.from({ length: Math.max(...numbers) - last + 1 }, (_, i) => Math.max(...numbers) - i) : [];
	return { months: months.map(month => data.months[month]), planes: PLANES.map((name, plane) => ({ name, plane, counts: months.map(month => flown.get(`${plane} ${month}`) ?? 0) })).filter(({ counts }) => counts.some(Boolean)) };
}

// month by month, oldest first, a month with two seasons twice: the player's value and the one in the middle of everybody's
export function byMonth(data, player, stat, plane) {
	const times = new Map(data.rows.filter(([, , season]) => data.seasons[season].name.startsWith('Season')).map(([, , season, month]) => [month * 100 + season, { season, month }]));
	return [...times].sort(([a], [b]) => b - a).map(([, { season, month }]) => {
		const found = ranking(data, stat, { season, month, plane });
		return { season: data.seasons[season], month: data.months[month], value: found.find(one => one.player === player)?.value ?? null, middle: found.length > 4 ? found[found.length >> 1].value : null };
	});
}
