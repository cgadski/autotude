// The three drawings of the home page: who was online, when people play, and where everyone stands in a stat.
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

// a dot for every player; the hill behind them is higher where more of them are
export function spread(list, stat, pick) {
	const phone = innerWidth < 700, W = phone ? 380 : 1100, values = list.map(({ value }) => value), low = Math.min(...values), high = Math.max(...values), room = (high - low || 1) * 0.12, from = Math.max(0, low - room), to = high + room;
	const x = value => 20 + ((value - from) / (to - from)) * (W - 40), wide = (to - from) / 18, spots = Array.from({ length: 121 }, (_, i) => from + (i * (to - from)) / 120);
	const many = spots.map(spot => values.reduce((sum, value) => sum + Math.exp(-(((spot - value) / wide) ** 2) / 2), 0)), most = Math.max(...many), high42 = many.map(value => (value / most) * 42);
	const hill = `M${spots.map((spot, i) => `${round(x(spot))},${round(55 - high42[i])}`).join('L')}L${spots.map((spot, i) => `${round(x(spot))},${round(55 + high42[i])}`).reverse().join('L')}Z`;
	const unit = stat.key === 'time' ? 108000 : stat.key === 'ball' || stat.key === 'won' ? 0.01 : 1, rough = (to - from) / unit / (phone ? 4 : 8), ten = 10 ** Math.floor(Math.log10(rough)), step = [1, 2, 5, 10].map(n => n * ten).find(n => n >= rough) * unit;
	const axis = [line(`M20 104H${W - 20}`)];
	for (let i = Math.ceil(from / step); i * step <= to; i++) axis.push(text(x(i * step), 122, 'middle', stat.key === 'time' ? Math.round((i * step) / unit) + 'h' : unit === 0.01 ? Math.round(i * step * 100) + '%' : +(i * step).toFixed(2)));
	const dots = list.map(({ player, value }, i) => {
		const dot = svg('circle', { cx: round(x(value)), cy: 55 + ((i * 37) % 17) - 8, r: phone ? 4 : 5, fill: GOLD, stroke: '#111', 'stroke-width': phone ? 1 : 2 });
		dot.onpointermove = event => showTip(event, `${player.name}: ${stat.show(value)}, #${i + 1}`);
		dot.onpointerleave = hideTip;
		dot.onclick = () => pick(player);
		return dot;
	});
	const drawing = frame(W, 128, `${stat.name} of ${list.length} players`, svg('path', { d: hill, fill: GOLD, opacity: 0.16 }), ...axis, ...dots);
	drawing.classList.add('spread');
	return drawing;
}
