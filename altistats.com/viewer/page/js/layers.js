// Keeps the layers of a map ready at the size they have on the screen, so that a picture of the match only has to copy them.
// Stretching the large ones every time is too much for Firefox and for computers without a good graphics card.
import { HD, isSharp } from './art.js';

const SIDE = 512;
const MOST_KEPT = 160;
const MOST_AT_ONCE = 32;
const TIME_AT_ONCE = 5;
// a zoom has to stay the same for this long before the pieces are made again
const STEADY = 150;

// Neighbouring layers of the same size never move against each other, so they become one.
export function group(views, background) {
	const layers = [];
	const main = views.findIndex(view => view.primary);
	views.forEach((view, i) => {
		const last = layers.at(-1);
		if (last && i < main && last.width === view.width && last.height === view.height) last.views.push(view);
		else layers.push(new Layer(view, i === 0 && i < main ? background : null, i === main ? 0 : i < main ? -1 : 1));
	});
	for (const layer of layers) layer.filled = layer.background ? null : layer.views.map(view => new Filled(view));
	return layers;
}

// Which parts of a layer have anything on them, in squares of this many units.
const SQUARE = 32;
// the large picture of a layer can reach a little further than the normal one
const MARGIN = 3;
class Filled {
	constructor({ image }) {
		const { width, height } = image;
		this.across = Math.ceil(width / SQUARE);
		this.down = Math.ceil(height / SQUARE);
		this.squares = new Uint8Array(this.across * this.down);
		const context = new OffscreenCanvas(width, height).getContext('2d', { willReadFrequently: true });
		context.drawImage(image, 0, 0);
		const { data } = context.getImageData(0, 0, width, height);
		for (let y = 0, at = 3; y < height; y++) {
			const row = Math.floor(y / SQUARE) * this.across;
			for (let x = 0; x < width; x++, at += 4) if (data[at]) this.squares[row + ((x / SQUARE) | 0)] = 1;
		}
	}

	// the smallest box around what is on this part, or null
	box(x1, y1, x2, y2) {
		const { across, down, squares } = this;
		const first = at => Math.max(0, Math.floor((at - MARGIN) / SQUARE));
		const last = (at, count) => Math.min(count - 1, Math.floor((at + MARGIN) / SQUARE));
		const box = [Infinity, Infinity, -Infinity, -Infinity];
		for (let row = first(y1); row <= last(y2, down); row++) {
			for (let column = first(x1); column <= last(x2, across); column++) {
				if (!squares[row * across + column]) continue;
				box[0] = Math.min(box[0], column * SQUARE - MARGIN);
				box[1] = Math.min(box[1], row * SQUARE - MARGIN);
				box[2] = Math.max(box[2], (column + 1) * SQUARE + MARGIN);
				box[3] = Math.max(box[3], (row + 1) * SQUARE + MARGIN);
			}
		}
		return box[0] === Infinity ? null : [Math.max(x1, box[0]), Math.max(y1, box[1]), Math.min(x2, box[2]), Math.min(y2, box[3])];
	}
}

let made = 0;
let until = 0;
export function newPicture() {
	made = 0;
	until = performance.now() + TIME_AT_ONCE;
}
const mayMake = () => made === 0 || (made < MOST_AT_ONCE && performance.now() < until);

class Layer {
	// background: the colour behind everything, for the layer at the back. side: -1 behind the match, 0 the walls, 1 in front
	constructor(view, background, side) {
		this.views = [view];
		this.width = view.width;
		this.height = view.height;
		this.background = background;
		this.side = side;
		this.pieces = null;
		this.next = null;
	}

	// the part that has something on it of a part of the layer, or null
	box(x1, y1, x2, y2) {
		if (!this.filled) return [x1, y1, x2, y2];
		const boxes = this.filled.map(filled => filled.box(x1, y1, x2, y2)).filter(Boolean);
		if (!boxes.length) return null;
		return [0, 1, 2, 3].map(i => (i < 2 ? Math.min : Math.max)(...boxes.map(box => box[i])));
	}

	// left, top, width: where the whole layer is on the canvas, in its pixels
	draw(context, left, top, width) {
		const sharp = isSharp() && this.views.every(view => view.large);
		const size = Math.max(1, Math.round(Math.min(width, this.width * (sharp ? HD : 2))));
		this.pieces ??= new Pieces(this, size, sharp);
		const now = performance.now();
		if (this.pieces.size === size && this.pieces.sharp === sharp) {
			this.next = null;
			this.since = now;
		} else {
			if (this.next?.size !== size || this.next.sharp !== sharp) {
				this.next = new Pieces(this, size, sharp);
				this.since = now;
			}
			if (now - this.since >= STEADY && this.next.prepare(context.canvas, left, top, width)) {
				this.pieces = this.next;
				this.next = null;
			}
		}
		this.pieces.draw(context, left, top, width);
	}
}

class Pieces {
	constructor(layer, size, sharp) {
		this.layer = layer;
		this.size = size;
		this.sharp = sharp;
		this.high = Math.max(1, Math.round((size * layer.height) / layer.width));
		this.columns = Math.ceil(size / SIDE);
		this.rows = Math.ceil(this.high / SIDE);
		this.kept = new Map();
	}

	// the pieces that touch the canvas, or lie at most "more" pieces beside it
	inSight(canvas, left, top, stretch, more = 0) {
		const side = SIDE * stretch;
		const range = (from, seen, count) => [Math.max(0, Math.floor(-from / side) - more), Math.min(count - 1, Math.ceil((seen - from) / side) - 1 + more)];
		const [firstColumn, lastColumn] = range(left, canvas.width, this.columns);
		const [firstRow, lastRow] = range(top, canvas.height, this.rows);
		const found = [];
		for (let row = firstRow; row <= lastRow; row++) for (let column = firstColumn; column <= lastColumn; column++) found.push(row * this.columns + column);
		return found;
	}

	stretch(width) {
		const stretch = width / this.size;
		return Math.abs(stretch - 1) < 0.0005 ? 1 : stretch;
	}

	// makes what is missing, as far as there is time; true when all that is in sight is there
	prepare(canvas, left, top, width, more = 0) {
		for (const number of this.inSight(canvas, left, top, this.stretch(width), more)) {
			if (this.kept.has(number)) continue;
			if (!mayMake()) return false;
			this.make(number);
		}
		return true;
	}

	draw(context, left, top, width) {
		const stretch = this.stretch(width);
		const { canvas } = context;
		const ready = this.prepare(canvas, left, top, width);
		const x0 = Math.round(left);
		const y0 = Math.round(top);
		for (const number of this.inSight(canvas, left, top, stretch)) {
			const piece = this.kept.get(number);
			if (piece) {
				// the ones used last are at the end
				this.kept.delete(number);
				this.kept.set(number, piece);
			}
			const box = piece ?? (piece === undefined ? this.box(number) : null);
			if (!box) continue;
			const { x, y, width: across, height: down } = box;
			const x1 = x0 + Math.round(x * stretch);
			const y1 = y0 + Math.round(y * stretch);
			const wide = x0 + Math.round((x + across) * stretch) - x1;
			const high = y0 + Math.round((y + down) * stretch) - y1;
			if (!piece) this.drawRough(context, box, x1, y1, wide, high);
			else if (wide === across && high === down) context.drawImage(piece.image, x1, y1);
			else context.drawImage(piece.image, x1, y1, wide, high);
		}
		if (ready && !this.layer.next && made === 0) this.prepareOne(canvas, left, top, stretch);
		while (this.kept.size > MOST_KEPT) {
			const [oldest, piece] = this.kept.entries().next().value;
			piece?.image.close();
			this.kept.delete(oldest);
		}
	}

	// one of those that come into sight next
	prepareOne(canvas, left, top, stretch) {
		const missing = this.inSight(canvas, left, top, stretch, 1).find(number => !this.kept.has(number));
		if (missing !== undefined) this.make(missing);
	}

	// straight from the normal pictures, until the piece is ready
	drawRough(context, box, x1, y1, wide, high) {
		const { views, background } = this.layer;
		if (background) {
			context.fillStyle = background;
			context.fillRect(x1, y1, wide, high);
		}
		for (const { image } of views) {
			const across = image.width / this.size;
			const down = image.height / this.high;
			context.drawImage(image, box.x * across, box.y * down, box.width * across, box.height * down, x1, y1, wide, high);
		}
	}

	// the place of a piece without its empty edges, or null when all of it is empty
	box(number) {
		const left = (number % this.columns) * SIDE;
		const top = Math.floor(number / this.columns) * SIDE;
		const unit = this.size / this.layer.width;
		const box = this.layer.box(left / unit, top / unit, Math.min(this.size, left + SIDE) / unit, Math.min(this.high, top + SIDE) / unit);
		if (!box) return null;
		const x = Math.max(left, Math.floor(box[0] * unit));
		const y = Math.max(top, Math.floor(box[1] * unit));
		const width = Math.min(this.size, left + SIDE, Math.ceil(box[2] * unit)) - x;
		const height = Math.min(this.high, top + SIDE, Math.ceil(box[3] * unit)) - y;
		return width > 0 && height > 0 ? { x, y, width, height } : null;
	}

	make(number) {
		const box = this.box(number);
		if (!box) {
			this.kept.set(number, null);
			return;
		}
		made++;
		const { views, background } = this.layer;
		const { x, y, width: wide, height: high } = box;
		const parts = views.flatMap(view => (this.sharp ? this.partsOf(view.large, x, y, wide, high) : [[view.image, -x, -y, this.size, this.high]]));
		const canvas = new OffscreenCanvas(wide, high);
		const context = canvas.getContext('2d', { alpha: !background });
		if (background) {
			context.fillStyle = background;
			context.fillRect(0, 0, wide, high);
		}
		for (const part of parts) context.drawImage(...part);
		this.kept.set(number, { ...box, image: canvas.transferToImageBitmap() });
	}

	// on whole pixels, so that no line shows between two tiles
	partsOf(large, x, y, wide, high) {
		const across = this.size / large.width;
		const down = this.high / large.height;
		const parts = [];
		for (const tile of large.tiles) {
			const x1 = Math.round(tile.x * across) - x;
			const y1 = Math.round(tile.y * down) - y;
			const x2 = Math.round((tile.x + tile.width) * across) - x;
			const y2 = Math.round((tile.y + tile.height) * down) - y;
			if (x2 > 0 && y2 > 0 && x1 < wide && y1 < high) parts.push([tile.image, x1, y1, x2 - x1, y2 - y1]);
		}
		return parts;
	}
}
