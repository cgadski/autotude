// Reads .pb replays: a gzip file with one message per moment, in the Protocol Buffers format.
// Fields from 1000 up are our own additions; files from elsewhere don't have them.

const text = new TextDecoder();

// an error whose message is meant for the person at the screen
export class ReplayError extends Error {}

// Anyone can make a file: these limits, far above any real match, keep a bad one from filling up the browser.
const MOST_BYTES = 300e6;
const MOST_MOMENTS = 30 * 3600 * 5;
const MOST_EVENTS = 100000;
const MOST_OBJECTS = 2000;
const MOST_WALLS = 5000;
const MOST_WALL_POINTS = 50000;
const MOST_HELPERS = 20;
const MOST_CHARGE = 1000;
const MOST_MAP = 50000;
const LONGEST_MOMENT = 30 * 600;
const LONGEST_TEXT = 500;
const LONGEST_DATA = 100000;
const HIDDEN_LETTERS = /[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2060-\u2069\ufeff]/g;

export const visible = value => value.replace(HIDDEN_LETTERS, '');
export const tooBig = () => new ReplayError('This file holds more than a replay ever does.');

class Reader {
	constructor(bytes, at = 0, end = bytes.length) {
		this.bytes = bytes;
		this.at = at;
		this.end = end;
	}

	varint() {
		let value = 0;
		let factor = 1;
		for (let length = 0; length < 10; length++) {
			if (this.at >= this.end) break;
			const byte = this.bytes[this.at++];
			value += (byte & 0x7f) * factor;
			if (byte < 0x80) return value;
			factor *= 128;
		}
		throw new ReplayError('This file is damaged.');
	}

	// negative numbers take ten bytes, more than a JavaScript number can hold exactly: only the lowest 32 bits count
	int32() {
		let value = 0;
		for (let shift = 0; shift < 70; shift += 7) {
			if (this.at >= this.end) break;
			const byte = this.bytes[this.at++];
			if (shift < 32) value |= (byte & 0x7f) << shift;
			if (byte < 0x80) return value;
		}
		throw new ReplayError('This file is damaged.');
	}

	block() {
		const length = this.varint();
		const start = this.at;
		if (start + length > this.end) throw new ReplayError('This file is damaged.');
		this.at += length;
		return new Reader(this.bytes, start, this.at);
	}

	string() {
		const { at, end } = this.block();
		return visible(text.decode(this.bytes.subarray(at, Math.min(end, at + LONGEST_TEXT))));
	}

	data() {
		const { at, end } = this.block();
		return end - at > LONGEST_DATA ? '' : text.decode(this.bytes.subarray(at, end));
	}

	// calls handler(field, type) for every field; the handler returns false for one it doesn't read
	fields(handler) {
		while (this.at < this.end) {
			const tag = this.varint();
			const type = tag & 7;
			if (handler(Math.floor(tag / 8), type) === false) this.skip(type);
		}
	}

	skip(type) {
		if (type === 0) this.varint();
		else if (type === 1) this.at += 8;
		else if (type === 2) this.block();
		else if (type === 5) this.at += 4;
		else throw new ReplayError('This is not a replay file.');
	}

	// repeated numbers may come packed in one block or one by one
	numbers(type, list, most) {
		const block = type === 2 ? this.block() : null;
		do {
			if (block && block.at >= block.end) break;
			if (list.length >= most) throw tooBig();
			list.push((block ?? this).int32());
		} while (block);
	}
}

const TEXTS = new Set(['text', 'name']);
const signed = value => (value % 2 ? -(value + 1) / 2 : value / 2);

function simple(reader, names) {
	const message = {};
	reader.fields((field, type) => {
		const name = names[field];
		if (!name || type !== (TEXTS.has(name) ? 2 : 0)) return false;
		message[name] = type ? reader.string() : reader.varint();
	});
	return message;
}

function hull(reader, most) {
	const x = [];
	const y = [];
	reader.fields((field, type) => {
		if (field === 1) reader.numbers(type, x, most);
		else if (field === 2) reader.numbers(type, y, most);
		else return false;
	});
	return x.map((value, i) => [value, y[i] ?? 0]);
}

function geometry(reader) {
	const map = { width: 0, height: 0, walls: [] };
	let points = MOST_WALL_POINTS;
	reader.fields(field => {
		if (field === 1) map.width = reader.varint();
		else if (field === 2) map.height = reader.varint();
		else if (field === 5) {
			if (map.walls.length >= MOST_WALLS) throw tooBig();
			const wall = hull(reader.block(), points);
			points -= wall.length;
			map.walls.push(wall);
		} else return false;
	});
	if (map.width < 1 || map.height < 1) throw new ReplayError('This file is damaged.');
	if (map.width > MOST_MAP || map.height > MOST_MAP) throw tooBig();
	return map;
}

function mapLoad(reader) {
	const load = { kind: 'map', name: '', server: '', date: '', version: '' };
	reader.fields(field => {
		if (field === 1) load.map = geometry(reader.block());
		else if (field === 2) load.name = reader.string();
		else if (field === 3) load.server = reader.string();
		else if (field === 4) load.date = reader.string();
		else if (field === 6) load.version = reader.string();
		else return false;
	});
	return load;
}

function people(reader, kind, listField, listName, names) {
	const message = { kind, [listName]: [] };
	reader.fields((field, type) => {
		if (field === listField) reader.numbers(type, message[listName], MOST_HELPERS);
		else if (names[field]) message[names[field]] = reader.varint();
		else return false;
	});
	return message;
}

function meta(reader) {
	const found = { kind: 'meta', data: '' };
	reader.fields((field, type) => {
		if (field !== 1 || type !== 2) return false;
		found.data = reader.data();
	});
	return found;
}

function event(reader, hasMap) {
	let found = null;
	reader.fields((field, type) => {
		if (type !== 2 || (field === 2 && hasMap)) return false;
		if (field === 1) found = { kind: 'chat', ...simple(reader.block(), { 1: 'player', 2: 'text', 1000: 'name', 1001: 'team', 1002: 'teamOnly' }) };
		else if (field === 2) found = mapLoad(reader.block());
		else if (field === 3) found = { kind: 'player', ...simple(reader.block(), { 1: 'id', 2: 'name', 3: 'team', 4: 'level', 5: 'ace', 1000: 'bot' }) };
		else if (field === 4) found = { kind: 'left', ...simple(reader.block(), { 1: 'id' }) };
		else if (field === 6) found = people(reader.block(), 'goal', 2, 'players', { 1000: 'team' });
		else if (field === 7) found = people(reader.block(), 'kill', 1001, 'assists', { 1: 'killer', 2: 'victim', 1000: 'turretTeam' });
		else if (field === 9) found = meta(reader.block());
		else if (field === 10) found = { kind: 'score', ...simple(reader.block(), { 1: 'team', 2: 'points' }) };
		else return false;
	});
	return found;
}

const OBJECT_FIELDS = {
	1: 'id', 2: 'type', 3: 'owner', 4: 'team', 12: 'angle', 20: 'scale', 21: 'flipX', 22: 'flipY', 30: 'charge', 32: 'left', 40: 'energy', 41: 'health', 42: 'throttle',
	43: 'bars', 44: 'emp', 45: 'acid', 48: 'controls', 49: 'powerup', 50: 'red', 51: 'blue', 52: 'green', 53: 'healing', 54: 'stalled', 55: 'afterburner', 60: 'planeCharge', 1002: 'skin',
};

function object(reader) {
	const found = { id: 0, type: 128, owner: -1, team: 2, x: 0, y: 0, angle: 0, scale: 1000, spin: 0, health: 0, energy: 0, throttle: 0 };
	reader.fields((field, type) => {
		if (type !== 0) return false;
		if (field === 10 || field === 11) {
			found[field === 10 ? 'x' : 'y'] = reader.int32() / 2;
			return;
		}
		const value = reader.varint();
		const name = OBJECT_FIELDS[field];
		if (name) found[name] = value;
		else if (field === 46) found.spin = signed(value);
		else if (field === 63) found.swivel = signed(value) / 10;
		else if (field === 1000) found.cursorX = signed(value) / 2;
		else if (field === 1001) found.cursorY = signed(value) / 2;
	});
	found.angle /= 10;
	found.scale = Math.min(10, Math.max(0.1, found.scale / 1000));
	if (found.charge > MOST_CHARGE) found.charge = MOST_CHARGE;
	return found;
}

// The planes of a moment, with only their places. real is where the server put the plane, on the ticks that its position came in.
export function planePlaces(bytes, moment) {
	const reader = new Reader(bytes, moment.at, moment.end);
	const found = [];
	let read = 0;
	reader.fields((field, type) => {
		if (field !== 2 || type !== 2) return false;
		if (read++ >= MOST_OBJECTS) {
			reader.at = reader.end;
			return;
		}
		const block = reader.block();
		const numbers = { 1: 0, 2: 128, 10: 0, 11: 0, 12: 0 };
		block.fields((number, kind) => {
			if (kind !== 0 || !PLACE_FIELDS.has(number)) return false;
			numbers[number] = number === 1 ? block.varint() : block.int32();
			if (number === 2 && !(numbers[2] >= 0 && numbers[2] <= 4)) block.at = block.end;
		});
		if (numbers[2] < 0 || numbers[2] > 4) return;
		const real = numbers[64] === undefined ? null : { x: numbers[64] / 2, y: (numbers[65] ?? 0) / 2, angle: (numbers[66] ?? 0) / 10 };
		found.push({ id: numbers[1], type: numbers[2], x: numbers[10] / 2, y: numbers[11] / 2, angle: numbers[12] / 10, real });
	});
	return found;
}
const PLACE_FIELDS = new Set([1, 2, 10, 11, 12, 64, 65, 66]);

export async function unpack(data) {
	const head = new Uint8Array(data.slice(0, 2));
	if (head[0] !== 0x1f || head[1] !== 0x8b) return new Uint8Array(data);
	const stream = new Blob([data]).stream().pipeThrough(new DecompressionStream('gzip')).getReader();
	const parts = [];
	let size = 0;
	for (;;) {
		const { done, value } = await stream.read();
		if (done) break;
		size += value.length;
		if (size > MOST_BYTES) {
			await stream.cancel();
			throw tooBig();
		}
		parts.push(value);
	}
	const bytes = new Uint8Array(size);
	let at = 0;
	for (const part of parts) {
		bytes.set(part, at);
		at += part.length;
	}
	return bytes;
}

export function isGameRecording(bytes) {
	return bytes.length > 5 && bytes[0] === 0 && bytes[1] === 0 && bytes[4] === 0x7b;
}

// Finds where each moment is and reads the events. The objects of a moment are only read when it is drawn.
export function scan(bytes) {
	const reader = new Reader(bytes);
	const moments = [];
	const events = [];
	let tick = 0;
	let hasMap = false;
	while (reader.at < reader.end) {
		let block;
		try {
			block = reader.block();
		} catch (error) {
			if (moments.length) break;
			throw error;
		}
		const moment = { tick, at: block.at, end: block.end };
		let duration = 1;
		block.fields((field, type) => {
			if (field === 3 && type === 2) {
				const found = event(block.block(), hasMap);
				if (!found) return;
				hasMap ||= found.kind === 'map';
				events.push({ ...found, tick });
				if (events.length > MOST_EVENTS) throw tooBig();
			} else if (field === 4 && type === 0) duration = Math.min(LONGEST_MOMENT, block.varint());
			else if (field === 1000 && type === 0) events.push({ kind: 'clock', seconds: block.varint(), tick });
			else if (field === 1001 && type === 0) events.push({ kind: 'phase', phase: block.varint(), tick });
			else return false;
		});
		moments.push(moment);
		if (moments.length > MOST_MOMENTS || events.length > MOST_EVENTS) throw tooBig();
		tick += duration;
	}
	return { moments, events, length: Math.max(1, tick) };
}

export function objects(bytes, moment) {
	const reader = new Reader(bytes, moment.at, moment.end);
	const found = new Map();
	let read = 0;
	reader.fields((field, type) => {
		if (field !== 2 || type !== 2) return false;
		if (read++ >= MOST_OBJECTS) {
			reader.at = reader.end;
			return;
		}
		const next = object(reader.block());
		found.set(next.id, next);
	});
	return found;
}
