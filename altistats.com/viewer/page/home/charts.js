// The drawings of the home page: who was online, when people play, and the stats of a player.
const GOLD = '#ffd201', GRID = '#444', WIDE = 360;
const svg = (tag, attributes, ...children) => {
	const element = document.createElementNS('http://www.w3.org/2000/svg', tag);
	for (const [name, value] of Object.entries(attributes)) element.setAttribute(name, value);
	element.append(...children);
	return element;
};
const text = (x, y, anchor, words) => svg('text', { x, y, 'text-anchor': anchor }, words);
const line = d => svg('path', { d, stroke: GRID });
const frame = (width, height, label, ...children) => svg('svg', { viewBox: `0 0 ${width} ${height}`, role: 'img', 'aria-label': label }, ...children);
const round = value => value.toFixed(1);

const tip = document.createElement('div');
tip.id = 'tip';
tip.hidden = true;
function showTip(event, words) {
	if (!tip.isConnected) document.body.append(tip);
	tip.textContent = words;
	tip.hidden = !words;
	tip.style.left = Math.max(4, Math.min(innerWidth - tip.offsetWidth - 4, event.clientX - tip.offsetWidth / 2)) + 'px';
	tip.style.top = event.clientY - tip.offsetHeight - 14 + 'px';
}
export const hideTip = () => (tip.hidden = true);
// where the pointer is, in the drawing's own units
const at = (drawing, event, width) => {
	const box = drawing.getBoundingClientRect(), scale = width / box.width;
	return [(event.clientX - box.left) * scale, (event.clientY - box.top) * scale];
};
const hour = date => date.toLocaleTimeString([], { hour: 'numeric' });
const time = date => date.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
const weekday = date => date.toLocaleDateString('en', { weekday: 'long' });

export function online(series) {
	const H = 130, most = Math.max(5, ...series.map(({ players }) => players)), step = most > 20 ? 10 : 5;
	const x = i => 24 + (i * (WIDE - 30)) / Math.max(1, series.length - 1), y = value => H - 20 - (value * (H - 32)) / most;
	const points = series.map(({ players }, i) => `${round(x(i))},${round(y(players))}`).join('L');
	const grid = [], days = [];
	for (let value = 0; value <= most; value += step) grid.push(line(`M24 ${y(value)}H${WIDE - 6}`), text(18, y(value) + 4, 'end', value));
	series.forEach(({ bin }, i) => {
		const date = new Date(bin);
		if (date.getHours()) return;
		days.push(line(`M${x(i)} 10V${H - 20}`));
		if (x(i) < WIDE - 30) days.push(text(x(i) + 4, H - 4, 'start', weekday(date).slice(0, 3)));
	});
	const mark = svg('circle', { r: 4, fill: GOLD, stroke: '#111', 'stroke-width': 2, visibility: 'hidden' });
	const drawing = frame(WIDE, H, 'Players online in the last 3 days', ...grid, ...days, svg('path', { d: `M24 ${y(0)}L${points}L${x(series.length - 1)} ${y(0)}Z`, fill: GOLD, opacity: 0.15 }), svg('path', { d: `M${points}`, fill: 'none', stroke: GOLD, 'stroke-width': 2 }), mark);
	drawing.onpointermove = event => {
		const i = Math.max(0, Math.min(series.length - 1, Math.round(((at(drawing, event, WIDE)[0] - 24) / (WIDE - 30)) * (series.length - 1)))), date = new Date(series[i].bin);
		mark.setAttribute('cx', x(i));
		mark.setAttribute('cy', y(series[i].players));
		mark.setAttribute('visibility', 'visible');
		showTip(event, `${weekday(date)} ${hour(date)}: ${Math.round(series[i].players)} players`);
	};
	drawing.onpointerleave = () => (mark.setAttribute('visibility', 'hidden'), hideTip());
	return drawing;
}

// a line for every day, from 4 in the morning to 4 the next
export function ladderTimes(games) {
	const DAY = 86400e3, FROM = 4, TOP = 18, STEP = 2.9, DAYS = 91;
	const dayOf = start => { const date = new Date(start * 1000 - FROM * 3600e3); return new Date(date.getFullYear(), date.getMonth(), date.getDate()); };
	const today = dayOf(Date.now() / 1000), row = date => Math.round((today - date) / DAY), x = hours => 40 + (hours * (WIDE - 46)) / 24, H = TOP + DAYS * STEP + 4;
	const evenings = new Map(), marks = [], labels = [];
	for (const [start, ticks] of games) {
		const day = dayOf(start), at = row(day), from = (start * 1000 - day - FROM * 3600e3) / 3600e3, long = ticks / 30 / 3600;
		if (at < 0 || at >= DAYS) continue;
		const evening = evenings.get(at) ?? { day, from: start, to: start, games: 0 };
		evenings.set(at, { ...evening, to: start + ticks / 30, games: evening.games + 1 });
		// the gap to the next game is a few minutes: closed, so that an evening is one line
		marks.push(svg('rect', { x: round(x(from)), y: round(TOP + at * STEP), width: round((long * (WIDE - 46)) / 24 + 1.5), height: 2.2, fill: GOLD }));
	}
	for (const hours of [0, 4, 8, 12, 16, 20]) labels.push(line(`M${x(hours)} ${TOP - 2}V${H}`), text(x(hours), 12, hours ? 'middle' : 'start', hour(new Date(2026, 0, 1, (hours + FROM) % 24))));
	for (let at = 0; at < DAYS; at++) {
		const date = new Date(today.getFullYear(), today.getMonth(), today.getDate() - at);
		if (date.getDate() === 1) labels.push(text(0, TOP + at * STEP + 4, 'start', date.toLocaleDateString('en', { month: 'short' })));
	}
	const drawing = frame(WIDE, H, 'When ladder games were played, in the last 3 months', ...labels, ...marks);
	drawing.onpointermove = event => {
		const evening = evenings.get(Math.floor((at(drawing, event, WIDE)[1] - TOP) / STEP));
		showTip(event, evening ? `${evening.day.toLocaleDateString('en', { weekday: 'short', month: 'short', day: 'numeric' })}: ${evening.games} ${evening.games === 1 ? 'game' : 'games'}, ${time(new Date(evening.from * 1000))} to ${time(new Date(evening.to * 1000))}` : '');
	};
	drawing.onpointerleave = hideTip;
	return drawing;
}

// --- the stats of a player ---

// where the players are between 0 and 1, better ones further on; the part outside of edge is at the ends
export function scale(list, stat, edge = 0.03) {
	const values = list.map(({ value }) => value).sort((a, b) => a - b), at = part => values[Math.round(part * (values.length - 1))], low = at(edge), high = at(1 - edge);
	return value => {
		const part = high > low ? Math.max(0, Math.min(1, (value - low) / (high - low))) : 0.5;
		return stat.low ? 1 - part : part;
	};
}

// a dot for everybody, and a large one for the player
export function strip(list, stat, player) {
	const W = 340, place = scale(list, stat), x = value => 9 + place(value) * (W - 18), me = list.find(one => one.player === player);
	const dots = list.filter(one => one !== me).map(({ value }) => svg('circle', { cx: round(x(value)), cy: 14, r: 4 }));
	const drawing = frame(W, 28, `${list.length} players`, line(`M0 14H${W}`), ...dots, ...(me ? [svg('circle', { class: 'me', cx: round(x(me.value)), cy: 14, r: 7.5 })] : []));
	drawing.onpointermove = event => {
		const to = at(drawing, event, W)[0], away = ({ value }) => Math.abs(x(value) - to), near = me && away(me) < 8 ? me : list.reduce((best, one) => (away(one) < away(best) ? one : best));
		// some dots are on top of each other
		const here = near === me ? [me] : list.filter(({ value }) => Math.abs(x(value) - x(near.value)) < 1);
		showTip(event, [...here.slice(0, 5).map(one => `${one.player.name}: ${stat.show(one.value)}, #${list.indexOf(one) + 1}`), ...(here.length > 5 ? [`and ${here.length - 5} more`] : [])].join('\n'));
	};
	drawing.onpointerleave = hideTip;
	return drawing;
}

// the stat of a player over time; each season is a field of its own, made by pick
export function overTime(months, stat, name, season, pick) {
	const phone = innerWidth < 700, W = phone ? 370 : 560, H = phone ? 220 : 258, LEFT = 50, BOTTOM = H - 46, GAP = 3, seasons = [...new Set(months.map(({ season }) => season))];
	const count = one => months.filter(({ season }) => season === one).length, least = 62, wide = W - LEFT - GAP * (seasons.length - 1);
	// a new season is a month or two: wide enough for its name all the same
	const small = seasons.filter(one => (count(one) * wide) / months.length < least), rest = (wide - small.length * least) / (months.length - small.reduce((sum, one) => sum + count(one), 0) || 1);
	const values = months.flatMap(({ value, middle }) => [value, middle]).filter(value => value !== null);
	if (!values.length) return null;
	const low = Math.min(...values), high = Math.max(...values), room = (high - low || high || 1) * 0.12, from = low - room, to = high + room, y = value => { const part = (value - from) / (to - from); return 8 + (stat.low ? part : 1 - part) * (BOTTOM - 16); };
	const fields = [], marks = [], spots = [];
	let left = LEFT;
	for (const one of seasons) {
		const mine = months.filter(({ season }) => season === one), width = small.includes(one) ? least : mine.length * rest;
		mine.forEach((month, i) => spots.push({ ...month, x: left + ((i + 0.5) * width) / mine.length }));
		fields.push(pick(one, svg('rect', { x: round(left), y: 0, width: round(width), height: BOTTOM + 26 }), text(left + width / 2, BOTTOM + 18, 'middle', one.name)));
		left += width + GAP;
	}
	const step = [0.01, 0.02, 0.05, 0.1, 0.2, 0.5, 1, 2, 5, 10, 20, 50].find(step => (to - from) / step <= 5) ?? 100;
	for (let i = Math.ceil(from / step); i * step <= to; i++) marks.push(line(`M${LEFT} ${round(y(i * step))}H${W}`), text(LEFT - 7, y(i * step) + 4, 'end', stat.show(i * step)));
	spots.forEach(({ month, x }, i) => month.endsWith('-01') && spots[i - 1]?.month !== month && marks.push(text(x, H - 3, 'middle', month.slice(0, 4))));
	// a month without enough games is a gap
	const path = key => spots.map((spot, i) => (spot[key] === null ? '' : `${i && spots[i - 1][key] !== null ? 'L' : 'M'}${round(spot.x)},${round(y(spot[key]))}`)).join('');
	const drawing = frame(W, H, `${stat.name} by month`, ...fields, ...marks, svg('path', { class: 'middle', d: path('middle') }), svg('path', { class: 'mine', d: path('value') }), ...spots.filter(({ value }) => value !== null).map(({ x, value }) => svg('circle', { class: 'me', cx: round(x), cy: round(y(value)), r: 3.5 })));
	drawing.classList.add('time');
	drawing.onpointermove = event => {
		const to = at(drawing, event, W)[0], spot = spots.reduce((best, spot) => (Math.abs(spot.x - to) < Math.abs(best.x - to) ? spot : best));
		const date = new Date(spot.month + '-15T12:00').toLocaleDateString('en', { month: 'long', year: 'numeric' });
		showTip(event, `${date}: ${spot.value === null ? 'not enough games' : `${name} ${stat.show(spot.value)}`}${spot.middle === null ? '' : `, typical ${stat.show(spot.middle)}`}`);
	};
	drawing.onpointerleave = hideTip;
	return drawing;
}
