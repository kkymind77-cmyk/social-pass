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
const freshWorld = () => ({ rock: W.ROCK_HP, gate: false, core: false, coreRogue: false, coreRex: false });
let save = { world: freshWorld(), players: {}, dinoOwners: {}, daily: null, trophies: 0 };
try { save = { ...save, ...JSON.parse(fs.readFileSync(SAVE_FILE, 'utf8')) }; } catch { /* 첫 실행 */ }
let saveTimer = null;
function persist() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    fs.writeFile(SAVE_FILE, JSON.stringify(save), err => { if (err) console.error('저장 실패:', err.message); });
  }, 300);
}
const freshProfile = () => ({ name: '탐험가', color: 0, parts: [], berries: [], berryCount: 0, robot: false, dino: 0 });

// ---------- 게임 상태 ----------
const world = save.world = { ...freshWorld(), ...save.world };
const sessions = new Map(); // ws -> session
let nextSid = 1;
let plateUntil = 0;

const dinos = [];
for (let i = 1; i <= W.DINO_COUNT; i++) {
  const a = (i / W.DINO_COUNT) * Math.PI * 2;
  dinos.push({
    id: i, x: W.DINO_HOME.x + Math.cos(a) * 8, z: W.DINO_HOME.z + Math.sin(a) * 8, ry: a,
    owner: save.dinoOwners[i] || null, // 주인의 pid
    rider: 0, tx: null, tz: null, wait: Math.random() * 3,
  });
}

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
  const p = s.prof;
  send(s.ws, { t: 'me', parts: p.parts, berries: p.berries, berryCount: p.berryCount, robot: p.robot, dino: p.dino, stars: daily().stars[s.pid] || [] });
}

// ---------- 오늘의 미션 ----------
function today() { const d = new Date(); return d.getFullYear() * 10000 + (d.getMonth() + 1) * 100 + d.getDate(); }
function daily() {
  const day = today();
  if (!save.daily || save.daily.day !== day) {
    save.daily = { day, counts: {}, stars: {}, done: false };
    for (const r of rogues) Object.assign(r, { state: 'patrol', x: r.home.x, z: r.home.z, tx: null }); // 밤사이 다시 고장난다
    persist();
  }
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
  if (ids.every(k => (d.counts[k] || 0) >= W.MISSIONS[k].goal)) { d.done = true; save.trophies++; broadcast({ t: 'fx', k: 'missionsDone' }); }
  persist(); broadcast(dailyMsg());
}
function checkAllCores() {
  if (world.core && world.coreRogue && world.coreRex) broadcast({ t: 'fx', k: 'win2' });
}

function snapshot() {
  return {
    t: 'state',
    players: players().map(s => ({
      i: s.sid, n: s.prof.name, c: s.prof.color, x: s.x, y: s.y, z: s.z, r: s.ry,
      d: s.riding, b: s.prof.robot ? 1 : 0, k: s.prof.dino ? 1 : 0, p: s.prof.parts.length,
    })),
    dinos: dinos.map(d => {
      const owner = d.owner && save.players[d.owner];
      return { i: d.id, x: +d.x.toFixed(2), z: +d.z.toFixed(2), r: +d.ry.toFixed(2), o: owner ? owner.color : -1, rd: d.rider };
    }),
    rogues: rogues.map(r => ({ i: r.id, x: +r.x.toFixed(2), z: +r.z.toFixed(2), r: +r.ry.toFixed(2), s: r.state === 'off' ? 2 : r.state === 'stun' ? 1 : 0 })),
    rex: { x: +rex.x.toFixed(2), z: +rex.z.toFixed(2), r: +rex.ry.toFixed(2), s: rex.state, c: rex.carrier },
    w: { rock: world.rock, gate: world.gate, core: world.core, plate: Date.now() < plateUntil, c2: world.coreRogue, c3: world.coreRex },
  };
}

// ---------- 공룡 움직임 ----------
function moveDino(d, tx, tz, speed, dt) {
  const dx = tx - d.x, dz = tz - d.z, len = Math.hypot(dx, dz);
  if (len < 0.01) return true;
  const step = Math.min(len, speed * dt);
  const n = W.resolveMove(d.x, d.z, d.x + (dx / len) * step, d.z + (dz / len) * step, world);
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
      if (dist(d, W.PLATE) < 3) plateUntil = now + (online.length <= 1 ? 15000 : 800);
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
        const a = Math.random() * Math.PI * 2, r = Math.random() * 22;
        const tx = W.DINO_HOME.x + Math.cos(a) * r, tz = W.DINO_HOME.z + Math.sin(a) * r;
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
  tickRogues(dt, now, online);
  tickRex(dt, online);
  broadcast(snapshot());
}

function turnToward(o, tx, tz, maxTurn) {
  const want = Math.atan2(tx - o.x, tz - o.z), d = W.angDiff(want, o.ry);
  o.ry += Math.max(-maxTurn, Math.min(maxTurn, d));
  return Math.abs(d);
}

function tickRogues(dt, now, online) {
  daily();
  for (const r of rogues) {
    if (r.state === 'off') continue;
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
        bump('rex');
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
  if (m.host) { s.host = true; send(s.ws, { t: 'welcome', sid: 0 }); send(s.ws, dailyMsg()); return; }
  const pid = String(m.pid || '').slice(0, 40);
  if (!pid) return;
  const old = byPid(pid);
  if (old) old.ws.close(); // 같은 기기가 다시 접속하면 이전 연결을 끊는다
  const prof = save.players[pid] || (save.players[pid] = freshProfile());
  prof.name = String(m.name || '').trim().slice(0, 8) || '탐험가';
  prof.color = Math.max(0, Math.min(W.COLORS.length - 1, num(m.color) | 0));
  s.pid = pid; s.prof = prof; s.sid = nextSid++;
  const a = Math.random() * Math.PI * 2;
  s.x = W.CAMP.x + Math.cos(a) * 3; s.z = W.CAMP.z + Math.sin(a) * 3; s.y = W.height(s.x, s.z); s.ry = Math.PI;
  s.riding = 0;
  persist();
  send(s.ws, { t: 'welcome', sid: s.sid, x: s.x, z: s.z });
  sendMe(s); send(s.ws, dailyMsg());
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
    bump('stars');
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
      if (!d || d.owner || p.dino || p.berryCount < W.BERRIES_NEEDED || dist(s, d) > 7) return;
      p.berryCount -= W.BERRIES_NEEDED; p.dino = d.id; d.owner = s.pid; d.tx = null;
      save.dinoOwners[d.id] = s.pid;
      broadcast({ t: 'fx', k: 'tame', by: s.sid, n: p.name, x: d.x, z: d.z });
      break;
    }
    case 'mount': {
      const d = dinos.find(q => q.id === p.dino);
      if (!d || d.rider || s.riding || dist(s, d) > 7) return;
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
      if (!s.riding || world.rock <= 0 || dist(s, W.ROCK) > 9 || now - (s.lastSmash || 0) < 600) return;
      s.lastSmash = now; world.rock--;
      broadcast({ t: 'fx', k: world.rock > 0 ? 'smash' : 'rockBreak', by: s.sid, x: W.ROCK.x, z: W.ROCK.z });
      break;
    }
    case 'open':
      if (world.gate || !p.robot || s.riding || Date.now() >= plateUntil || dist(s, W.PANEL) > 6) return;
      world.gate = true;
      broadcast({ t: 'fx', k: 'gateOpen', by: s.sid, x: W.GATE.x, z: W.GATE.z });
      break;
    case 'stop': {
      const r = rogues.find(q => q.id === (num(m.id) | 0));
      if (!r || r.state === 'off' || s.riding || dist(s, r) > 4.5) return;
      // 등 뒤에 있어야 버튼에 손이 닿는다
      const d = dist(s, r) || 1;
      if (((s.x - r.x) / d) * Math.sin(r.ry) + ((s.z - r.z) / d) * Math.cos(r.ry) > -0.2) return;
      r.state = 'off';
      broadcast({ t: 'fx', k: 'rogueOff', by: s.sid, n: p.name, x: r.x, z: r.z });
      bump('rogue');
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
  save.players = {}; save.dinoOwners = {}; save.daily = null;
  plateUntil = 0; rexGoHome(); rex.x = W.NEST.x; rex.z = W.NEST.z;
  dinos.forEach((d, i) => {
    const a = ((i + 1) / W.DINO_COUNT) * Math.PI * 2;
    Object.assign(d, { x: W.DINO_HOME.x + Math.cos(a) * 8, z: W.DINO_HOME.z + Math.sin(a) * 8, owner: null, rider: 0, tx: null, follow: false });
  });
  for (const s of players()) {
    const old = s.prof;
    s.prof = save.players[s.pid] = { ...freshProfile(), name: old.name, color: old.color };
    s.riding = 0; s.x = W.CAMP.x; s.z = W.CAMP.z;
    sendMe(s);
  }
  persist();
  broadcast({ t: 'fx', k: 'reset' }); broadcast(dailyMsg());
}

// ---------- HTTP ----------
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml' };
const ROOTS = [
  ['/shared/', path.join(DIR, 'shared')],
  ['/lib/', path.join(DIR, 'node_modules', 'three', 'build')],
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
    if (s.host) { if (m.t === 'reset') resetAll(); return; }
    if (!s.pid) return;
    if (m.t === 'pos') { s.x = num(m.x); s.y = num(m.y); s.z = num(m.z); s.ry = num(m.r); }
    else if (m.t === 'pick') onPick(s, m);
    else if (m.t === 'act') onAct(s, m);
    else if (m.t === 'emote') { broadcast({ t: 'fx', k: 'emote', by: s.sid }); bump('wave'); }
    else if (m.t === 'jump') { const n = Date.now(); if (n - (s.lastJump || 0) > 350) { s.lastJump = n; bump('jump'); } }
  });
  ws.on('close', () => {
    for (const d of dinos) if (d.rider === s.sid) d.rider = 0;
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
