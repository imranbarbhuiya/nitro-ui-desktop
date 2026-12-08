/**
 * Checks that the prerendered images are real PNG and ICO files. The prerender used to save every response as text,
 * which turned their bytes into replacement characters; `patches/` fixes that, and this fails the build if it ever
 * stops applying.
 */
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';

const root = path.join(import.meta.dirname, '../dist/client');
const signatures = {
	'.png': [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a],
	'.ico': [0x00, 0x00, 0x01, 0x00],
};

const images = (await readdir(root, { recursive: true, encoding: 'utf8' })).filter((file) =>
	Object.hasOwn(signatures, path.extname(file)),
);
const broken: string[] = [];
for (const file of images) {
	const expected = signatures[path.extname(file) as keyof typeof signatures];
	const bytes = await readFile(path.join(root, file));
	if (!expected.every((byte, index) => bytes[index] === byte)) broken.push(file);
}

if (broken.length > 0) throw new Error(`Not valid image files: ${broken.join(', ')}`);
console.log(`${images.length} images have valid PNG and ICO signatures.`);
