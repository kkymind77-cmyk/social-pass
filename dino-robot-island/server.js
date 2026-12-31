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
const freshWorld = () => ({ rock: W.ROCK_HP, gate: false, core: false });
let save = { world: freshWorld(), players: {}, dinoOwners: {} };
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
const world = save.world;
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
  send(s.ws, { t: 'me', parts: p.parts, berries: p.berries, berryCount: p.berryCount, robot: p.robot, dino: p.dino });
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
    w: { rock: world.rock, gate: world.gate, core: world.core, plate: Date.now() < plateUntil },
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
  broadcast(snapshot());
}
let last = Date.now();
setInterval(() => { const n = Date.now(); tick(Math.min(0.3, (n - last) / 1000)); last = n; }, 100);

// ---------- 메시지 처리 ----------
const num = v => (typeof v === 'number' && Number.isFinite(v) ? v : 0);

function onHello(s, m) {
  if (m.host) { s.host = true; send(s.ws, { t: 'welcome', sid: 0 }); return; }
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
  sendMe(s);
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
    default: return;
  }
  persist(); sendMe(s);
}

function resetAll() {
  Object.assign(world, freshWorld());
  save.players = {}; save.dinoOwners = {};
  plateUntil = 0;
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
  broadcast({ t: 'fx', k: 'reset' });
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
    else if (m.t === 'emote') broadcast({ t: 'fx', k: 'emote', by: s.sid });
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
