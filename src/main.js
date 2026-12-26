import * as THREE from 'three';
import { World, ClearfieldScenery } from './world.js';
import { buildPlane, setEnvironment } from './plane.js';
import { RealScenery, fetchElevation } from './real-scenery.js';
import { TIMES, WEATHER, night } from './conditions.js';
import { TYPES, LIVERIES } from './fleet.js';
import { LEVELS, windFor, windOver, gustiness } from './levels.js';
import { Route } from './route.js';
import { Autopilot } from './autopilot.js';
import { advise } from './coach.js';
import { Pathway } from './pathway.js';
import { AirportIndex } from './geo.js';
import airportRows from './data/airports.json';
import { Aircraft, KT, FT, FPM, DEG, scoreLanding } from './physics.js';
import { Hud, flapName } from './hud.js';
import { Sound } from './audio.js';
import { Taxi } from './taxi.js';
import { track, startCounting } from './stats.js';
import { Feedback } from './feedback.js';
import { Sky, ROOM, AROUND } from './sky.js';
import { challenge, dailyLevel, dayOf, record, standing, KINDS } from './daily.js';
import { Trial } from './trial.js';
import { drawCard, cardText, SITE } from './card.js';
import { PARAM, pack, unpack, plainName, verdict } from './duel.js';
import { load, save, arriving } from './store.js';
import { Board, report } from './board.js';
import { Updates } from './updates.js';
import { SmallWindow } from './window.js';
import { GRAPHICS, gfx, useGraphics, firstPick, gpuName } from './graphics.js';
import { Screen } from './screen.js';
import { Glow } from './glow.js';
import { Journey, PHASES } from './journey.js';
import { Ptu } from './ptu.js';
import { Shake } from './shake.js';
import { Crew } from './crew.js';
import { Cockpit, Cabin } from './interior.js';
import { lightTraffic } from './traffic.js';
import { TAXI_THRUST } from './physics.js';
import { Touch, swapped, phone, towards } from './touch.js';

const $ = (id) => document.getElementById(id);
const renderer = new THREE.WebGLRenderer({ canvas: $('view'), antialias: true, logarithmicDepthBuffer: true });
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.05;

const savedGraphics = load('graphics', null);
useGraphics(savedGraphics in GRAPHICS ? savedGraphics : firstPick(gpuName(renderer.getContext()), navigator.hardwareConcurrency ?? 4, phone), phone);
const glow = new Glow();
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(60, 1, 0.3, 250000);
const world = new World(scene);
world.setScenery(new ClearfieldScenery());
const index = new AirportIndex(airportRows);
setEnvironment(renderer, world.time);
let plane = null;
let cabin = null;
function setPlane(type, livery) {
  if (cabin) { scene.remove(cabin.group); cabin.dispose(); }
  cabin = new Cabin(livery);
  cabin.group.visible = false;
  scene.add(cabin.group);
  if (plane) { scene.remove(plane); plane.userData.dispose(); }
  plane = buildPlane(type, livery);
  plane.userData.light(night.value, world.time.shine);
  scene.add(plane);
}
setPlane('a320', 'indigo');
const craft = new Aircraft();
const pilot = new Autopilot();
const pathway = new Pathway();
scene.add(pathway.group);
const hud = new Hud($('pfd'), $('map'));
const slimHud = new Hud($('pfdSlim'), $('mapSlim'), true);
const sound = new Sound();
const bob = new Shake();
const ptu = new Ptu();
const sky = new Sky();
if (location.hash.startsWith('#from=')) {
  for (const [key, value] of Object.entries(arriving(location.hash))) if (load(key, null) === null) save(key, value);
  history.replaceState(null, '', location.pathname);
}
const crew = new Crew($('caption'), sound);
const cockpit = new Cockpit($('pfd'), $('map'));
cockpit.group.visible = false;
scene.add(cockpit.group);

const CAMS = ['Chase', 'Cockpit', 'Window seat', 'Orbit', 'Tower'], COCKPIT = 1, SEAT = 2, ORBIT = 3, TOWER = 4;
const inside = () => (cam === COCKPIT || cam === SEAT) && state !== 'menu' && state !== 'loading';
// Where the head points inside the aircraft, away from its resting direction.
const look = { yaw: 0, pitch: 0 }, turned = () => Math.abs(look.yaw) + Math.abs(look.pitch) > 0.02;
let cam = 0, state = 'menu', mode = 'takeoff', runwayEnd = null, time = 0, shake = 0;
const orbit = { yaw: 0.7, pitch: 0.18, dist: 48 };
const camPos = new THREE.Vector3();
let snap = true;
// Route flown now (null in free flight), latest guidance, time speed-up and a short-lived message.
// `warp` is the speed-up asked for; `rate` is how fast time runs right now.
// `taxi` is the ground part of a departure, `trip` what the crew and passengers have gone through.
let taxi = null, trip = null;
let route = null, nav = null, warp = 1, rate = 1, notice = { text: '', until: 0 };
let quality = Math.min(devicePixelRatio, gfx.dots);

function resize() {
  renderer.setPixelRatio(quality);
  renderer.setSize(innerWidth, innerHeight, false);
  camera.aspect = innerWidth / innerHeight;
  document.body.classList.toggle('tall', innerHeight > innerWidth);
  camera.updateProjectionMatrix();
}
let turning = null;
addEventListener('resize', () => { resize(); turning?.check(); });
resize();

const keys = new Set();
const touch = new Touch({
  root: $('touch'), stick: $('stick'), lever: $('lever'), brake: $('tBrake'),
  press: (code) => { if (code === 'KeyP') setPaused(state === 'fly'); else if (state === 'fly') actions[code]?.(); },
  grab: () => { if (state === 'fly' && pilot.on) releaseAutopilot('Autopilot off. You have control'); },
});
// Touch controls appear with the first touch and make way for the keyboard when a flight key is pressed.
function setTouch(on) {
  if (touch.on === on) return;
  touch.on = on;
  document.body.classList.toggle('touch', on);
  if (!on) touch.release();
  // Small screens have no free corner: the full map credits go to the end of the menu, a short one stays in flight.
  (on ? $('menu') : document.body).append($('credit'));
  refreshMenu();
}
addEventListener('pointerdown', (e) => { if (e.pointerType === 'touch') setTouch(true); }, true);
// Words for the controls in use now: keys, or what is on the screen.
const by = (keyboard, onScreen) => { const words = touch.on ? onScreen : keyboard; return inverted ? swapped(words) : words; };
// Down lifts the nose, as in a real aircraft, unless the player has swapped up and down in the settings.
let inverted = load('invert', false) === true;
const GAME_KEYS = new Set(['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space', 'KeyW', 'KeyS', 'KeyA', 'KeyD']);

// A key still held from the flight, such as Space on the brakes, must not press the button that a new page
// puts in focus. On the result page Space never presses anything, because it is the brake key: Enter does.
const down = new Set(), stale = new Set();
const braking = (e) => e.code === 'Space' && state === 'result' && !!e.target.closest?.('#result button, #result a');
for (const kind of ['keydown', 'keyup']) addEventListener(kind, (e) => {
  if (stale.has(e.code) || braking(e)) e.preventDefault();
  if (kind === 'keydown') down.add(e.code); else { down.delete(e.code); stale.delete(e.code); }
}, true);
addEventListener('blur', () => { down.clear(); stale.clear(); });

function show(id) {
  if (id) for (const code of down) stale.add(code);
  for (const s of ['menu', 'duel', 'loading', 'pause', 'result']) $(s).hidden = s !== id;
  $('hud').hidden = id === 'menu' || id === 'duel' || id === 'loading';
  $('credit').hidden = !(world.scenery instanceof RealScenery);
  board.close();
  updates.close(false);
  settings.close(false);
  if (id) $(id).querySelector(id === 'result' ? '[data-again]' : id === 'menu' ? '#dGo' : 'input, button')?.focus({ preventScroll: true });
  else document.activeElement?.blur();
}

// Menu choices. Airports are database rows; null means Clearfield.
const choice = { trip: 'free', slot: 'from', from: index.find('VABB'), to: index.find('VAPO'), type: 'a320', livery: 'indigo', time: 'day', weather: 'changing', pace: 'quick', begin: 'gate', level: load('level', 'medium') };
if (!(choice.level in LEVELS)) choice.level = 'medium';
let daily = null, trial = null;
// The daily challenge is the same for everyone.
const contest = () => (daily.duel ? 'this challenge' : 'the daily challenge');
const level = () => (daily?.rules ?? LEVELS[choice.level]);
let loadStart = 0, loadFailures = 0, routeReady = true, afterLoad = null, loadToken = 0;

const place = (r) => (r ? `${r[0]}${r[1] ? ` / ${r[1]}` : ''}` : 'Works offline');
const city = (r) => (r ? r[3] || r[2] : 'Clearfield');
const endsOf = (r) => (r ? r[9].flatMap((w) => [w[0], w[1]]) : ['36', '18']);

function fillSlot(slot) {
  const row = choice[slot], el = $(slot);
  el.querySelector('strong').textContent = row ? row[2] : 'Clearfield';
  el.querySelector('span').textContent = row ? `${place(row)}, ${[row[3], row[4]].filter(Boolean).join(', ')}` : 'Invented airport, works offline';
  const options = endsOf(row).map((e, i) => new Option(`Runway ${e}`, i));
  if (slot === 'to') options.unshift(new Option('Best runway', ''));
  $(slot === 'from' ? 'rwy' : 'rwyTo').replaceChildren(...options);
}

function makeRoute(terrain) {
  const to = $('rwyTo').value;
  return new Route(choice.from, +$('rwy').value, choice.to, to === '' ? null : +to, terrain ? fetchElevation : null);
}

function refreshMenu() {
  const trip = choice.trip === 'route';
  if (trip && !choice.from) { choice.from = index.find('VABB'); fillSlot('from'); }
  if (!trip) choice.slot = 'from';
  $('menu').classList.toggle('trip', trip);
  for (const b of document.querySelectorAll('[data-trip]')) b.setAttribute('aria-pressed', b.dataset.trip === choice.trip);
  for (const b of document.querySelectorAll('.slot')) b.setAttribute('aria-pressed', trip && b.id === choice.slot);
  const paint = LIVERIES[choice.livery], [main, second] = paint.chip ?? [paint.tail, paint.bands[0]];
  $('livery').value = choice.livery;
  $('liveryChip').style.background = `linear-gradient(115deg, ${main} 60%, ${second} 60%)`;
  $('searchLabel').textContent = !trip ? 'Find an airport' : choice.slot === 'from' ? 'Find a departure airport' : 'Find an arrival airport';
  $('offline').hidden = trip;
  $('typeNote').textContent = TYPES[choice.type].note;
  $('invert').value = inverted ? 'yes' : 'no';
  $('invertNote').textContent = by('↓ lifts the nose, ↑ lowers it.', 'Moving the stick down lifts the nose, stick up lowers it.');
  $('kNose').textContent = inverted ? '↑ / ↓' : '↓ / ↑';
  $('kStick').textContent = `${inverted ? 'Up lifts the nose, down lowers it' : 'Down lifts the nose, up lowers it'}, sideways banks. Steers on the ground`;
  $('levelNote').textContent = LEVELS[choice.level].note;
  $('paceNote').textContent = choice.pace === 'quick' ? 'Time runs a little faster, so there is less waiting.' : 'Everything takes as long as in real life.';
  $('summary').textContent = '';
  if (trip) {
    if (choice.from === choice.to) $('summary').textContent = 'Choose two different airports.';
    else {
      const r = makeRoute(false);
      $('summary').textContent = choice.pace === 'quick'
        ? `${Math.round(r.total / 1852)} NM. After take-off, ${by('T speeds up time and N skips', 'you can speed up time or skip')} to the landing.`
        : `${Math.round(r.total / 1852)} NM, about ${duration(r.total / 200 + 240)} in real time. ${by('T speeds', 'The Time button speeds')} up time.`;
    }
  }
}

const duration = (sec) => { const m = Math.max(1, Math.round(sec / 60)); return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60} min`; };

function pick(row, slot = choice.slot) {
  choice[slot] = row;
  fillSlot(slot);
  $('search').value = '';
  $('results').replaceChildren();
  $('menuError').hidden = true;
  refreshMenu();
}

// Metres of route flown before the crew treat a flight as under way, and left to fly after skipping ahead.
const CLIMB = 14000, ARRIVAL = 22000;

// Cabin windows and paint follow the light outside.
let lit = -1;
let mirrored = null;
function relight() {
  lit = night.value;
  if (mirrored !== world.time) setEnvironment(renderer, mirrored = world.time);
  plane.userData.light(lit, world.time.shine);
  lightTraffic(lit, world.time.shine);
}

function applyConditions() {
  world.setConditions(choice.time, choice.weather);
  craft.skill = level();
  renderer.toneMappingExposure = world.exposure;
  craft.rough = Math.min(1, world.weather.rough * level().air + level().base);
  craft.wet = world.weather.rain > 0;
  relight();
  for (const id of ['time', 'weather', 'pace', 'begin', 'level']) $(id).value = choice[id];
}

function cycle(id, set) {
  const names = Object.keys(set);
  if (daily) return say(`Time and weather stay the same in ${contest()}`, 3);
  choice[id] = names[(names.indexOf(choice[id]) + 1) % names.length];
  applyConditions();
  say(set[choice[id]].name, 2);
}

function dress() {
  setPlane(choice.type, choice.livery);
  craft.type = TYPES[choice.type];
  sound.setVoice(craft.type.voice);
}

// Private aircraft wear private colours unless the player picks an airline; the airline comes back after.
let airline = null;
function changeType(type) {
  const small = TYPES[type].small, was = TYPES[choice.type].small;
  if (small && !was) { airline = choice.livery; choice.livery = 'private'; }
  else if (!small && was && choice.livery === 'private') choice.livery = airline ?? 'indigo';
  choice.type = type;
  dress();
}

// Wind over the runway in use. It swings round to the runway ahead while the aircraft is still high.
const wind = { side: 1, t: 0, now: new THREE.Vector3(), called: false };
function setWind(end) {
  const l = level();
  wind.side = daily?.wind ? Math.sign(daily.wind) : Math.random() < 0.5 ? 1 : -1;
  wind.t = 0;
  wind.called = false;
  const w = windOver(end, l, wind.side, TYPES[choice.type]);
  wind.now.set(w.x, 0, w.z);
  craft.wind.copy(wind.now);
  craft.skill = l;
  bob.scale = l.air;
  bob.base = l.base * 0.6;
}
function windStep(dt) {
  const l = level();
  if (!l.wind) return;
  // Sheltered between the buildings while taxiing.
  if (taxi) return craft.wind.set(0, 0, 0);
  wind.t += dt;
  if (route && !craft.onGround && craft.agl > 500 && nav?.at?.s > CLIMB) {
    const w = windOver(route.end, l, wind.side, craft.type), k = Math.min(1, dt * 0.05);
    wind.now.x += (w.x - wind.now.x) * k; wind.now.z += (w.z - wind.now.z) * k;
  }
  v1.copy(wind.now).multiplyScalar(gustiness(wind.t, l.veer, craft.agl));
  craft.wind.lerp(v1, Math.min(1, dt * 1.5));
}
const windText = () => {
  const l = level(), end = route && craft.hasFlown ? route.end : runwayEnd;
  if (!l.wind || !end) return '';
  const { x, z } = wind.now, from = x * -end.dz + z * end.dx > 0 ? 'left' : 'right';
  return ` Wind from the ${from}, ${windFor(l, craft.type)} knots${l.veer > 0.2 ? ', gusting' : ''}.`;
};

function fail(text) {
  // Back to the challenge's own page, so it can be tried again.
  if (daily?.duel) {
    const { duel } = daily;
    toMenu();
    openDuel(duel);
    $('duError').textContent = text;
    $('duError').hidden = false;
    return;
  }
  toMenu();
  $('menuError').textContent = text;
  $('menuError').hidden = false;
}

function prepare(m) {
  mode = m;
  $('menuError').hidden = true;
  if (m === 'route' && choice.from === choice.to) return fail('Choose two different airports.');
  const { from } = choice, scenery = world.scenery, real = scenery instanceof RealScenery;
  endTaxi();
  const half = (id) => (+$(id).value || 0) >> 1;
  const prefer = from ? { [from[0]]: half('rwy'), ...(m === 'route' && $('rwyTo').value !== '' ? { [choice.to[0]]: half('rwyTo') } : {}) } : {};
  if (from ? !(real && scenery.ground.row === from) : real) {
    world.setScenery(from ? new RealScenery(index, from) : new ClearfieldScenery());
    craft.env = world.scenery.env;
    world.scenery.prefer = prefer;
  } else if (real) { scenery.prefer = prefer; scenery.recentre(from[5], from[6]); }
  world.scenery.target = m === 'route' ? choice.to?.[0] ?? null : null;
  craft.type = TYPES[choice.type];
  sound.setVoice(craft.type.voice);
  endFlightAids();
  runwayEnd = craft.env.airport.runways.flatMap((r) => r.ends)[+$('rwy').value];
  setWind(runwayEnd);
  craft.reset(m === 'approach' ? 'approach' : 'takeoff', runwayEnd, shortFinal());
  route = null;
  routeReady = true;
  const token = ++loadToken;
  if (m === 'route') {
    routeReady = false;
    const planned = makeRoute(true);
    // Without terrain data the route still works, only without height checks.
    Promise.race([planned.loadTerrain(), new Promise((ok) => setTimeout(ok, 15000))]).then(() => {
      if (token !== loadToken) return;
      route = planned;
      const i = route.to ? endsOf(route.to).indexOf(route.end.ident) : -1;
      if (world.scenery.prefer && i >= 0) world.scenery.prefer[route.to[0]] = i >> 1;
      routeReady = true;
    });
  }
  beginLoading(m === 'route' ? `${city(from)} to ${city(choice.to)}` : from ? from[2] : 'Clearfield', start, true);
}

// Stands and traffic of the airport under the aircraft.
const home = () => world.scenery.layoutOf(craft.env.airport.code);
let needField = false;

function beginLoading(title, then, field = false) {
  afterLoad = then;
  needField = field;
  if (routeReady && (!field || home()) && world.scenery.progress(craft.pos) >= 1) return then();
  state = 'loading';
  loadStart = performance.now();
  loadFailures = world.scenery.failures ?? 0;
  $('loadName').textContent = title;
  $('loadBar').style.transform = 'scaleX(0)';
  show('loading');
}

function checkLoading() {
  const p = world.scenery.progress(craft.pos), waited = performance.now() - loadStart;
  // Airports without saved map data ask a shared server first, which can take a while.
  const set = routeReady && (!needField || home() || waited > 20000);
  $('loadBar').style.transform = `scaleX(${set ? p : Math.min(p, 0.9)})`;
  if (p >= 1 && set) return afterLoad();
  const failing = (world.scenery.failures ?? 0) - loadFailures;
  if (!navigator.onLine || (waited > 12000 && failing > 8) || waited > 60000) {
    fail('The map data did not load. Check your internet connection and try again, or fly Clearfield, which works offline.');
  }
}

const shortFinal = () => (choice.pace === 'quick' ? 5500 : Infinity);

function endFlightAids() {
  pilot.release();
  pilot.hold = null;
  warp = rate = 1;
  nav = null;
  notice.until = 0;
  pathway.setRoute(null);
}

// Weather that moves in and out during the flight, and what the crew say about storms.
function skyStep(dt) {
  const changing = choice.weather === 'changing', { pr } = craft.env;
  if (changing) {
    world.setWeather(sky.step(dt, craft, pr));
    if (Math.abs(night.value - lit) > 0.03) relight();
  }
  craft.gusts = world.weather.storm * level().gusts;
  windStep(dt);
  craft.wet = world.weather.rain > 0.1;
  const storm = changing ? sky.storm : null;
  world.tower.place(storm?.at, storm ? Math.max(world.scenery.cloudBase, craft.env.fallback ?? 0) : 0);
  if (!storm) return;
  if (sky.ahead && !trip.warned && !craft.onGround && craft.agl > 250) {
    trip.warned = true;
    crew.hush();
    crew.captain(['This is your captain speaking. There is a thunderstorm ahead.', 'Please return to your seats and fasten your seat belts.']);
  }
  if (storm.k > 0.4) { trip.rough = (trip.rough ?? 0) + dt; if (!pilot.on) trip.byHand = (trip.byHand ?? 0) + dt; }
  if (!sky.outcome || trip.weathered) return;
  trip.weathered = true;
  if (sky.outcome === 'skipped') return;
  const points = sky.outcome === 'around' ? 0 : trip.byHand > trip.rough / 2 ? 10 : 5;
  trip.journey.bonus = points;
  trip.storm = points ? { value: `+${points}`, note: points === 10 ? 'flown through by hand' : 'flown through on autopilot' } : { value: 'Avoided', note: 'you flew around it' };
  say(points ? `Through the storm: +${points} points` : 'The storm is behind you', 5);
  crew.captain(['We are clear of the storm. Thank you for staying in your seats.']);
}

// The path around the storm, or null when it is too late or hills are in the way.
function wayAround() {
  const storm = choice.weather === 'changing' && sky.ahead, at = nav?.at;
  if (!route || !storm || !at || craft.onGround || trip.around || storm.s - at.s < ROOM) return null;
  for (const side of [1, -1]) { const points = route.bypass(at.s + 1200, storm.s, side, AROUND); if (points) return points; }
  return null;
}
function goAround() {
  const points = wayAround();
  if (!points) return;
  trip.around = true;
  route.points = points;
  say(pilot.on ? 'The autopilot is going around the storm' : 'Going around the storm. Follow the gates', 5);
}

function endTaxi() {
  if (!taxi) return;
  scene.remove(taxi.group);
  taxi.dispose();
  taxi = null;
  craft.taxiing = false;
}

function toMenu() {
  loadToken++;
  endDaily();
  sky.start({ kind: 'clear' });
  world.tower.place(null);
  applyConditions();
  endTaxi();
  crew.hush();
  endFlightAids();
  route = null;
  state = 'menu';
  const { env } = craft;
  if (world.scenery instanceof RealScenery) world.scenery.recentre(env.airport.lat, env.airport.lon);
  craft.wind.set(0, 0, 0);
  craft.reset('takeoff', env.airport.runways[0].ends[0]);
  refreshMenu();
  show('menu');
}

function start() {
  // Elevation has now arrived, so heights and approach clearance are final.
  craft.reset(mode === 'approach' ? 'approach' : 'takeoff', runwayEnd, shortFinal());
  trial = daily?.task ? new Trial(daily, runwayEnd, craft.type) : null;
  craft.random = Math.random;
  trial?.place(craft);
  route?.reset();
  pathway.setRoute(level().gates ? route : null);
  bob.reset();
  ptu.reset();
  trip = { journey: new Journey(), takeoff: mode !== 'approach', called: {}, agl: Infinity, welcomed: mode === 'approach' };
  look.yaw = look.pitch = 0;
  sky.start({ route, approach: mode === 'approach', skilled: load('landings', 0) > 0, pr: craft.env.pr });
  applyConditions();
  track('flight-started');
  if (daily && (!daily.duel || daily.duel.day === dayOf())) track('daily-challenge');
  crew.set({ line: LIVERIES[choice.livery].name, city: route ? city(route.to) : '', here: '' });
  const here = home(), type = TYPES[choice.type], gate = mode !== 'approach' && choice.begin === 'gate';
  if (here) {
    const path = gate ? here.field.plan(runwayEnd, type.span, type.length) : null;
    if (path) {
      path.type = type;
      path.span = type.span;
      taxi = new Taxi(path, type, craft.env.groundHeight);
      scene.add(taxi.group);
      taxi.place(craft);
      craft.spool = [0, 0];
    }
    here.ramp.ready(path);
    if (mode === 'approach') here.ramp.welcome(runwayEnd, type);
    else if (!path) here.ramp.traffic.launch(runwayEnd);
  }
  resume();
  if (taxi) crew.cabin('boarding');
  else crew.cabin(trial?.kind === 'turbulence' ? 'bumps' : mode === 'approach' ? 'landing' : 'depart');
  if (trial) say(`${daily.duel ? 'Challenge' : 'Daily challenge'}: no hints. Good luck!`, 5);
  else if (daily?.duel) say(`${daily.duel.who} scored ${daily.duel.score}. Good luck!`, 5);
  if (gate && !taxi) say('No taxi route is known here, so you start on the runway', 6);
  if (route?.room < 60) say('Mountains block this path. Climb over them by hand, or restart from another runway', 14);
}

function resume() {
  keys.clear();
  snap = true;
  shake = 0;
  state = 'fly';
  sound.start();
  touch.release();
  stayAwake();
  show(null);
  // Never fly on behind the request to turn the phone.
  if (turning?.asking) setPaused(true);
}

// A phone would otherwise dim its screen while the autopilot flies.
let awake = null;
function stayAwake() {
  if (awake && !awake.released) return;
  navigator.wakeLock?.request('screen').then((lock) => { awake = lock; }, () => { /* Not allowed now, for example on low battery. */ });
}

const say = (text, seconds = 5) => { notice = { text, until: time + seconds }; };

// Straight to the start of the runway, ready for take-off.
function skipTaxi(text = '') {
  if (!text) { trip.journey.skip('out'); text = 'Lined up and ready for take-off'; }
  endTaxi();
  touch.drop();
  craft.reset('takeoff', runwayEnd);
  craft.input.brake = false;
  home()?.ramp.traffic.launch(runwayEnd);
  crew.hush();
  crew.cabin('depart');
  snap = true;
  say(text, 4);
}

function startEngines() {
  if (!taxi || taxi.phase !== 'gate') return;
  if (taxi.start()) say(craft.type.single ? 'Starting the engine' : 'Starting the right engine, then the left', 4);
}

function pushBack() {
  if (taxi.engines === 'on') return taxi.push();
  say(taxi.engines === 'off' ? by('Press E to start the engines first', 'Tap Start engines first') : craft.type.single ? 'Wait until the engine is running' : craft.type.engine.outer ? 'Wait until all engines are running' : 'Wait until both engines are running', 3);
}

function toggleAutopilot() {
  if (trial) return say(`No autopilot in ${contest()}`, 3);
  if (taxi && taxi.phase !== 'gate') { taxi.auto = !taxi.auto; return say(taxi.auto ? 'Automatic taxi is on' : by('You steer: A and D, thrust with W and S', 'You steer with the stick, thrust with the lever'), 4); }
  if (taxi) return taxi.engines === 'off' ? startEngines() : pushBack();
  if (pilot.on) return releaseAutopilot('Autopilot off. You have control');
  if (craft.onGround || craft.agl < 45) return say('Autopilot works after take-off, above 150 ft', 3);
  if (route && nav?.at?.toGo < 3000) return say('Too close to the runway for the autopilot', 3);
  keys.clear();
  pilot.engage(craft);
  say(route ? 'Autopilot is following the route' : 'Autopilot is holding heading and altitude', 4);
}

function releaseAutopilot(text) {
  pilot.release();
  warp = 1;
  craft.input.pitch = craft.input.roll = 0;
  say(text, 5);
}

// Fastest safe time speed-up here: full speed high up, less near the ground and the runway.
function warpLimit() {
  if (!pilot.on || craft.agl < 200) return 1;
  const toGo = nav?.at?.toGo ?? Infinity;
  if (toGo < 6500) return 1;
  // A storm should be felt, not rushed through.
  if (choice.weather === 'changing' && sky.ahead?.d < 12000) return 2;
  if (toGo < 26000 || craft.agl < 450 || (choice.weather === 'changing' && sky.cells.length && sky.near)) return 4;
  return toGo < 60000 || craft.agl < 1500 ? 16 : 64;
}

function targetRate() {
  let base = 1;
  if (choice.pace === 'quick') {
    // Slower for the last metres, where the flare needs care.
    base = taxi?.phase === 'gate' ? 1 : craft.onGround ? 1.7 : 1 + 1.3 * Math.min(1, Math.max(0, (craft.agl - 30) / 70));
    if (pilot.on) base = Math.max(base, Math.min(4, warpLimit()));
    else if (!craft.onGround && craft.hasFlown) {
      // Normal speed for the last kilometre to the runway, and above it.
      const g = craft.approachGuide();
      if (craft.env.runwayAt(craft.pos.x, craft.pos.z)) base = 1;
      else if (g && Math.abs(g.lateral) < 8) base = Math.min(base, 1 + 1.3 * Math.min(1, Math.max(0, (g.dist - 1100) / 700)));
    }
  }
  return Math.max(base, Math.min(warp, warpLimit()));
}

function changeWarp() {
  if (!pilot.on) return say(by('Turn on the autopilot with Z first, then speed up time', 'Turn on the autopilot first, then speed up time'), 4);
  warp = warp >= 64 ? 1 : warp * 4;
  if (warp > warpLimit()) say(`Time will run ${warp} times faster when it is safe`, 3);
}

function skipTarget() {
  const { s } = nav.at, down = route.descent - 6000;
  return choice.pace === 'real' && s < down - 15000 ? down : route.total - ARRIVAL;
}

const canSkip = () => !!route && !!nav?.at && !craft.onGround && craft.agl > 250 && nav.at.s > 4000 && nav.at.s < skipTarget() - 8000;

// Jumps along the route to just before the descent, or to the start of the arrival.
function skipAhead() {
  if (taxi?.arrival) {
    if (taxi.phase === 'taxi') { trip.journey.skip('in'); taxi.finish(craft); snap = true; }
    return;
  }
  if (taxi) return skipTaxi();
  if (!canSkip()) return;
  const { ground } = world.scenery, target = skipTarget(), p = route.at(target, ground.pr), ll = ground.pr.toLatLon(p.x, p.z);
  const arrival = route.total - target < 26000;
  world.scenery.recentre(ll.lat, ll.lon);
  const q = route.at(target, ground.pr);
  if (arrival) sky.skip(route, ground.pr);
  craft.pos.set(q.x, q.h + 3.4, q.z);
  const v = (arrival ? Math.min(200, craft.type.vref + 62) : Math.min(250, craft.type.vmax ?? 250)) / KT / Math.sqrt(craft.density);
  craft.vel.set(Math.cos(q.th) * v, q.slope * v, Math.sin(q.th) * v);
  craft.euler.set(0.04, -q.th - Math.PI / 2, 0);
  craft.quat.setFromEuler(craft.euler);
  craft.rate.set(0, 0, 0);
  craft.flaps = craft.flapPos = arrival ? 1 : 0;
  craft.gearDown = false;
  craft.gearPos = 0;
  craft.spoiler = false;
  craft.throttle = craft.engine = arrival ? 0.25 : 0.6;
  warp = rate = 1;
  ground.update(q.x, q.z);
  beginLoading(arrival ? `Arriving at ${city(route.to)}` : `Descent to ${city(route.to)}`, () => {
    pilot.engage(craft);
    resume();
    say(arrival ? 'Autopilot is on. You land from 600 ft' : 'Autopilot is on. The descent starts shortly', 5);
  });
}

// Keeps the origin near the aircraft so long flights stay accurate.
function followOrigin() {
  if (!(world.scenery instanceof RealScenery)) return;
  const { x, z } = craft.pos, d = Math.hypot(x, z);
  if (d < 60000 || (craft.agl < 900 && d < 200000)) return;
  const { pr } = world.scenery.ground, ll = pr.toLatLon(x, z);
  world.scenery.recentre(ll.lat, ll.lon);
  const p = pr.toXZ(ll.lat, ll.lon);
  craft.pos.x = p.x; craft.pos.z = p.z;
  world.shiftClouds(p.x - x, p.z - z);
  world.scenery.ground.update(p.x, p.z);
}

function setPaused(p) {
  if (p && state === 'fly') { state = 'pause'; keys.clear(); touch.release(); show('pause'); crew.pause(true); }
  else if (!p && state === 'pause') { state = 'fly'; stayAwake(); show(null); crew.pause(false); }
}

// A picture of the aircraft from the front quarter, for the share card.
const shot = new THREE.PerspectiveCamera(36, 1, 0.5, 250000);
function takePhoto() {
  const { canvas } = { canvas: renderer.domElement }, W = 1080, H = 850, aspect = canvas.width / canvas.height, need = W / H;
  const groups = [plane, cockpit.group, cabin.group, pathway.group, world.rain.mesh], was = groups.map((o) => o.visible);
  groups.forEach((o, i) => { o.visible = i === 0; });
  const { x, y, z } = craft.pos, e = craft.euler.y, fx = -Math.sin(e), fz = -Math.cos(e), len = plane.userData.length;
  shot.aspect = aspect;
  shot.fov = aspect < need ? 2 * Math.atan(Math.tan(18 * DEG) * need / aspect) / DEG : 36;
  shot.position.set(x + (fx * 1.05 - fz * 0.85) * len, y + 3.5, z + (fz * 1.05 + fx * 0.85) * len);
  shot.position.y = Math.max(shot.position.y, craft.env.groundHeight(shot.position.x, shot.position.z) + 2.5);
  shot.lookAt(x, y + 1.5, z);
  shot.updateProjectionMatrix();
  renderer.render(scene, shot);
  if (gfx.glow) glow.apply(renderer, 0.28 + 0.5 * night.value);
  const out = document.createElement('canvas'), w = aspect < need ? canvas.width : canvas.height * need, h = w / need;
  out.width = Math.min(W, Math.round(w)); out.height = Math.round(out.width / need);
  out.getContext('2d').drawImage(canvas, (canvas.width - w) / 2, (canvas.height - h) / 2, w, h, 0, 0, out.width, out.height);
  groups.forEach((o, i) => { o.visible = was[i]; });
  return out;
}

let card = null;
async function openCard() {
  const cv = drawCard(trip.photo, trip.card), box = $('card'), blob = await new Promise((ok) => cv.toBlob(ok, 'image/jpeg', 0.92));
  if (!blob) return;
  if (card) URL.revokeObjectURL(card.url);
  card = { url: URL.createObjectURL(blob), file: new File([blob], 'clearfield-flight.jpg', { type: 'image/jpeg' }) };
  $('cardPic').src = card.url;
  $('cardPic').alt = [trip.card.title, trip.card.score && `${trip.card.score} out of 100`, trip.card.place].filter(Boolean).join(', ');
  $('cardSave').href = card.url;
  const send = !!navigator.canShare?.({ files: [card.file] }), named = !!trip.dare;
  $('cardSend').hidden = !send;
  // A phone's own share menu has WhatsApp and takes the picture too. On a computer it often has no WhatsApp.
  $('cardWhats').hidden = send && touch.on;
  $('cardSend').classList.toggle('main', touch.on);
  $('cardSend').textContent = !touch.on ? 'Other apps' : named ? 'Send challenge' : 'Share';
  $('cardWho').hidden = !named;
  $('cardTip').hidden = !send || !named;
  $('cardName').value = plainName(load('nick', null) ?? board.player?.name);
  address();
  $('cardNote').hidden = true;
  box.showModal();
}
// Where the picture leads: to the same flight, or to the menu when there is none to repeat.
const target = () => `https://${SITE}/${trip.dare ? `?${PARAM}=${pack({ ...trip.dare, name: $('cardName').value })}` : ''}`;
const address = () => { $('cardWhats').href = `https://wa.me/?text=${encodeURIComponent(`${trip.card.message} ${target()}`)}`; };
$('cardName').addEventListener('input', () => { save('nick', plainName($('cardName').value)); address(); });
// One flight counts once, however many ways its challenge is sent.
const sent = () => { if (trip.dare && !trip.sent) { trip.sent = true; track('challenge-sent'); } };
$('cardWhats').addEventListener('click', sent);
$('cardSend').addEventListener('click', async () => {
  try { await navigator.share({ files: [card.file], text: `${trip.card.message} ${target()}` }); sent(); } catch (e) {
    if (e.name !== 'AbortError') { $('cardNote').textContent = 'Sharing did not work here. Save the picture instead.'; $('cardNote').hidden = false; }
  }
});
$('cardCopy').addEventListener('click', async () => {
  let words = trip.dare ? 'Challenge link copied' : 'Link copied';
  try { await navigator.clipboard.writeText(target()); sent(); } catch { words = target(); }
  $('cardNote').textContent = words;
  $('cardNote').hidden = false;
});
$('cardClose').addEventListener('click', () => $('card').close());
$('share').addEventListener('click', openCard);

// The daily challenge borrows the menu's choices and gives them back afterwards.
function borrow(c, more) {
  const runways = [$('rwy').value, $('rwyTo').value];
  daily = { ...c, rules: dailyLevel(c), before: { ...choice }, runways, ...more };
  Object.assign(choice, { trip: 'free', slot: 'from', from: index.find(c.from) ?? null, type: c.type, livery: c.livery, time: c.time, weather: c.weather, pace: c.kind === 'landing' ? 'quick' : 'real', begin: 'runway' });
  fillSlot('from');
  if (c.runway) $('rwy').value = endsOf(choice.from).indexOf(c.runway);
  dress();
  applyConditions();
}
const play = () => prepare(daily.kind === 'takeoff' ? 'takeoff' : 'approach');
function startDaily() {
  borrow(challenge(dayOf()));
  play();
}

// The page behind a friend's link: who sent it, their score, and the flight to beat it in.
function openDuel(d) {
  const who = d.name || 'Your friend', duel = { ...d, who };
  if (d.day !== undefined) borrow(challenge(d.day), { duel });
  else borrow({ ...d, kind: 'landing', wind: d.side }, { duel, day: undefined, rules: LEVELS[d.level] });
  const { from } = choice, sky = `${TIMES[daily.time].name.toLowerCase()}, ${WEATHER[daily.weather].name.toLowerCase()}`;
  $('duTitle').textContent = `${who} challenges you!`;
  $('duName').textContent = who;
  $('duScore').textContent = d.score;
  $('duWhat').textContent = d.day !== undefined ? `${daily.name}. ${TYPES[daily.type].name}, ${sky}.`
    : `Land the ${TYPES[daily.type].name} at ${city(from)}, runway ${d.runway}. ${sky[0].toUpperCase()}${sky.slice(1)}. ${LEVELS[d.level].name} difficulty.`;
  $('duError').hidden = true;
  show('duel');
}
$('duGo').addEventListener('click', () => { track('challenge-played'); play(); });
const flights = { types: TYPES, liveries: LIVERIES, times: TIMES, weathers: WEATHER, levels: LEVELS, runways: (code) => { const row = index.find(code); return row || code === 'CLEARFIELD' ? endsOf(row) : []; } };
// What a friend would fly to beat this result, or null when the flight had no landing on a runway.
function dare(l, score) {
  if (score === undefined) return null;
  if (daily?.day !== undefined) return { day: daily.day, score };
  if (!l?.runway || !trip.air) return null;
  const [from, runway] = l.name.split(' ');
  return flights.runways(from).includes(runway) ? { from, runway, type: choice.type, livery: choice.livery, ...trip.air, level: daily?.duel ? daily.level : choice.level, side: wind.side, score } : null;
}
function endDaily() {
  if (!daily) return;
  const { before, runways } = daily;
  daily = trial = null;
  Object.assign(choice, before);
  fillSlot('from'); fillSlot('to');
  $('rwy').value = runways[0]; $('rwyTo').value = runways[1];
  dress();
  showDaily();
}
const board = new Board(BOARD, () => challenge(dayOf()), (rank) => {
  if (!trip?.words) return;
  trip.card = cardText({ ...trip.words, rank });
}, (day) => challenge(day).kind);
const updates = new Updates(() => { board.close(); settings.close(false); });
$('invert').addEventListener('change', () => { inverted = $('invert').value === 'yes'; save('invert', inverted); refreshMenu(); });
const settings = new SmallWindow($('settings'), [...document.querySelectorAll('[data-settings]')], $('sClose'), () => {
  board.close();
  updates.close(false);
  // A flight keeps the difficulty and pace it began with.
  const held = state !== 'menu';
  $('sHeld').hidden = !held;
  $('level').disabled = $('pace').disabled = held;
});
$('bOpen').addEventListener('click', () => { updates.close(false); settings.close(false); });
function showDaily() {
  board.strip();
  const c = challenge(dayOf()), { best, streak } = standing(load('daily', null), c.day);
  $('dName').textContent = c.name;
  $('dLevel').textContent = KINDS[c.kind];
  $('dStars').textContent = '★'.repeat(c.stars) + '☆'.repeat(3 - c.stars);
  $('dStars').setAttribute('aria-label', `${['', 'Easy', 'Medium', 'Hard'][c.stars]}`);
  $('dMore').textContent = [best === null ? `${TYPES[c.type].name}, ${TIMES[c.time].name.toLowerCase()}, ${WEATHER[c.weather].name.toLowerCase()}` : `Your best today: ${best}/100`, streak > 1 ? `${streak} days in a row` : ''].filter(Boolean).join('. ');
  $('dGo').textContent = best === null ? 'Play' : 'Play again';
}
$('dGo').addEventListener('click', startDaily);

function finish() {
  state = 'result';
  pilot.release();
  warp = 1;
  const crash = craft.crashed, last = trip.landing ?? craft.landed;
  // The daily challenge is the landing alone, scored the same way for everyone on the leaderboard.
  const sum = crash ? null : trial ? trial.result : daily && trip.landing ? scoreLanding(trip.landing) : trip.journey.total();
  if (crash) crew.hush();
  if (crash) track('crashed', { reason: crash.split(':')[0] });
  if (crash) {
    $('rTitle').textContent = 'Crashed';
    $('rText').textContent = `${crash}.`;
  } else {
    const l = last, all = sum, arrived = route && l.name?.startsWith(`${route.to[0]} `);
    $('rTitle').textContent = all ? `${all.grade}: ${all.score}/100` : trial ? 'No score this time' : 'Flight finished';
    $('rText').textContent = trial ? trial.failed ?? (all ? `${daily.name}: done.` : 'The challenge was not finished.') : route && l.runway && !arrived ? `You landed at ${l.name}, not at ${city(route.to)}.`
      : !l.runway ? 'You touched down off the runway.'
      : taxi?.arrival ? `${arrived ? `Welcome to ${city(route.to)}. ` : ''}Parked with the engines off.`
      : 'Down safely.';
  }
  const done = last, land = done?.name ? index.find(done.name.split(' ')[0]) : null;
  // No picture of a crash: the aircraft wear the colours of real airlines.
  $('share').hidden = !!crash || (!!trial && !sum);
  if (!crash) trip.photo ??= takePhoto();
  // A friend is challenged to the landing alone, so the picture shows that score and not the whole flight's.
  const mine = daily ? sum : done?.runway ? scoreLanding(done) : null, { duel } = daily ?? {};
  trip.dare = crash ? null : dare(done, mine?.score);
  const shown = trip.dare ? mine : sum;
  $('share').textContent = !trip.dare ? 'Share picture' : duel ? 'Challenge back' : 'Challenge a friend';
  $('versus').hidden = !duel;
  if (duel) {
    // Without a finished landing there is no score, and the friend stays ahead.
    const points = sum?.score ?? -1;
    if (sum) $('rTitle').textContent = verdict(points, duel.score, duel.who);
    $('rText').textContent = sum ? `${sum.grade}. ${$('rText').textContent}` : `${$('rText').textContent} No score this time, so ${duel.who} is still ahead. Fly again to beat ${duel.score}.`;
    $('vMine').textContent = sum ? points : '–'; $('vName').textContent = duel.who; $('vTheirs').textContent = duel.score;
    $('vMine').parentElement.classList.toggle('won', points > duel.score);
    $('vTheirs').parentElement.classList.toggle('won', points < duel.score);
  }
  if (!crash) trip.words = {
    score: shown?.score, grade: shown?.grade, daily: daily?.day !== undefined, landing: trip.dare?.from ? city(land) : '',
    challenge: trial ? daily.name : '',
    place: trial ? daily.name : route && !trip.dare ? `${city(route.from)} to ${city(route.to)}` : land || trip.dare ? `Landed at ${city(land)}` : '',
    line: `${LIVERIES[choice.livery].name}, ${TYPES[choice.type].name}`,
    extra: trip.storm && trip.journey.bonus ? 'Flew through a thunderstorm' : choice.weather === 'storm' ? 'In a thunderstorm' : done ? `Touchdown ${Math.round(done.sink * FPM)} ft/min` : '',
  };
  if (!crash) trip.card = cardText(trip.words);
  board.reset();
  const counts = daily && sum && (trial || done?.runway) && (!duel || duel.day === dayOf());
  if (counts) { const r = record(load('daily', null), daily.day, sum.score); save('daily', r); $('rText').textContent += ` Daily challenge: best today ${r.best}/100${r.streak > 1 ? `, ${r.streak} days in a row` : ''}.`; }
  const rows = trial ? sum?.rows.slice() ?? [] : trip.journey.rows().map((r) => [r.name, r.skipped ? 'Skipped' : `${r.score}/100`, r.note]), l = trip.landing ?? craft.landed;
  if (!crash && l && !trial) rows.push(['Touchdown', `${Math.round(l.sink * FPM)} ft/min, ${Math.round(l.speed * KT)} kt`, '']);
  if (daily?.day === undefined) rows.push(['Difficulty', level().name, '']);
  if (!crash && trip.storm) rows.push(['Thunderstorm', trip.storm.value, trip.storm.note]);
  $('rStats').replaceChildren(...rows.flatMap(([k, v, note]) => {
    const dt = document.createElement('dt'), dd = document.createElement('dd');
    dt.textContent = k; dd.textContent = v;
    if (note) { const small = document.createElement('small'); small.textContent = note[0].toUpperCase() + note.slice(1); dt.append(small); }
    return [dt, dd];
  }));
  show('result');
  if (counts) board.landed(trial ? { task: sum.r, detail: sum.detail, score: sum.score, day: daily.day } : { landing: report(done), detail: Math.round(done.sink * FPM), score: sum.score, day: daily.day });
}

const actions = {
  KeyF: () => { craft.flaps = Math.min(3, craft.flaps + 1); },
  KeyV: () => { craft.flaps = Math.max(0, craft.flaps - 1); },
  KeyG: () => craft.toggleGear(),
  KeyX: () => { craft.spoiler = !craft.spoiler; },
  KeyC: () => { cam = (cam + 1) % CAMS.length; snap = true; look.yaw = look.pitch = 0; },
  // The touch button that undoes a moved view: a turned head looks ahead again, anything else goes back to chase.
  ResetView: () => { if (!(inside() && turned())) cam = 0; snap = true; look.yaw = look.pitch = 0; },
  KeyM: () => { sound.on = !sound.on; if (!sound.on) speechSynthesis?.cancel(); showMusic(); },
  KeyR: () => prepare(mode),
  KeyZ: toggleAutopilot,
  KeyT: changeWarp,
  KeyE: startEngines,
  KeyN: skipAhead,
  KeyB: goAround,
  KeyL: () => cycle('time', TIMES),
  KeyK: () => cycle('weather', WEATHER),
};

addEventListener('keydown', (e) => {
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  if ((e.code === 'KeyP' || e.code === 'Escape') && !e.repeat) return setPaused(state === 'fly');
  if (state !== 'fly') return;
  if (GAME_KEYS.has(e.code)) {
    setTouch(false);
    e.preventDefault();
    if (pilot.on && e.code !== 'Space' && !e.repeat) releaseAutopilot('Autopilot off. You have control');
    // A key still held from before, such as W on the way to the runway, must be pressed again.
    if (!e.repeat) keys.add(e.code);
    if (e.code === 'KeyW' && !e.repeat && taxi?.phase === 'gate') pushBack();
  }
  else if (!e.repeat) actions[e.code]?.();
});
addEventListener('keyup', (e) => keys.delete(e.code));
addEventListener('blur', () => { keys.clear(); setPaused(true); });
// Browsers allow sound only after the first click or key press.
// Touch screens count only a finished tap, and may stop the sound after a call or a visit to another app.
for (const type of ['pointerdown', 'keydown']) addEventListener(type, () => sound.start(), { once: true, capture: true });
addEventListener('click', () => { if (sound.ctx?.state !== 'running') sound.start(); crew.unlock(); }, true);
document.addEventListener('visibilitychange', () => { if (document.hidden) crew.open = false; });
// Counts visits to our Instagram page and homepage, and which link was used. A middle click opens them too.
for (const type of ['click', 'auxclick']) document.addEventListener(type, (e) => {
  const link = e.button < 2 && e.target.closest?.('a[href*="instagram.com"]');
  if (link) track('instagram-clicked', { from: link.closest('#insta') ? 'menu' : link.closest('#feedback') ? 'feedback' : 'after flight' });
  const home = e.button < 2 && e.target.closest?.('#home, #by a');
  if (home) track('home-clicked', { from: home.id === 'home' ? 'button' : 'credit' });
});
new Feedback($('feedback'), () => ({ device: !touch.on ? 'computer' : Math.min(innerWidth, innerHeight) < 600 ? 'phone' : 'tablet' }));
let music = true;
try { music = localStorage.getItem('music') !== 'off'; } catch { /* Storage may be blocked. */ }
$('allSound').addEventListener('click', () => actions.KeyM());
const showMusic = () => { $('allSound').textContent = sound.on ? 'Sound on' : 'Sound off'; $('allSound').setAttribute('aria-pressed', sound.on); return document.querySelectorAll('[data-music]').forEach((b) => { const on = music && sound.on; b.textContent = on ? 'Music on' : 'Music off'; b.setAttribute('aria-pressed', on); }); };
document.querySelectorAll('[data-music]').forEach((b) => b.addEventListener('click', () => {
  // Turning music on also undoes a mute made with M in flight.
  music = !(music && sound.on);
  if (music) sound.on = true;
  try { localStorage.setItem('music', music ? 'on' : 'off'); } catch { /* The choice then lasts until the page closes. */ }
  showMusic();
}));
showMusic();
// Silent when the player has gone to another window or tab.
const playMusic = () => sound.music?.update(music && sound.on && ['menu', 'loading', 'pause'].includes(state) && !document.hidden && document.hasFocus());
document.addEventListener('visibilitychange', () => { playMusic(); if (document.hidden) setPaused(true); });

for (const b of document.querySelectorAll('[data-start]')) b.addEventListener('click', () => prepare(b.dataset.start));
$('resume').addEventListener('click', () => setPaused(false));
for (const b of document.querySelectorAll('[data-again]')) b.addEventListener('click', () => prepare(mode));
for (const b of document.querySelectorAll('[data-menu]')) b.addEventListener('click', () => {
  // Leaving a friend's challenge also takes it out of the address.
  if (location.search) history.replaceState(null, '', location.pathname);
  toMenu();
});

$('search').addEventListener('input', () => {
  const text = $('search').value, hits = index.search(text);
  $('results').replaceChildren(...hits.map((row) => {
    const b = document.createElement('button'), code = document.createElement('b');
    code.textContent = place(row);
    b.append(code, ` ${row[2]}, ${row[4]}`);
    b.addEventListener('click', () => pick(row));
    return b;
  }));
  if (!hits.length && text.trim()) $('results').textContent = 'No airport found. Try a city or a code such as LHR.';
});
$('search').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') $('results').querySelector('button')?.click();
});
for (const b of document.querySelectorAll('[data-airport]')) b.addEventListener('click', () => pick(index.find(b.dataset.airport) ?? null));
for (const b of document.querySelectorAll('[data-trip]')) b.addEventListener('click', () => { choice.trip = b.dataset.trip; choice.slot = choice.trip === 'route' ? 'to' : 'from'; refreshMenu(); });
for (const b of document.querySelectorAll('.slot')) b.addEventListener('click', () => { choice.slot = b.id; refreshMenu(); $('search').focus(); });
for (const id of ['rwy', 'rwyTo']) $(id).addEventListener('change', refreshMenu);
for (const [key, t] of Object.entries(TYPES)) $('type').append(new Option(t.name, key));
for (const [id, set] of [['time', TIMES], ['weather', WEATHER], ['pace', { quick: { name: 'Quick' }, real: { name: 'Real time' } }],
  ['begin', { gate: { name: 'Terminal gate' }, runway: { name: 'Runway' } }], ['level', LEVELS]]) {
  $(id).append(...Object.entries(set).map(([key, v]) => new Option(v.name, key)));
  $(id).addEventListener('change', () => { choice[id] = $(id).value; if (id === 'level') save('level', choice.level); applyConditions(); refreshMenu(); });
}
$('graphics').append(...Object.entries(GRAPHICS).map(([key, g]) => Object.assign(document.createElement('button'), { value: key, textContent: g.name, onclick: () => setGraphics(key) })));
showGraphics();
$('type').addEventListener('change', () => { changeType($('type').value); refreshMenu(); });
for (const [key, l] of Object.entries(LIVERIES)) {
  if (l.hidden) continue;
  let group = $('livery').querySelector(`[label="${l.country}"]`);
  if (!group) { group = document.createElement('optgroup'); group.label = l.country; $('livery').append(group); }
  group.append(new Option(l.name, key));
}
$('livery').addEventListener('change', () => { choice.livery = $('livery').value; dress(); refreshMenu(); });
for (const [id, act] of [['navAp', toggleAutopilot], ['navWarp', changeWarp], ['navSkip', skipAhead], ['navAround', goAround]]) {
  // Keep keyboard focus on the game, or Space would press the button again.
  $(id).addEventListener('pointerdown', (e) => e.preventDefault());
  $(id).addEventListener('click', () => { act(); $(id).blur(); });
}
fillSlot('from');
fillSlot('to');
dress();
applyConditions();
refreshMenu();
showDaily();

// One finger or the mouse looks around, two fingers zoom.
const fingers = new Map();
let moved = 0;
$('view').addEventListener('pointerdown', (e) => { $('view').setPointerCapture(e.pointerId); if (!fingers.size) moved = 0; fingers.set(e.pointerId, { x: e.clientX, y: e.clientY }); });
$('view').addEventListener('pointermove', (e) => {
  const f = fingers.get(e.pointerId);
  if (!f) return;
  const gap = () => { const [p, q] = fingers.values(); return Math.hypot(p.x - q.x, p.y - q.y); };
  const dx = e.clientX - f.x, dy = e.clientY - f.y, wide = fingers.size === 2 ? gap() : 0;
  f.x = e.clientX; f.y = e.clientY;
  moved += Math.abs(dx) + Math.abs(dy);
  // A tap or a slipping finger must not change the view.
  if (e.pointerType === 'touch' && moved < 24) return;
  if (inside()) {
    const k = camera.fov / innerHeight * DEG;
    look.yaw = Math.max(-1.9, Math.min(1.9, look.yaw + dx * k));
    look.pitch = Math.max(-0.9, Math.min(0.9, look.pitch + dy * k));
    return;
  }
  // From the chase view a finger starts right behind the aircraft, so the picture does not jump.
  if (e.pointerType === 'touch' && cam === 0) Object.assign(orbit, { yaw: 0, pitch: 0.2, dist: 44 });
  cam = ORBIT;
  if (wide) { zoom(wide / Math.max(20, gap())); return; }
  orbit.yaw -= dx * 0.006;
  orbit.pitch = Math.max(-0.2, Math.min(1.4, orbit.pitch + dy * 0.005));
});
const zoom = (k) => { orbit.dist = Math.max(25, Math.min(250, orbit.dist * k)); };
for (const t of ['pointerup', 'pointercancel']) $('view').addEventListener(t, (e) => fingers.delete(e.pointerId));
$('view').addEventListener('wheel', (e) => {
  e.preventDefault();
  zoom(Math.exp(e.deltaY * 0.001));
}, { passive: false });

// Tells the player how a phase went.
const announceScore = (r, more = '') => say(`${r.name}: ${r.score}/100${r.note ? `, ${r.note}` : ''}${more}`, 6);

// Feeds the score with what the player is doing now.
function judge(dt) {
  // A challenge keeps its own score.
  if (trial) return;
  const { journey: j } = trip, a = craft;
  if (taxi) {
    if (taxi.phase !== 'taxi') return;
    j.begin(taxi.arrival ? 'in' : 'out');
    return j.taxi(dt, a, { auto: taxi.auto, away: taxi.s > 30 ? taxi.away : 0, crossed: !taxi.cleared && taxi.toHold < -6 });
  }
  if (a.onGround && a.touchdown && (a.landed || a.speed < 15.5)) return;
  if (a.onGround && !a.hasFlown && a.throttle > 0.3) j.begin('takeoff');
  if (j.phase === 'takeoff') {
    j.takeoff(dt, a, a.onGround ? (a.pos.x - runwayEnd.x) * -runwayEnd.dz + (a.pos.z - runwayEnd.z) * runwayEnd.dx : 0);
    if (a.agl * FT > 1000) announceScore(j.end());
  } else if (!a.onGround && a.hasFlown) {
    if (trip.takeoff || a.agl * FT > 2500) j.begin('flight');
    // Leaving the route for a storm is fine, until the aircraft is back on it.
    const cross = nav?.at && nav.at.s > 9000 && nav.at.toGo > 9000 ? nav.at.cross : 0;
    if (sky.ahead) trip.strayed = true;
    else if (Math.abs(cross) < 900) trip.strayed = false;
    if (j.phase === 'flight') j.flight(dt, a, trip.strayed ? 0 : cross, world.weather.storm > 0.1);
  }
}

// Down to taxi speed after landing: score it, then show the way to a parking stand.
function vacate() {
  if (trial && trial.kind !== 'landing') return;
  if (trip.asked || !craft.onGround || !craft.touchdown || !craft.hasFlown || (craft.speed > 15.5 && !craft.landed)) return;
  const { x, z } = craft.pos, rw = craft.env.runwayAt(x, z), j = trip.journey;
  if (!trip.landing) {
    trip.landing = { ...craft.touchdown, stoppedOnRunway: !!rw };
    trip.until = time + 15;
    // Weather that comes and goes is passed on as it was here.
    const w = world.weather;
    trip.air = { time: choice.time, weather: choice.weather !== 'changing' ? choice.weather : w.storm > 0.4 ? 'storm' : w.rain > 0.15 ? 'rain' : 'clear' };
    if (j.phase) j.end();
    if (trial) trial.landed(trip.landing); else announceScore(j.landing(trip.landing));
    // Only safe landings on a runway count.
    if (trip.landing.runway) { track('landing'); save('landings', load('landings', 0) + 1); }
  }
  const l = rw && craft.touchdown.runway ? world.scenery.layoutOf(rw.airport.code) : null;
  if (!l?.ramp.traffic.ready) {
    // The airport's map may still be loading: wait for it, but not for ever.
    trip.asked = !rw || time > trip.until;
    if (!trip.asked) craft.landed = null;
    return;
  }
  trip.asked = true;
  // The daily challenge is only the landing.
  if (daily) return;
  const fx = -Math.sin(craft.euler.y), fz = -Math.cos(craft.euler.y), end = rw.ends.find((e) => e.dx * fx + e.dz * fz > 0.8), { type } = craft, { traffic: t, reserved } = l.ramp;
  if (!end) return;
  const free = (s) => !t.parked.some((p) => p.stand === s);
  const path = (reserved && free(reserved) && l.field.arrive(craft.pos, end, reserved, type.length)) || l.field.arrival(craft.pos, end, type.span, type.length, free)
    // Every stand is taken when the airport's map arrived late: one aircraft makes way.
    || l.field.arrival(craft.pos, end, type.span, type.length);
  if (!path) return;
  path.type = type;
  path.span = type.span;
  t.yield(path);
  if (path.stand !== reserved) l.ramp.furnish();
  taxi = new Taxi(path, type, craft.env.groundHeight);
  scene.add(taxi.group);
  craft.throttle = 0;
  craft.spoiler = false;
  craft.flaps = 0;
  craft.landed = null;
  craft.hasFlown = false;
  keys.delete('KeyS');
  const name = LIVERIES[choice.livery].name;
  crew.tower(`${name} 627, welcome. Follow the green line to your stand.`, `${name} 6 2 7, welcome. Follow the green line to your stand.`);
}

const spoken = (ident) => ident.replace(/\d/g, '$& ').replace('L', 'left').replace('R', 'right').replace('C', 'centre');

// Crew announcements and flight deck calls, each at its moment.
function announce() {
  const a = craft, kt = a.ias * KT, { vr } = a.type, once = (k, on, act) => { if (on && !trip.called[k]) { trip.called[k] = true; act(); } };
  const feet = a.agl * FT, was = trip.agl, call = (t) => { if (rate < 6) crew.call(t); };
  trip.agl = feet;
  if (trip.takeoff) {
    if (taxi && !taxi.arrival) {
      once('doors', taxi.phase === 'push', () => { crew.hush(); crew.cabin('doors'); crew.cabin('safety'); });
      once('seats', taxi.phase === 'taxi' && taxi.toHold < 60, () => crew.cabin('depart'));
    }
    if (!taxi && a.onGround && a.throttle > 0.5) {
      once('v1', kt > vr - 6, () => call('V one'));
      once('rotate', kt > vr, () => call('Rotate'));
    }
    once('climb', a.hasFlown && feet > 2200, () => { crew.hush(); crew.cabin('climb'); });
    once('bumps', a.hasFlown && feet > 3200 && bob.level > 0.5, () => crew.cabin('bumps'));
  }
  once('parked', taxi?.phase === 'parked', () => { crew.hush(); crew.cabin('parked'); });
  once('skip', canSkip() && a.agl > 500, () => say(by('Press N to skip to the landing, or T to speed up time', 'You can skip to the landing with the button at the top'), 6));
  const at = nav?.at;
  if (at && !a.onGround) {
    once('descent', at.s > Math.max(CLIMB, route.descent) || (at.toGo < ARRIVAL + 2000 && at.s > CLIMB), () => { crew.hush(); crew.cabin('descent'); });
    once('landing', at.toGo < 8500, () => { crew.hush(); crew.cabin('landing'); });
    if (!trip.welcomed && at.toGo < 9000) {
      const l = world.scenery.layoutOf(route.to ? route.to[0] : 'CLEARFIELD'), end = l?.field.airport.runways.flatMap((r) => r.ends).find((e) => e.ident === route.end.ident);
      if (end && l.ramp.traffic.ready) { trip.welcomed = true; l.ramp.welcome(end, craft.type); }
    }
  }
  if (!a.onGround && a.hasFlown && a.vel.y < -0.5 && feet < 600 && (nav?.at ? nav.at.toGo < 4000 : true)) {
    for (const h of [500, 100, 50, 40, 30, 20, 10]) if (was > h && feet <= h) { call(h === 20 && a.throttle > 0.12 && !trial ? 'Retard' : `${h}`); break; }
  }
  if (level().wind && !(trial && trial.kind !== 'landing') && !wind.called && !a.onGround && a.hasFlown && (nav?.at ? nav.at.toGo : a.approachGuide()?.dist ?? Infinity) < 7500) {
    wind.called = true;
    const name = LIVERIES[choice.livery].name;
    crew.tower(`${name} 627, cleared to land.${windText()}`, `${name} 6 2 7, cleared to land.${windText()}`);
  }
  if (a.touchdown && a.onGround) {
    once('clap', a.touchdown.runway && a.touchdown.sink * FPM < 260 && a.speed < 45, () => sound.applause());
    once('arrived', a.speed < 22, () => {
      const code = a.touchdown.name?.split(' ')[0], row = code && index.find(code);
      crew.hush();
      Object.assign(crew.facts, crew.place(row ? city(row) : ''));
      crew.cabin('arrived');
    });
  }
}

// Other aircraft and the player's clearance.
function traffic(dt) {
  const { scenery } = world, list = scenery.details ? [...scenery.details.values()] : [scenery];
  const g = craft.approachGuide(), rw = craft.env.runwayAt(craft.pos.x, craft.pos.z);
  const end = g && !craft.onGround && Math.abs(g.lateral) < 8 ? craft.env.runways.flatMap((r) => r.ends).find((e) => e.ident === g.runway && e.rw.airport?.code === g.airport) ?? null : taxi?.arrival ? (rw ? taxi.path.end : null) : taxi || rw ? runwayEnd : null;
  const player = { pos: craft.pos, yaw: craft.euler.y, onGround: craft.onGround, speed: craft.speed, end,
    rolling: craft.onGround && (taxi && !taxi.arrival ? taxi.cleared : !!rw), final: !craft.onGround && g ? g.dist : Infinity, toHold: taxi && !taxi.arrival ? taxi.toHold : 0 };
  for (const l of list) {
    if (!l.ramp) continue;
    const { airport } = l.field;
    if (Math.hypot(airport.x - craft.pos.x, airport.z - craft.pos.z) > 25000) continue;
    l.ramp.update(dt, player);
    l.ramp.airside.blow(craft.wind.x, craft.wind.z);
    if (state === 'fly' && craft.agl < 30 && !(taxi && taxi.phase !== 'taxi') && l.ramp.traffic.hit(craft, craft.type)) craft.crashed = 'Hit another aircraft';
  }
  if (!taxi || taxi.phase !== 'taxi' || taxi.arrival) return;
  const { traffic: t } = home()?.ramp ?? {};
  const ahead = t?.movers.find((m) => m.on && m.pts === taxi.path.pts && m.phase === 'taxi');
  taxi.limit = ahead ? ahead.s - 62 : Infinity;
  if (!taxi.cleared && taxi.toHold < 130 && !ahead && (!t || t.clear(runwayEnd.rw))) {
    taxi.cleared = true;
    const name = LIVERIES[choice.livery].name;
    crew.tower(`${name} 627, runway ${spoken(runwayEnd.ident).replace(/(\d) (?=\d)/g, '$1').trim()}, cleared for take-off.${windText()}`, `${name} 6 2 7, runway ${spoken(runwayEnd.ident)}, cleared for take-off.${windText()}`);
  }
}

// Runs pushback and taxi. Returns true while the aircraft is on its stand or the tug.
function ground(dt) {
  const on = (k) => (keys.has(k) ? 1 : 0), side = on('KeyD') + on('ArrowRight') - on('KeyA') - on('ArrowLeft') + touch.roll;
  if (taxi.auto && side) { taxi.auto = false; say(by('You steer: A and D, thrust with W and S', 'You steer with the stick, thrust with the lever'), 3); }
  if (taxi.auto && touch.lever !== null && taxi.phase === 'taxi') { taxi.auto = false; say(by('You steer: A and D, thrust with W and S', 'You steer with the stick, thrust with the lever'), 3); }
  // The whole travel of the on-screen lever covers the small range allowed on the ground. At its stop it asks for less, like S.
  const lever = touch.lever === null ? 0 : touch.lever === 0 ? -1 : towards(craft.throttle, touch.lever * TAXI_THRUST);
  taxi.update(craft, dt, on('KeyW') - on('KeyS') + lever, Math.max(-1, Math.min(1, side)), keys.has('Space') || touch.brake);
  if (taxi.arrival) {
    if (taxi.phase !== 'taxi' && trip.journey.phase === 'in') report(trip.journey.end());
    if (taxi.phase === 'done') finish();
    return taxi.phase !== 'taxi';
  }
  if (taxi.phase === 'done') {
    const r = trip.journey.phase === 'out' ? trip.journey.end() : null;
    if (taxi.back) { skipTaxi('Rolled back along the runway. Ready for take-off'); return true; }
    endTaxi();
    craft.input.yaw = 0;
    craft.throttle = 0.05;
    keys.delete('KeyW');
    touch.drop();
    if (r) announceScore(r, by('. Lined up: hold W for full throttle', '. Lined up: lever up for take-off')); else say(by('Lined up. Hold W for full throttle', 'Lined up. Push the lever to the top'), 4);
    return false;
  }
  return taxi.phase !== 'taxi';
}

function readInput(dt) {
  const axis = (neg, pos) => (keys.has(pos) ? 1 : 0) - (keys.has(neg) ? 1 : 0);
  const i = craft.input;
  // Gentler controls when time runs fast, so the aircraft feels the same in the hand.
  const soft = 1 / Math.sqrt(rate);
  i.pitch = (axis('ArrowUp', 'ArrowDown') || touch.pitch) * soft * (inverted ? -1 : 1);
  i.roll = (axis('ArrowLeft', 'ArrowRight') || touch.roll) * soft;
  // The on-screen stick also steers on the runway, so there is no separate rudder to hold.
  i.yaw = axis('KeyA', 'KeyD') * (craft.onGround ? 1 : soft) || (craft.onGround ? touch.roll : 0);
  i.brake = keys.has('Space') || touch.brake;
  // Touch screens have one brake button: after landing it works the reversers too.
  i.reverse = keys.has('KeyS') || (touch.brake && craft.hasFlown);
  const lever = touch.lever === null ? 0 : towards(craft.throttle, touch.lever) * 1.2;
  craft.throttle = Math.max(0, Math.min(1, craft.throttle + (axis('KeyS', 'KeyW') * 0.45 + lever) * dt));
}

const tilt = new THREE.Euler(0, 0, 0, 'YXZ'), turn = new THREE.Quaternion();
const v1 = new THREE.Vector3(), v2 = new THREE.Vector3(), v3 = new THREE.Vector3();
function placeCamera(dt) {
  // From outside, the camera follows the true position, so the aircraft can be seen to move about.
  const p = inside() ? plane.position : v3.copy(craft.pos), size = plane.userData.length;
  camera.up.set(0, 1, 0);
  // Small aircraft sit well below the point the big ones are measured from.
  if (p === v3) p.y += Math.min(0, plane.userData.middle);
  // A wider view near the ground makes speed easier to feel.
  let fov = 60 + 12 * Math.min(1, craft.speed / 75) * Math.max(0, 1 - craft.agl / 500);
  if (state === 'menu' || state === 'loading') {
    fov = 60;
    const t = time * 0.06 + 2.5;
    camera.position.set(p.x + Math.cos(t) * size * 1.4, p.y + size * 0.17, p.z + Math.sin(t) * size * 1.4);
    camera.lookAt(p);
  } else if (cam === 0) {
    v1.set(0, 0, -1).applyQuaternion(craft.quat);
    v1.y *= 0.6;
    v2.copy(p).addScaledVector(v1.normalize(), -size * 1.2);
    v2.y += size * 0.25;
    // Smooth the offset, not the position, so speed adds no lag.
    v2.sub(p);
    if (snap) camPos.copy(v2);
    else camPos.lerp(v2, 1 - Math.exp(-dt * 3));
    camera.position.copy(p).add(camPos);
    camera.lookAt(v2.copy(p).addScaledVector(v1, 25));
  } else if (inside()) {
    const seat = cam === SEAT;
    camera.position.copy(seat ? plane.userData.seat : plane.userData.eye);
    if (!seat) camera.position.x -= 0.53;
    camera.position.applyQuaternion(plane.quaternion).add(p);
    const room = seat ? cabin.group : cockpit.group;
    room.position.copy(camera.position);
    room.quaternion.copy(plane.quaternion);
    camera.quaternion.copy(plane.quaternion).multiply(turn.setFromEuler(seat ? tilt.set(look.pitch - 0.06, look.yaw + 1.02, 0) : tilt.set(look.pitch - 0.13, look.yaw, 0)));
    fov = seat ? 62 : 64;
    // Runway joints and rough air are felt in the seat.
    const bump = craft.onGround ? Math.min(0.018, craft.speed * 0.00022) : bob.level * 0.006 + bob.jolt * 0.02;
    camera.position.y += (Math.random() - 0.5) * bump;
  } else if (cam === ORBIT) {
    const far = orbit.dist * size / 36, c = Math.cos(orbit.pitch) * far;
    const yaw = orbit.yaw + craft.euler.y;
    camera.position.set(p.x + Math.sin(yaw) * c, p.y + Math.sin(orbit.pitch) * far, p.z + Math.cos(yaw) * c);
    camera.lookAt(p);
  } else {
    const { airport } = craft.env;
    camera.position.set(airport.x + (airport.code === 'CLEARFIELD' ? 350 : 0), 0, airport.z - (airport.code === 'CLEARFIELD' ? 330 : 0));
    camera.position.y = craft.env.groundHeight(camera.position.x, camera.position.z) + 60;
    camera.lookAt(p);
    fov = Math.max(3, Math.min(55, 3400 / camera.position.distanceTo(p)));
  }
  snap = false;
  const floor = craft.env.groundHeight(camera.position.x, camera.position.z) + 1.5;
  if (camera.position.y < floor) camera.position.y = floor;
  if (shake > 0.01) {
    camera.position.y += (Math.random() - 0.5) * shake * (inside() ? 0.05 : 1);
    shake *= Math.exp(-dt * 5);
  }
  // An upright phone is narrow: open the view so the wings still fit.
  if (camera.aspect < 1 && cam !== TOWER) fov = Math.max(fov, Math.min(86, 2 * Math.atan(0.48 / camera.aspect) / DEG));
  // Shift the picture up so the instrument deck does not hide the aircraft.
  const front = state === 'menu' || state === 'loading';
  const lift = front || inside() ? 0 : 0.12;
  const near = inside() ? 0.05 : 0.3;
  if (camera.near !== near) { camera.near = near; camera.updateProjectionMatrix(); }
  camera.setViewOffset(innerWidth, innerHeight, front && innerWidth > 800 ? -innerWidth * 0.24 : 0, innerHeight * lift, innerWidth, innerHeight);
  if (camera.fov !== fov) { camera.fov = fov; camera.updateProjectionMatrix(); }
  plane.visible = !(inside() && cam === COCKPIT);
  cockpit.group.visible = inside() && cam === COCKPIT;
  cabin.group.visible = inside() && cam === SEAT;
}

const far = (m) => (Math.abs(m) < 1852 ? `${Math.round(Math.abs(m) / 50) * 50} m` : `${(Math.abs(m) / 1852).toFixed(1)} NM`);

function taxiHint() {
  if (taxi.phase === 'gate') return taxi.engines === 'off' ? by('Doors closed. Press E to start the engines, or N to skip to the runway', 'Doors closed. Tap Start engines, or skip to the runway') : taxi.engines === 'starting' ? (craft.type.single ? 'Engine starting' : 'Engines starting') : `${craft.type.single ? 'Engine' : 'Both engines'} running. ${by('Press W to push back', 'Tap Push back')}`;
  if (taxi.phase === 'push') return 'The tug is pushing you back';
  if (taxi.phase !== 'taxi') return taxi.phase === 'dock' ? 'Parking' : 'Engines shutting down';
  const t = taxi.nextTurn(), kt = craft.speed * KT, metres = (m) => `${Math.round(Math.max(0, m) / 10) * 10} m`;
  if (taxi.away > 22 && taxi.s > 30) return 'Return to the green line';
  if (!taxi.cleared && taxi.toHold < 140) return home()?.ramp.traffic.clear(runwayEnd.rw) ? 'Slow down for the red bar' : 'Stop at the red bar. Another aircraft is using the runway';
  if (!taxi.arrival && taxi.cleared && taxi.toHold < 60) return 'Cleared for take-off. Follow the line onto the runway';
  if (taxi.auto) return by('Automatic taxi. Press Z to steer yourself', 'Automatic taxi. Move the stick to steer yourself');
  if (kt < 1 && craft.throttle < 0.1) return by('Hold W to roll, steer with A and D, brake with Space, or press Z for automatic taxi', 'Lever up to roll, stick to steer, or tap Auto taxi');
  if (taxi.arrival && taxi.path.length - taxi.s < 90) return kt > 9 ? by('Slow down for your stand: S and Space', 'Slow down for your stand: lever down, then Brake') : 'Roll gently onto your stand';
  if (t && t.distance < 160) return `${t.right ? 'Right' : 'Left'} turn ${t.distance < 30 ? 'now' : `in ${metres(t.distance)}`}. Keep below 14 kt`;
  return `Follow the green line. ${taxi.arrival ? `Parking in ${metres(taxi.path.length - taxi.s)}` : `Runway in ${metres(taxi.toHold)}`}`;
}

const levelText = (right) => (right ? by('Level the wings: tap →', 'Level the wings: stick right a little') : by('Level the wings: tap ←', 'Level the wings: stick left a little'));

// Keeps "hold it" up for a moment, so the words do not flicker. Other advice goes as soon as it is followed.
let lastTip = null;
function adviseSteadily(a, g) {
  const tip = advise(a, g, trip.coach ??= {}), old = lastTip;
  if (tip && old && old.trip === trip && time < old.until && tip.do !== old.tip.do && !tip.urgent && old.tip.do === 'hold') return old.tip;
  if (tip && (!old || old.trip !== trip || old.tip.do !== tip.do || time >= old.until)) lastTip = { tip, trip, until: time + 0.8 };
  return tip;
}

function tipText(tip) {
  const pct = `${Math.round((tip.thrust ?? 0) * 100)}%`, off = tip.less !== undefined;
  const power = tip.less ? by(`hold S to ${pct} thrust`, `lever down to ${pct}`) : by(`hold W to ${pct} thrust`, `lever up to ${pct}`);
  const also = off ? `, ${power}` : '';
  switch (tip.do) {
    case 'again': return by('Too high to land here. Press R to try again', 'Too high to land here. Pause, then Restart');
    case 'gear': return by('Press G to lower the landing gear', 'Tap Gear to lower the landing gear');
    case 'slow': return by('Too fast for flaps: hold S to 0% thrust', 'Too fast for flaps: lever down to 0%');
    case 'flaps': return by(`Press F for full flaps, now ${flapName(craft.flaps)}`, `Tap Flaps + for full flaps, now ${flapName(craft.flaps)}`);
    case 'level': return levelText(tip.right);
    case 'turn': return tip.right ? by('Runway is to the right: tap →', 'Runway is to the right: stick right a little') : by('Runway is to the left: tap ←', 'Runway is to the left: stick left a little');
    case 'up': return by('Raise the nose: tap ↓', 'Raise the nose: stick down a little') + also;
    case 'down': return by('Lower the nose: tap ↑', 'Lower the nose: stick up a little') + also;
    case 'thrust': return power[0].toUpperCase() + power.slice(1);
    default: return `${tip.back ? 'Coming back to the path' : 'On the path'}. Hold it${tip.final ? `, keep ${pct} thrust` : ''}`;
  }
}

function hint() {
  const a = craft, kt = a.ias * KT, g = a.approachGuide(), { vr, vref } = a.type;
  if (a.stallWarn) return ['STALL: nose down, add power', true];
  if (!a.onGround && a.vel.y < -4 && a.agl / -a.vel.y < 14 && !(g && Math.abs(g.lateral) < 4 && g.vertical > -1.2)) return ['PULL UP', true];
  if (!a.onGround && !a.gearDown && a.agl < 200 && a.vel.y < -1) return [by('GEAR NOT DOWN: press G', 'GEAR NOT DOWN: tap Gear'), true];
  if (kt > 340) return ['OVERSPEED: reduce throttle', true];
  if (nav?.at && !a.onGround && a.agl < 170 && nav.at.s > 14000 && nav.at.toGo > 14000) return ['TERRAIN: climb now', true];
  if (time < notice.until) return [notice.text, false];
  if (taxi) return [taxiHint(), false];
  // The daily challenge is flown without advice. Warnings, and how to brake after touchdown, stay.
  if (trial && !(a.onGround && a.hasFlown)) return ['', false];
  if (a.onGround && a.hasFlown) return [a.speed > 15.5 ? by('Hold Space to brake, hold S for reverse thrust', a.throttle > 0 ? 'Lever to the bottom, then hold Brake' : 'Hold Brake') : trip.landing && !trip.asked ? by('Stop with Space. Waiting for a parking stand', 'Hold Brake. Waiting for a parking stand') : by('Stop with Space', 'Hold Brake to stop'), false];
  if (a.onGround) {
    if (a.throttle < 0.8 && kt < 60) return [by('Hold W for full throttle', 'Push the lever to the top'), false];
    return kt < vr - 4 ? [`${by('Keep centred with A and D', 'Keep centred with the stick')}. Lift off at ${vr} kt`, false] : [by('Hold ↓ to lift the nose', 'Move the stick down to lift the nose'), false];
  }
  const storm = choice.weather === 'changing' ? sky.ahead : null;
  if (storm && a.agl > 250) {
    if (storm.k > 0.35) return [pilot.on ? 'In the storm. The autopilot is holding on' : Math.abs(a.bank) > 18 * DEG ? 'In the storm: level the wings' : 'In the storm: small, calm movements', false];
    const nm = `Storm in ${(Math.max(0, storm.d - 8500) / 1852).toFixed(0)} NM`;
    if (trip.around) return [pilot.on ? 'Going around the storm' : 'Follow the gates around the storm', false];
    if (trip.canAround) return [`${nm}. ${by('Press B to go around', 'Tap Go around')}, or fly through for bonus points`, false];
    return [route ? `${nm}. Fly through for bonus points` : `${nm}. Turn away, or fly through for bonus points`, false];
  }
  if (pilot.on) return [rate > 5 ? `Time is running ${Math.round(rate)} times faster` : '', false];
  const at = nav?.at, landing = at ? at.toGo < 15000 : true;
  if (at && !landing) {
    if (a.gearDown && !a.type.fixedGear && at.s < route.total / 2) return [by('Press G to raise the gear', 'Tap Gear to raise the gear'), false];
    if (a.flaps > 0 && kt > vref + 45 && at.s < route.total / 2) return [by('Press V to raise the flaps', 'Tap Flaps − to raise the flaps'), false];
    if (Math.abs(at.cross) > 260) return [`The path is ${far(at.cross)} to your ${at.cross > 0 ? 'left' : 'right'}`, false];
    const off = at.h + 3.4 - a.pos.y;
    if (Math.abs(off) > 90) return [`${off > 0 ? 'Climb' : 'Descend'} ${Math.round(Math.abs(off) * FT / 50) * 50} ft to the path`, false];
    return [at.s < 14000 ? by('Fly through the gates, or press Z for autopilot', 'Fly through the gates, or tap Autopilot') : '', false];
  }
  if (level().tips && a.hasFlown && a.agl < 22 && (a.env.runwayAt(a.pos.x, a.pos.z) || (g?.dist < 700 && Math.abs(g.lateral) < 8))) {
    if (Math.abs(a.bank) > 6 * DEG) return [levelText(a.bank < 0), false];
    if (a.vel.y > 0.3 && a.agl > 3) return [by('Floating up: tap ↑ once', 'Floating up: stick up a little'), false];
    if (a.throttle > 0.05) return [a.vel.y < -2.4 ? by('Pull up gently: tap ↓, and hold S for 0% thrust', 'Pull up gently: stick down a little, lever to 0%') : by('Hold S for 0% thrust', 'Lever to 0% thrust'), false];
    return [a.vel.y < -2.4 ? by('Pull up gently: tap ↓', 'Pull up gently: stick down a little') : 'Good. Hold it there', false];
  }
  if (level().tips && g && Math.abs(g.lateral) < 8 && landing && a.hasFlown && (a.vel.y < 1.5 || (trip.coach && g.dist < 6000))) {
    const tip = adviseSteadily(a, g);
    if (tip) return [tipText(tip), !!tip.urgent];
  }
  if (a.gearDown && !a.type.fixedGear && a.agl > 25 && a.vel.y > 1) return [by('Press G to raise the gear', 'Tap Gear to raise the gear'), false];
  if (a.flaps > 0 && kt > Math.min(180, vref + 40) && a.vel.y > 1) return [by('Press V to raise the flaps', 'Tap Flaps − to raise the flaps'), false];
  return ['', false];
}

function panel() {
  const a = craft;
  $('thr').style.transform = `scaleY(${a.reversing ? 0.3 : a.throttle})`;
  $('eng').style.bottom = `${a.engine * 100}%`;
  $('thrBox').classList.toggle('rev', a.reversing);
  $('thrText').textContent = a.reversing ? 'REV' : `${Math.round(a.throttle * 100)}%`;
  const set = (id, text, on, warn) => {
    $(id).textContent = text;
    $(id).className = warn ? 'warn' : on ? 'on' : '';
  };
  set('sFlaps', flapName(a.flaps), a.flaps > 0, Math.abs(a.flapPos - a.flaps) > 0.05);
  const moving = a.gearPos > 0.02 && a.gearPos < 0.98;
  set('sGear', moving ? 'MOVING' : a.gearDown ? 'DOWN' : 'UP', a.gearDown, moving);
  set('sSpoil', a.spoiler ? 'OUT' : 'IN', false, a.spoiler);
  set('sBrake', a.input.brake ? 'ON' : 'OFF', a.input.brake);
  $('sCam').textContent = CAMS[cam];
  $('sSound').textContent = sound.on ? 'ON' : 'OFF';
  $('hud').classList.toggle('inside', inside());
  if (touch.on) {
    const most = taxi ? TAXI_THRUST : 1, at = touch.lever ?? Math.min(1, a.throttle / most);
    $('leverFill').style.transform = `scaleY(${Math.min(1, a.throttle / most)})`;
    $('leverKnob').style.bottom = `${8 + at * 84}%`;
    $('leverText').textContent = a.reversing ? 'REV' : `${Math.round(a.throttle * 100)}%`;
    const tell = (id, text, on) => { $(id).textContent = text; $(id).parentElement.classList.toggle('lit', on); };
    tell('tFlaps', flapName(a.flaps), a.flaps > 0);
    $('tReset').hidden = cam === 0;
    tell('tGear', moving ? 'MOVING' : a.gearDown ? 'DOWN' : 'UP', a.gearDown);
    tell('tSpoil', a.spoiler ? 'OUT' : 'IN', a.spoiler);
  }
  navPanel();
  const [text, alert] = hint();
  $('hint').textContent = text;
  $('hint').hidden = !text || state === 'result';
  $('hint').classList.toggle('alert', alert);
}

function navPanel() {
  const at = nav?.at;
  $('nav').classList.toggle('trip', !!at);
  $('navTitle').textContent = route ? `${city(route.from)} to ${city(route.to)}` : daily?.duel ? `Beat ${daily.duel.who}: ${daily.duel.score}/100` : 'Free flight';
  $('navGoal').hidden = !trial;
  $('nav').classList.toggle('challenge', !!trial);
  if (trial) $('navGoal').textContent = `${trial.goal}.${windText()}`;
  if (at) {
    $('navGo').textContent = `${(at.toGo / 1852).toFixed(at.toGo < 37000 ? 1 : 0)} NM, ${craft.onGround ? 'on the ground' : duration(at.toGo / Math.max(80, craft.speed) / rate)}`;
    const turn = route.nextTurn(at.s), down = route.descent - at.s;
    const nm = (m) => `${(m / 1852).toFixed(1)} NM`;
    let next = `Runway ${route.end.ident} is straight ahead`;
    if (turn && (turn.distance < Math.max(6000, down) || down < 0)) next = `${turn.distance < 400 ? 'Turning' : 'Turn'} ${turn.right ? 'right' : 'left'} to ${String(turn.heading).padStart(3, '0')}°${turn.distance < 400 ? '' : ` in ${nm(turn.distance)}`}`;
    else if (down > 0) next = `Descend in ${nm(down)}`;
    $('navNext').textContent = next;
    $('navAim').textContent = `${(Math.round(at.h * FT / 100) * 100).toLocaleString('en')} ft, ${Math.round(nav.guide.speed)} kt`;
  }
  const key = (k) => by(` (${k})`, '');
  const { journey: j } = trip, last = j.rows().filter((r) => !r.skipped).at(-1);
  $('navScore').textContent = j.phase ? `${PHASES[j.phase].name}: ${j.now}/100` : last ? `${last.name}: ${last.score}/100` : '';
  if (trial) $('navTitle').textContent = `${daily.duel ? 'Challenge' : 'Daily challenge'}: ${KINDS[daily.kind].toLowerCase()}`;
  if (trial) $('navScore').textContent = trial.now(craft);
  $('navScore').hidden = !$('navScore').textContent;
  $('navAp').textContent = pilot.on ? `Autopilot on${key('Z')}` : `Autopilot${key('Z')}`;
  $('navAp').setAttribute('aria-pressed', pilot.on);
  $('navWarp').textContent = `Time ${rate < 5 ? Math.round(rate * 10) / 10 : Math.round(rate)}×${key('T')}`;
  $('navWarp').setAttribute('aria-pressed', warp > 1);
  $('navWarp').hidden = touch.on && !pilot.on;
  $('navAround').hidden = true;
  if (taxi) {
    const left = Math.max(0, taxi.arrival ? taxi.path.length - taxi.s : taxi.toHold), gate = taxi.phase === 'gate', where = taxi.arrival ? 'parking' : `runway ${runwayEnd.ident}`;
    $('navTitle').textContent = `${route ? `${city(route.from)} to ${city(route.to)}` : 'Free flight'}, ${gate ? 'at the gate' : taxi.phase === 'push' ? 'pushback' : taxi.phase !== 'taxi' ? 'parked' : `taxi ${Math.round(craft.speed * KT)} kt, ${Math.round(left / 10) * 10} m to ${where}`}`;
    $('nav').classList.remove('trip');
    $('navAp').textContent = gate ? (taxi.engines === 'off' ? `Start engines${key('E')}` : taxi.engines === 'on' ? `Push back${key('W')}` : craft.type.single ? 'Engine starting' : 'Engines starting') : taxi.auto ? `Auto taxi on${key('Z')}` : `Auto taxi${key('Z')}`;
    $('navAp').setAttribute('aria-pressed', !gate && taxi.auto);
    $('navSkip').hidden = taxi.arrival && taxi.phase !== 'taxi';
    $('navSkip').textContent = taxi.arrival ? `Skip to parking${key('N')}` : `Skip to runway${key('N')}`;
    return;
  }
  $('navAround').hidden = !trip.canAround;
  $('navAround').textContent = `Go around${key('B')}`;
  // One row of buttons on a phone: skipping can wait until the storm is dealt with.
  $('navSkip').hidden = !canSkip() || (touch.on && trip.canAround);
  $('navSkip').textContent = canSkip() && skipTarget() > route.total - ARRIVAL - 1 ? `Skip to landing${key('N')}` : `Skip to descent${key('N')}`;
}

// Lowers the resolution when frames are slow, and puts it back if that did not help,
// for example when the browser itself limits the frame rate.
const pace = { sum: 0, n: 0, before: 0, locked: false };
function tuneQuality(dt) {
  if (pace.locked || state !== 'fly' || dt >= 0.1) return;
  pace.sum += dt;
  if (++pace.n < 120) return;
  const mean = pace.sum / pace.n;
  pace.sum = pace.n = 0;
  const set = (q) => { quality = q; resize(); };
  if (pace.before && mean > pace.before * 0.92) {
    pace.locked = true;
    set(quality / 0.8);
  } else if (mean > 0.022 && quality > 0.8) {
    pace.before = mean;
    set(quality * 0.8);
  } else pace.before = 0;
}

// The player's own choice of graphics, taken over at once.
function setGraphics(level) {
  useGraphics(level, phone);
  save('graphics', level);
  world.setGraphics();
  // The paint is drawn sharper on higher levels.
  dress();
  if (!gfx.glow) glow.dispose();
  quality = Math.min(devicePixelRatio, gfx.dots);
  Object.assign(pace, { sum: 0, n: 0, before: 0, locked: false });
  resize();
  showGraphics();
}
function showGraphics() {
  for (const b of $('graphics').children) b.setAttribute('aria-pressed', b.value === gfx.level);
  $('graphicsNote').textContent = gfx.note;
}

const STEP = 1 / 120;
let last = performance.now(), acc = 0, steps = 0;
function frame(now) {
  const dt = Math.min(0.1, Math.max(0, (now - last) / 1000));
  last = now;
  tuneQuality(dt);
  tick(dt);
  requestAnimationFrame(frame);
}

let held = false;
function tick(dt) {
  if (state !== 'pause') time += dt;
  if (state === 'fly') {
    if (taxi) { held = ground(dt * rate); if (state !== 'fly') return; } else { held = false; if (pilot.on) craft.input.brake = false; else readInput(dt); }
    rate += (targetRate() - rate) * Math.min(1, dt * 2.5);
    if (world.scenery instanceof RealScenery) world.scenery.hurry = rate > 30;
    if (held) acc = 0; else acc += dt * rate;
    judge(dt * rate);
    announce();
    skyStep(held ? 0 : dt * rate);
    // Looking for a free path costs a little time, so only once a second.
    if (time > (trip.look ?? 0)) { trip.look = time + 1; trip.canAround = !!wayAround(); }
    while (acc >= STEP && !craft.crashed && !craft.landed && !trial?.done) {
      if (pilot.on && steps++ % 4 === 0) {
        const { at } = pilot.fly(craft, route, STEP * 4);
        // Hand over with the runway ahead, about 600 ft up.
        if (at && at.toGo < 3400) releaseAutopilot('You have control. Land straight ahead');
      }
      craft.step(STEP);
      trial?.step(STEP, craft);
      acc -= STEP;
    }
    followOrigin();
    const guide = route || pilot.on ? pilot.guide(craft, route) : null;
    nav = guide && { route, at: guide.at, guide, active: !craft.onGround && (pilot.on || !guide.at || guide.at.toGo > 1500) };
    pathway.update(craft, nav?.at, craft.env.pr);
    vacate();
    if (craft.contact) {
      shake = Math.min(1.2, craft.contact.sink * 0.25);
      bob.touch(craft.contact.sink);
      if (craft.isPaved()) sound.screech(craft.speed);
      sound.thump(craft.contact.sink);
      craft.contact = null;
    }
    if (trial?.called && !trip.called.around) {
      trip.called.around = true;
      const name = LIVERIES[choice.livery].name;
      crew.hush();
      say('GO AROUND! The runway is not clear', 6);
      crew.tower(`${name} 627, go around! The runway is not clear.`, `${name} 6 2 7, go around! Go around!`);
    }
    if (craft.crashed || craft.landed || trial?.done) { if (craft.crashed) { shake = 3; sound.thump(6); } finish(); }
  }
  if (state === 'fly' || state === 'result') traffic(dt * (state === 'fly' ? rate : 1));
  plane.position.copy(craft.pos);
  plane.quaternion.copy(craft.quat);
  if (state === 'fly' || state === 'pause') {
    if (state === 'fly') {
      bob.update(dt, craft, world.weather.rough, rate);
      if (bob.jolt > 0.35 && !bob.felt) sound.thump(bob.jolt * (inside() ? 1.5 : 0) - 1);
      bob.felt = bob.jolt > 0;
      // Outside views feel the hard knocks of a fast roll too.
      if (craft.onGround && bob.knock > 0) { shake = Math.max(shake, bob.knock * 0.22); if (bob.knock > 0.45) sound.thump(bob.knock - 1.4); bob.knock = 0; }
      craft.rough = Math.max(Math.min(1, world.weather.rough * level().air), bob.level * 0.55);
    }
    plane.position.add(v1.set(bob.x, bob.y, 0).applyQuaternion(craft.quat));
    plane.quaternion.multiply(turn.setFromEuler(tilt.set(bob.pitch, bob.yaw, bob.roll)));
  }
  plane.userData.flex(bob.wing);
  plane.userData.update(craft, time, state === 'pause' ? 0 : dt);
  placeCamera(dt);
  world.update(craft.pos, camera, state === 'loading' ? 8 : 2);
  const strike = world.weatherStep(camera, craft, cam !== TOWER && state !== 'menu' && state !== 'loading', state === 'pause' ? 0 : dt);
  if (strike && state === 'fly') sound.thunder(strike);
  if (state === 'loading') checkLoading();
  const view = inside() ? cam : 0;
  if (view === COCKPIT) cockpit.update(craft, night.value);
  if (view === SEAT) cabin.update(taxi?.phase !== 'parked' && (craft.onGround || craft.agl < 700 || bob.level > 0.5), night.value * (craft.agl < 3000 && !(taxi?.phase === 'gate') ? 1 : 0.3));
  if (state === 'fly' && taxi && (choice.type === 'a320' || choice.type === 'a321')) {
    const barks = ptu.update(dt, taxi.phase, craft.speed);
    if (barks) sound.ptu(barks);
  }
  // Phone speakers are small: the engines step back while someone speaks.
  sound.duck = phone && (crew.busy || crew.talk?.speaking) ? 0.4 : 1;
  sound.update(craft, state !== 'fly', world.wet, view);
  playMusic();
  if (state !== 'menu' && state !== 'loading') { 
    // Phones show the slim instruments; the full ones are then needed only on the flight deck's own screens.
    if (!touch.on || (inside() && cam === COCKPIT)) hud.draw(craft, nav, radar());
    if (touch.on) slimHud.draw(craft, nav, radar());
    panel();
  }
  if (state === 'fly' && !trip.photo && craft.hasFlown && !craft.onGround && craft.vel.y < -0.4 && craft.agl < 13 && craft.env.runwayAt(craft.pos.x, craft.pos.z)) trip.photo = takePhoto();
  renderer.render(scene, camera);
  // Lamps in the dark should glow more than a bright day sky.
  if (gfx.glow) glow.apply(renderer, 0.28 + 0.5 * night.value);
}
const radar = () => (choice.weather === 'changing' ? sky.cells : []);

world.update(craft.pos, camera, 30);
setTouch(phone);
turning = new Screen(() => setPaused(true));
if (document.fullscreenEnabled) {
  $('full').hidden = false;
  $('full').addEventListener('click', async () => {
    if (document.fullscreenElement) return document.exitFullscreen();
    try { await document.documentElement.requestFullscreen({ navigationUI: 'hide' }); await screen.orientation.lock('landscape'); } catch { /* Tablets and computers may refuse to turn the screen. */ }
  });
}
const asked = new URLSearchParams(location.search).get(PARAM), found = asked === null ? null : unpack(asked, flights, dayOf());
if (found) openDuel(found);
else {
  show('menu');
  if (asked !== null) { $('menuError').textContent = 'This challenge link does not work. Ask your friend to send it again.'; $('menuError').hidden = false; $('menuError').scrollIntoView({ block: 'center' }); }
}
requestAnimationFrame(frame);
startCounting(BOARD);
if (found) track('challenge-opened');
// Used by automated play tests.
// For tests and debugging; left out of the web version.
if (DEV) window.__sim = { get trial() { return trial; }, startDaily, showDaily, toMenu, sky, touch, get quality() { return quality; }, bob, ptu, get taxi() { return taxi; }, get trip() { return trip; }, crew, sound, look, scene, camera, keys, actions, home, prepare, set cam(v) { cam = v; snap = true; }, get cam() { return cam; }, setPlane, orbit, craft, world, pick, index, renderer, tick, choice, pilot, refreshMenu, plan: (a, i, b) => new Route(index.find(a), i, index.find(b), null, fetchElevation), get route() { return route; }, get nav() { return nav; }, get warp() { return warp; }, get rate() { return rate; }, applyConditions, get state() { return state; } };
