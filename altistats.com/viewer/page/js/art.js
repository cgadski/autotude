// The game's pictures: sheets with planes, shots and effects, and the drawn layers of a map.

import { isTeam, seen } from './colours.js';
import { group } from './layers.js';
import { SPECTATORS } from './match.js';

async function json(path) {
	const response = await fetch(path);
	if (!response.ok) throw new Error(path + ' is missing');
	return response.json();
}

async function picture(path) {
	const image = new Image();
	image.src = path;
	await image.decode();
	return image;
}

// The HD pictures are three times as large. They are fetched after the normal ones, and used when the match is drawn large enough to show them.
export const HD = 3;
const HD_FROM = 1.2;
const canHd = matchMedia('(pointer: fine)').matches && (navigator.deviceMemory ?? 8) >= 8;
let detail = 1;
let hd = canHd;
export const hdPossible = canHd;
// pixels: how many of the screen's pixels one unit of the map covers
export function setDetail(pixels) {
	detail = hd ? pixels : 1;
}
export const isSharp = () => detail > HD_FROM;
export function setHd(on) {
	hd = on && canHd;
}

class Sheet {
	constructor(name, image, places) {
		this.name = name;
		this.image = image;
		this.places = places;
		this.turns = {};
		for (const name of Object.keys(places)) {
			const [kind, degrees] = name.split('/');
			if (degrees !== undefined && !Number.isNaN(Number(degrees))) (this.turns[kind] ??= []).push(Number(degrees));
		}
		for (const list of Object.values(this.turns)) list.sort((a, b) => a - b);
		this.tinted = new Map();
	}

	// the picture to draw from, and how many of its pixels make one unit
	get sharp() {
		if (!isSharp()) return false;
		this.asked ??= picture(`art/${this.name}_hd.webp`).then(image => (this.large = image), () => {});
		return !!this.large;
	}

	// a picture as it is on the sheet, from its top left corner on
	copy(context, name, left, top, wide, high) {
		const [x, y, width, height] = this.places[name];
		const { sharp } = this;
		const size = sharp ? HD : 1;
		context.drawImage(sharp ? this.large : this.image, x * size, y * size, width * size, height * size, left, top, wide ?? width, high ?? height);
	}

	// the picture that is nearest to how far something has rolled
	rolled(kind, degrees) {
		const roll = ((degrees % 360) + 360) % 360;
		const gap = turn => Math.min(Math.abs(turn - roll), 360 - Math.abs(turn - roll));
		return `${kind}/${this.turns[kind].reduce((best, turn) => (gap(turn) < gap(best) ? turn : best))}`;
	}

	frame(kind, number) {
		const list = this.turns[kind];
		return `${kind}/${list[((Math.floor(number) % list.length) + list.length) % list.length]}`;
	}

	// draws with the object's middle at the current origin; y goes down on the canvas and up in the game
	draw(context, name, tint) {
		const place = this.places[name];
		if (!place) return;
		const [, , width, height, left, bottom, scale, rotate, flipX, flipY] = place;
		context.save();
		context.translate(left, -bottom);
		if (flipX || flipY) context.scale(flipX ? -1 : 1, flipY ? -1 : 1);
		if (rotate) context.rotate((-rotate * Math.PI) / 180);
		if (scale !== 1) context.scale(scale, scale);
		if (tint) context.drawImage(this.tint(name, tint), 0, -height, width, height);
		else this.copy(context, name, 0, -height);
		context.restore();
	}

	// a separate small canvas, for use in the page around the match
	icon(name, height) {
		const place = this.places[name];
		const canvas = document.createElement('canvas');
		canvas.height = height * 2;
		canvas.width = Math.ceil((canvas.height * place[2]) / place[3]);
		canvas.style.height = height + 'px';
		this.copy(canvas.getContext('2d'), name, 0, 0, canvas.width, canvas.height);
		return canvas;
	}

	tint(name, colour) {
		const size = this.sharp ? HD : 1;
		const key = name + colour + size;
		let canvas = this.tinted.get(key);
		if (!canvas) {
			const [width, height] = this.places[name].slice(2, 4).map(side => side * size);
			canvas = new OffscreenCanvas(width, height);
			const context = canvas.getContext('2d');
			this.copy(context, name, 0, 0, width, height);
			if (colour === 'fade') {
				// invisible at its left end
				const fade = context.createLinearGradient(0, 0, width, 0);
				fade.addColorStop(0, '#0000');
				fade.addColorStop(1, '#000');
				context.globalCompositeOperation = 'destination-in';
				context.fillStyle = fade;
				context.fillRect(0, 0, width, height);
			} else {
				context.globalCompositeOperation = 'multiply';
				context.fillStyle = colour;
				context.fillRect(0, 0, width, height);
				context.globalCompositeOperation = 'destination-in';
				this.copy(context, name, 0, 0, width, height);
			}
			this.tinted.set(key, canvas);
		}
		return canvas;
	}
}

const PERKS = ['tracker', 'double_fire', 'acid_bomb', 'suppressor', 'bombs', 'flak_tailgun', 'director', 'thermobarics', 'remote_mine', 'dogfighter', 'recoilless_gun', 'heavy_cannon',
	'trickster', 'laser', 'time_anchor', 'rubberized_hull', 'heavy_armor', 'repair_drone', 'flexible_wings', 'turbocharger', 'ultracapacitor', 'reverse_thrust', 'ace_instincts'];
export const perkPictures = plane => ['red', 'green', 'blue'].map(colour => PERKS[plane?.[colour]] ?? `no_${colour}_perk`);

const sheets = new Map();

function sheet(name) {
	if (!sheets.has(name)) {
		sheets.set(name, Promise.all([picture(`art/${name}.webp`), json(`art/${name}.json`)]).then(([image, places]) => new Sheet(name, image, places)));
		sheets.get(name).catch(() => sheets.delete(name));
	}
	return sheets.get(name);
}

// a ball that nobody has touched is green in the game, or has the first colour that is no team's
const FREE_BALL = 5;
export async function loadArt(match) {
	const teams = match.teams.filter(isTeam), free = [FREE_BALL, 3, 4].find(team => !teams.includes(team));
	let sheets = {}, turn = 0;
	const art = {
		skin,
		team: number => sheets[number] ?? sheets[SPECTATORS],
		// fetches the sheets of the colours that the teams are shown in now
		async recolour() {
			const now = ++turn, numbers = [...teams, SPECTATORS];
			const found = await Promise.all(numbers.map(number => sheet('team' + (number === SPECTATORS && seen(number) === number ? free : seen(number)))));
			if (now === turn) sheets = Object.fromEntries(numbers.map((number, i) => [number, found[i]]));
		},
	};
	[art.common, art.map] = await Promise.all([sheet('common2'), loadMap(match), art.recolour()]);
	return art;
}

// The paint that some players put on their planes. It is fetched when the first such plane comes into sight.
const SKINS = 5;
const skins = {};
function skin(number) {
	if (number >= 1 && number <= SKINS && !(number in skins)) {
		skins[number] = null;
		sheet('skin' + number).then(found => (skins[number] = found), () => {});
	}
	return skins[number];
}

// null when we don't have this map, or have another version of it: the walls in the replay itself are drawn then
async function loadMap(match) {
	try {
		const name = match.mapName.replace(/_hd$/, '');
		const map = await json(`maps/${encodeURIComponent(name)}.json`);
		if (map.width !== match.map.width || map.height !== match.map.height) return null;
		await Promise.all(map.views.map(async view => (view.image = await picture('maps/' + encodeURIComponent(view.picture)))));
		map.layers = group(map.views, map.background);
		map.sharpen = () => (map.asked ??= sharpen(map, name).catch(error => console.warn('No HD map', error)));
		return map;
	} catch {
		return null;
	}
}

// Fetches the HD layers of a map, the one with the walls first. They are cut into tiles, so that only what is in sight takes room on the graphics card.
const TILE = [1300, 1080];
async function sharpen(map, name) {
	const layers = (await json('maps/hd.json'))[name];
	if (!layers) return;
	const order = map.views.map((view, i) => [view, layers[i]]).sort(([a], [b]) => b.primary - a.primary);
	for (const [view, layer] of order) {
		const response = await fetch('maps/' + encodeURIComponent(layer.picture));
		if (!response.ok) throw new Error(layer.picture + ' is missing');
		const whole = await createImageBitmap(await response.blob());
		const tiles = [];
		const across = Math.ceil(whole.width / TILE[0]);
		for (let i = 0; i < layer.tiles.length; i++) {
			if (layer.tiles[i] === '0') continue;
			const x = (i % across) * TILE[0];
			const y = Math.floor(i / across) * TILE[1];
			const width = Math.min(TILE[0], whole.width - x);
			const height = Math.min(TILE[1], whole.height - y);
			tiles.push({ x, y, width, height, image: await createImageBitmap(whole, x, y, width, height) });
		}
		view.large = { width: whole.width, height: whole.height, tiles };
		whole.close();
	}
}
