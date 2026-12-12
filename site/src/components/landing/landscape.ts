// Draw the same scene at desktop, thumbnail and wallpaper sizes. Each layer gets
// its own seed so adjusting the weather never moves the mountains.
export const skies = {
	Morning: [
		'#79c4ff',
		'#cbecff',
		'#fff2cf',
		'#ffffff',
		'#c2e1fb',
		'#fffbdb',
		'#8ebadf',
		'#d8edff',
		'#608fc6',
		'#3965a0',
		'#23447a',
		'#102954',
		'#092044',
		'#75c4ee',
	],
	Sunset: [
		'#acafff',
		'#ffb9b4',
		'#ffdc94',
		'#fff3ce',
		'#ff9f95',
		'#fffbd8',
		'#dc849c',
		'#ffcdac',
		'#a46ba2',
		'#735594',
		'#483f79',
		'#282859',
		'#181740',
		'#f29288',
	],
	Night: [
		'#0e1249',
		'#273782',
		'#8968ae',
		'#8487cd',
		'#484f9d',
		'#fffce3',
		'#585ca6',
		'#9c99ec',
		'#3b4389',
		'#293576',
		'#192258',
		'#101944',
		'#090d30',
		'#383d85',
	],
};
export type Sky = keyof typeof skies;

function randomStream(seed: number) {
	let state = seed;
	return () => {
		state = (state * 16_807) % 2_147_483_647;
		return state / 2_147_483_647;
	};
}

export function paint(canvas: HTMLCanvasElement, sky: Sky, clouds: number, snow: boolean) {
	const ctx = canvas.getContext('2d');
	if (!ctx) return;
	const { width: w, height: h } = canvas;
	const [top, middle, base, light, shade, sun, rock, ice, hills, ridge, forest, pine, near, water] = skies[sky];
	const horizon = Math.floor(h * 0.825);
	const unit = h / 300;
	const rect = (color: string, x: number, y: number, width = 1, height = 1) => {
		ctx.fillStyle = color;
		ctx.fillRect(Math.round(x), Math.round(y), Math.ceil(width), Math.ceil(height));
	};
	const gradient = ctx.createLinearGradient(0, 0, 0, horizon);
	gradient.addColorStop(0, top);
	gradient.addColorStop(0.63, middle);
	gradient.addColorStop(1, base);
	ctx.fillStyle = gradient;
	ctx.fillRect(0, 0, w, h);
	const stars = randomStream(347);
	if (sky === 'Night') {
		for (let i = 0; i < w * 0.45; i++) {
			const x = stars() * w;
			const y = stars() * h * 0.64;
			rect(i % 3 ? light : sun, x, y);
			if (i % 18 === 0) {
				rect(light, x - 1, y, 3);
				rect(light, x, y - 1, 1, 3);
			}
		}
	}
	const cx = Math.floor(w * 0.51);
	const cy = Math.floor(h * (sky === 'Sunset' ? 0.681 : 0.61));
	const r = Math.round(15 * unit);
	for (let y = -r; y <= r; y++) {
		const dx = Math.round(Math.sqrt(r * r - y * y));
		rect(sun, cx - dx, cy + y, 2 * dx + 1);
	}
	const weather = randomStream(3_876);
	for (let i = 0; i < (clouds * w) / 1_900; i++) {
		const x = weather() * w;
		const y = (0.06 + weather() * 0.59) * h;
		const size = (0.25 + weather()) * unit;
		// Keep the sky open behind the headline.
		ctx.globalAlpha = y > h * 0.12 && y < h * 0.54 && x < w * 0.55 ? 0.16 : 1;
		const lobes = Array.from({ length: 14 }, () => ({
			x: x + (weather() - 0.5) * 78 * size,
			r: (3 + weather() * 9) * size,
		}));
		for (const { x: left, r: radius } of lobes) {
			for (let j = 0; j < radius; j++) {
				const dx = Math.sqrt(radius ** 2 - j ** 2) * 1.65;
				rect(j > radius * 0.32 ? light : shade, left - dx, y - j, dx * 2);
			}
		}
		rect(light, x - 52 * size, y + 2, 94 * size);
	}
	ctx.globalAlpha = 1;
	const birds = randomStream(76);
	for (let i = 0; i < 7; i++) {
		const x = w * (0.49 + birds() * 0.09);
		const y = h * (0.49 + birds() * 0.07);
		rect(forest, x, y, 2);
		rect(forest, x + 2, y + 1, 1);
		rect(forest, x + 3, y, 2);
	}
	function tree(x: number, y: number, size: number, color: string, random: () => number) {
		rect(color, x, y - size, 1, size);
		for (let j = 2; j < size; j++) {
			const dx = (0.5 + random() * 0.65) * ((j % 5) + 5) * j * 0.023;
			rect(color, x - dx, y - size + j, dx * 2);
		}
	}
	for (const [index, color] of [rock, hills, ridge, forest].entries()) {
		const random = randomStream(7_831 + index * 7_289);
		const heights = new Float32Array(w);
		// Superimpose broken ridgelines at successively finer scales.
		for (let span = 64; span >= 2; span /= 2) {
			let start = random() - 0.5;
			for (let x = 0; x < w; x += span) {
				const end = random() - 0.5;
				for (let t = 0; t < span && x + t < w; t++) {
					heights[x + t] += (start + ((end - start) * t) / span) * span * 0.52;
				}
				start = end;
			}
		}
		for (let x = 0; x < w; x++) {
			const side = Math.abs(x / w - 0.51) * 2;
			const y = Math.round(
				(0.758 + index * 0.034 - side ** 1.65 * (0.28 - index * 0.038)) * h + heights[x] * (0.82 - index * 0.14) * unit,
			);
			if (y > horizon) continue;
			rect(color, x, y, 1, horizon - y + 1);
			if (index === 0) {
				const snowline = Math.max(0, h * 0.645 - y + random() * 4);
				const slope = heights[x] - heights[Math.max(0, x - 5)];
				rect(ice, x, y, 1, Math.max(0, snowline * 0.36 + slope * 1.6));
			}
			if (index >= 2 && random() > 0.38) tree(x, y + 1, random() * unit * (index === 2 ? 5 : 10), color, random);
		}
	}
	rect(water, 0, horizon, w, h - horizon);
	const ripples = randomStream(119);
	ctx.globalAlpha = 0.66;
	for (let y = horizon; y < h; y++) {
		const offset = Math.round((ripples() - 0.5) * (y - horizon) * 0.55);
		ctx.drawImage(canvas, 0, 2 * horizon - y - 1, w, 1, offset, y, w, 1);
	}
	for (let i = 0; i < w * 1.6; i++) {
		const x = ripples() * w;
		const y = horizon + ripples() * (h - horizon);
		rect(Math.abs(x - cx) < r * ripples() * 2 ? sun : water, x, y, ripples() * 9);
	}
	ctx.globalAlpha = 1;
	for (const [index, color] of [pine, near].entries()) {
		const random = randomStream(354 + index);
		for (let x = 0; x < w; x++) {
			const edge = 1 - (2 * Math.min(x, w - x)) / w;
			const y = h * (1.04 + index * 0.05 - edge ** 3 * 0.22) + random() * 3;
			if (y >= h) continue;
			rect(color, x, y, 1, h - y);
			if (random() > 0.64) tree(x, y + 2, (0.03 + random() ** 2 * 0.32) * h * edge ** 4, color, random);
		}
	}
	if (snow) {
		const flakes = randomStream(764);
		for (let i = 0; i < w; i++) {
			const size = i % 6 ? 1 : 2;
			rect('#fff', flakes() * w, flakes() * h, size, size);
		}
	}
}
