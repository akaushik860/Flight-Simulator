// Makes two versions from the same source:
//   flight-sim.html  one readable-enough file that opens without a server, with the test hook
//   web/             the folder to upload to a web host: the studio's home page, and the game in web/clearfield-flight/ with its code scrambled
// `node build.mjs --public` lets search engines find the web version and drops the test label.
import { build } from 'esbuild';
import obfuscator from 'javascript-obfuscator';
import { lettering } from './tools/lettering.mjs';
import { cp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';

const open = process.argv.includes('--public');
const bundle = async (options) => (await build({ bundle: true, minify: true, write: false, ...options })).outputFiles[0].text;
const { umamiWebsiteId: site, domains, instagram, oldHost, home, leaderboard } = JSON.parse(await readFile('web.config.json', 'utf8'));
if (site && !/^[0-9a-f-]{36}$/i.test(site)) throw new Error('umamiWebsiteId in web.config.json is not a valid ID');
// `data-domains` keeps test copies on other addresses out of the numbers.
const tracker = site ? `\n<script defer src="https://cloud.umami.is/script.js" data-website-id="${site}" data-domains="${domains}"></script>` : '';
// The Follow button appears once web.config.json names the Instagram account.
const account = process.env.INSTAGRAM ?? instagram;
if (account && !/^[\w.]{1,30}$/.test(account)) throw new Error('instagram in web.config.json is not a valid account name');
// The leaderboard's server (server/worker.js); without one the game hides the leaderboard.
const board = JSON.stringify(process.env.BOARD ?? leaderboard ?? '');
const follow = account ? `<a class="button" href="https://www.instagram.com/${account}/" target="_blank" rel="noopener">Follow @${account}</a>` : '';
const profile = `<a href="https://www.instagram.com/${account}/" target="_blank" rel="noopener">@${account}</a>`;
const fill = (html, studio) => html.replaceAll('<!--FOLLOW-->', follow)
  .replace('<!--INSTA-->', account ? `  <p id="insta">Follow ${profile} on Instagram. Feedback? DM us.</p>\n` : '')
  .replace('<!--DM-->', account ? ` Want a reply? DM ${profile} on Instagram.` : '')
 .replace('<!--STUDIO-->', studio);
const source = await readFile('src/index.html', 'utf8'), page = fill(source, `<a href="${home}">Tiny Gamepad</a>`);
// The old address sends its visitors to the new one, with the scores saved in their browser.
const forward = `<script>if (location.hostname === '${oldHost}') { var o = {}; try { ['daily', 'landings', 'board'].forEach(function (k) { o[k] = JSON.parse(localStorage.getItem('clearfield-' + k)); }); } catch (e) {} location.replace('${home}/clearfield-flight/#from=' + encodeURIComponent(JSON.stringify(o))); }</script>\n`;

const js = (await bundle({ entryPoints: ['src/main.js'], format: 'iife', define: { DEV: 'true', BOARD: board } })).replaceAll('</script', '<\\/script');
await writeFile('flight-sim.html', page.replace('/*BUNDLE*/', () => js).replace('<!--WEB-->\n', ''));

// Web version. Three.js and the airport data are public, so they go in files of their own; only the
// game's own code is worth scrambling.
await rm('web', { recursive: true, force: true });
await cp('src/site', 'web', { recursive: true });
await rm('web/home.js');
await cp('src/web', 'web/clearfield-flight', { recursive: true });

const sources = await Promise.all((await readdir('src')).filter((f) => f.endsWith('.js')).map((f) => readFile(`src/${f}`, 'utf8')));
const used = new Set(['Vector3', 'Quaternion', 'Euler', ...sources.flatMap((t) => [...t.matchAll(/\bTHREE\.(\w+)/g)].map((m) => m[1]))]);
const engine = `export { ${[...used].join(', ')} } from 'three';\nexport { mergeGeometries, toCreasedNormals } from 'three/addons/utils/BufferGeometryUtils.js';`;
await writeFile('web/clearfield-flight/engine.js', await bundle({ stdin: { contents: engine, resolveDir: '.' }, format: 'esm' }));
for (const name of ['airports', 'layouts']) await writeFile(`web/clearfield-flight/${name}.js`, `export default ${JSON.stringify(JSON.parse(await readFile(`src/data/${name}.json`, 'utf8')))};`);

const outside = {
  name: 'outside',
  setup(b) {
    b.onResolve({ filter: /^three(\/|$)/ }, () => ({ path: './engine.js', external: true }));
    b.onResolve({ filter: /\.json$/ }, (a) => ({ path: `./${a.path.split('/').at(-1).replace('.json', '.js')}`, external: true }));
  },
};
const game = await bundle({ entryPoints: ['src/main.js'], format: 'esm', define: { DEV: 'false', BOARD: board }, plugins: [outside] });
// No control-flow tricks or dead code: those cost frames. Strings and names are hidden instead.
const hidden = obfuscator.obfuscate(game, {
  compact: true, target: 'browser', sourceType: 'module', seed: 0,
  identifierNamesGenerator: 'mangled-shuffled', renameGlobals: true,
  stringArray: true, stringArrayThreshold: Number(process.env.HIDE ?? 0.75), stringArrayEncoding: ['base64'], stringArrayRotate: true, stringArrayShuffle: true,
  stringArrayWrappersCount: 1, stringArrayWrappersType: 'variable',
  controlFlowFlattening: false, deadCodeInjection: false, selfDefending: false, debugProtection: false, sourceMap: false,
}).getObfuscatedCode();
await writeFile('web/clearfield-flight/game.js', hidden);

const stamp = `${new Date().toISOString().slice(0, 16).replace('T', ' ')} UTC`;
const head = `${forward}<link rel="icon" href="icon.svg" type="image/svg+xml">${open ? '' : '\n<meta name="robots" content="noindex, nofollow">'}`;
await writeFile('web/clearfield-flight/index.html', page
  .replace('<!--WEB-->', () => head + tracker)
  .replace('<script>/*BUNDLE*/</script>', '<script type="module" src="game.js"></script>')
  .replace('<p id="build" hidden></p>', open ? '' : `<p id="build">Test build ${stamp}</p>`)
  .replace(/^\/\/ .*\n/gm, ''));
const front = await bundle({ entryPoints: ['src/site/home.js'], format: 'iife' });
await writeFile('web/index.html', fill(await readFile('src/site/index.html', 'utf8'), '')
  .replace('<!--WEB-->', () => head)
  .replace(/<!--WORD:(.+?)-->/g, (_, words) => lettering(words).replace('<svg ', /[gpy]/.test(words) ? '<svg class="deep" ' : '<svg '))
  .replace('/*HOME*/', () => front));
if (open) {
  await rm('web/robots.txt');
  await writeFile('web/_headers', (await readFile('web/_headers', 'utf8')).replace(/.*X-Robots-Tag.*\n/, ''));
}
console.log(`flight-sim.html ${(js.length / 1024).toFixed(0)} KB; web/ ${open ? 'public' : 'test'} build, game.js ${(game.length / 1024).toFixed(0)} KB, scrambled ${(hidden.length / 1024).toFixed(0)} KB, tracking ${site ? 'on' : 'off'}`);
