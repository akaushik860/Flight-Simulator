// Makes two versions from the same source:
//   flight-sim.html  one readable-enough file that opens without a server, with the test hook
//   web/             the folder to upload to a web host: the studio's home page, and the game in web/clearfield-flight/ with its code scrambled
// With "public": true in web.config.json search engines can find the web version. With false it is
// a test build: hidden from them, with a test label in the game.
import { build } from 'esbuild';
import obfuscator from 'javascript-obfuscator';
import { lettering } from './tools/lettering.mjs';
import { cp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';

const bundle = async (options) => (await build({ bundle: true, minify: true, write: false, ...options })).outputFiles[0].text;
const { public: open, umamiWebsiteId: site, umamiCounts: counts, domains, instagram, oldHost, home, leaderboard, email } = JSON.parse(await readFile('web.config.json', 'utf8'));
if (site && !/^[0-9a-f-]{36}$/i.test(site)) throw new Error('umamiWebsiteId in web.config.json is not a valid ID');
// Without `umamiCounts`, page visits are not sent; the game still sends feedback.
// `data-exclude-hash` keeps what the old address hands over, such as a leaderboard ID, out of the numbers,
// and `data-exclude-search` the names inside challenge links.
// `data-domains` keeps test copies on other addresses out of the numbers.
const tracker = site ? `\n<script defer src="https://cloud.umami.is/script.js" data-website-id="${site}" data-domains="${domains}" data-exclude-hash="true" data-exclude-search="true"${counts ? '' : ' data-auto-track="false"'}></script>` : '';
// The Follow button appears once web.config.json names the Instagram account.
const account = process.env.INSTAGRAM ?? instagram;
if (account && !/^[\w.]{1,30}$/.test(account)) throw new Error('instagram in web.config.json is not a valid account name');
// The leaderboard's server (server/worker.js); without one the game hides the leaderboard.
const board = JSON.stringify(process.env.BOARD ?? leaderboard ?? '');
const follow = account ? `<a class="button" href="https://www.instagram.com/${account}/" target="_blank" rel="noopener">Follow @${account}</a>` : '';
// The email button appears once web.config.json has an address. It is public, so never a private one.
const mail = process.env.EMAIL ?? email;
if (mail && !/^[\w.+-]+@[\w-]+(\.[\w-]+)+$/.test(mail)) throw new Error('email in web.config.json is not a valid address');
const talk = mail ? `  <section class="talk"><p>Have a question or feedback?</p><a class="button" href="mailto:${mail}?subject=Tiny%20Gamepad">${mail}</a></section>` : '';
const camera = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" aria-hidden="true"><rect x="2.5" y="2.5" width="19" height="19" rx="5.5"/><circle cx="12" cy="12" r="4.4"/><circle cx="17.4" cy="6.6" r="1.3" fill="currentColor" stroke="none"/></svg>';
const profile = `<a href="https://www.instagram.com/${account}/" target="_blank" rel="noopener">@${account}</a>`;
const fill = (html, studio) => html.replaceAll('<!--FOLLOW-->', follow)
  .replace('<!--INSTA-->', account ? `  <p id="insta">Follow ${profile} on Instagram. Feedback? DM us.</p>\n` : '')
  .replace('<!--DM-->', account ? ` Want a reply? DM ${profile} on Instagram.` : '')
 .replace('<!--HOME-->', `<a id="home" href="${home}/" aria-label="Home: all Tiny Gamepad games"><svg viewBox="5 28 90 51" aria-hidden="true"><path d="M31 29H69C83 29 90 40 93 57C96 73 88 80 80 75C74 71 73 65 65 65H35C27 65 26 71 20 75C12 80 4 73 7 57C10 40 17 29 31 29Z" fill="#211a3a"/><path d="M31 37V52M23.5 44.5H38.5" stroke="#fff" stroke-width="6.5" stroke-linecap="round"/><circle cx="69" cy="44.5" r="8" fill="#ff4f5e"/><path d="M44 51.5a6.7 6.7 0 0 0 12.6 0" fill="none" stroke="#fff" stroke-width="4.2" stroke-linecap="round"/></svg>Home</a>`)
 .replace('<!--STUDIO-->', studio);
const source = await readFile('src/index.html', 'utf8'), page = fill(source, `<a href="${home}">Tiny Gamepad</a>`);
// The old address sends its visitors to the new one, with the scores saved in their browser.
const forward = `<script>if (location.hostname === '${oldHost}') { var o = {}; try { ['daily', 'landings', 'board'].forEach(function (k) { o[k] = JSON.parse(localStorage.getItem('clearfield-' + k)); }); } catch (e) {} location.replace('${home}/clearfield-flight/#from=' + encodeURIComponent(JSON.stringify(o))); }</script>\n`;

// The leaderboard server in one file, to paste into Cloudflare.
await writeFile('server/upload.js', (await build({ entryPoints: ['server/worker.js'], bundle: true, write: false, format: 'esm', charset: 'utf8' })).outputFiles[0].text);

const js = (await bundle({ entryPoints: ['src/main.js'], format: 'iife', define: { DEV: 'true', BOARD: board } })).replaceAll('</script', '<\\/script');
await writeFile('flight-sim.html', page.replace('/*BUNDLE*/', () => js).replace('<!--WEB-->\n', ''));

// Web version. Three.js and the airport data are public, so they go in files of their own; only the
// game's own code is worth scrambling.
await rm('web', { recursive: true, force: true });
await cp('src/site', 'web', { recursive: true });
await rm('web/home.js');
await mkdir('web/clearfield-flight');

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
// Every page shows the studio's logo in the browser tab.
// The old address and www serve the same pages; the canonical link tells search engines which one to list.
const head = (path) => `${forward}<link rel="icon" href="/favicon.ico" sizes="48x48">\n<link rel="icon" href="/icon-192.png" type="image/png" sizes="192x192">\n<link rel="icon" href="/icon.svg" type="image/svg+xml">\n${open ? `<link rel="canonical" href="${home}${path}">` : '<meta name="robots" content="noindex, nofollow">'}`;
// Lets phones keep the game on the home screen, where it opens without the browser's bars. Computers are not
// told about it, so their browsers show no install button.
const app = `
<meta property="og:title" content="Clearfield Flight: can you beat this score?">
<meta property="og:description" content="Fly it now in your browser. Free, nothing to install.">
<meta property="og:image" content="${home}/flight.jpg">
<meta name="apple-mobile-web-app-capable" content="yes">
<meta name="apple-mobile-web-app-title" content="Clearfield">
<meta name="apple-mobile-web-app-status-bar-style" content="black-translucent">
<link rel="apple-touch-icon" href="/app-180.png">
<script>if (matchMedia('(hover: none) and (pointer: coarse)').matches) document.head.append(Object.assign(document.createElement('link'), { rel: 'manifest', href: '/flight.webmanifest' }));</script>`;
await writeFile('web/clearfield-flight/index.html', page
  .replace('<!--WEB-->', () => head('/clearfield-flight/') + app + tracker)
  .replace('<script>/*BUNDLE*/</script>', '<script type="module" src="game.js"></script>')
  .replace('<p id="build" hidden></p>', open ? '' : `<p id="build">Test build ${stamp}</p>`)
  .replace(/^\/\/ .*\n/gm, ''));
const front = await bundle({ entryPoints: ['src/site/home.js'], format: 'iife' });
await writeFile('web/index.html', fill(await readFile('src/site/index.html', 'utf8'), '')
  .replace('<!--IG-->', account ? `<a class="insta" href="https://www.instagram.com/${account}/" target="_blank" rel="noopener" aria-label="Follow @${account} on Instagram">${camera}</a>` : '')
  .replace('<!--MAIL-->', talk)
  .replace('<!--WEB-->', () => head('/') + (counts ? tracker : ''))
  .replace(/<!--WORD:(.+?)-->/g, (_, words) => lettering(words).replace('<svg ', /[gpy]/.test(words) ? '<svg class="deep" ' : '<svg '))
  .replace('/*HOME*/', () => front));
// The private page with player numbers; it asks the leaderboard's server and needs a password.
await writeFile('web/stats/index.html', (await readFile('web/stats/index.html', 'utf8')).replace("/*BOARD*/''", () => board));
if (open) {
  await rm('web/robots.txt');
  await writeFile('web/_headers', (await readFile('web/_headers', 'utf8')).replace(/.*X-Robots-Tag.*\n/, ''));
}
console.log(`flight-sim.html ${(js.length / 1024).toFixed(0)} KB; web/ ${open ? 'public' : 'test'} build, game.js ${(game.length / 1024).toFixed(0)} KB, scrambled ${(hidden.length / 1024).toFixed(0)} KB, tracking ${site ? 'on' : 'off'}`);
