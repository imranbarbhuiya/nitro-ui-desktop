/** Pixel artwork shared by the interactive platform links and the social card. */
export type Device = 'mac' | 'ios' | 'android' | 'win';

const pigments = {
	mac: ['#643cd8', '#985af8', '#fc95bc', '#ffdf94', '#733391', '#462d83'],
	ios: ['#c63782', '#f45f73', '#ffa469', '#ffe98d', '#ac356d', '#642865'],
	android: ['#007982', '#0bad91', '#64df9d', '#deff97', '#047374', '#124361'],
	win: ['#2345b7', '#316cf7', '#56caff', '#b5f9ff', '#2f55c6', '#192f86'],
};

const ink = '#101b39';
const silver = '#bacde2';

function box(x: number, y: number, w: number, h: number, fill: string) {
	return `<path fill="${fill}" d="M${x} ${y}h${w}v${h}h-${w}Z"/>`;
}

// A stepped outline keeps rounded corners on the same grid as the screen.
function tile(x: number, y: number, w: number, h: number, fill: string) {
	return box(x + 2, y, w - 4, h, fill) + box(x + 1, y + 1, w - 2, h - 2, fill) + box(x, y + 2, w, h - 4, fill);
}

function display(device: Device, x: number, y: number, w: number, h: number) {
	const [top, sky, glow, light, back, front] = pigments[device];
	let rows =
		box(0, 0, w, h, top) +
		box(0, 5, w, h - 5, sky) +
		box(0, Math.floor(h * 0.4), w, Math.ceil(h * 0.6), glow) +
		box(0, Math.floor(h * 0.62), w, Math.ceil(h * 0.38), light);
	for (let i = 0; i < w; i += 2) {
		const a = Math.round(h * (0.23 + 0.16 * Math.sin(i / 5) + 0.08 * Math.cos(i / 2)));
		const b = Math.round(h * (0.17 + 0.09 * Math.cos(i / 4)));
		rows += box(i, h - a, 2, a, back) + box(i, h - b, 2, b, front);
	}
	for (let i = 0; i < 8; i++) rows += box((i * 13 + 3) % w, 2 + ((i * 7) % 11), 1, 1, '#fff');
	const mark = '<path d="M0 0h4v2h2v3h2v2h2V0h3v15h-3v-3H8v-2H6V7H4V5H3v10H0Z"/>';
	return `<g transform="translate(${x} ${y})">${rows}<g transform="translate(${Math.floor(w / 2) - 7} ${Math.floor(h / 2) - 8})"><g fill="${front}" transform="translate(1 1)">${mark}</g><g fill="white">${mark}</g></g></g>`;
}

function hardware(device: Device) {
	if (device === 'mac') {
		return (
			box(33, 41, 14, 12, ink) +
			box(35, 41, 10, 10, silver) +
			box(35, 42, 10, 5, '#7486ac') +
			box(28, 51, 24, 4, ink) +
			box(30, 51, 20, 2, '#edf6ff') +
			tile(6, 2, 68, 43, ink) +
			tile(8, 4, 64, 39, '#f9ffff') +
			box(8, 37, 64, 5, silver) +
			box(8, 37, 64, 1, 'white') +
			box(39, 39, 2, 2, '#7891b5') +
			display(device, 10, 6, 60, 30)
		);
	}
	if (device === 'win') {
		return (
			tile(9, 7, 62, 44, ink) +
			tile(10, 8, 60, 42, '#4a6082') +
			box(11, 9, 58, 40, ink) +
			box(39, 9, 2, 1, '#91b1db') +
			display(device, 13, 11, 54, 34) +
			box(2, 48, 76, 5, ink) +
			box(5, 53, 70, 2, ink) +
			box(3, 49, 74, 2, '#d3e7fa') +
			box(6, 51, 68, 2, '#788fb3') +
			box(33, 49, 14, 2, '#6077a1')
		);
	}
	const ios = device === 'ios';
	return (
		tile(25, 0, 30, 55, ink) +
		tile(26, 1, 28, 53, ios ? '#d9e6f4' : '#6589a0') +
		tile(27, 2, 26, 51, ink) +
		box(24, 12, 1, 7, ink) +
		box(55, 17, 1, 6, ink) +
		display(device, 29, 4, 22, 46) +
		(ios ? box(34, 3, 12, 3, ink) + box(35, 6, 10, 1, ink) : box(39, 5, 2, 2, ink)) +
		box(35, 51, 10, 1, 'white')
	);
}

function island(seed: number) {
	let pixels = '';
	for (let i = 0; i < 32; i++) {
		const x = 8 + 2 * i;
		const edge = Math.min(i, 31 - i);
		const depth = Math.round(4 + edge * 0.85 + 2 * Math.sin(i * 2 + seed));
		const y = 56 + Math.max(0, 3 - edge);
		pixels +=
			box(x, y, 2, depth + 2, ink) +
			box(x, y, 2, depth, i % 4 === 0 ? '#425089' : '#29386d') +
			box(x, y, 2, 2 + ((i * 7 + seed) % 5), i % 3 ? '#925365' : '#c97966') +
			box(x, y - 1, 2, 3, '#227366') +
			box(x, y - 1, 2, 1 + ((i + seed) % 2), '#91d957');
		if (edge < 7 && edge > 0) {
			const stalk = ((i * 3 + seed) % 6) + 1;
			pixels += box(x, y - stalk, 1, stalk, '#308561') + box(x, y - stalk, 2, 2, i % 3 ? '#ffdb66' : '#fff6e8');
		}
	}
	return pixels;
}

export function deviceArt(device: Device) {
	const drawing = island(Object.keys(pigments).indexOf(device)) + hardware(device);
	return (
		'data:image/svg+xml,' +
		encodeURIComponent(
			`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 80 80" shape-rendering="crispEdges">${drawing}</svg>`,
		)
	);
}
