// 공룡섬 로봇 탐험대 - PC에서 실행하는 게임 서버
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import QRCode from 'qrcode';
import * as W from './shared/world.js';

const DIR = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT) || 3000;
const SAVE_FILE = process.env.SAVE_FILE || path.join(DIR, 'save.json');

// ---------- 저장 ----------
const freshWorld = () => ({ rock: W.ROCK_HP, gate: false, core: false, coreRogue: false, coreRex: false, skyOpen: false, coreSky: false });
let save = { world: freshWorld(), players: {}, dinoOwners: {}, daily: null, trophies: 0, builds: [] };
try { save = { ...save, ...JSON.parse(fs.readFileSync(SAVE_FILE, 'utf8')) }; } catch { /* 첫 실행 */ }
let saveTimer = null;
function persist() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    fs.writeFile(SAVE_FILE, JSON.stringify(save), err => { if (err) console.error('저장 실패:', err.message); });
  }, 300);
}
const freshProfile = () => ({ name: '탐험가', color: 0, parts: [], berries: [], berryCount: 0, robot: false, dino: 0, wallet: 0, hat: 0, hats: [0], ptero: 0, up: { atk: 0, hp: 0, rate: 0 }, upPts: 0 });

// ---------- 게임 상태 ----------
const world = save.world = { ...freshWorld(), ...save.world };
const sessions = new Map(); // ws -> session
let nextSid = 1;
let plateUntil = 0;

// 트리케라톱스(tri)는 풀밭에, 익룡(ptero)은 하늘 언덕에 산다
const dinos = [];
function dinoSpawn(d) {
  const n = d.kind === 'tri' ? W.DINO_COUNT : W.PTERO_COUNT, a = ((d.id % n) / n) * Math.PI * 2, r = d.kind === 'tri' ? 8 : 4;
  Object.assign(d, { x: d.home.x + Math.cos(a) * r, z: d.home.z + Math.sin(a) * r, ry: a, rider: 0, tx: null, tz: null, follow: false });
}
for (let i = 1; i <= W.DINO_COUNT + W.PTERO_COUNT; i++) {
  const kind = i <= W.DINO_COUNT ? 'tri' : 'ptero';
  const d = { id: i, kind, home: kind === 'tri' ? W.DINO_HOME : W.CLIFF, owner: save.dinoOwners[i] || null, wait: Math.random() * 3 }; // owner: 주인의 pid
  dinoSpawn(d); dinos.push(d);
}
let nextBuildId = save.builds.reduce((m, b) => Math.max(m, b.i), 0) + 1;
const env = { mode: 'auto', weather: 'clear', clock: 0, autoAtk: true, warned: false };
const isNight = () => def.on || env.mode === 'night' || (env.mode === 'auto' && env.clock >= W.DAY_LEN);
let gifts = [], nextGiftId = 1;
// 디펜스 모드
const def = { on: false, wave: 0, hp: W.SHIP_HP, enemies: [], queue: [], spawnAt: 0, waveAt: 0, down: new Map(), fenceHp: new Map(), easy: false, nextId: 1 };
const cloudPlateT = [0, 0];
const giant = { x: W.GIANT_START.x, z: W.GIANT_START.z, ry: Math.atan2(W.CAMP.x - W.GIANT_START.x, W.CAMP.z - W.GIANT_START.z), pilot: 0, arm: 0, punchAt: 0 };

// 고장 난 로봇 3대와 티라노
const rogues = [];
for (let i = 1; i <= W.ROGUE_COUNT; i++) {
  const a = (i / W.ROGUE_COUNT) * Math.PI * 2;
  const home = { x: W.ROGUE_HOME.x + Math.cos(a) * 14, z: W.ROGUE_HOME.z + Math.sin(a) * 14 };
  rogues.push({ id: i, home, x: home.x, z: home.z, ry: a, state: 'patrol', target: 0, until: 0, tx: null, tz: null, wait: 1 });
}
const rex = { x: W.NEST.x, z: W.NEST.z, ry: -2.2, state: 'sleep', timer: 6, target: 0, carrier: 0 };

const players = () => [...sessions.values()].filter(s => s.pid && !s.host);
const byPid = pid => players().find(s => s.pid === pid);
const dist = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);

function send(ws, msg) { if (ws.readyState === 1) ws.send(JSON.stringify(msg)); }
function broadcast(msg) {
  const data = JSON.stringify(msg);
  for (const ws of sessions.keys()) if (ws.readyState === 1) ws.send(data);
}
function sendMe(s) {
  // 강화를 모두 끝까지 올렸으면 남은 선택권은 별 조각 3개씩으로 바꿔 준다
  const q = s.prof;
  if (q.upPts > 0 && q.up && Object.keys(W.UPGRADES).every(k => q.up[k] >= W.UP_MAX)) {
    const n = q.upPts * 3; q.upPts = 0; q.wallet += n;
    send(s.ws, { t: 'fx', k: 'upFull', n });
  }
  const p = s.prof;
  send(s.ws, { t: 'me', parts: p.parts, berries: p.berries, berryCount: p.berryCount, robot: p.robot, dino: p.dino, stars: daily().stars[s.pid] || [],
    wallet: p.wallet, hat: p.hat, hats: p.hats, ptero: p.ptero, up: p.up, upPts: p.upPts });
}
const buildsMsg = () => ({ t: 'builds', list: save.builds.map(b => ({ i: b.i, k: b.k, x: b.x, z: b.z, r: b.r, c: b.c })) });
function earn(s, n) { s.prof.wallet += n; persist(); sendMe(s); }
const giantActive = () => world.core && world.coreRogue && world.coreRex && world.coreSky;

// ---------- 오늘의 미션 ----------
function today() { const d = new Date(); return d.getFullYear() * 10000 + (d.getMonth() + 1) * 100 + d.getDate(); }
function daily() {
  const day = today();
  if (!save.daily || save.daily.day !== day) {
    save.daily = { day, counts: {}, stars: {}, done: false, boulders: [] };
    for (const r of rogues) Object.assign(r, { state: 'patrol', x: r.home.x, z: r.home.z, tx: null }); // 밤사이 다시 고장난다
    persist();
  }
  if (!save.daily.boulders) save.daily.boulders = [];
  return save.daily;
}
function dailyMsg() {
  const d = daily();
  return { t: 'daily', day: d.day, done: d.done, trophies: save.trophies, missions: W.missionsFor(d.day).map(id => ({ id, n: Math.min(Math.floor(d.counts[id] || 0), W.MISSIONS[id].goal) })) };
}
function bump(id, amount = 1) {
  const d = daily(), ids = W.missionsFor(d.day);
  if (!ids.includes(id) || d.done) return;
  const before = Math.floor(d.counts[id] || 0);
  d.counts[id] = (d.counts[id] || 0) + amount;
  if (Math.floor(d.counts[id]) === before) return;
  if (ids.every(k => (d.counts[k] || 0) >= W.MISSIONS[k].goal)) {
    d.done = true; save.trophies++; broadcast({ t: 'fx', k: 'missionsDone' });
    for (const s of players()) earn(s, 5); // 미션을 다 하면 모두에게 별 5개
  }
  persist(); broadcast(dailyMsg());
}
function checkAllCores() {
  if (world.core && world.coreRogue && world.coreRex) broadcast({ t: 'fx', k: 'win2' });
}

function snapshot() {
  return {
    t: 'state',
    players: players().map(s => ({
      i: s.sid, n: s.prof.name, c: s.prof.color, ch: s.prof.ch || 0, x: s.x, y: s.y, z: s.z, r: s.ry,
      d: s.riding, b: s.prof.robot ? 1 : 0, k: s.prof.dino ? 1 : 0, p: s.prof.parts.length, h: s.prof.hat, g: s.giant || 0, q: Math.max(0, Math.round((s.hp ?? 100) / W.maxHp(s.prof.up) * 100)),
    })),
    gifts: gifts.map(g => ({ i: g.id, x: g.x, z: g.z, k: g.k })),
    def: { on: def.on ? 1 : 0, w: def.wave, hp: Math.max(0, Math.round(def.hp)), lv: save.defLevel || 1, best: save.best || 0, left: def.enemies.length + def.queue.length, dn: [...def.down.keys()], ez: def.easy ? 1 : 0, nx: def.waveAt ? Math.max(0, Math.ceil((def.waveAt - Date.now()) / 1000)) : 0 },
    en: def.enemies.map(e => ({ i: e.id, k: e.k, x: +e.x.toFixed(1), z: +e.z.toFixed(1), r: +e.ry.toFixed(2), h: e.hp, m: e.mh, f: e.fell ? 1 : 0, g: e.rage ? 1 : 0 })),
    giant: { x: +giant.x.toFixed(2), z: +giant.z.toFixed(2), r: +giant.ry.toFixed(2), a: giantActive() ? 1 : 0, p: giant.pilot, m: giant.arm },
    dinos: dinos.map(d => {
      const owner = d.owner && save.players[d.owner];
      return { i: d.id, t: d.kind === 'ptero' ? 1 : 0, x: +d.x.toFixed(2), z: +d.z.toFixed(2), r: +d.ry.toFixed(2), o: owner ? owner.color : -1, rd: d.rider };
    }),
    rogues: rogues.map(r => ({ i: r.id, x: +r.x.toFixed(2), z: +r.z.toFixed(2), r: +r.ry.toFixed(2), s: r.state === 'off' ? (perks().guards ? 3 : 2) : r.state === 'stun' ? 1 : 0 })),
    rex: { x: +rex.x.toFixed(2), z: +rex.z.toFixed(2), r: +rex.ry.toFixed(2), s: rex.state, c: rex.carrier, f: perks().rex ? 1 : 0 },
    w: { rock: world.rock, gate: world.gate, core: world.core, plate: Date.now() < plateUntil, c2: world.coreRogue, c3: world.coreRex,
      pk: Object.keys(W.PERKS).filter(k => perks()[k]),
      c4: world.coreSky, so: world.skyOpen, sp: cloudPlateT.map(t => Date.now() < t), night: isNight(), wx: env.weather, dl: env.mode === 'auto' && !def.on ? Math.max(0, Math.ceil(W.DAY_LEN - env.clock)) : -1, aa: env.autoAtk ? 1 : 0,
      bo: W.BOULDERS.filter(b => !daily().boulders.includes(b.id)).map(b => b.id) },
  };
}

// ---------- 공룡 움직임 ----------
function moveDino(d, tx, tz, speed, dt) {
  const dx = tx - d.x, dz = tz - d.z, len = Math.hypot(dx, dz);
  if (len < 0.01) return true;
  const step = Math.min(len, speed * dt);
  const n = W.resolveMove(d.x, d.z, d.x + (dx / len) * step, d.z + (dz / len) * step, world, d.kind === 'ptero');
  d.x = n.x; d.z = n.z; d.ry = Math.atan2(dx, dz);
  return len <= step;
}

function tick(dt) {
  const now = Date.now();
  const online = players();
  for (const d of dinos) {
    if (d.rider) {
      const s = online.find(p => p.sid === d.rider);
      if (!s) { d.rider = 0; continue; }
      d.x = s.x; d.z = s.z; d.ry = s.ry;
      if (d.kind === 'tri' && dist(d, W.PLATE) < 3) plateUntil = now + (online.length <= 1 ? 15000 : 800);
      continue;
    }
    const owner = d.owner && byPid(d.owner);
    if (owner) {
      // 주인을 따라다닌다
      if (dist(d, owner) > 10) d.follow = true;
      if (d.follow && (moveDino(d, owner.x, owner.z, 10, dt) || dist(d, owner) < 6)) d.follow = false;
      continue;
    }
    // 풀밭을 어슬렁거린다
    if (d.tx === null) {
      d.wait -= dt;
      if (d.wait <= 0) {
        const a = Math.random() * Math.PI * 2, r = Math.random() * (d.kind === 'tri' ? 22 : 6);
        const tx = d.home.x + Math.cos(a) * r, tz = d.home.z + Math.sin(a) * r;
        if (W.height(tx, tz) > 1) { d.tx = tx; d.tz = tz; }
      }
    } else if (moveDino(d, d.tx, d.tz, 2, dt)) { d.tx = null; d.wait = 2 + Math.random() * 5; }
  }
  for (const s of online) {
    // 플레이어가 이번 틱에 얼마나 움직였는지 (티라노 눈치 보기, 공룡 달리기 미션)
    const step = s.px === undefined ? 0 : Math.hypot(s.x - s.px, s.z - s.pz);
    s.moved = step > 0.12 && step < 5;
    if (s.riding && s.moved) bump('ride', step);
    s.px = s.x; s.pz = s.z;
  }
  tickClock(dt, now, online);
  tickStage4(now, online);
  tickDefense(dt, now, online);
  tickRogues(dt, now, online);
  tickRex(dt, online);
  broadcast(snapshot());
}

function tickStage4(now, online) {
  // 섬지기가 떨어뜨린 선물: 먼저 닿는 사람이 연다
  for (const g of [...gifts]) {
    const s = online.find(q => dist(q, g) < 2.8 && Math.abs(q.y - W.height(g.x, g.z)) < 5);
    if (!s) continue;
    gifts = gifts.filter(q => q !== g);
    broadcast({ t: 'fx', k: 'gift', by: s.sid, x: g.x, z: g.z, v: g.v });
    earn(s, g.v);
  }
  // 구름 섬의 쌍둥이 발판: 둘이 동시에 밟아야 한다 (혼자 접속했을 때는 20초 유지)
  W.CLOUD_PLATES.forEach((pl, i) => {
    if (online.some(s => dist(s, pl) < 2.8 && s.y > W.CLOUD.y - 3)) cloudPlateT[i] = now + (online.length <= 1 ? 20000 : 800);
  });
  if (!world.skyOpen && cloudPlateT.every(t => now < t)) { world.skyOpen = true; persist(); broadcast({ t: 'fx', k: 'skyOpen' }); }
  // 거대 로봇은 조종사를 따라 움직인다
  const pilot = online.find(s => s.sid === giant.pilot), arm = online.find(s => s.sid === giant.arm);
  if (!pilot) giant.pilot = 0; else { giant.x = pilot.x; giant.z = pilot.z; giant.ry = pilot.ry; }
  if (!arm) giant.arm = 0; else { arm.x = giant.x; arm.z = giant.z; }
}

// ---------- 시간의 흐름 ----------
function tickClock(dt, now, online) {
  // 체력은 잠깐 안 맞으면 천천히 돌아온다
  for (const s of online) {
    const mx = W.maxHp(s.prof.up);
    if (s.hp === undefined || s.hp > mx) s.hp = mx;
    if (s.hp < mx && now - (s.hitAt || 0) > 4000) s.hp = Math.min(mx, s.hp + (def.on ? 6 : 20) * dt);
  }
  if (env.mode !== 'auto' || def.on || !online.length) return;
  env.clock += dt;
  if (!env.warned && env.clock >= W.DAY_LEN - 30 && env.clock < W.DAY_LEN) { env.warned = true; broadcast({ t: 'fx', k: 'dusk', atk: env.autoAtk ? 1 : 0 }); }
  if (env.clock >= W.DAY_LEN) {
    if (env.autoAtk) startDefense(); // 밤이 되면 군단이 저절로 온다
    else if (env.clock >= W.DAY_LEN + 90) { env.clock = 0; env.warned = false; }
  }
}

// ---------- 디펜스 모드 ----------
function startWave(n) {
  const L = save.defLevel || 1, P = Math.max(1, players().length);
  def.wave = n; def.queue = [];
  const count = Math.round((3 + 2 * n + L) * (P > 1 ? 1.5 : 1));
  for (let i = 0; i < count; i++) {
    const r = Math.random();
    def.queue.push(n >= 4 && r < 0.15 ? 3 : n >= 3 && r < 0.35 ? 2 : n >= 2 && r < 0.6 ? 1 : 0);
  }
  if (n === W.DEF_WAVES) { const b = W.bossFor(L); def.queue.push(b); if (b === 7) def.queue.push(b); } // 쌍둥이는 둘이 온다
  def.spawnAt = Date.now() + 1500;
  broadcast({ t: 'fx', k: 'wave', n });
}
function startDefense() {
  if (def.on || !W.DEF_SPAWNS.length) return;
  Object.assign(def, { on: true, hp: W.SHIP_HP, enemies: [], waveAt: 0 }); env.clock = W.DAY_LEN; def.down.clear(); def.fenceHp.clear();
  broadcast({ t: 'fx', k: 'defStart', lv: save.defLevel || 1 });
  startWave(1);
}
function endDefense(win) {
  def.on = false; def.enemies = []; def.queue = []; def.wave = 0; def.waveAt = 0; def.down.clear(); def.fenceHp.clear();
  env.clock = 0; env.warned = false; // 아침이 온다
  if (win) {
    const L = save.defLevel || 1, prize = 5 + 2 * L;
    save.defLevel = L + 1;
    for (const s of players()) earn(s, prize);
    broadcast({ t: 'fx', k: 'defWin', lv: L, v: prize });
  } else if (win === false) gameOver();
  persist();
}
// 탐험선을 지키지 못하면 게임 오버: 기록을 남기고 새 판을 시작한다
// (이번 판의 단계, 강화, 지은 시설, 별 조각은 사라지고 공룡·로봇·코어·모자는 남는다)
function gameOver() {
  const lv = save.defLevel || 1;
  save.best = Math.max(save.best || 0, lv - 1);
  save.defLevel = 1; save.builds = []; gifts = [];
  for (const p of Object.values(save.players)) { p.up = { atk: 0, hp: 0, rate: 0 }; p.upPts = 0; p.wallet = 0; }
  for (const s of players()) { s.hp = W.maxHp(s.prof.up); sendMe(s); }
  broadcast({ t: 'fx', k: 'gameOver', lv, best: save.best });
  broadcast(buildsMsg());
}
const perks = () => (save.perks ||= {});
function grantPerk(bossKind) {
  const id = Object.keys(W.PERKS).find(k => W.PERKS[k].boss === bossKind);
  if (!id) return;
  if (perks()[id] || id === 'champion') { for (const s of players()) earn(s, id === 'champion' ? 20 : 10); } // 이미 받은 보상은 별 조각으로
  const first = !perks()[id]; perks()[id] = true; persist();
  broadcast({ t: 'fx', k: 'perk', p: id, first: first ? 1 : 0 });
}
const hurtScale = s => (def.easy ? 0.5 : 1) * (perks().armor ? 0.7 : 1); // 기사 갑옷은 덜 다친다
function killEnemy(e, by) {
  if (W.isBoss(e.k) && !def.enemies.some(q => q !== e && q.k === e.k)) grantPerk(e.k);
  def.enemies = def.enemies.filter(q => q !== e);
  broadcast({ t: 'fx', k: 'boom', x: e.x, z: e.z, ek: e.k, by: by ? by.sid : 0 });
  // 흩어진 부품을 주우면 별 조각이 된다
  const boss = W.isBoss(e.k);
  if (gifts.length < 12 && (boss || Math.random() < 0.3)) gifts.push({ id: nextGiftId++, x: e.x, z: e.z, v: boss ? 5 : 1, k: 2 });
}
function hurtEnemy(e, n, by) {
  if (e.hp <= 0) return;
  e.hp -= n;
  if (e.hp > 0) {
    if (W.isBoss(e.k) && !e.rage && e.hp <= e.mh / 2) { e.rage = true; broadcast({ t: 'fx', k: 'rage', x: e.x, z: e.z, ek: e.k }); } // 체력이 절반 아래면 화가 나 빨라진다
    return;
  }
  e.hp = 0;
  if (e.k === 7) { // 쌍둥이: 짝이 살아 있으면 잠깐 쓰러졌다가 다시 일어난다
    const twin = def.enemies.find(q => q !== e && q.k === 7);
    if (twin && !twin.fell) { e.fell = Date.now() + 7000; broadcast({ t: 'fx', k: 'twinDown', x: e.x, z: e.z }); return; }
    if (twin) killEnemy(twin, by);
  }
  killEnemy(e, by);
}
// 방패 로봇과 방패 대장은 앞에서 쏘면 튕겨 낸다
const shielded = (e, from) => (e.k === 2 || e.k === 6) && Math.abs(W.angDiff(Math.atan2(from.x - e.x, from.z - e.z), e.ry)) < (e.k === 6 ? 1.3 : 1.1);
function shootAt(from, e, by) {
  broadcast({ t: 'fx', k: 'shot', x: +from.x.toFixed(1), z: +from.z.toFixed(1), y: from.y === undefined ? null : +from.y.toFixed(1), tx: e.x, tz: e.z, c: shielded(e, from) ? 1 : 0 });
  if (!shielded(e, from)) hurtEnemy(e, 1 + (by ? by.prof.up.atk : 0), by);
}
const nearestEnemy = (from, range) => def.enemies.filter(e => !e.fell && dist(from, e) < range).sort((a, b) => dist(from, a) - dist(from, b))[0];
function knockDown(b, now) { def.down.set(b.i, now); broadcast({ t: 'fx', k: 'down', x: b.x, z: b.z }); }

function tickDefense(dt, now, online) {
  if (!def.on) return;
  const ez = def.easy ? 0.7 : 1, L = save.defLevel || 1;
  // 차례대로 나타난다
  if (def.queue.length && now >= def.spawnAt) {
    const k = def.queue.shift(), sp = W.DEF_SPAWNS[Math.floor(Math.random() * W.DEF_SPAWNS.length)], t = W.ENEMIES[k];
    const hp = Math.max(1, Math.round(t.hp * (W.isBoss(k) ? 0.6 + 0.4 * L : 1 + (L - 1) * 0.25) * (def.easy ? 0.7 : 1)));
    def.enemies.push({ id: def.nextId++, k, x: sp.x + (Math.random() - 0.5) * 6, z: sp.z + (Math.random() - 0.5) * 6, ry: 0, hp, mh: hp, hitAt: 0, ramAt: 0, bounceAt: 0, actAt: now + 5000, dashUntil: 0 });
    if (W.isBoss(k) && !def.enemies.some(q => q.k === k && q.id !== def.nextId - 1)) broadcast({ t: 'fx', k: 'boss', ek: k });
    def.spawnAt = now + 900;
  }
  const up = save.builds.filter(b => !def.down.has(b.i));
  for (const e of [...def.enemies]) {
    const t = W.ENEMIES[e.k], dShip = dist(e, W.SHIP), boss = W.isBoss(e.k);
    const dir = Math.atan2(W.SHIP.x - e.x, W.SHIP.z - e.z); // 가는 방향은 언제나 탐험선
    e.ry = dir;
    if (e.fell) { // 쓰러진 쌍둥이
      if (now >= e.fell) { e.fell = 0; e.hp = Math.ceil(e.mh / 2); broadcast({ t: 'fx', k: 'twinUp', x: e.x, z: e.z }); }
      continue;
    }
    if (e.k === 6) { // 방패 대장은 가까운 사람을 쳐다본다: 한 명이 시선을 끌면 등이 비어 있다
      const look = online.filter(s => dist(s, e) < 16).sort((a, b) => dist(e, a) - dist(e, b))[0];
      if (look) e.ry = Math.atan2(look.x - e.x, look.z - e.z);
    }
    if (boss && now >= e.actAt) {
      if (e.k === 4) { // 대장: 부하 셋을 부른다
        e.actAt = now + (e.rage ? 6000 : 9000);
        for (let i = 0; i < 3; i++) {
          const a = dir + (i - 1) * 0.9, mh = Math.max(1, Math.round(2 * (1 + (L - 1) * 0.25)));
          def.enemies.push({ id: def.nextId++, k: 0, x: e.x + Math.sin(a) * 4, z: e.z + Math.cos(a) * 4, ry: dir, hp: mh, mh, hitAt: 0, ramAt: 0, bounceAt: 0, actAt: 0, dashUntil: 0 });
        }
        broadcast({ t: 'fx', k: 'summon', x: e.x, z: e.z });
      } else if (e.k === 5) { // 폭격: 멀리 있는 시설(없으면 탐험선)에 폭탄을 던진다
        e.actAt = now + (e.rage ? 2800 : 4200);
        const tg = up.filter(b => b.k !== 'goo' && dist(b, e) < 26).sort((a, b) => dist(e, a) - dist(e, b))[0];
        if (tg) { knockDown(tg, now); broadcast({ t: 'fx', k: 'bomb', x: e.x, z: e.z, tx: tg.x, tz: tg.z }); }
        else if (dShip < 26) { def.hp -= 4 * (def.easy ? 0.5 : 1); broadcast({ t: 'fx', k: 'bomb', x: e.x, z: e.z, tx: W.SHIP.x, tz: W.SHIP.z }); }
      } else if (e.k === 8) { // 로봇 티라노: 포효로 밀어내고 이어서 돌진한다
        e.actAt = now + (e.rage ? 5000 : 7500); e.dashUntil = now + 1400;
        broadcast({ t: 'fx', k: 'bossRoar', x: e.x, z: e.z });
        for (const s of online) if (!s.giant && dist(s, e) < 13 && now - (s.hitAt || 0) > 900) {
          s.hitAt = now; s.hp -= 15 * hurtScale(s);
          if (s.hp <= 0) { s.hp = W.maxHp(s.prof.up); s.hitAt = 0; broadcast({ t: 'fx', k: 'ko', by: s.sid, n: s.prof.name }); }
        }
      } else e.actAt = now + 60000;
    }
    // 방방은 로봇을 튕겨 낸다
    const tr = up.find(b => b.k === 'tramp' && dist(e, b) < 1.8);
    if (tr && !boss && now - e.bounceAt > 1500) {
      e.bounceAt = now; e.x -= Math.sin(dir) * 9; e.z -= Math.cos(dir) * 9;
      broadcast({ t: 'fx', k: 'bounce', x: tr.x, z: tr.z }); hurtEnemy(e, 1); continue;
    }
    // 공룡을 탄 사람이 들이받으면 날아간다 (방패도 소용없다)
    const ram = online.find(s => s.riding && s.moved && dist(s, e) < 3 + t.size && Math.abs(s.y - W.height(s.x, s.z)) < 4);
    if (ram && now - e.ramAt > 800) {
      e.ramAt = now;
      if (!boss) { e.x -= Math.sin(dir) * 5; e.z -= Math.cos(dir) * 5; }
      if (e.k === 6 && shielded(e, ram)) { broadcast({ t: 'fx', k: 'shot', x: ram.x, z: ram.z, y: null, tx: e.x, tz: e.z, c: 1 }); continue; } // 방패 대장은 앞에서 들이받아도 막는다
      broadcast({ t: 'fx', k: 'bump', x: e.x, z: e.z }); hurtEnemy(e, 2 + ram.prof.up.atk, ram); continue;
    }
    // 걸어 다니는 사람이 부딪히면 체력이 깎이고, 0이 되면 캠프로 돌아가 다시 출발한다
    const foot = online.find(s => !s.riding && !s.giant && dist(s, e) < 1.2 + t.size * 0.5 && Math.abs(s.y - W.height(s.x, s.z)) < 3 && now - (s.hitAt || 0) > 900);
    if (foot) {
      foot.hitAt = now; foot.hp -= t.hit * 8 * hurtScale(foot);
      if (foot.hp <= 0) { foot.hp = W.maxHp(foot.prof.up); foot.hitAt = 0; broadcast({ t: 'fx', k: 'ko', by: foot.sid, n: foot.prof.name }); }
      else broadcast({ t: 'fx', k: 'hurt', by: foot.sid, x: foot.x, z: foot.z });
    }
    if (dShip < 5 + t.size) { // 탐험선을 두드린다
      if (now - e.hitAt > 1000) {
        e.hitAt = now; def.hp -= t.hit * (def.easy ? 0.5 : 1);
        broadcast({ t: 'fx', k: 'shipHit', x: W.SHIP.x, z: W.SHIP.z });
        if (e.k === 3) hurtEnemy(e, 99);
      }
      continue;
    }
    const wall = up.find(b => (e.k === 3 || b.k === 'fence') && dist(e, b) < (e.k === 3 ? 2.2 : 1.9 + t.size * 0.3));
    if (wall && e.k === 3) { // 폭탄 로봇: 주변 시설을 쓰러뜨리고 터진다
      for (const b of up) if (dist(b, e) < 4.5 && b.k !== 'goo') knockDown(b, now);
      hurtEnemy(e, 99); continue;
    }
    if (wall) {
      if (now - e.hitAt > 1000) {
        e.hitAt = now;
        const hp = (def.fenceHp.get(wall.i) ?? 4) - (boss ? 9 : 1);
        def.fenceHp.set(wall.i, hp);
        if (hp <= 0) knockDown(wall, now);
      }
      continue;
    }
    const slow = up.some(b => b.k === 'goo' && dist(e, b) < 2.6) ? 0.4 : 1;
    if (e.k === 5 && dShip < 20) continue; // 폭격 로봇은 멀찍이 서서 던진다
    const v = t.speed * ez * slow * (e.rage ? 1.5 : 1) * (now < e.dashUntil ? 4 : 1) * dt;
    e.x += Math.sin(dir) * v; e.z += Math.cos(dir) * v;
  }
  // 포탑과 도우미 로봇은 저절로 쏜다
  for (const b of up) {
    if (b.k !== 'turret' || now - (b.shotAt || 0) < 800) continue;
    const e = nearestEnemy(b, 15);
    if (e) { b.shotAt = now; shootAt({ x: b.x, z: b.z }, e); }
  }
  for (const s of online) { // 펫 랩터는 가까이 온 적을 문다
    if (s.giant || now - (s.petAt || 0) < 1400 || Math.abs(s.y - W.height(s.x, s.z)) > 6) continue;
    const e = nearestEnemy(s, 6);
    if (e) { s.petAt = now; broadcast({ t: 'fx', k: 'petBite', by: s.sid, x: e.x, z: e.z }); hurtEnemy(e, 1, s); }
  }
  for (const s of online) {
    if (!s.prof.robot || now - (s.botShot || 0) < 1500 * 0.85 ** s.prof.up.rate) continue;
    const e = nearestEnemy(s, 11);
    if (e) { s.botShot = now; shootAt({ x: s.x, z: s.z }, e, s); }
  }
  if (def.hp <= 0) return endDefense(false);
  if (!def.enemies.length && !def.queue.length) {
    if (!def.waveAt) { // 물결을 막았다: 모두 강화 하나를 고른다
      for (const s of online) { s.prof.upPts = (s.prof.upPts || 0) + 1; sendMe(s); }
      broadcast({ t: 'fx', k: 'waveClear', n: def.wave }); persist();
      if (def.wave >= W.DEF_WAVES) return endDefense(true);
      def.waveAt = now + W.WAVE_REST * 1000;
    }
    else if (now >= def.waveAt) { def.waveAt = 0; startWave(def.wave + 1); }
  }
}

function onHost(m) {
  if (m.a === 'gift') {
    const x = num(m.x), z = num(m.z);
    if (gifts.length >= 8 || W.height(x, z) < 0.5) return;
    gifts.push({ id: nextGiftId++, x, z, v: 3, k: 0 });
    broadcast({ t: 'fx', k: 'giftDrop', x, z });
  } else if (m.a === 'meteor') {
    // 별똥별: 아이들 근처에 별이 떨어진다
    const online = players();
    for (let i = 0; i < 5 && gifts.length < 12; i++) {
      const c = online.length ? online[i % online.length] : W.CAMP, a = Math.random() * Math.PI * 2, r = 8 + Math.random() * 16;
      const x = c.x + Math.cos(a) * r, z = c.z + Math.sin(a) * r;
      if (W.height(x, z) > 0.5) gifts.push({ id: nextGiftId++, x, z, v: 2, k: 1 });
    }
    broadcast({ t: 'fx', k: 'meteor' });
  } else if (m.a === 'weather' && ['clear', 'rain', 'snow'].includes(m.v)) env.weather = m.v;
  else if (m.a === 'time' && ['auto', 'day', 'night'].includes(m.v)) env.mode = m.v;
  else if (m.a === 'easy') def.easy = !def.easy;
  else if (m.a === 'autoAtk') env.autoAtk = !env.autoAtk;
  else if (m.a === 'zap' && def.on) { // 번개: 모든 적에게 3
    broadcast({ t: 'fx', k: 'zap' });
    for (const e of [...def.enemies]) hurtEnemy(e, 3);
  } else if (m.a === 'stopDef' && def.on) endDefense(null); // 섬지기가 그만두게 하면 게임 오버 없이 끝난다
}

function onBuild(s, m) {
  const p = s.prof;
  if (m.t === 'unbuild') {
    const b = save.builds.filter(q => q.o === s.pid && dist(s, q) < 5).sort((a, c) => dist(s, a) - dist(s, c))[0];
    if (!b) return;
    save.builds = save.builds.filter(q => q !== b);
    p.wallet += W.BUILDS[b.k].cost; // 지우면 별을 돌려받는다
  } else {
    const def = W.BUILDS[m.k];
    const x = +(s.x + Math.sin(s.ry) * 2.6).toFixed(2), z = +(s.z + Math.cos(s.ry) * 2.6).toFixed(2);
    if (!def || p.wallet < def.cost || save.builds.length >= W.MAX_BUILDS || !W.canBuildAt(x, z) || Math.abs(s.y - W.height(s.x, s.z)) > 3) return;
    p.wallet -= def.cost;
    save.builds.push({ i: nextBuildId++, k: m.k, x, z, r: +s.ry.toFixed(2), c: p.color, o: s.pid });
    broadcast({ t: 'fx', k: 'place', x, z });
  }
  persist(); sendMe(s); broadcast(buildsMsg());
}

function onUpgrade(s, m) {
  const p = s.prof, k = String(m.k);
  if (!W.UPGRADES[k] || !(p.upPts > 0) || p.up[k] >= W.UP_MAX) return;
  p.upPts--; p.up[k]++;
  if (k === 'hp') s.hp = W.maxHp(p.up);
  persist(); sendMe(s);
  broadcast({ t: 'fx', k: 'upgrade', by: s.sid, n: p.name, u: k, lv: p.up[k] });
}

function onHat(s, m) {
  const p = s.prof, i = num(m.i) | 0, def = W.HATS[i];
  if (!def) return;
  if (!p.hats.includes(i)) {
    if (p.wallet < def.cost) return;
    p.wallet -= def.cost; p.hats.push(i);
  }
  p.hat = i; persist(); sendMe(s);
}

function turnToward(o, tx, tz, maxTurn) {
  const want = Math.atan2(tx - o.x, tz - o.z), d = W.angDiff(want, o.ry);
  o.ry += Math.max(-maxTurn, Math.min(maxTurn, d));
  return Math.abs(d);
}

function tickRogues(dt, now, online) {
  daily();
  for (const r of rogues) {
    if (r.state === 'off') {
      if (!perks().guards) continue;
      // 로봇 수비대: 멈춰 둔 로봇이 탐험선 옆 자리로 걸어가 밤에 적을 쏜다
      const post = W.GUARD_POSTS[(r.id - 1) % W.GUARD_POSTS.length];
      if (dist(r, post) > 1) { turnToward(r, post.x, post.z, 4 * dt); r.x += Math.sin(r.ry) * 8 * dt; r.z += Math.cos(r.ry) * 8 * dt; }
      else if (def.on && now - (r.shotAt || 0) > 900) {
        const e = nearestEnemy(r, 18);
        if (e) { r.shotAt = now; r.ry = Math.atan2(e.x - r.x, e.z - r.z); shootAt({ x: r.x, z: r.z }, e); }
      }
      continue;
    }
    // 공룡을 탄 사람이 부딪히면 어질어질 멈춘다
    const rammer = online.find(s => s.riding && dist(s, r) < 3.4);
    if (rammer && r.state !== 'stun') {
      r.state = 'stun'; r.until = now + 6000;
      broadcast({ t: 'fx', k: 'stun', x: r.x, z: r.z });
      continue;
    }
    if (r.state === 'stun') { if (now >= r.until) r.state = 'patrol'; continue; }
    if (now < r.until) continue; // 부딪힌 뒤 잠깐 쉰다
    const near = online.filter(s => dist(s, r) < (r.state === 'chase' ? 18 : 11)).sort((a, b) => dist(a, r) - dist(b, r))[0];
    if (near) {
      r.state = 'chase';
      const off = turnToward(r, near.x, near.z, 1.6 * dt);
      if (off < 0.7) {
        const n = W.resolveMove(r.x, r.z, r.x + Math.sin(r.ry) * 4.5 * dt, r.z + Math.cos(r.ry) * 4.5 * dt, world);
        r.x = n.x; r.z = n.z;
      }
      if (dist(near, r) < 1.9) {
        r.until = now + 1800;
        broadcast({ t: 'fx', k: 'bump', to: near.sid, x: r.x, z: r.z });
      }
      continue;
    }
    r.state = 'patrol';
    if (r.tx === null) {
      r.wait -= dt;
      if (r.wait <= 0) {
        const a = Math.random() * Math.PI * 2, d = Math.random() * 10;
        r.tx = r.home.x + Math.cos(a) * d; r.tz = r.home.z + Math.sin(a) * d;
      }
    } else {
      turnToward(r, r.tx, r.tz, 2 * dt);
      r.x += Math.sin(r.ry) * 2.2 * dt; r.z += Math.cos(r.ry) * 2.2 * dt;
      if (Math.hypot(r.tx - r.x, r.tz - r.z) < 1.5) { r.tx = null; r.wait = 1 + Math.random() * 3; }
    }
  }
}

// 티라노: 자다가(sleep) 뒤척이고(stir) 눈을 뜬다(peek). 눈 뜬 동안 움직이면 쫓아온다.
function rexMove(tx, tz, speed, dt) {
  const dx = tx - rex.x, dz = tz - rex.z, len = Math.hypot(dx, dz);
  if (len < 0.3) return true;
  const step = Math.min(len, speed * dt);
  rex.x += (dx / len) * step; rex.z += (dz / len) * step; rex.ry = Math.atan2(dx, dz);
  return false;
}
function rexChase(s) { rex.state = 'roar'; rex.timer = 1.1; rex.target = s.sid; broadcast({ t: 'fx', k: 'roar', x: rex.x, z: rex.z }); }
function rexGoHome() { rex.state = 'return'; rex.target = 0; rex.carrier = 0; }

function tickRex(dt, online) {
  if (perks().rex) { // 길들인 티라노: 밤에는 캠프로 달려와 적을 물고, 낮에는 둥지에서 잔다
    const now = Date.now();
    rex.target = 0; rex.carrier = 0;
    if (def.on) {
      const e = nearestEnemy(rex, 400);
      if (!e) { rex.state = 'chase'; rexMove(W.SHIP.x + 10, W.SHIP.z - 12, 12, dt); return; }
      if (dist(rex, e) > 5 + W.ENEMIES[e.k].size) { rex.state = 'chase'; rexMove(e.x, e.z, 12, dt); }
      else {
        rex.state = 'roar'; rex.ry = Math.atan2(e.x - rex.x, e.z - rex.z);
        if (now - (rex.biteAt || 0) > 1200) { rex.biteAt = now; broadcast({ t: 'fx', k: 'bite', x: e.x, z: e.z }); hurtEnemy(e, 6); }
      }
    } else if (dist(rex, W.NEST) > 1) { rex.state = 'return'; rexMove(W.NEST.x, W.NEST.z, 9, dt); }
    else { rex.state = 'sleep'; rex.ry = -2.2; }
    return;
  }
  rex.timer -= dt;
  switch (rex.state) {
    case 'sleep': if (rex.timer <= 0) { rex.state = 'stir'; rex.timer = 1.3; } break;
    case 'stir': if (rex.timer <= 0) { rex.state = 'peek'; rex.timer = 2.5 + Math.random(); } break;
    case 'peek': {
      const seen = online.find(s => s.moved && dist(s, rex) < W.REX_SENSE);
      if (seen) rexChase(seen);
      else if (rex.timer <= 0) { rex.state = 'sleep'; rex.timer = 5 + Math.random() * 3; }
      break;
    }
    case 'roar': {
      const t = online.find(s => s.sid === rex.target);
      if (!t) { rexGoHome(); break; }
      rex.ry = Math.atan2(t.x - rex.x, t.z - rex.z);
      if (rex.timer <= 0) { rex.state = 'chase'; rex.timer = 25; }
      break;
    }
    case 'chase': {
      const t = online.find(s => s.sid === rex.target);
      if (!t || rex.timer <= 0) { rexGoHome(); break; }
      rexMove(t.x, t.z, 11, dt);
      if (giant.pilot && dist(giant, rex) < 20) { broadcast({ t: 'fx', k: 'rexScared' }); rexGoHome(); break; } // 거대 로봇은 무섭다
      if (dist(t, rex) < 3) { // 잡혔다: 캠프로 퉁!
        t.x = W.CAMP.x; t.z = W.CAMP.z;
        broadcast({ t: 'fx', k: 'caught', to: t.sid, n: t.prof.name });
        rexGoHome();
      } else if (dist(t, W.NEST) > W.NEST_SAFE) { // 도망 성공
        if (rex.carrier === t.sid && !world.coreRex) {
          world.coreRex = true; persist();
          broadcast({ t: 'fx', k: 'core', which: 'rex', n: t.prof.name });
          checkAllCores();
        } else broadcast({ t: 'fx', k: 'escaped', to: t.sid });
        bump('rex'); earn(t, 3);
        rexGoHome();
      }
      break;
    }
    case 'return': if (rexMove(W.NEST.x, W.NEST.z, 7, dt)) { rex.state = 'sleep'; rex.timer = 6; rex.ry = -2.2; } break;
  }
}
let last = Date.now();
setInterval(() => { const n = Date.now(); tick(Math.min(0.3, (n - last) / 1000)); last = n; }, 100);

// ---------- 메시지 처리 ----------
const num = v => (typeof v === 'number' && Number.isFinite(v) ? v : 0);

function onHello(s, m) {
  if (m.host) { s.host = true; send(s.ws, { t: 'welcome', sid: 0 }); send(s.ws, dailyMsg()); send(s.ws, buildsMsg()); return; }
  const pid = String(m.pid || '').slice(0, 40);
  if (!pid) return;
  const old = byPid(pid);
  if (old) old.ws.close(); // 같은 기기가 다시 접속하면 이전 연결을 끊는다
  const prof = save.players[pid] = { ...freshProfile(), ...save.players[pid] };
  prof.name = String(m.name || '').trim().slice(0, 8) || '탐험가';
  prof.color = Math.max(0, Math.min(W.COLORS.length - 1, num(m.color) | 0));
  prof.ch = Math.max(0, Math.min(3, num(m.ch) | 0)); // 0 어린이, 1 로봇, 2 기사, 3 핍젯
  s.pid = pid; s.prof = prof; s.sid = nextSid++;
  const a = Math.random() * Math.PI * 2;
  s.x = W.CAMP.x + Math.cos(a) * 3; s.z = W.CAMP.z + Math.sin(a) * 3; s.y = W.height(s.x, s.z); s.ry = Math.PI;
  s.riding = 0; s.giant = 0; prof.up = { atk: 0, hp: 0, rate: 0, ...prof.up }; s.hp = W.maxHp(prof.up);
  persist();
  send(s.ws, { t: 'welcome', sid: s.sid, x: s.x, z: s.z });
  sendMe(s); send(s.ws, dailyMsg()); send(s.ws, buildsMsg());
  broadcast({ t: 'fx', k: 'join', n: prof.name });
}

function onPick(s, m) {
  if (!tryPick(s, m)) return sendMe(s); // 거절되면 클라이언트 상태를 다시 맞춰준다
  persist(); sendMe(s);
}

function tryPick(s, m) {
  const p = s.prof, id = num(m.id) | 0;
  if (m.k === 'part') {
    const it = W.PARTS.find(q => q.id === id);
    if (!it || p.parts.includes(id) || dist(s, it) > 6) return false;
    p.parts.push(id);
    broadcast({ t: 'fx', k: 'part', by: s.sid, x: it.x, z: it.z });
  } else if (m.k === 'berry') {
    const it = W.BERRIES.find(q => q.id === id);
    if (!it || p.berries.includes(id) || dist(s, it) > 6) return false;
    p.berries.push(id); p.berryCount++;
    broadcast({ t: 'fx', k: 'berry', by: s.sid, x: it.x, z: it.z });
  } else if (m.k === 'core') {
    if (world.core || !world.gate || dist(s, W.CORE) > 6) return false;
    world.core = true;
    broadcast({ t: 'fx', k: 'win', by: s.sid });
    checkAllCores();
  } else if (m.k === 'star') {
    const d = daily(), it = W.starsFor(d.day).find(q => q.id === id), mine = d.stars[s.pid] || (d.stars[s.pid] = []);
    if (!it || mine.includes(id) || dist(s, it) > 6) return false;
    mine.push(id);
    broadcast({ t: 'fx', k: 'star', by: s.sid, x: it.x, z: it.z });
    bump('stars'); p.wallet++;
  } else if (m.k === 'skycore') {
    if (!world.skyOpen || world.coreSky || dist(s, W.CLOUD) > 5 || s.y < W.CLOUD.y - 3) return false;
    world.coreSky = true;
    broadcast({ t: 'fx', k: 'core', which: 'sky', n: p.name });
    if (giantActive()) broadcast({ t: 'fx', k: 'win4' });
  } else if (m.k === 'rexcore') {
    // 둥지의 에너지 코어를 집으면 티라노가 바로 깬다
    if (world.coreRex || rex.carrier || !['sleep', 'stir', 'peek'].includes(rex.state) || dist(s, W.NEST_CORE) > 6) return false;
    rex.carrier = s.sid; rexChase(s);
  } else return false;
  return true;
}

function onAct(s, m) {
  const p = s.prof;
  switch (m.a) {
    case 'tame': {
      const d = dinos.find(q => q.id === (num(m.dino) | 0));
      if (!d || d.owner || dist(s, d) > 7) return;
      if (d.kind === 'ptero') { // 익룡은 반짝이는 별 조각을 좋아한다
        if (p.ptero || p.wallet < W.PTERO_COST) return;
        p.wallet -= W.PTERO_COST; p.ptero = d.id;
      } else {
        if (p.dino || p.berryCount < W.BERRIES_NEEDED) return;
        p.berryCount -= W.BERRIES_NEEDED; p.dino = d.id;
      }
      d.owner = s.pid; d.tx = null;
      save.dinoOwners[d.id] = s.pid;
      broadcast({ t: 'fx', k: 'tame', by: s.sid, n: p.name, x: d.x, z: d.z, kind: d.kind });
      break;
    }
    case 'mount': {
      const d = dinos.filter(q => (q.id === p.dino || q.id === p.ptero) && !q.rider && dist(s, q) <= 7).sort((a, b) => dist(s, a) - dist(s, b))[0];
      if (!d || s.riding || s.giant) return;
      d.rider = s.sid; s.riding = d.id; s.x = d.x; s.z = d.z;
      break;
    }
    case 'dismount': {
      const d = dinos.find(q => q.id === s.riding);
      if (d) d.rider = 0;
      s.riding = 0;
      break;
    }
    case 'build':
      if (p.robot || p.parts.length < W.PARTS_NEEDED || dist(s, W.BENCH) > 7) return;
      p.robot = true;
      broadcast({ t: 'fx', k: 'build', by: s.sid, n: p.name, x: W.BENCH.x, z: W.BENCH.z });
      break;
    case 'smash': {
      const now = Date.now();
      if (!dinos.some(q => q.id === s.riding && q.kind === 'tri') || world.rock <= 0 || dist(s, W.ROCK) > 9 || now - (s.lastSmash || 0) < 600) return;
      s.lastSmash = now; world.rock--;
      broadcast({ t: 'fx', k: world.rock > 0 ? 'smash' : 'rockBreak', by: s.sid, x: W.ROCK.x, z: W.ROCK.z });
      break;
    }
    case 'open':
      if (world.gate || !p.robot || s.riding || Date.now() >= plateUntil || dist(s, W.PANEL) > 6) return;
      world.gate = true;
      broadcast({ t: 'fx', k: 'gateOpen', by: s.sid, x: W.GATE.x, z: W.GATE.z });
      break;
    case 'board': // 거대 로봇에 타기: 먼저 탄 사람이 다리, 다음 사람이 팔
      if (!giantActive() || s.riding || s.giant || dist(s, giant) > 12) return;
      if (!giant.pilot) { giant.pilot = s.sid; s.giant = 1; } else if (!giant.arm) { giant.arm = s.sid; s.giant = 2; } else return;
      broadcast({ t: 'fx', k: 'board', n: p.name, seat: s.giant });
      break;
    case 'leave':
      if (giant.pilot === s.sid) giant.pilot = 0;
      if (giant.arm === s.sid) giant.arm = 0;
      s.giant = 0;
      break;
    case 'alarm':
      if (dist(s, W.BELL) < 6) startDefense();
      break;
    case 'shoot': {
      const now = Date.now();
      if (!def.on || s.giant) return;
      const ptero = dinos.some(q => q.id === s.riding && q.kind === 'ptero');
      if (ptero && s.y > W.height(s.x, s.z) + 2) { // 익룡: 하늘에서 돌 떨어뜨리기
        if (now - (s.shotAt || 0) < 1200 * 0.85 ** s.prof.up.rate) return;
        s.shotAt = now;
        broadcast({ t: 'fx', k: 'rock', x: s.x, z: s.z, y: s.y });
        for (const e of def.enemies.filter(q => dist(q, s) < 5.5)) hurtEnemy(e, 2 + s.prof.up.atk, s);
        return;
      }
      if (s.riding || now - (s.shotAt || 0) < 350 * 0.85 ** s.prof.up.rate) return;
      const e = nearestEnemy(s, 17);
      if (!e) return;
      s.shotAt = now; shootAt(s, e, s);
      break;
    }
    case 'repair': {
      const b = save.builds.filter(q => def.down.has(q.i) && dist(s, q) < 4.5).sort((a, c) => dist(s, a) - dist(s, c))[0];
      if (!b) return;
      def.down.delete(b.i); def.fenceHp.delete(b.i);
      broadcast({ t: 'fx', k: 'place', x: b.x, z: b.z });
      break;
    }
    case 'punch': {
      const now = Date.now();
      if (!s.giant || (s.giant === 1 && giant.arm) || now - giant.punchAt < 900) return;
      giant.punchAt = now;
      const fx = giant.x + Math.sin(giant.ry) * 6, fz = giant.z + Math.cos(giant.ry) * 6;
      broadcast({ t: 'fx', k: 'punch', x: fx, z: fz });
      for (const e of def.enemies.filter(q => Math.hypot(q.x - fx, q.z - fz) < (perks().gundam ? 12 : 9))) hurtEnemy(e, perks().gundam ? 14 : 5, s);
      const b = W.BOULDERS.find(q => !daily().boulders.includes(q.id) && Math.hypot(q.x - fx, q.z - fz) < 9);
      if (b) {
        daily().boulders.push(b.id);
        broadcast({ t: 'fx', k: 'boulder', x: b.x, z: b.z });
        for (const r of players()) if (r.giant) earn(r, 5);
      }
      break;
    }
    case 'stop': {
      const r = rogues.find(q => q.id === (num(m.id) | 0));
      if (!r || r.state === 'off' || s.riding || dist(s, r) > 4.5) return;
      // 등 뒤에 있어야 버튼에 손이 닿는다
      const d = dist(s, r) || 1;
      if (((s.x - r.x) / d) * Math.sin(r.ry) + ((s.z - r.z) / d) * Math.cos(r.ry) > -0.2) return;
      r.state = 'off';
      broadcast({ t: 'fx', k: 'rogueOff', by: s.sid, n: p.name, x: r.x, z: r.z });
      bump('rogue'); p.wallet += 2;
      if (!world.coreRogue && rogues.every(q => q.state === 'off')) {
        world.coreRogue = true;
        broadcast({ t: 'fx', k: 'core', which: 'rogue', n: p.name });
        checkAllCores();
      }
      break;
    }
    default: return;
  }
  persist(); sendMe(s);
}

function resetAll() {
  Object.assign(world, freshWorld());
  save.players = {}; save.dinoOwners = {}; save.daily = null; save.builds = []; gifts = []; save.defLevel = 1; save.perks = {};
  Object.assign(def, { on: false, wave: 0, enemies: [], queue: [] }); def.down.clear();
  plateUntil = 0; rexGoHome(); rex.x = W.NEST.x; rex.z = W.NEST.z;
  Object.assign(giant, { x: W.GIANT_START.x, z: W.GIANT_START.z, pilot: 0, arm: 0 });
  dinos.forEach(d => { d.owner = null; dinoSpawn(d); });
  for (const s of players()) {
    const old = s.prof;
    s.prof = save.players[s.pid] = { ...freshProfile(), name: old.name, color: old.color, ch: old.ch || 0 };
    s.riding = 0; s.giant = 0; s.x = W.CAMP.x; s.z = W.CAMP.z;
    sendMe(s);
  }
  persist();
  broadcast({ t: 'fx', k: 'reset' }); broadcast(dailyMsg()); broadcast(buildsMsg());
}

// ---------- HTTP ----------
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.glb': 'model/gltf-binary', '.png': 'image/png' };
const ROOTS = [
  ['/shared/', path.join(DIR, 'shared')],
  ['/lib/', path.join(DIR, 'node_modules', 'three', 'build')],
  ['/jsm/', path.join(DIR, 'node_modules', 'three', 'examples', 'jsm')],
  ['/', path.join(DIR, 'public')],
];

function lanAddress() {
  for (const list of Object.values(os.networkInterfaces())) {
    for (const ni of list || []) if (ni.family === 'IPv4' && !ni.internal) return ni.address;
  }
  return 'localhost';
}
const joinUrl = () => `http://${lanAddress()}:${PORT}/`;

const server = http.createServer(async (req, res) => {
  let url = decodeURIComponent(req.url.split('?')[0]);
  if (url === '/qr.svg') {
    res.writeHead(200, { 'Content-Type': MIME['.svg'], 'Cache-Control': 'no-store' });
    return res.end(await QRCode.toString(joinUrl(), { type: 'svg', margin: 1 }));
  }
  if (url === '/join-url') { res.writeHead(200, { 'Content-Type': 'text/plain' }); return res.end(joinUrl()); }
  if (url === '/' || url === '/host') url = '/index.html';
  for (const [prefix, root] of ROOTS) {
    if (!url.startsWith(prefix)) continue;
    const file = path.join(root, url.slice(prefix.length));
    if (!file.startsWith(root + path.sep)) break;
    return fs.readFile(file, (err, data) => {
      if (err) { res.writeHead(404); return res.end('not found'); }
      res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
      res.end(data);
    });
  }
  res.writeHead(404); res.end('not found');
});

const wss = new WebSocketServer({ server, maxPayload: 4096 });
wss.on('connection', ws => {
  const s = { ws, pid: null, host: false, sid: 0, x: 0, y: 0, z: 0, ry: 0, riding: 0 };
  sessions.set(ws, s);
  ws.on('message', raw => {
    let m; try { m = JSON.parse(raw); } catch { return; }
    if (!m || typeof m !== 'object') return;
    if (m.t === 'hello') return onHello(s, m);
    if (s.host) { if (m.t === 'reset') resetAll(); else if (m.t === 'host') onHost(m); return; }
    if (!s.pid) return;
    if (m.t === 'pos') { s.x = num(m.x); s.y = num(m.y); s.z = num(m.z); s.ry = num(m.r); }
    else if (m.t === 'pick') onPick(s, m);
    else if (m.t === 'act') onAct(s, m);
    else if (m.t === 'build' || m.t === 'unbuild') onBuild(s, m);
    else if (m.t === 'hat') onHat(s, m);
    else if (m.t === 'up') onUpgrade(s, m);
    else if (m.t === 'emote') { broadcast({ t: 'fx', k: 'emote', by: s.sid }); bump('wave'); }
    else if (m.t === 'jump') { const n = Date.now(); if (n - (s.lastJump || 0) > 350) { s.lastJump = n; bump('jump'); } }
  });
  ws.on('close', () => {
    for (const d of dinos) if (d.rider === s.sid) d.rider = 0;
    if (giant.pilot === s.sid) giant.pilot = 0;
    if (giant.arm === s.sid) giant.arm = 0;
    sessions.delete(ws);
  });
  ws.on('error', () => {});
});

server.listen(PORT, async () => {
  const url = joinUrl();
  console.log('\n🦕🤖 공룡섬 로봇 탐험대 서버가 켜졌어요!\n');
  console.log(`  PC 큰 화면 :  http://localhost:${PORT}/host`);
  console.log(`  휴대폰 접속:  ${url}   (같은 와이파이에서)\n`);
  console.log(await QRCode.toString(url, { type: 'terminal', small: true }));
});
