// The page: opens replays, keeps the time, and fills the windows around the match.
import { isPlane, Match, SPECTATORS, TICKS } from './match.js';
import { ReplayError } from './pb.js';
import { hdPossible, loadArt, perkPictures, setHd } from './art.js';
import { choice, choose, COLOURS, onColours, setTeams, teamOf } from './colours.js';
import { EndScreen } from './end.js';
import { Sound } from './sound.js';
import { View, ZOOM_MAX, ZOOM_MIN } from './view.js';

const $ = id => document.getElementById(id);
// where the replays are, and the page that Exit goes to with the replay's name behind it (without one: the start of this page)
// and another viewer, for the buttons that open the same moment there, and the script of a home page with a list of games
const { replays: REPLAYS, exit: EXIT, old: OLD, home: HOME } = document.documentElement.dataset;
const SPEEDS = [[0.25, '1/4x'], [0.5, '1/2x'], [1, '1x'], [2, '2x'], [4, '4x']];
const IDLE_MS = 2500;
const LEVELS = ['Full', 'Planes Only', 'None'];
const CAMERAS = [['chase', 'Chase'], ['ball', 'Ball'], ['free', 'Free'], ['map', 'Whole Map']];
const DISPLAYS = [['names', 'Player names'], ['bars', 'Bars', 'Throttle, health and energy'], ['keys', 'Held keys', 'Only newer files have them'], ['trail', 'Ball trail'], ['people', 'Player list'], ['kills', 'Kill log'], ['latest', 'Chat'], ['hd', 'HD pictures'], ['smooth', 'Smooth lag', 'Takes out the jumps of players with a slow connection. The ring shows where they were before']];
// [the keys, what they do]; a list of names is one row
const KEY_HELP = {
	Time: [[['Space'], 'Play or pause'], [['J', 'L'], '\u2153 second back or forward'], [['Shift', 'J', 'L'], '2 seconds back or forward'], [['[', ']'], '10 seconds back or forward'], [[',', '.'], 'One frame back or forward'], [['-', '+'], 'Slower or faster']],
	'Jump To': [[['G'], 'Next goal'], [['V'], 'Next kill'], [['N'], 'Next bookmark'], [['Shift'], 'Hold it for the one before'], [['B'], 'Set or remove a bookmark']],
	Camera: [[['C'], 'Follow the ball or a plane'], [['Z', 'X'], 'Previous or next player'], [['1', '9'], 'Follow this player'], [['F'], 'Whole map'], [['\u2190', '\u2191', '\u2193', '\u2192'], 'Move'], [['PgUp', 'PgDn'], 'Zoom'], [['Home'], 'Normal zoom']],
	'Show or Hide': [[['Tab'], 'Scoreboard'], [['T'], 'Goals and chat'], [['S'], 'Player list'], [['E'], 'Bars'], [['O'], 'Held keys'], [['U'], 'Hide more of the UI'], [['Esc'], 'Menu, or close a window'], [['M'], 'Sound'], [['H'], 'This window']],
	Mouse: [[['Drag'], 'Move'], [['Wheel'], 'Zoom; press it for normal zoom'], [['Click'], 'Follow a plane']],
	Touch: [[['Tap'], 'Pause, or follow a plane'], [['Swipe'], 'Back or forward (moves the map if the camera is Free)'], [['Pinch'], 'Zoom']],
};
// the colours for behind the match that the game offers, too
const FLAT = [['own', "Map's Own"], ['#595c61', 'Grey'], ['#000000', 'Black'], ['#1a1a1c', 'Charcoal'], ['#333336', 'Dark'], ['#8c8c8f', 'Silver'], ['#4a5568', 'Cobalt'], ['#1f4f52', 'Teal'], ['#26492c', 'Forest'], ['#5c4521', 'Bronze'], ['#52202e', 'Wine'], ['#33295e', 'Indigo']];
const KILL_LINES = 8;
const KILL_TICKS = 12 * TICKS;
const CHAT_LINES = 10;
const CHAT_TICKS = 20 * TICKS;
const LEAD_GOAL = 4 * TICKS;
const LEAD_KILL = 2 * TICKS;
const LEAD_CLICK = TICKS / 2;
const MOST_BOOKMARKS = 100;
const SWIPE = 30 * TICKS;
const MOST_FILE = 100e6;
const MOST_MARKS = 300;
const MOST_LINES = 2000;

const view = new View($('screen'));
const shown = { names: true, people: true, bars: true, keys: false, kills: true, latest: true, trail: true, hd: hdPossible, smooth: true };
const sound = new Sound(view);
const end = new EndScreen($('end'), make, view, sound);
let match = null;
let art = null;
let tick = 0;
let playing = false;
let speed = 1;
let camera = 'ball';
let followed = null;
let lastFollowed = null;
let source = null;
let asked = null;
let home = null;
let hadEnded = false;
let loading = 0;
const keys = new Set();
const written = new Map();
const perks = new Map();
let story = [];
let bookmarks = [];
let seeking = null;

// --- small helpers ---

function make(tag, props = {}, ...children) {
	const element = document.createElement(tag);
	for (const [name, value] of Object.entries(props)) {
		if (name === 'team') {
			element.style.setProperty('--team', teamOf(value).colour);
			element.style.setProperty('--field', teamOf(value).field);
		} else if (name in element) element[name] = value;
		else element.setAttribute(name, value);
	}
	element.append(...children.filter(child => child !== null && child !== undefined));
	return element;
}

// fills a part of the page again only when what it shows has changed
function fill(element, shows, children) {
	const key = JSON.stringify(shows);
	if (written.get(element) === key) return false;
	written.set(element, key);
	element.replaceChildren(...children());
	return true;
}

const coloured = (text, team) => make('i', { team }, text);
const clock = seconds => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`;
const timeOf = at => clock(at / TICKS);
const press = (button, on) => button.setAttribute('aria-pressed', on);

// --- opening ---

async function open(load, from = null, start = null) {
	const turn = ++loading;
	asked = from;
	$('problem').hidden = true;
	$('start').classList.add('opening');
	try {
		const opened = await Match.open(await load());
		setTeams(opened.teams);
		const pictures = await loadArt(opened);
		if (turn !== loading) return;
		art = pictures;
		match = opened;
		source = from;
		$('leave').textContent = EXIT && source ? 'Back to Game Stats' : 'Back to Home';
		begin(start);
	} catch (error) {
		if (turn === loading) giveUp(error);
	}
	if (turn === loading) $('start').classList.remove('opening');
}

// back to the start page
function close() {
	loading++;
	match = source = asked = null;
	sound.quiet();
	$('player').hidden = true;
	$('start').hidden = false;
	$('start').classList.remove('opening');
}

function giveUp(error) {
	const file = asked;
	console.error(error);
	close();
	asked = file;
	home?.draw();
	$('problem').textContent = error instanceof ReplayError ? error.message : 'This replay could not be shown.';
	$('problem').hidden = false;
}

const openFile = file => open(() => {
	if (file.size > MOST_FILE) throw new ReplayError('This file is too big for a replay.');
	return file.arrayBuffer();
});

const openLink = (name, start) => open(async () => {
	const response = await fetch(REPLAYS + encodeURIComponent(name));
	if (!response.ok) throw new ReplayError('That match is not here (any more).');
	return response.arrayBuffer();
}, name, start);

function begin(start) {
	$('start').hidden = true;
	$('player').hidden = false;
	written.clear();
	perks.clear();
	view.open(match, art);
	match.smoothing = shown.smooth;
	end.open(match);
	showBackdrop();
	sound.quiet();
	view.resize();
	$('title').textContent = match.mapName;
	document.title = `${match.mapName} - Altitude Replays`;
	$('total').textContent = timeOf(match.length - 1);
	$('timeline').setAttribute('aria-valuemax', Math.floor(match.length / TICKS));
	$('share').hidden = !source;
	showMarks();
	setLevel(0);
	followed = lastFollowed = null;
	setCamera(hasBall() ? 'ball' : 'map');
	Object.assign(view.camera, view.wholeMap());
	if (camera !== 'map') view.camera.zoom = normalZoom();
	story = [...match.chat, ...match.goals].sort((a, b) => a.tick - b.tick);
	jump(start ?? match.firstFlight - TICKS);
	bookmarks = source ? rememberedBookmarks() : [];
	showBookmarks();
	setSpeed(1);
	setPlaying(true);
}

function showMarks() {
	$('marks').replaceChildren(...match.goals.slice(0, MOST_MARKS).map(goal => {
		const mark = goalMark(goal.team);
		mark.style.left = (100 * goal.tick) / (match.length - 1) + '%';
		mark.setAttribute('aria-label', describeGoal(goal));
		mark.onclick = () => jump(goal.tick - LEAD_CLICK);
		return mark;
	}));
}

// after another choice of colours everything with the colour of a team is made again
onColours(async () => {
	showColours();
	const now = art;
	await now?.recolour();
	if (!match || art !== now) return;
	written.clear();
	end.drawn = false;
	showMarks();
});

// the ball in the scorer's colour, with a line down to the moment on the timeline
function goalMark(team) {
	const mark = make('canvas', { width: 40, height: 56 });
	const context = mark.getContext('2d');
	context.fillStyle = teamOf(team).colour;
	context.fillRect(19, 38, 2, 18);
	context.beginPath();
	context.arc(20, 20, 17, 0, 7);
	context.fill();
	context.fillStyle = '#fff';
	context.beginPath();
	context.arc(20, 20, 15, 0, 7);
	context.fill();
	context.translate(20, 20);
	context.scale(0.75, 0.75);
	art.team(team).draw(context, 'mine/0');
	return mark;
}

const hasBall = () => match.goals.length > 0 || match.mapName.startsWith('ball');

function describeGoal(goal) {
	const [scorer, ...helpers] = goal.players;
	return `${timeOf(goal.tick)}  ${scorer?.name ?? teamOf(goal.team).name} scored${helpers.length ? `, assist ${helpers.map(person => person.name).join(', ')}` : ''}  ${Object.values(goal.points).join(' - ')}`;
}

async function listMatches() {
	const response = await fetch(REPLAYS + 'index.json');
	if (!response.ok) return;
	const rows = (await response.json()).map(entry => {
		const go = () => (location.href = '?f=' + encodeURIComponent(entry.file));
		const points = Object.entries(entry.points ?? {}).flatMap(([team, value], i) => [i ? '  ' : '', make('span', { style: `color:${teamOf(team).colour}` }, String(value))]);
		return make('tr', { tabIndex: 0, onclick: go, onkeydown: event => event.key === 'Enter' && go() }, make('td', {}, entry.map), make('td', { className: 'score' }, ...points), make('td', {}, clock(entry.seconds)),
			make('td', { className: 'names' }, entry.players.join(', ')), make('td', {}, new Date(entry.date).toLocaleDateString()));
	});
	$('matches').replaceChildren(make('table', {}, make('tr', {}, ...['Map', 'Score', 'Length', 'Players', 'Date'].map(title => make('th', {}, title))), ...rows));
}

// --- time ---

function setPlaying(on) {
	if (on && tick >= match.length - 1) tick = 0;
	playing = on;
	$('play').textContent = on ? 'Pause' : 'Play';
}

function setSpeed(value) {
	speed = value;
	$('speed').textContent = SPEEDS.find(([known]) => known === value)[1];
}

function changeSpeed(step) {
	const at = SPEEDS.findIndex(([value]) => value === speed) + step;
	if (SPEEDS[at]) setSpeed(SPEEDS[at][0]);
}

const jump = to => (tick = Math.min(match.length - 1, Math.max(0, to)));

function step(count) {
	setPlaying(false);
	jump(Math.floor(tick) + count);
}

function jumpTo(moments, lead, next) {
	const starts = moments.map(moment => Math.max(0, moment.tick - lead));
	const found = next ? starts.find(start => start > tick + 1) : starts.findLast(start => start < tick - (playing ? TICKS / 2 : 1));
	if (found !== undefined) jump(found);
	else if (!next && lead) jump(0);
}

let before = performance.now();
function everyFrame(now) {
	const passed = Math.min(250, now - before);
	before = now;
	if (match) {
		try {
			if (playing && !seeking) {
				jump(tick + (passed / 1000) * TICKS * speed);
				if (tick >= match.length - 1) setPlaying(false);
			}
			view.look(tick);
			moveCamera(passed);
			const ended = end.update(tick, playing);
			$('player').classList.toggle('ended', ended);
			if (ended !== hadEnded) home?.ended(ended);
			hadEnded = ended;
			view.side = camera === 'chase' ? match.person(followed, tick)?.team : undefined;
			if (!ended) view.draw(followed);
			fillWindows();
			sound.update(match, view.scene.index, camera === 'chase' ? followed : null, playing && speed <= 2);
		} catch (error) {
			giveUp(error);
		}
	}
	requestAnimationFrame(everyFrame);
}

// --- camera ---

function setCamera(mode) {
	if (camera === 'map' && mode !== 'free' && mode !== 'map') view.camera.zoom = Math.max(view.camera.zoom, normalZoom());
	camera = mode;
	if (mode === 'chase') {
		const here = players().map(person => person.id);
		lastFollowed = followed = [followed, lastFollowed].find(id => here.includes(id)) ?? here[0] ?? null;
	}
	if (mode === 'ball' || mode === 'map') followed = null;
	$('camera').textContent = CAMERAS.find(([known]) => known === mode)[1];
}

function follow(id) {
	followed = id;
	setCamera('chase');
}

// as much of the map as the game shows
// 1 in a link: as much as the game's window of 1280 x 720 shows, as in autotude's viewer
const linkZoom = () => Math.min(view.width / 1280, view.height / 720);
// 100% on the zoom button, the same for every match
const fullZoom = () => Math.max(view.width / 1280, view.height / 720, 0.5);
// what the players of this match saw: a server can show more of the map
const normalZoom = () => fullZoom() / match.viewSizeAt(tick);

function moveCamera(passed) {
	const pushed = (900 * passed) / 1000 / view.camera.zoom;
	const x = keys.has('ArrowRight') - keys.has('ArrowLeft');
	const y = keys.has('ArrowUp') - keys.has('ArrowDown');
	if (x || y) {
		setCamera('free');
		view.camera.x += x * pushed;
		view.camera.y += y * pushed;
	}
	if (camera === 'map') glide(view.wholeMap(), passed);
	else if (camera !== 'free') {
		const target = camera === 'ball' ? view.ball() : view.planeOf(followed);
		if (target) glide(target, passed);
	}
	view.keepInside(view.camera);
}

// the camera catches up smoothly instead of jumping to whom it follows
function glide(target, passed) {
	const place = view.camera;
	const far = Math.hypot(target.x - place.x, target.y - place.y) > 1600;
	const part = far && !target.zoom ? 1 : 1 - Math.exp(-passed * 0.01);
	place.x += (target.x - place.x) * part;
	place.y += (target.y - place.y) * part;
	if (target.zoom) place.zoom += (target.zoom - place.zoom) * part;
}

function zoomAt(x, y, factor) {
	const place = view.camera;
	if (camera === 'map') setCamera('free');
	const under = view.toMap(x, y);
	place.zoom = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, place.zoom * factor));
	if (camera !== 'free') return;
	const now = view.toMap(x, y);
	place.x += under.x - now.x;
	place.y += under.y - now.y;
}

const zoom = factor => zoomAt(view.width / 2, view.height / 2, factor);

const players = () => match.peopleAt(tick).filter(person => person.team !== SPECTATORS).sort((a, b) => a.team - b.team || a.id - b.id);
const spectators = () => match.peopleAt(tick).filter(person => person.team === SPECTATORS);

function followNext(back) {
	const list = players();
	if (!list.length) return;
	const now = list.findIndex(person => person.id === followed);
	follow(list[(now + (back ? -1 : 1) + list.length) % list.length].id);
}

// --- windows ---

function fillWindows() {
	const planes = new Map(view.scene.objects.filter(isPlane).map(plane => [plane.owner, plane]));
	for (const [id, plane] of planes) perks.set(id, perkPictures(plane));
	fillScore();
	$('people').hidden = !shown.people || !$('board').hidden;
	if (!$('people').hidden) fillPeople(planes);
	fillKills();
	if ($('chat').hidden) fillLatest();
	else fillChat();
	if (!$('board').hidden) fillBoard();
	$('player').classList.toggle('idle', isIdle());
	$('knob').style.left = (100 * tick) / Math.max(1, match.length - 1) + '%';
	$('played').textContent = timeOf(tick);
	$('timeline').setAttribute('aria-valuenow', Math.floor(tick / TICKS));
	$('timeline').setAttribute('aria-valuetext', timeOf(tick));
	const zoomed = Math.round((100 * view.camera.zoom) / fullZoom());
	$('zoom').textContent = `Zoom ${zoomed}%`;
	$('zoom').classList.toggle('changed', zoomed !== Math.round(100 / match.viewSizeAt(tick)));
	$('zoom').classList.toggle('full', zoomed === 100);
	const watched = camera === 'chase' && match.person(followed, tick);
	$('watched').textContent = watched ? 'Chasing ' + watched.name : '';
	view.covered = $('bar').offsetHeight;
	document.documentElement.style.setProperty('--bar', view.covered + 'px');
}

function fillScore() {
	const points = match.pointsAt(tick);
	const left = match.clockAt(tick);
	const warmup = match.phaseAt(tick) === 1;
	const wins = match.winsAt(tick);
	fill($('score'), [points, left, warmup, wins], () => (warmup ? [make('span', { className: 'clock' }, 'Warmup')] : [
		...Object.entries(points).map(([team, value]) => make('span', { style: `color:${teamOf(Number(team)).colour}` }, String(value))),
		wins ? make('span', { className: 'clock sudden' }, 'Sudden Death', make('small', {}, `First to ${wins} wins`)) : left === null ? null : make('span', { className: 'clock' }, clock(left)),
	].filter(Boolean)));
	$('score').hidden = !$('score').childElementCount;
}

function fillPeople(planes) {
	const list = players();
	const watching = spectators();
	const points = match.pointsAt(tick);
	const statsOf = match.statsAt(tick);
	const content = $('people').querySelector('.content');
	const names = people => people.map(({ id, name, team }) => [id, name, team]);
	fill(content, [names(list), names(watching), points, followed, list.map(person => statsOf(person.id).slice(0, 3))], () => {
		const rows = [];
		for (const team of new Set(list.map(person => person.team))) {
			rows.push(make('div', { className: 'team', team }, make('span', {}, teamOf(team).name), make('span', {}, String(points[team] ?? ''))));
			for (const person of list.filter(other => other.team === team)) {
				const [kills, assists, deaths] = statsOf(person.id);
				rows.push(make('button', { className: 'person', team, onclick: () => follow(person.id), 'aria-pressed': person.id === followed, 'data-player': person.id, title: assists === null ? 'Kills, deaths' : 'Kills, assists, deaths' },
					make('span', { className: 'name' }, person.name), make('span', { className: 'kills' }, String(kills)), assists === null ? null : make('span', {}, String(assists)), make('span', { className: 'deaths' }, String(deaths))));
			}
		}
		if (watching.length) rows.push(make('div', { className: 'watching' }, make('b', {}, `Spectators(${watching.length}): `), watching.map(person => person.name).join(', ')));
		return rows;
	});
	for (const row of content.querySelectorAll('[data-player]')) {
		row.classList.toggle('dead', !planes.has(Number(row.dataset.player)));
	}
}

function fillKills() {
	$('kills').hidden = !shown.kills || !$('board').hidden;
	const recent = [...match.kills, ...match.goals].filter(entry => entry.tick <= tick && entry.tick > tick - KILL_TICKS).sort((a, b) => a.tick - b.tick).slice(-KILL_LINES);
	fill($('kills'), recent, () => recent.map(entry => {
		const line = make('li', {}, ...(entry.players ? goalText(entry) : killText(entry)));
		line.onclick = () => jump(entry.tick - LEAD_CLICK);
		return line;
	}));
}

function killText(kill) {
	const victim = coloured(kill.victim.name, kill.victim.team);
	if (kill.killer) return [coloured(kill.killer.name, kill.killer.team), ' killed ', victim];
	return kill.turretTeam ? [coloured('Turret', kill.turretTeam), ' killed ', victim] : ['Crash: ', victim];
}

function goalText(goal) {
	const [scorer, ...helpers] = goal.players;
	return [scorer ? coloured(scorer.name, scorer.team) : coloured(teamOf(goal.team).name, goal.team), ' scored', ...helpers.flatMap((person, i) => [i ? ', ' : ', assist ', coloured(person.name, person.team)])];
}

function chatLine(line, ...start) {
	if (!line.name) return make('li', { className: 'server' }, ...start, 'Server: ' + line.text);
	const tag = line.team === SPECTATORS ? '[Spectator] ' : line.teamOnly ? `[${teamOf(line.team).name}] ` : '';
	return make('li', {}, ...start, coloured(`${tag}${line.name}: `, line.team), make('span', { className: line.teamOnly ? 'quiet' : '' }, line.text));
}

function fillLatest() {
	$('latest').hidden = !shown.latest || !$('board').hidden;
	const recent = match.chat.filter(line => line.tick <= tick && line.tick > tick - CHAT_TICKS).slice(-CHAT_LINES);
	fill($('latest'), recent, () => recent.map(line => chatLine(line)));
}

function wanted(line) {
	if (line.players) return $('chatGoals').checked;
	if (!line.name) return $('chatServer').checked;
	if (line.team === SPECTATORS) return $('chatSpec').checked;
	return line.teamOnly ? $('chatTeam').checked : $('chatAll').checked;
}

function fillChat() {
	$('latest').hidden = true;
	const lines = story.filter(line => line.tick <= tick && wanted(line)).slice(-MOST_LINES);
	const box = $('lines');
	const atEnd = !written.has(box) || box.scrollHeight - box.scrollTop - box.clientHeight < 30;
	const changed = fill(box, [lines.length, lines.at(-1)?.tick], () => lines.map(line => {
		const time = make('time', {}, timeOf(line.tick));
		const row = line.players ? make('li', { className: 'goal' }, time, ...goalText(line), make('b', {}, Object.values(line.points).join(' - '))) : chatLine(line, time);
		row.onclick = () => jump(line.tick - LEAD_CLICK);
		return row;
	}));
	if (changed && atEnd) box.scrollTop = box.scrollHeight;
}

// only in recordings with the server's own numbers, once the round is over
const ROUND = [['damageDealt', 'Damage', 'Damage dealt: 100 is one whole plane', Math.round], ['damageReceived', 'Taken', 'Damage taken: 100 is one whole plane', Math.round],
	['damageToBuildings', 'Buildings', 'Damage to buildings', Math.round], ['possession', 'Ball', 'Time with the ball', value => timeOf(value * TICKS)],
	['longestLife', 'Life', 'Longest life', value => timeOf(value * TICKS)], ['killStreak', 'Streak', 'Most kills in one life', String], ['multikill', 'Multi', 'Best multikill', String]];

function fillBoard() {
	const awardsOf = match.awardsAt(tick);
	const counted = match.statsAt(tick);
	const statsOf = id => {
		const { assists, experience } = awardsOf?.(id) ?? {};
		return counted(id).map((value, column) => value ?? (column === 1 ? assists : column === 5 ? experience : null) ?? null);
	};
	const list = players().map(person => ({ person, stats: statsOf(person.id), round: awardsOf?.(person.id) ?? {}, chosen: perks.get(person.id) ?? perkPictures(end.planeOf(person.id)) }));
	const points = match.pointsAt(tick);
	const watching = spectators().map(person => person.name);
	const crashesOf = match.crashesAt(tick);
	fill($('board').querySelector('.content'), [list, points, watching, match.serverAt(tick), list.map(({ person }) => crashesOf(person.id))], () => {
		const teams = [...new Set(list.map(({ person }) => person.team))];
		const goals = hasBall();
		const has = column => list.some(({ stats }) => stats[column] !== null);
		const extra = ROUND.filter(([name]) => list.some(({ round }) => (name === 'damageToBuildings' ? round[name] : round[name] !== undefined)));
		const header = team => make('div', { team }, make('b', {}, teamOf(team).name), `${list.filter(({ person }) => person.team === team).length} Players`, make('b', {}, String(points[team] ?? '')));
		const table = team => make('table', {}, make('tr', {}, make('th', {}, 'Name'), ...(goals ? [make('th', {}, 'Goals'), make('th', { title: 'Goal assists' }, 'Assists')] : []),
			make('th', {}, 'Kills'), has(1) ? make('th', { title: 'Kill assists' }, 'Helped') : null, make('th', {}, 'Deaths'), make('th', { title: 'Deaths without an enemy' }, 'Crashes'), ...extra.map(([, label, title]) => make('th', { title }, label)), make('th', { className: 'perks' }, 'Perks'), has(5) ? make('th', {}, 'XP') : null, has(6) ? make('th', {}, 'Ping') : null),
		...list.filter(({ person }) => person.team === team).sort((a, b) => (goals ? b.stats[3] - a.stats[3] : 0) || b.stats[0] - a.stats[0]).map(({ person, stats, round, chosen }) => make('tr', { team },
			make('td', {}, person.name), ...(goals ? [make('td', {}, String(stats[3])), make('td', {}, String(stats[4]))] : []), make('td', { className: 'kills' }, String(stats[0])), has(1) ? make('td', { className: 'assists' }, String(stats[1] ?? '')) : null,
			make('td', { className: 'deaths' }, String(stats[2])), make('td', { className: 'crashes' }, String(crashesOf(person.id))), ...extra.map(([name, , , show]) => make('td', { className: 'round' }, round[name] === undefined ? '' : String(show(round[name])))), make('td', { className: 'perks' }, ...chosen.map(perk => art.common.icon(perk, 28))),
			has(5) ? make('td', { className: 'xp' }, String(stats[5])) : null, has(6) ? make('td', { className: 'ping' }, person.bot ? 'bot' : String(stats[6])) : null)));
		return [make('div', { className: 'teams' }, ...teams.map(header)), make('div', { className: extra.length ? 'lists wide' : 'lists' }, ...teams.map(table)), make('footer', {}, ...aboutServer(watching))];
	});
}

function aboutServer(watching) {
	const server = match.serverAt(tick);
	const words = name => name.replace(/Percent$/, '').replace(/([A-Z])/g, ' $1').toLowerCase().replace(/^./, letter => letter.toUpperCase());
	const value = (name, setting) => (typeof setting === 'boolean' ? (setting ? 'yes' : 'no') : setting + (name.endsWith('Percent') ? '%' : ''));
	const facts = [[watching.length ? `Spectators(${watching.length})` : null, watching.join(', ')], ['Server', server?.name ?? match.server], ['Map', match.mapName], ['Match', server?.matchId], ['Played', match.date?.toLocaleString()]];
	const settings = (server?.settings ?? []).filter(([, setting]) => setting !== '').map(([name, setting]) => [words(name), value(name, setting)]);
	return [...facts.filter(([name, fact]) => name && fact).map(([name, fact]) => make('div', {}, make('b', {}, name + ': '), fact)),
		settings.length ? make('div', {}, ...settings.flatMap(([name, setting], i) => [make('b', {}, `${i ? ', ' : ''}${name}: `), String(setting)])) : null].filter(Boolean);
}

// --- controls ---

function toggle(window, button, on = $(window).hidden) {
	$(window).hidden = !on;
	press($(button), on);
	if (window !== 'show' && on) toggle('show', 'showButton', false);
}

// kept for the next visit; a browser that keeps nothing just starts with the usual ones
function remember(name, value) {
	try {
		localStorage.setItem(name, value);
	} catch {}
}

function remembered(name) {
	try {
		return localStorage.getItem(name);
	} catch {
		return null;
	}
}

function fold(on) {
	$('people').classList.toggle('folded', on);
	$('fold').setAttribute('aria-expanded', !on);
}

function toggleFold() {
	const on = shown.people && !$('people').classList.contains('folded');
	if (!shown.people) setShown('people', true);
	fold(on);
	remember('playersFolded', on);
}

function toggleSound() {
	const on = !sound.volume;
	sound.setVolume(on ? Math.max(1, $('volume').value) / 100 : 0);
	press($('soundButton'), on);
	remember('sound', on);
}

function setShown(name, on) {
	shown[name] = on;
	if (name in view.show) view.show[name] = on;
	$('options').querySelector(`[name=${name}]`).checked = on;
	if (name === 'hd') {
		setHd(on);
		remember('hd', on);
	}
	if (name === 'smooth') {
		match.smoothing = on;
		view.effects.born.clear();
	}
}

// the map's pictures behind the walls, or one plain colour
let flat = 'own';
function setBackdrop(colour, images) {
	flat = colour;
	view.flat = images ? null : colour;
	remember('flat', colour);
	remember('images', images);
	showBackdrop();
}

function showBackdrop() {
	$('images').checked = !view.flat;
	const known = FLAT.find(([colour]) => colour === flat);
	for (const swatch of $('swatches').children) press(swatch, !!view.flat && swatch.dataset.colour === (known ? flat : 'free'));
	$('swatches').firstChild.style.setProperty('--colour', art?.map?.background ?? '#31465f');
	if (!known) $('free').value = flat;
	$('free').parentElement.style.setProperty('--colour', $('free').value);
	$('swatches').hidden = $('swatchName').hidden = !view.flat;
	$('swatchName').textContent = view.flat ? known?.[1] ?? flat.toUpperCase() : '';
}

// everything, only the names and bars at the planes, or only the match; Escape, a click on the match or the button that shows when the mouse moves brings all of it back
let level = 0;
function setLevel(value) {
	level = value;
	if (level) {
		toggle('show', 'showButton', false);
		$('options').close();
	}
	$('player').classList.toggle('bare', level > 0);
	view.bare = level === LEVELS.length - 1;
	if (level) say(matchMedia('(pointer: fine)').matches ? 'Click or press Escape to bring the UI back' : 'Tap to bring the UI back');
	else if ($('notice').textContent.endsWith('the UI back')) say('');
	[...$('levels').querySelectorAll('button')].forEach((button, i) => press(button, i === level));
}

// while a match plays and nobody touches anything, the controls fade away
let lastTouched = 0;
const touched = () => (lastTouched = performance.now());
for (const type of ['pointermove', 'pointerdown', 'keydown', 'wheel']) addEventListener(type, touched);
const isIdle = () => (playing || level) && performance.now() - lastTouched > IDLE_MS && (level || $('show').hidden && $('chat').hidden && ($('pick')?.hidden ?? true) && !$('bar').matches(':hover'));

const fullScreen = () => (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen());
const nextCamera = () => {
	const usable = CAMERAS.map(([mode]) => mode).filter(mode => mode !== 'ball' || hasBall());
	setCamera(usable[(usable.indexOf(camera) + 1) % usable.length]);
};
const leave = () => home ? home.leave() : (location.href = EXIT && source ? EXIT + encodeURIComponent(source.replace(/\.pb$/, '')) : location.pathname);

// the list of games next to the match
function pick(on) {
	$('pick').hidden = !on;
	for (const button of document.querySelectorAll('.games[aria-pressed]')) press(button, on);
	if (on && !$('show').hidden) toggle('show', 'showButton', false);
	home.togglePick(on);
}

// --- the windows with the keys and the options. The start page has both, with only the colours of the options

const openWindow = id => () => {
	if (!$('show').hidden) toggle('show', 'showButton', false);
	if (id === 'options') $(id).querySelector('.close').textContent = match ? 'Options' : 'Team Colors';
	$(id).showModal();
};
const showKeys = openWindow('keys');

function fillColours() {
	const pick = (what, label, more = []) => {
		const select = make('select', { onchange: event => choose(what, Number(event.target.value)) }, ...more, ...COLOURS.map(({ number, name }) => make('option', { value: number }, name)));
		select.name = what;
		return make('label', {}, make('span', {}, label), make('i', { className: 'swatch' }), select);
	};
	$('colours').append(
		make('label', {}, make('input', { type: 'checkbox', onchange: event => choose('on', event.target.checked) }), 'Colorblind team colors'),
		make('fieldset', {}, pick('left', 'Left team'), pick('right', 'Right team'), pick('ball', 'Ball', [make('option', { value: 0 }, 'Automatic')])));
}

function showColours() {
	const now = choice(), window = $('colours');
	window.querySelector('input').checked = now.on;
	window.querySelector('fieldset').disabled = !now.on;
	for (const select of window.querySelectorAll('select')) {
		select.value = now[select.name];
		const number = select.name === 'ball' ? now.ballSeen : now[select.name];
		select.previousElementSibling.style.setProperty('--colour', COLOURS.find(colour => colour.number === number).field);
	}
	document.documentElement.classList.toggle('colorblind', now.on);
}

// a link opens at this moment, and with the camera at this place when it follows nobody
async function shareMoment() {
	if (!source) return;
	const link = new URL(location.pathname, location.origin);
	link.searchParams.set('f', source);
	link.searchParams.set('t', Math.floor(tick));
	if (camera === 'free') {
		const { x, y, zoom } = view.camera;
		for (const [name, value] of Object.entries({ x: x.toFixed(), y: (match.map.height - y).toFixed(), zoom: (zoom / linkZoom()).toFixed(2) })) link.searchParams.set(name, value);
	}
	history.replaceState(null, '', link);
	let copied = true;
	try {
		await navigator.clipboard.writeText(link.href);
	} catch {
		copied = false;
	}
	say(copied ? 'Link to this moment copied' : 'The address now leads to this moment');
}

let noticed;
function say(text) {
	$('notice').textContent = text;
	clearTimeout(noticed);
	noticed = setTimeout(() => ($('notice').textContent = ''), 1800);
}

const gameZoom = () => {
	if (camera === 'map') setCamera('free');
	view.camera.zoom = normalZoom();
};
const back = (event, way) => jump(tick + way * (event.shiftKey ? 2 * TICKS : 10));

function rememberedBookmarks() {
	try {
		return JSON.parse(remembered('bookmarks ' + source)).filter(at => at >= 0 && at < match.length).slice(0, MOST_BOOKMARKS);
	} catch {
		return [];
	}
}

function showBookmarks() {
	$('bookmarks').replaceChildren(...bookmarks.map(at => make('button', { title: 'Bookmark ' + timeOf(at), style: `left:${(100 * at) / Math.max(1, match.length - 1)}%`, onclick: () => jump(at) })));
}

// a second press near a bookmark takes it away
function bookmark() {
	const near = bookmarks.find(at => Math.abs(at - tick) < TICKS / 2);
	if (near === undefined && bookmarks.length >= MOST_BOOKMARKS) return;
	bookmarks = near === undefined ? [...bookmarks, Math.floor(tick)].sort((a, b) => a - b) : bookmarks.filter(at => at !== near);
	if (source) remember('bookmarks ' + source, JSON.stringify(bookmarks));
	showBookmarks();
}

const KEYS = {
	' ': () => setPlaying(!playing),
	k: () => setPlaying(!playing),
	j: event => back(event, -1),
	l: event => back(event, 1),
	',': () => step(-1),
	'.': () => step(1),
	'[': () => jump(tick - 10 * TICKS),
	']': () => jump(tick + 10 * TICKS),
	g: event => jumpTo(match.goals, LEAD_GOAL, !event.shiftKey),
	v: event => jumpTo(match.kills, LEAD_KILL, !event.shiftKey),
	b: bookmark,
	n: event => jumpTo(bookmarks.map(at => ({ tick: at })), 0, !event.shiftKey),
	z: () => followNext(true),
	x: () => followNext(false),
	c: () => setCamera(camera === 'ball' || !hasBall() ? 'chase' : 'ball'),
	f: () => setCamera('map'),
	Home: gameZoom,
	s: toggleFold,
	t: () => toggle('chat', 'chatButton'),
	e: () => setShown('bars', !shown.bars),
	o: () => setShown('keys', !shown.keys),
	u: () => setLevel((level + 1) % LEVELS.length),
	m: toggleSound,
	h: showKeys,
	PageUp: () => zoom(1.15),
	PageDown: () => zoom(1 / 1.15),
	'-': () => changeSpeed(-1),
	'+': () => changeSpeed(1),
	'=': () => changeSpeed(1),
};

function escape() {
	if (level) setLevel(0);
	else if (!$('board').hidden) toggle('board', 'scoresButton', false);
	else if (!$('show').hidden) toggle('show', 'showButton', false);
	else if (!$('chat').hidden) toggle('chat', 'chatButton', false);
	else if (home && !$('pick').hidden) pick(false);
	else toggle('show', 'showButton', true);
}

addEventListener('keydown', event => {
	const key = event.key.length === 1 ? event.key.toLowerCase() : event.key;
	if (document.querySelector('dialog[open]')) return key === 'h' && $('keys').close();
	if (!match || event.ctrlKey || event.metaKey || event.altKey || (key !== 'Escape' && event.target.closest?.('#pick'))) return;
	if (key === 'Escape') escape();
	else if (key === 'Tab') event.repeat || toggle('board', 'scoresButton', true);
	else if (key.startsWith('Arrow')) keys.add(key);
	else if (key >= '1' && key <= '9' && players()[key - 1]) follow(players()[key - 1].id);
	else if (KEYS[key]) KEYS[key](event);
	else return;
	event.preventDefault();
});
addEventListener('keyup', event => {
	keys.delete(event.key);
	if (event.key === 'Tab' && match) toggle('board', 'scoresButton', false);
});
addEventListener('blur', () => keys.clear());

function moveBy(dx, dy) {
	setCamera('free');
	view.camera.x -= dx / view.camera.zoom;
	view.camera.y += dy / view.camera.zoom;
}

// a tap on the match; the same place brings the UI back when it is hidden
function tap(event) {
	const plane = view.planeNear(event.clientX, event.clientY);
	const finger = event.pointerType === 'touch';
	if (level && (finger || !plane)) setLevel(0);
	else if (finger && !$('show').hidden) toggle('show', 'showButton', false);
	else if (plane) follow(plane.owner);
	else if (finger) setPlaying(!playing);
}

const fingers = new Map();
let start = null;
let dragging = false;
$('screen').addEventListener('pointerdown', event => {
	if (event.button === 1) {
		event.preventDefault();
		gameZoom();
		return;
	}
	$('screen').setPointerCapture(event.pointerId);
	fingers.set(event.pointerId, event);
	if (fingers.size === 1) start = event;
	dragging = fingers.size > 1;
	seeking = event.pointerType === 'touch' && camera !== 'free' && fingers.size === 1 ? { tick, x: event.clientX } : null;
	$('screen').classList.add('held');
});
$('screen').addEventListener('pointermove', event => {
	const last = fingers.get(event.pointerId);
	if (!last) return;
	const dx = event.clientX - last.clientX;
	const dy = event.clientY - last.clientY;
	dragging ||= Math.hypot(event.clientX - start.clientX, event.clientY - start.clientY) > (event.pointerType === 'touch' ? 10 : 5);
	if (!dragging) return;
	if (seeking) jump(seeking.tick + ((event.clientX - seeking.x) / view.width) * SWIPE);
	else if (fingers.size === 2) {
		const other = [...fingers.values()].find(finger => finger.pointerId !== event.pointerId);
		const apart = finger => Math.hypot(finger.clientX - other.clientX, finger.clientY - other.clientY);
		if (camera === 'free') moveBy(dx / 2, dy / 2);
		zoomAt((event.clientX + other.clientX) / 2, (event.clientY + other.clientY) / 2, apart(event) / Math.max(1, apart(last)));
	} else moveBy(dx, dy);
	fingers.set(event.pointerId, event);
});
for (const type of ['pointerup', 'pointercancel']) {
	$('screen').addEventListener(type, event => {
		if (!fingers.delete(event.pointerId)) return;
		$('screen').classList.toggle('held', fingers.size > 0);
		seeking = null;
		if (type === 'pointerup' && !dragging && !fingers.size) tap(event);
	});
}
$('screen').addEventListener('wheel', event => {
	event.preventDefault();
	const pixels = event.deltaY * (event.deltaMode === 1 ? 33 : 1);
	zoomAt(event.clientX, event.clientY, Math.exp(-Math.min(300, Math.max(-300, pixels)) * 0.0014));
}, { passive: false });

const tickUnder = event => {
	const box = $('timeline').getBoundingClientRect();
	return Math.min(1, Math.max(0, (event.clientX - box.left) / box.width)) * (match.length - 1);
};
$('timeline').addEventListener('pointerdown', event => {
	if (event.target.closest('#marks canvas, #bookmarks button')) return;
	$('timeline').setPointerCapture(event.pointerId);
	jump(tickUnder(event));
});
$('timeline').addEventListener('pointermove', event => {
	const under = tickUnder(event);
	if (event.buttons) jump(under);
	const near = match.goals.find(goal => Math.abs(goal.tick - under) < match.length / 150);
	$('hover').textContent = near ? describeGoal(near) : timeOf(under);
	$('hover').hidden = false;
	const line = $('timeline').getBoundingClientRect();
	const half = $('hover').offsetWidth / 2 + 4;
	const middle = line.left + (line.width * under) / (match.length - 1);
	$('hover').style.left = Math.max(half, Math.min(view.width - half, middle)) - line.left + 'px';
});
$('timeline').addEventListener('pointerleave', () => ($('hover').hidden = true));


for (const [name, label, title = ''] of DISPLAYS) $(name === 'hd' || name === 'smooth' ? 'pictures' : 'displays').append(make('label', { title }, make('input', { type: 'checkbox', name, checked: shown[name], onchange: event => setShown(name, event.target.checked) }), label));
$('keys').querySelector('.content').append(...Object.entries(KEY_HELP).map(([title, rows]) => make('section', { className: title.toLowerCase() }, make('h3', {}, title),
	make('dl', {}, ...rows.map(([names, does]) => make('div', {}, make('dt', {}, ...names.flatMap((name, i) => [i && names[0] === '1' ? 'to' : null, make('kbd', {}, name)])), make('dd', {}, does)))))));
fillColours();
showColours();
for (const dialog of document.querySelectorAll('dialog')) dialog.onclick = event => (event.target === dialog || event.target.closest('.close')) && dialog.close();
for (const [button, id] of [['keysButton', 'keys'], ['startKeys', 'keys'], ['optionsButton', 'options'], ['startColours', 'options']]) $(button).onclick = openWindow(id);
$('play').onclick = () => setPlaying(!playing);
$('speed').onclick = () => setSpeed(SPEEDS[(SPEEDS.findIndex(([value]) => value === speed) + 1) % SPEEDS.length][0]);
$('camera').onclick = nextCamera;
$('zoom').onclick = gameZoom;
$('levels').append(...LEVELS.map((label, i) => make('button', { onclick: () => setLevel(i) }, label)));
$('scoresButton').onclick = () => toggle('board', 'scoresButton');
$('chatButton').onclick = () => toggle('chat', 'chatButton');
$('showButton').onclick = () => toggle('show', 'showButton');
$('show').addEventListener('click', event => event.target.closest('.content button') && toggle('show', 'showButton', false));
$('full').onclick = fullScreen;
$('back').onclick = () => setLevel(0);
for (const [window, button] of [['chat', 'chatButton'], ['show', 'showButton'], ['board', 'scoresButton']]) $(window).querySelector('.close').onclick = () => toggle(window, button, false);
$('swatches').append(...FLAT.map(([colour, name]) => make('button', { title: name, 'data-colour': colour, style: `--colour:${colour}`, onclick: () => setBackdrop(colour, false) })),
	make('label', { title: 'Any color', 'data-colour': 'free' }, make('input', { id: 'free', type: 'color', value: '#595c61', oninput: event => setBackdrop(event.target.value, false) })));
$('images').onchange = () => setBackdrop(flat, $('images').checked);
if (/^(own|#[0-9a-f]{6})$/.test(remembered('flat') ?? '')) flat = remembered('flat');
if (remembered('images') === 'false') view.flat = flat;
showBackdrop();
if (hdPossible && remembered('hd') === 'false') setShown('hd', false);
if (!hdPossible) $('pictures').querySelector('[name=hd]').parentElement.hidden = true;
$('fold').onclick = toggleFold;
$('soundButton').onclick = toggleSound;
$('volume').value = remembered('volume') ?? 60;
$('volume').oninput = () => {
	remember('volume', $('volume').value);
	if (sound.volume) sound.setVolume(Math.max(1, $('volume').value) / 100);
	else toggleSound();
};
fold(remembered('playersFolded') !== 'false');
// a browser needs a click before it plays sound, so the choice of the last visit starts with the first one
if (remembered('sound') === 'true') addEventListener('pointerup', event => sound.volume || event.target === $('soundButton') || toggleSound(), { once: true });
$('leave').onclick = leave;
for (const button of document.querySelectorAll('.old')) button.onclick = () => {
	const file = source ?? asked;
	location.href = OLD + (file ? '?' + new URLSearchParams({ f: file, ...(source ? { t: Math.floor(tick) } : {}) }) : '');
};
$('share').onclick = shareMoment;
for (const box of document.querySelectorAll('.filters input')) box.onchange = () => written.delete($('lines'));
// a button that keeps the focus would take the next press of the space bar
$('player').addEventListener('click', event => event.target.closest('#pick') || document.activeElement.blur());

// --- files ---

$('open').onclick = () => $('file').click();
$('file').onchange = () => $('file').files[0] && openFile($('file').files[0]);
addEventListener('dragover', event => {
	event.preventDefault();
	$('drop').hidden = false;
});
addEventListener('dragleave', event => {
	if (!event.relatedTarget) $('drop').hidden = true;
});
addEventListener('drop', event => {
	event.preventDefault();
	$('drop').hidden = true;
	if (event.dataTransfer.files[0]) openFile(event.dataTransfer.files[0]);
});

const address = new URLSearchParams(location.search);
function lookThere() {
	if (!match) return;
	if (number('x') !== null && number('y') !== null) {
		setCamera('free');
		Object.assign(view.camera, { x: number('x'), y: match.map.height - number('y'), zoom: normalZoom() });
	}
	if (number('zoom') !== null) view.camera.zoom = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, number('zoom') * linkZoom()));
}
const number = name => (Number.isFinite(parseFloat(address.get(name))) ? parseFloat(address.get(name)) : null);
// f and t (in ticks) as in autotude's links; match and t in seconds as in the first version of this page
if (address.has('f')) openLink(address.get('f'), number('t')).then(() => source === address.get('f') && lookThere());
else if (address.has('match')) openLink(address.get('match'), number('t') && number('t') * TICKS);
if (HOME) {
	home = await import(HOME);
	home.start({ make, close, source: () => source, open: openLink });
	for (const button of document.querySelectorAll('.games[aria-pressed]')) button.onclick = () => pick($('pick').hidden);
	$('pick').querySelector('.close').onclick = () => pick(false);
}
if ($('matches')) listMatches().catch(error => console.warn('No list of matches', error));
requestAnimationFrame(everyFrame);
