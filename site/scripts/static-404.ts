/**
 * Turns the prerendered `404.html` into a static page. The worker serves it for any unknown path, where hydrating
 * would rebuild the app for a URL it wasn't rendered at; the page needs no JavaScript, so it ships none. The theme
 * script stays, so the page still follows the reader's light or dark setting.
 */
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

const file = path.join(import.meta.dirname, '../dist/client/404.html');
const html = await readFile(file, 'utf8');

const output = html
	.replaceAll(/<link[^>]*rel="modulepreload"[^>]*>/g, '')
	.replaceAll(/<script type="module"[^>]*><\/script>/g, '')
	.replaceAll(/<script data-tsr-stream-part="">[\s\S]*?<\/script>/g, '')
	.replaceAll(/<script>(?:(?!<\/script>)[\s\S])*?(?:\$tsr|sessionStorage)(?:(?!<\/script>)[\s\S])*?<\/script>/g, '');

if (output === html || /type="module"|\$_TSR/.test(output)) {
	throw new Error('404.html: the client scripts were not removed; check the prerendered markup');
}
// The page answers for every unknown path, so a search engine must never list it.
if (!/<meta[^>]*name="robots"[^>]*content="noindex"/.test(output)) {
	throw new Error('404.html: the `noindex` robots tag is missing; check the head of src/routes/$.tsx');
}
await writeFile(file, output);
console.log('Made dist/client/404.html static.');
