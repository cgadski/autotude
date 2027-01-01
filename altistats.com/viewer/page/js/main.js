// The page: opens replays, keeps the time, and fills the windows around the match.
import { isPlane, Match, SPECTATORS, TICKS } from './match.js';
import { ReplayError } from './pb.js';
import { hdPossible, loadArt, setHd } from './art.js';
import { choice, choose, COLOURS, onColours, setTeams, teamOf } from './colours.js';
import { EndScreen } from './end.js';
import { Sound } from './sound.js';
import { View, ZOOM_MAX, ZOOM_MIN } from './view.js';

const $ = id => document.getElementById(id);
// where the replays are, and the page that Exit goes to with the replay's name behind it (without one: the start of this page)
// and the script of a home page with a list of games
const { replays: REPLAYS, exit: EXIT, home: HOME } = document.documentElement.dataset;
const SPEEDS = [[0.25, '1/4x'], [0.5, '1/2x'], [1, '1x'], [2, '2x'], [4, '4x']];
const IDLE_MS = 2500;
const LEVELS = ['Full', 'Planes Only', 'None'];
const CAMERAS = { chase: 'Player', ball: 'Ball', free: 'Free', map: 'Whole Map' };
const DISPLAYS = [['names', 'Player names'], ['bars', 'Bars', 'Throttle, health and energy'], ['keys', 'Held keys', 'Only newer files have them'], ['trail', 'Ball trail'], ['kills', 'Kill log'], ['latest', 'Chat'], ['hd', 'HD pictures'], ['skins', 'Skins', 'Only newer files have them'], ['smooth', 'Smooth lag', 'Takes out the jumps of players with a slow connection. The ring shows where they were before']];
// [the keys, what they do]; a list of names is one row
const KEY_HELP = {
	Time: [[['Space'], 'Play or pause'], [['J', 'L'], '\u2153 second back or forward'], [['Shift', 'J', 'L'], '2 seconds back or forward'], [['[', ']'], '10 seconds back or forward'], [[',', '.'], 'One frame back or forward'], [['-', '+'], 'Slower or faster']],
	'Jump To': [[['G'], 'Next goal'], [['V'], 'Next kill'], [['N'], 'Next bookmark'], [['Shift'], 'Hold it for the one before'], [['B'], 'Set or remove a bookmark']],
	Camera: [[['C'], 'Follow the ball or a plane'], [['Z', 'X'], 'Previous or next player'], [['1', '9'], 'Follow this player'], [['F'], 'Whole map'], [['\u2190', '\u2191', '\u2193', '\u2192'], 'Move'], [['PgUp', 'PgDn'], 'Zoom'], [['Home'], 'Normal zoom']],
	'Show or Hide': [[['Tab'], 'Scoreboard'], [['T'], 'Goals and chat'], [['S'], 'Choose who to watch'], [['E'], 'Bars'], [['O'], 'Held keys'], [['U'], 'Hide more of the UI'], [['Esc'], 'Menu, or close a window'], [['M'], 'Sound'], [['H'], 'This window']],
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
const shown = { names: true, bars: true, keys: false, kills: true, latest: true, trail: true, hd: hdPossible, skins: true, smooth: true };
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
let story = [];
let bookmarks = [];
let seeking = null;
// the page and the ladder rating before the match of every player, by name
let known = new Map();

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
	askHome();
	showBookmarks();
	setSpeed(1);
	setPlaying(true);
}

async function askHome() {
	const now = match;
	known = new Map();
	const found = source && await home?.about(source.replace(/\.pb$/, '')).catch(() => null);
	if (match !== now || !found) return;
	known = found.people;
	if (match.scoreAgain(found.goals)) {
		written.clear();
		end.open(match);
		showMarks();
	}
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
			sound.update(match, view.scene.index, camera === 'chase' ? followed : null, playing && speed <= 2, ears());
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
}

function follow(id) {
	followed = id;
	setCamera('chase');
}

// 1 in a link: as much as the game's window of 1280 x 720 shows, as in autotude's viewer
const linkZoom = () => Math.min(view.width / 1280, view.height / 720);
// 100% on the zoom button, the same for every match
const fullZoom = () => Math.max(view.width / 1280, view.height / 720, 0.5);
// what the players of this match saw: a server can show more of the map
const normalZoom = () => fullZoom() / match.viewSizeAt(tick);

// zooming out doesn't let you hear more than the game's window does; with the whole map in sight you hear what is around the ball
const ears = () => {
	const { x, y } = (camera === 'map' && view.ball()) || view.camera;
	return { x, y, zoom: Math.max(view.camera.zoom, normalZoom()) };
};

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
	const alive = new Set(view.scene.objects.filter(isPlane).map(plane => plane.owner));
	fillScore();
	if (!$('people').hidden) fillPeople(alive);
	fillKills();
	if ($('chat').hidden) fillLatest();
	else fillChat();
	if (!$('board').hidden) fillBoard(alive);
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
	$('camera').textContent = watched ? watched.name : CAMERAS[camera];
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

// who the camera follows; opens above the button in the bar
function fillPeople(alive) {
	const list = players();
	const content = $('people').querySelector('.content');
	fill(content, [list.map(({ id, name, team }) => [id, name, team]), camera, followed, hasBall()], () => {
		const row = (props, label, on, choose) => make('button', { ...props, 'aria-pressed': on, onclick: () => {
			choose();
			toggle('people', 'camera', false);
		} }, label);
		const rows = [hasBall() && row({ 'data-key': 'C' }, CAMERAS.ball, camera === 'ball', () => setCamera('ball')), row({ 'data-key': 'F' }, CAMERAS.map, camera === 'map', () => setCamera('map')), row({}, CAMERAS.free, camera === 'free', () => setCamera('free'))].filter(Boolean);
		for (const team of new Set(list.map(person => person.team))) {
			rows.push(make('hr'), ...list.filter(person => person.team === team).map(({ id, name }) => row({ className: 'person', team, 'data-player': id }, name, camera === 'chase' && id === followed, () => follow(id))));
		}
		return rows;
	});
	markDead(content, alive);
	const { left, width } = $('camera').getBoundingClientRect();
	$('people').style.left = Math.max(4, Math.min(view.width - $('people').offsetWidth - 4, left + width / 2 - $('people').offsetWidth / 2)) + 'px';
}

function markDead(window, alive) {
	for (const row of window.querySelectorAll('[data-player]')) row.classList.toggle('dead', !hadEnded && !alive.has(Number(row.dataset.player)));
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

// green up to 50 ms, red from 200
const pingColour = ping => `hsl(${120 - 120 * Math.min(1, Math.max(0, (ping - 50) / 150))} 100% 50%)`;

function fillBoard(alive) {
	const awardsOf = match.awardsAt(tick);
	const statsOf = match.statsAt(tick);
	const goals = hasBall();
	const list = players().map(person => {
		const [kills, assists, deaths, scored, helped, , ping] = statsOf(person.id);
		return { person, kills, assists: assists ?? awardsOf?.(person.id).assists ?? null, deaths, scored, helped, ping: ping ?? match.pingAt(person.id, tick), rating: match.ratingOf(person.id, tick) ?? known.get(person.name)?.rating ?? null };
	}).sort((a, b) => (goals ? b.scored - a.scored : 0) || b.kills - a.kills || a.deaths - b.deaths);
	const points = match.pointsAt(tick);
	const watching = spectators().map(person => person.name);
	const content = $('board').querySelector('.content');
	fill(content, [list, points, watching, followed, [...known]], () => {
		const has = name => list.some(row => row[name] !== null);
		const links = list.some(({ person }) => known.has(person.name));
		const profile = name => known.has(name) && make('a', { href: known.get(name).page, target: '_blank', title: `Open the profile of ${name}`, 'aria-label': `Open the profile of ${name}`, onclick: event => event.stopPropagation() });
		const cell = (className, value) => make('td', { className }, String(value ?? ''));
		const table = team => {
			const rows = list.filter(({ person }) => person.team === team);
			return make('div', {}, make('div', { className: 'team', team }, make('b', {}, teamOf(team).name), `${rows.length} Player${rows.length === 1 ? '' : 's'}`, make('b', {}, String(points[team] ?? ''))),
				make('table', {}, make('thead', {}, make('tr', {}, has('rating') ? make('th', { className: 'rating', title: 'Ladder rating before this game' }, 'Rating') : null, make('th', { className: 'rank' }), make('th', { className: 'name' }, 'Name'), links ? make('th', { className: 'profile' }) : null,
					make('th', { className: 'score', colSpan: has('assists') ? 3 : 2, title: has('assists') ? 'Kills, assists, deaths' : 'Kills, deaths' }, 'Score'),
					goals ? make('th', { className: 'goals', colSpan: 2, title: 'Goals, goal assists' }, 'Goals') : null, has('ping') ? make('th', { className: 'ping' }, 'Ping') : null)),
				make('tbody', {}, ...rows.map(({ person, kills, assists, deaths, scored, helped, ping, rating }) => make('tr', { team, 'data-player': person.id, className: person.id === followed ? 'followed' : '', onclick: () => follow(person.id) },
					has('rating') ? cell('rating', rating) : null, make('td', { className: 'rank' }, badge(person)), cell('name', person.name), links ? make('td', { className: 'profile' }, profile(person.name)) : null, cell('kills', kills), has('assists') ? cell('assists', assists) : null, cell('deaths', deaths),
					goals ? cell('scored', scored) : null, goals ? cell('assists', helped) : null,
					has('ping') ? make('td', { className: 'ping', style: person.bot ? '' : `color:${pingColour(ping)}` }, person.bot ? 'bot' : String(ping ?? '')) : null)))));
		};
		return [make('div', { className: has('assists') ? 'teams helped' : 'teams' }, ...[...new Set(players().map(person => person.team))].map(table)), watching.length ? make('footer', {}, make('b', {}, `Spectators(${watching.length}): `), watching.join(', ')) : null].filter(Boolean);
	});
	markDead(content, alive);
}

// the first levels of the 18 rank badges; an ace rank has its own
const RANKS = [1, 5, 10, 15, 20, 23, 26, 29, 34, 37, 40, 43, 46, 49, 52, 55, 57, 59];
const badge = ({ level, ace }) => make('img', { src: `ui/ranks/${ace > 0 && ace <= 10 ? 'ace' + ace : Math.max(1, RANKS.filter(first => first <= level).length)}.png`, alt: '', title: `Level ${level}${ace ? `, ace rank ${ace}` : ''}` });

function fillInfo() {
	const server = match.serverAt(tick);
	const words = name => name.replace(/Percent$/, '').replace(/([A-Z])/g, ' $1').toLowerCase().replace(/^./, letter => letter.toUpperCase());
	const value = (name, setting) => (typeof setting === 'boolean' ? (setting ? 'Yes' : 'No') : setting + (name.endsWith('Percent') ? '%' : ''));
	const facts = [['Server', server?.name ?? match.server], ['Map', match.mapName], ['Match', server?.matchId], ['Played', match.date?.toLocaleString()],
		...(server?.settings ?? []).filter(([, setting]) => setting !== '').map(([name, setting]) => [words(name), value(name, setting)])];
	$('info').querySelector('dl').replaceChildren(...facts.filter(([, fact]) => fact).map(([name, fact]) => make('div', {}, make('dt', {}, name), make('dd', {}, fact))));
}

// --- controls ---

// the menu and the list of who to watch go away when something else opens
const POPUPS = { show: 'showButton', people: 'camera' };
function toggle(window, button, on = $(window).hidden) {
	$(window).hidden = !on;
	press($(button), on);
	if (on) closePopups(window);
}

// says whether one was open
function closePopups(except) {
	const open = Object.entries(POPUPS).filter(([window]) => window !== except && !$(window).hidden);
	for (const [window, button] of open) toggle(window, button, false);
	return open.length > 0;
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
	if (name === 'hd') setHd(on);
	if (name === 'hd' || name === 'skins') remember(name, on);
	if (name === 'skins') end.drawn = false;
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

// 0 everything, 1 only names and bars, 2 only the match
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
const isIdle = () => (playing || level) && performance.now() - lastTouched > IDLE_MS && (level || $('show').hidden && $('people').hidden && $('chat').hidden && ($('pick')?.hidden ?? true) && !$('bar').matches(':hover'));

const fullScreen = () => (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen());
const leave = () => home ? home.leave() : (location.href = EXIT && source ? EXIT + encodeURIComponent(source.replace(/\.pb$/, '')) : location.pathname);

// the list of games next to the match
function pick(on) {
	$('pick').hidden = !on;
	for (const button of document.querySelectorAll('.games[aria-pressed]')) press(button, on);
	if (on) closePopups();
	home.togglePick(on);
}

// --- the windows with the keys and the options. The start page has both, with only the colours of the options

const openWindow = id => () => {
	closePopups();
	if (id === 'options') $(id).querySelector('.close').textContent = match ? 'Options' : 'Team Colors';
	$(id).showModal();
};
const showKeys = openWindow('keys');
const showInfo = () => {
	fillInfo();
	openWindow('info')();
};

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
	s: () => toggle('people', 'camera'),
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
	else if (!$('people').hidden) toggle('people', 'camera', false);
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
	else if (finger && closePopups()) return;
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


for (const [name, label, title = ''] of DISPLAYS) $(['hd', 'skins', 'smooth'].includes(name) ? 'pictures' : 'displays').append(make('label', { title }, make('input', { type: 'checkbox', name, checked: shown[name], onchange: event => setShown(name, event.target.checked) }), label));
$('keys').querySelector('.content').append(...Object.entries(KEY_HELP).map(([title, rows]) => make('section', { className: title.toLowerCase() }, make('h3', {}, title),
	make('dl', {}, ...rows.map(([names, does]) => make('div', {}, make('dt', {}, ...names.flatMap((name, i) => [i && names[0] === '1' ? 'to' : null, make('kbd', {}, name)])), make('dd', {}, does)))))));
fillColours();
showColours();
for (const dialog of document.querySelectorAll('dialog')) dialog.onclick = event => (event.target === dialog || event.target.closest('.close')) && dialog.close();
for (const [button, id] of [['keysButton', 'keys'], ['startKeys', 'keys'], ['optionsButton', 'options'], ['startColours', 'options']]) if ($(button)) $(button).onclick = openWindow(id);
$('infoButton').onclick = showInfo;
$('play').onclick = () => setPlaying(!playing);
$('speed').onclick = () => setSpeed(SPEEDS[(SPEEDS.findIndex(([value]) => value === speed) + 1) % SPEEDS.length][0]);
$('camera').onclick = () => toggle('people', 'camera');
$('zoom').onclick = gameZoom;
$('levels').append(...LEVELS.map((label, i) => make('button', { onclick: () => setLevel(i) }, label)));
$('scoresButton').onclick = () => toggle('board', 'scoresButton');
$('chatButton').onclick = () => toggle('chat', 'chatButton');
$('showButton').onclick = () => toggle('show', 'showButton');
$('show').addEventListener('click', event => event.target.closest('.content button') && toggle('show', 'showButton', false));
$('full').onclick = fullScreen;
$('back').onclick = () => setLevel(0);
for (const [window, button] of [['chat', 'chatButton'], ['show', 'showButton'], ['board', 'scoresButton'], ['people', 'camera']]) $(window).querySelector('.close').onclick = () => toggle(window, button, false);
$('swatches').append(...FLAT.map(([colour, name]) => make('button', { title: name, 'data-colour': colour, style: `--colour:${colour}`, onclick: () => setBackdrop(colour, false) })),
	make('label', { title: 'Any color', 'data-colour': 'free' }, make('input', { id: 'free', type: 'color', value: '#595c61', oninput: event => setBackdrop(event.target.value, false) })));
$('images').onchange = () => setBackdrop(flat, $('images').checked);
if (/^(own|#[0-9a-f]{6})$/.test(remembered('flat') ?? '')) flat = remembered('flat');
if (remembered('images') === 'false') view.flat = flat;
showBackdrop();
if (hdPossible && remembered('hd') === 'false') setShown('hd', false);
if (remembered('skins') === 'false') setShown('skins', false);
if (!hdPossible) $('pictures').querySelector('[name=hd]').parentElement.hidden = true;
$('soundButton').onclick = toggleSound;
$('volume').value = remembered('volume') ?? 60;
$('volume').oninput = () => {
	remember('volume', $('volume').value);
	if (sound.volume) sound.setVolume(Math.max(1, $('volume').value) / 100);
	else toggleSound();
};
// a browser needs a click before it plays sound, so the choice of the last visit starts with the first one
if (remembered('sound') === 'true') addEventListener('pointerup', event => sound.volume || event.target === $('soundButton') || toggleSound(), { once: true });
$('leave').onclick = leave;
$('share').onclick = shareMoment;
for (const box of document.querySelectorAll('.filters input')) box.onchange = () => written.delete($('lines'));
// a button that keeps the focus would take the next press of the space bar
$('player').addEventListener('click', event => event.target.closest('#pick') || document.activeElement.blur());

// --- files ---

if ($('open')) $('open').onclick = () => $('file').click();
$('file').onchange = () => {
	const [file] = $('file').files;
	// so that the same file can be picked again
	$('file').value = '';
	if (file) openFile(file);
};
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
// f and t (in ticks) as in the links of the old viewer
if (address.has('f')) openLink(address.get('f'), number('t')).then(() => source === address.get('f') && lookThere());
if (HOME) {
	home = await import(HOME);
	home.start({ make, close, source: () => source, open: openLink });
	if (match) askHome();
	for (const button of document.querySelectorAll('.games[aria-pressed]')) button.onclick = () => pick($('pick').hidden);
	$('pick').querySelector('.close').onclick = () => pick(false);
}
requestAnimationFrame(everyFrame);
