// 공룡섬 로봇 탐험대 - 클라이언트 (모바일 플레이어 화면 + PC 큰 화면)
import * as THREE from '/lib/three.module.js';
import * as W from '/shared/world.js';
import * as M from './models.js';

const $ = s => document.querySelector(s);
const HOST = location.pathname.startsWith('/host');
const dist = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);
const groundY = (x, z) => Math.max(W.height(x, z), -0.7);
// 구름 섬 위에 서 있을 수 있다 (아래에서 위로는 통과)
const onCloud = (x, z, y) => Math.hypot(x - W.CLOUD.x, z - W.CLOUD.z) < W.CLOUD.r && y >= W.CLOUD.y - 1.5;
const surfaceY = (x, z, y) => (onCloud(x, z, y) ? W.CLOUD.y : groundY(x, z));

// ---------- 화면 ----------
const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(devicePixelRatio, 1.5));
$('#stage').prepend(renderer.domElement);
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x8fd3ff);
scene.fog = new THREE.Fog(0x8fd3ff, 110, 300);
const camera = new THREE.PerspectiveCamera(60, 1, 0.3, 500);
// 휴대폰을 세로로 들고 있으면 게임 화면을 90도 돌려서 항상 가로로 보여준다
const stage = { w: innerWidth, h: innerHeight, rot: false };
const coarse = matchMedia('(pointer: coarse)').matches;
function resize() {
  stage.rot = !HOST && coarse && innerHeight > innerWidth;
  stage.w = stage.rot ? innerHeight : innerWidth; stage.h = stage.rot ? innerWidth : innerHeight;
  const el = $('#stage');
  el.style.width = `${stage.w}px`; el.style.height = `${stage.h}px`;
  el.style.transform = stage.rot ? `translateX(${innerWidth}px) rotate(90deg)` : 'none';
  renderer.setSize(stage.w, stage.h);
  camera.aspect = stage.w / stage.h; camera.updateProjectionMatrix();
}
// 화면 터치 위치를 (돌아간) 게임 화면 좌표로 바꾼다
const toStage = e => (stage.rot ? { x: e.clientY, y: innerWidth - e.clientX } : { x: e.clientX, y: e.clientY });
// 전체 화면으로 바꾸고, 되는 기기(안드로이드 크롬 등)에서는 가로 고정도 건다.
// 안 되는 기기(아이폰 등)는 위의 화면 돌리기가 대신한다.
const canFullscreen = !!document.documentElement.requestFullscreen;
function enterFullscreen() {
  if (!canFullscreen) return;
  try {
    Promise.resolve(document.documentElement.requestFullscreen({ navigationUI: 'hide' }))
      .then(() => screen.orientation?.lock?.('landscape')).catch(() => {});
  } catch { /* 지원하지 않는 기기 */ }
}
function leaveFullscreen() {
  try { screen.orientation?.unlock?.(); } catch { /* 고정한 적 없음 */ }
  if (document.fullscreenElement) return document.exitFullscreen().catch(() => {});
  return Promise.resolve();
}
addEventListener('resize', resize); resize();
const hemi = new THREE.HemisphereLight(0xffffff, 0x8a9a6a, 2.0); scene.add(hemi);
const sun = new THREE.DirectionalLight(0xfff2d6, 2.2); sun.position.set(60, 100, 40); scene.add(sun);

// ---------- 섬 만들기 ----------
let terrainMesh = null;
function buildTerrain() {
  let geo = new THREE.PlaneGeometry(320, 320, 128, 128);
  geo.rotateX(-Math.PI / 2);
  geo = geo.toNonIndexed();
  const pos = geo.attributes.position, col = new Float32Array(pos.count * 3), c = new THREE.Color();
  for (let i = 0; i < pos.count; i++) pos.setY(i, W.height(pos.getX(i), pos.getZ(i)));
  for (let i = 0; i < pos.count; i += 3) {
    const x = (pos.getX(i) + pos.getX(i + 1) + pos.getX(i + 2)) / 3, z = (pos.getZ(i) + pos.getZ(i + 1) + pos.getZ(i + 2)) / 3;
    const h = (pos.getY(i) + pos.getY(i + 1) + pos.getY(i + 2)) / 3;
    const shade = 0.92 + 0.16 * Math.abs(Math.sin(x * 12.9898 + z * 78.233) * 43758.5453 % 1);
    if (h < 1.7) c.set(0xf2dfa4);
    else if (dist({ x, z }, W.RUINS) < 27) c.set(0x9aa3a8);
    else if (dist({ x, z }, W.NEST) < 22) c.set(0x7a5544);
    else if (dist({ x, z }, W.DINO_HOME) < 30) c.set(0x8fd65a);
    else if (dist({ x, z }, W.CLIFF) < 21 && h > 5) c.set(0xb7a586);
    else c.set(h > 7.5 ? 0x4d9a45 : 0x66b84f);
    c.multiplyScalar(shade);
    for (let k = 0; k < 3; k++) c.toArray(col, (i + k) * 3);
  }
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  geo.computeVertexNormals();
  terrainMesh = new THREE.Mesh(geo, new THREE.MeshLambertMaterial({ vertexColors: true })); scene.add(terrainMesh);
  const water = new THREE.Mesh(new THREE.PlaneGeometry(1200, 1200),
    new THREE.MeshLambertMaterial({ color: 0x2e9be6, transparent: true, opacity: 0.8 }));
  water.rotation.x = -Math.PI / 2; scene.add(water);
}

function buildTrees() {
  const kinds = M.treeKinds();
  if (kinds.length) { // 에셋 팩 나무: 종류별로 묶어서 그린다
    const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3(), p = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0);
    kinds.forEach((parts, ki) => {
      const mine = W.TREES.filter(t => t.id % kinds.length === ki);
      for (const part of parts) {
        const im = new THREE.InstancedMesh(part.geometry, part.material, mine.length);
        mine.forEach((t, i) => {
          const k = 0.8 + ((t.id * 37) % 10) / 12;
          m4.compose(p.set(t.x, W.height(t.x, t.z) - 0.1, t.z), q.setFromAxisAngle(up, t.id * 1.7), s.set(k, k, k)).multiply(part.matrix);
          im.setMatrixAt(i, m4);
        });
        im.frustumCulled = false; scene.add(im);
      }
    });
    return;
  }
  const n = W.TREES.length, m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3(), p = new THREE.Vector3();
  const trunks = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.3, 0.4, 2, 5), M.mat(0x7a5230), n);
  const crowns = new THREE.InstancedMesh(new THREE.ConeGeometry(1.8, 4.5, 6), M.mat(0x2f8f46), n);
  W.TREES.forEach((t, i) => {
    const k = 0.8 + ((t.id * 37) % 10) / 12, y = W.height(t.x, t.z);
    s.set(k, k, k);
    trunks.setMatrixAt(i, m4.compose(p.set(t.x, y + k, t.z), q, s));
    crowns.setMatrixAt(i, m4.compose(p.set(t.x, y + k * 4, t.z), q, s));
  });
  scene.add(trunks, crowns);
}

function buildRuinWalls() {
  const list = [];
  for (const [r, half] of [[W.RUINS.outer, W.RUINS.outerHalf], [W.RUINS.inner, W.RUINS.innerHalf]]) {
    const step = 2.3 / r;
    for (let a = -Math.PI; a < Math.PI; a += step) {
      if (Math.abs(W.angDiff(a, W.RUINS.gap)) < half + step * 0.4) continue;
      list.push({ ...W.polar(r, a), a, h: 5 + ((list.length * 7) % 5) * 0.7 });
    }
  }
  const mesh = new THREE.InstancedMesh(new THREE.BoxGeometry(2.6, 1, 2), M.mat(0x6f7a80), list.length);
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0);
  list.forEach((w, i) => {
    q.setFromAxisAngle(up, -w.a - Math.PI / 2);
    mesh.setMatrixAt(i, m4.compose(new THREE.Vector3(w.x, 6 + w.h / 2 - 0.5, w.z), q, new THREE.Vector3(1, w.h, 1)));
  });
  scene.add(mesh);
}

const place = (obj, p, dy = 0) => { obj.position.set(p.x, W.height(p.x, p.z) + dy, p.z); scene.add(obj); return obj; };

buildTerrain(); buildTrees(); buildRuinWalls();
const ship = place(M.makeShip(), { x: W.CAMP.x - 14, z: W.CAMP.z + 1 }); ship.rotation.y = 0.6;
const bench = place(M.makeBench(), W.BENCH);
const rock = place(new THREE.Mesh(new THREE.DodecahedronGeometry(4.6, 0), M.mat(0x8a7f72)), W.ROCK, 2.5);
const plate = place(M.makePlate(), W.PLATE);
const panel = place(M.makePanel(), W.PANEL); panel.rotation.y = Math.atan2(W.PLATE.x - W.PANEL.x, W.PLATE.z - W.PANEL.z);
const core = place(M.makeCore(), W.CORE);
const giant = place(M.makeGiantRobot(), W.polar(6.5, W.RUINS.gap + Math.PI));
giant.rotation.y = Math.atan2(W.CORE.x - giant.position.x, W.CORE.z - giant.position.z); giant.scale.setScalar(0.75);
const giantSeat = { pos: giant.position.clone(), ry: giant.rotation.y };
const gate = new THREE.Group();
const gateMat = M.mat(0x4b6584, { emissive: 0x0a1a2a });
const slabL = M.box(4.7, 7, 0.9, gateMat, -2.35, 3.5, 0), slabR = M.box(4.7, 7, 0.9, gateMat, 2.35, 3.5, 0);
const lock = M.emojiSprite('🔒', 2); lock.position.y = 8.5;
gate.add(slabL, slabR, lock); gate.rotation.y = -W.RUINS.gap - Math.PI / 2; place(gate, W.GATE);

const partMeshes = new Map(W.PARTS.map(p => [p.id, place(M.makeGear(), p, 1.3)]));
const bushMeshes = new Map(W.BERRIES.map(b => [b.id, place(M.makeBush(), b)]));

// 2단계: 티라노 둥지, 고장 난 로봇, 별 조각
const nestCore = place(M.makeNestCore(), W.NEST_CORE);
const carryCore = new THREE.Mesh(new THREE.OctahedronGeometry(0.6, 0), M.mat(0xff9f1a, { emissive: 0xaa4400 }));
carryCore.visible = false; scene.add(carryCore);
for (let i = 0; i < 14; i++) { // 둥지 둘레의 뼈와 바위
  const a = (i / 14) * Math.PI * 2 + 0.3, r = 15 + (i % 3) * 2.5, p = { x: W.NEST.x + Math.cos(a) * r, z: W.NEST.z + Math.sin(a) * r };
  const m = i % 2 ? M.box(0.4, 0.4, 2.6 + (i % 4), 0xf5f0e1) : new THREE.Mesh(new THREE.DodecahedronGeometry(1.2 + (i % 3) * 0.5, 0), M.mat(0x4a3a35));
  place(m, p, 0.3); m.rotation.y = a * 3;
}
const rexView = M.makeRex(); place(rexView, W.NEST); rexView.rotation.y = -2.2;
const rogueViews = new Map();
let starMeshes = new Map(), stars = [];
function buildStars(day) {
  for (const m of starMeshes.values()) scene.remove(m);
  stars = W.starsFor(day);
  starMeshes = new Map(stars.map(st => [st.id, place(M.makeStar(), st)]));
}

// 3~4단계: 짓기, 선물, 큰 바위, 구름 섬, 낮밤과 날씨
const buildViews = new Map(); let builds = [];
function syncBuilds(list) {
  builds = list;
  for (const [id, m] of buildViews) if (!list.some(b => b.i === id)) { scene.remove(m); buildViews.delete(id); }
  for (const b of list) if (!buildViews.has(b.i)) { const m = place(M.makeBuild(b.k, W.COLORS[b.c]), b); m.rotation.y = b.r; buildViews.set(b.i, m); }
}
const giftViews = new Map();
// 디펜스 모드: 경보 종, 적 로봇, 총알 자국
const bell = place(M.makeBell(), W.BELL);
const enemyViews = new Map(), tracers = [];
function tracer(a, b, color) {
  const line = new THREE.Line(new THREE.BufferGeometry().setFromPoints([a, b]), new THREE.LineBasicMaterial({ color }));
  line.userData.until = performance.now() + 130; scene.add(line); tracers.push(line);
}
const boulderViews = new Map(W.BOULDERS.map(b => [b.id, place(M.makeBoulder(), b)]));
const cloud = M.makeCloud(W.CLOUD.r, W.CLOUD_PLATES.map(p => ({ x: p.x - W.CLOUD.x, z: p.z - W.CLOUD.z })));
cloud.position.set(W.CLOUD.x, W.CLOUD.y, W.CLOUD.z); scene.add(cloud);
const pteroIcon = place(M.emojiSprite('🐉', 3), W.CLIFF, 9);

const SKY = { day: new THREE.Color(0x8fd3ff), night: new THREE.Color(0x1a2b5c), grey: new THREE.Color(0x8b9aa6) };
let nightAmt = 0, wetAmt = 0;
const WX_N = 700, wxGeo = new THREE.BufferGeometry(), wxPos = new Float32Array(WX_N * 3);
for (let i = 0; i < WX_N * 3; i++) wxPos[i] = (Math.random() - 0.5) * (i % 3 === 1 ? 40 : 70);
wxGeo.setAttribute('position', new THREE.BufferAttribute(wxPos, 3));
const wx = new THREE.Points(wxGeo, new THREE.PointsMaterial({ color: 0xcfe8ff, size: 0.3, transparent: true, opacity: 0.8, depthWrite: false }));
wx.frustumCulled = false; wx.visible = false; scene.add(wx);
const nightStars = (() => {
  const n = 300, pos = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { const a = Math.random() * 6.283, e = 0.15 + Math.random() * 1.3; pos.set([Math.cos(a) * Math.cos(e) * 420, Math.sin(e) * 420, Math.sin(a) * Math.cos(e) * 420], i * 3); }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  const m = new THREE.Points(g, new THREE.PointsMaterial({ color: 0xffffff, size: 2.2, transparent: true, opacity: 0, fog: false, depthWrite: false }));
  m.frustumCulled = false; scene.add(m); return m;
})();
function updateEnv(dt, t) {
  const k = 1 - Math.exp(-1.2 * dt), wet = world.wx === 'rain' || world.wx === 'snow';
  nightAmt += ((world.night ? 1 : 0) - nightAmt) * k; wetAmt += ((wet ? 1 : 0) - wetAmt) * k;
  const c = scene.background.copy(SKY.day).lerp(SKY.grey, wetAmt * 0.7).lerp(SKY.night, nightAmt);
  scene.fog.color.copy(c);
  hemi.intensity = 2.0 - 0.85 * nightAmt - 0.3 * wetAmt; sun.intensity = 2.2 - 1.5 * nightAmt - 0.6 * wetAmt;
  nightStars.material.opacity = nightAmt * (1 - wetAmt); nightStars.position.copy(camera.position);
  wx.visible = wet;
  if (wet) {
    const snow = world.wx === 'snow', fall = (snow ? 5 : 45) * dt;
    wx.material.size = snow ? 0.38 : 0.22; wx.material.color.setHex(snow ? 0xffffff : 0xa9d4ff);
    for (let i = 0; i < WX_N; i++) {
      wxPos[i * 3 + 1] -= fall; if (wxPos[i * 3 + 1] < -20) wxPos[i * 3 + 1] += 40;
      if (snow) wxPos[i * 3] += Math.sin(t * 1.5 + i) * dt * 1.5;
    }
    wxGeo.attributes.position.needsUpdate = true;
    wx.position.copy(camera.position);
  }
}

// 길잡이 화살표
const arrow = new THREE.Mesh(new THREE.ConeGeometry(0.55, 1.5, 4), new THREE.MeshBasicMaterial({ color: 0xff7043 }));
arrow.rotation.order = 'YXZ'; arrow.visible = false; scene.add(arrow);

// ---------- 효과 ----------
const particles = [];
const pGeo = new THREE.BoxGeometry(0.3, 0.3, 0.3);
function burst(x, y, z, color, n = 14, power = 6) {
  for (let i = 0; i < n; i++) {
    const m = new THREE.Mesh(pGeo, new THREE.MeshBasicMaterial({ color }));
    m.position.set(x, y, z);
    m.userData = { v: new THREE.Vector3((Math.random() - 0.5) * power, Math.random() * power, (Math.random() - 0.5) * power), life: 0.9 + Math.random() * 0.5 };
    scene.add(m); particles.push(m);
  }
}
function updateParticles(dt) {
  for (let i = particles.length - 1; i >= 0; i--) {
    const m = particles[i], u = m.userData;
    u.life -= dt; u.v.y -= 12 * dt; m.position.addScaledVector(u.v, dt);
    if (u.life <= 0) { scene.remove(m); m.material.dispose(); particles.splice(i, 1); }
  }
}

let audio = null;
function beep(freq = 660, dur = 0.12, type = 'triangle') {
  if (!audio) return;
  const o = audio.createOscillator(), g = audio.createGain();
  o.type = type; o.frequency.value = freq; g.gain.setValueAtTime(0.12, audio.currentTime);
  g.gain.exponentialRampToValueAtTime(0.001, audio.currentTime + dur);
  o.connect(g).connect(audio.destination); o.start(); o.stop(audio.currentTime + dur);
}
const jingle = notes => notes.forEach((f, i) => setTimeout(() => beep(f, 0.18), i * 110));

let toastTimer;
function toast(text) {
  if (HOST) return;
  const el = $('#toast'); el.textContent = text; el.classList.add('show');
  clearTimeout(toastTimer); toastTimer = setTimeout(() => el.classList.remove('show'), 2600);
}

// ---------- 게임 상태 ----------
const me = { sid: 0, x: W.CAMP.x, y: 2, z: W.CAMP.z, vy: 0, ry: Math.PI, moving: false, grounded: true,
  parts: [], berries: [], berryCount: 0, robot: false, dino: 0, riding: 0, kx: 0, kz: 0, stars: [], wallet: 0, hat: 0, hats: [0], ptero: 0, seat: 0, up: { atk: 0, hp: 0, rate: 0 }, upPts: 0, hp: 100 };
let world = { rock: W.ROCK_HP, gate: false, core: false, plate: false, c2: false, c3: false };
let net = { players: [], dinos: [], rogues: [], gifts: [], en: [], def: { on: 0, w: 0, hp: 100, lv: 1, left: 0, dn: [], ez: 0 }, giant: { x: 0, z: 0, r: 0, a: 0, p: 0, m: 0 }, rex: { x: W.NEST.x, z: W.NEST.z, r: -2.2, s: 'sleep', c: 0 } };
let daily = { day: 0, missions: [], done: false, trophies: 0 };
let bossUntil = 0, shakeUntil = 0, overUntil = 0, hurtFlash = 0, win2Until = 0, win4Until = 0, lastFlap = 0, shopOpen = false, hostMap = false, hostTool = '', punchT = -9, giantStand = 0;
const playerViews = new Map(); // sid -> { g, robot, tx,ty,tz,tr, data }
const dinoViews = new Map();
let camYaw = 0, track = 'dino', winUntil = 0, lastSmash = 0, gateOpenAmt = 0, noBanner = 0, giantAwake = 0;

function playerView(p) {
  let v = playerViews.get(p.i);
  const armor = (world.pk || []).includes('armor');
  if (!v || v.name !== p.n || v.color !== p.c || v.hat !== (p.h || 0) || v.armor !== armor || v.ch !== (p.ch || 0)) {
    if (v) { scene.remove(v.g); scene.remove(v.robot); scene.remove(v.pet); }
    v = { armor, ch: p.ch || 0, g: M.makePlayer(W.COLORS[p.c], p.n, p.h || 0, armor, p.ch || 0), robot: M.makeRobot(W.COLORS[p.c]), pet: M.makePet(W.COLORS[p.c]), name: p.n, color: p.c, hat: p.h || 0, off: 2.5, pos: new THREE.Vector3(p.x, p.y, p.z), r: p.r, moving: false };
    v.g.position.set(p.x, p.y, p.z); v.robot.position.set(p.x, p.y, p.z); v.robot.visible = false; v.pet.position.set(p.x - 1.5, p.y, p.z - 1.5);
    v.bar = M.hpBar(1.3); v.bar.position.y = 2.55; v.g.add(v.bar);
    scene.add(v.g, v.robot, v.pet); playerViews.set(p.i, v);
  }
  return v;
}
function dinoView(d) {
  let v = dinoViews.get(d.i);
  if (!v) {
    v = { g: d.t ? M.makePtero(d.i) : M.makeDino(d.i), x: d.x, z: d.z, r: d.r, moving: false };
    v.g.position.set(d.x, W.height(d.x, d.z), d.z); scene.add(v.g); dinoViews.set(d.i, v);
  }
  return v;
}

// ---------- 네트워크 ----------
let ws = null, profile = null, leaving = false;
const sendMsg = m => { if (ws && ws.readyState === 1) ws.send(JSON.stringify(m)); };

function connect() {
  ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}`);
  ws.onopen = () => sendMsg(HOST ? { t: 'hello', host: true } : { t: 'hello', ...profile });
  ws.onclose = () => { if (!leaving) setTimeout(connect, 1500); };
  ws.onmessage = ev => {
    const m = JSON.parse(ev.data);
    if (m.t === 'welcome') { me.sid = m.sid; if (m.sid) { me.x = m.x; me.z = m.z; me.y = groundY(me.x, me.z); me.riding = 0; } }
    else if (m.t === 'me') Object.assign(me, { parts: m.parts, berries: m.berries, berryCount: m.berryCount, robot: m.robot, dino: m.dino, stars: m.stars || [], wallet: m.wallet || 0, hat: m.hat || 0, hats: m.hats || [0], ptero: m.ptero || 0, up: m.up || me.up, upPts: m.upPts || 0 });
    else if (m.t === 'daily') { if (m.day !== daily.day) buildStars(m.day); daily = m; hudTimer = 0; }
    else if (m.t === 'builds') syncBuilds(m.list);
    else if (m.t === 'state') onState(m);
    else if (m.t === 'fx') onFx(m);
  };
}

function onState(m) {
  net = m; world = m.w;
  const mine = m.players.find(p => p.i === me.sid);
  if (mine) {
    if (mine.d && !me.riding) { // 방금 공룡에 올라탔다
      const d = m.dinos.find(q => q.i === mine.d);
      if (d) { me.x = d.x; me.z = d.z; }
    }
    me.riding = mine.d;
    const seat = mine.g || 0;
    if (seat === 1 && me.seat !== 1) { me.x = m.giant.x; me.z = m.giant.z; } // 조종석에 앉았다
    if (!seat && me.seat) { me.x += Math.cos(me.ry) * 6; me.z -= Math.sin(me.ry) * 6; } // 내리면 옆으로
    me.seat = seat;
  }
  for (const [sid, v] of playerViews) if (!m.players.some(p => p.i === sid)) { scene.remove(v.g); scene.remove(v.robot); scene.remove(v.pet); playerViews.delete(sid); }
}

function onFx(m) {
  const mine = m.by === me.sid;
  const y = m.x !== undefined ? W.height(m.x, m.z) + 2 : 0;
  switch (m.k) {
    case 'join': toast(`${m.n} 도착! 👋`); break;
    case 'part': if (mine) { beep(880); beep(1320, 0.2); } burst(m.x, y, m.z, 0xffc93c, 8); break;
    case 'berry': if (mine) beep(740); burst(m.x, y, m.z, 0xff3b5c, 8); break;
    case 'tame': toast(m.kind === 'ptero' ? `${m.n} 🐉 드래곤 친구가 생겼어! ⬆️를 눌러 날아 봐` : `${m.n} 🦕 공룡 친구가 생겼어!`); jingle([523, 659, 784, 1047]); burst(m.x, y + 2, m.z, 0xff6b9d, 24); break;
    case 'build': toast(`${m.n} 🤖 로봇 완성!`); jingle([440, 554, 659, 880]); burst(m.x, y, m.z, 0x00e5ff, 24); break;
    case 'smash': beep(110, 0.25, 'square'); burst(m.x, y + 2, m.z, 0x8a7f72, 16, 9); break;
    case 'rockBreak': toast('💥 바위가 부서졌다!'); beep(70, 0.5, 'square'); burst(m.x, y + 2, m.z, 0x8a7f72, 50, 14); break;
    case 'gateOpen': toast('🔓 문이 열린다!'); jingle([330, 440, 554, 659, 880]); break;
    case 'win': winUntil = performance.now() + 15000; jingle([523, 659, 784, 1047, 784, 1047, 1319]); break;
    case 'emote': { const v = playerViews.get(m.by); if (v) { burst(v.g.position.x, v.g.position.y + 3, v.g.position.z, 0xffffff, 6, 3); } if (!mine) beep(990, 0.08); break; }
    case 'reset': toast('처음부터 다시 시작!'); winUntil = 0; win2Until = 0; win4Until = 0; break;
    case 'star': if (mine) { beep(1175, 0.1); beep(1568, 0.2); } burst(m.x, y, m.z, 0xfff06a, 10); break;
    case 'stun': beep(160, 0.3, 'sawtooth'); burst(m.x, y + 2, m.z, 0xffe066, 18, 8); break;
    case 'bump':
      beep(200, 0.15, 'square'); burst(m.x, y + 1, m.z, 0xff5252, 8);
      if (m.to === me.sid) { const d = Math.hypot(me.x - m.x, me.z - m.z) || 1; me.kx = ((me.x - m.x) / d) * 26; me.kz = ((me.z - m.z) / d) * 26; me.vy = 6; me.grounded = false; }
      break;
    case 'rogueOff': toast(`${m.n} 🤖 로봇을 멈췄어!`); jingle([392, 523, 659]); burst(m.x, y + 2, m.z, 0x2ed573, 24); break;
    case 'roar': beep(90, 0.7, 'sawtooth'); beep(70, 0.9, 'square'); if (!HOST && dist(me, m) < 60) toast('🦖 크아앙! 도망쳐!'); break;
    case 'defStart': toast(`🔔 로봇 군단이 몰려온다! 탐험선을 지켜라 (${m.lv}단계)`); jingle([392, 392, 523, 392, 523]); break;
    case 'wave': toast(m.n === W.DEF_WAVES ? '👾 마지막 물결! 대장 로봇이 온다!' : `👾 ${m.n}번째 물결!`); beep(196, 0.4, 'sawtooth'); break;
    case 'defWin': toast(`🏆 탐험선을 지켰다! 모두 ⭐ +${m.v}`); jingle([523, 659, 784, 1047, 1319, 1568]); break;
    case 'gameOver':
      beep(150, 0.6, 'sawtooth'); beep(110, 0.9, 'sawtooth'); overUntil = performance.now() + 7000; shopOpen = false; $('#shop').classList.add('hidden');
      $('#overTxt').innerHTML = `탐험선이 부서졌어…<br><b>${m.lv}단계</b>에서 끝! 막아낸 밤 ${m.lv - 1}번<br>🏆 최고 기록: ${m.best}번<br><small>처음부터 다시 시작해요</small>`;
      if (!HOST) { me.x = W.CAMP.x; me.z = W.CAMP.z; me.y = groundY(me.x, me.z) + 4; me.vy = 0; me.kx = me.kz = 0; }
      break;
    case 'boom': beep(140, 0.15, 'square'); burst(m.x, y + 1.5, m.z, 0xffa726, m.ek >= 4 ? 60 : 16, m.ek >= 4 ? 14 : 7); if (m.ek >= 4) { shakeUntil = performance.now() + 600; toast(`💥 ${W.ENEMIES[m.ek].name}을 쓰러뜨렸다!`); } burst(m.x, y + 1.5, m.z, 0x9e9e9e, 8, 5); break;
    case 'shot': {
      const fy = m.y === null ? y + 1.9 : m.y + 1.4;
      tracer(new THREE.Vector3(m.x, fy, m.z), new THREE.Vector3(m.tx, W.height(m.tx, m.tz) + 1.4, m.tz), m.c ? 0x90caf9 : 0xffee58);
      beep(m.c ? 1500 : 880, 0.04, 'square');
      if (m.c) burst(m.tx, W.height(m.tx, m.tz) + 1.5, m.tz, 0x90caf9, 5, 4);
      break;
    }
    case 'rock': beep(100, 0.3, 'square'); burst(m.x, y + 1, m.z, 0x8d8478, 30, 9); break;
    case 'down': beep(180, 0.2, 'sawtooth'); burst(m.x, y + 1, m.z, 0xa1887f, 14, 6); break;
    case 'bounce': beep(330, 0.1); beep(660, 0.15); break;
    case 'shipHit': beep(90, 0.12, 'square'); burst(m.x + (Math.random() - 0.5) * 4, y + 2, m.z + (Math.random() - 0.5) * 4, 0xff5252, 8, 5); break;
    case 'zap': toast('⚡ 섬지기의 번개!'); beep(1200, 0.3, 'sawtooth'); for (const e of net.en) burst(e.x, W.height(e.x, e.z) + 3, e.z, 0xfff59d, 10, 8); break;
    case 'upFull': toast(`✨ 강화가 모두 최고 단계! 대신 ⭐ ${m.n}개를 받았어요`); jingle([784, 1047, 1319]); break;
    case 'petBite': { const pv = playerViews.get(m.by); if (pv) { pv.petBite = performance.now() + 500; pv.pet.rotation.y = Math.atan2(m.x - pv.pet.position.x, m.z - pv.pet.position.z); } burst(m.x, y + 1, m.z, 0xffffff, 6, 4); break; }
    case 'perk': {
      const pk = W.PERKS[m.p];
      bossUntil = performance.now() + 5500; jingle([523, 659, 784, 1047, 1319, 1568, 2093]);
      $('#bossName').textContent = m.first ? `🎁 ${pk.icon} ${pk.name}` : '🎁 보스 보상: ⭐ 별 조각';
      $('#bossTip').textContent = m.first ? pk.text : '이미 받은 보상이라 별 조각을 받았어요'; break;
    }
    case 'bite': beep(100, 0.2, 'sawtooth'); burst(m.x, y + 2, m.z, 0xffffff, 10, 6); break;
    case 'boss':
      bossUntil = performance.now() + 4500; shakeUntil = performance.now() + 900; beep(70, 1.0, 'sawtooth'); beep(55, 1.2, 'square');
      $('#bossName').textContent = `⚠️ ${W.ENEMIES[m.ek].name} ⚠️`; $('#bossTip').textContent = W.ENEMIES[m.ek].tip; break;
    case 'rage': toast(`😡 ${W.ENEMIES[m.ek].name}이 화났다! 더 빨라져!`); beep(90, 0.5, 'sawtooth'); burst(m.x, y + 4, m.z, 0xff1744, 30, 10); shakeUntil = performance.now() + 400; break;
    case 'summon': toast('👾 대장이 부하를 불렀다!'); beep(300, 0.2, 'square'); burst(m.x, y + 2, m.z, 0xce93d8, 24, 8); break;
    case 'bomb': tracer(new THREE.Vector3(m.x, y + 6, m.z), new THREE.Vector3(m.tx, W.height(m.tx, m.tz) + 1, m.tz), 0xff5252); beep(120, 0.3, 'square'); burst(m.tx, W.height(m.tx, m.tz) + 1, m.tz, 0xff7043, 30, 10); break;
    case 'twinDown': toast('👯 쌍둥이 하나가 쓰러졌다! 다시 일어나기 전에 나머지도!'); beep(500, 0.2); break;
    case 'twinUp': toast('👯 쌍둥이가 다시 일어났다!'); beep(250, 0.3, 'sawtooth'); burst(m.x, y + 2, m.z, 0x1de9b6, 20, 7); break;
    case 'bossRoar':
      beep(80, 0.8, 'sawtooth'); beep(60, 1.0, 'square'); shakeUntil = performance.now() + 700; burst(m.x, y + 5, m.z, 0xffffff, 30, 14);
      if (!HOST && !me.seat && dist(me, m) < 13) { const d = dist(me, m) || 1; me.kx = (me.x - m.x) / d * 22; me.kz = (me.z - m.z) / d * 22; me.vy = 6; me.grounded = false; hurtFlash = performance.now() + 250; toast('🦖 크아앙! 밀려났다!'); }
      break;
    case 'dusk': toast(m.atk ? '🌇 곧 밤이 돼! 로봇 군단이 몰려올 거야, 준비해!' : '🌇 곧 밤이 돼'); jingle([523, 440, 349]); break;
    case 'hurt': if (mine) { beep(160, 0.15, 'sawtooth'); hurtFlash = performance.now() + 250; } burst(m.x, y + 1.5, m.z, 0xff5252, 6, 4); break;
    case 'waveClear': toast(`✨ ${m.n}번째 물결을 막았다! 강화를 하나 골라`); jingle([659, 784, 1047]); break;
    case 'upgrade': if (!mine) toast(`${m.n} ${W.UPGRADES[m.u].icon} ${W.UPGRADES[m.u].name} ${m.lv}단계!`); beep(988, 0.12); break;
    case 'ko':
      if (mine) { toast('🤖💥 부딪혔다! 캠프에서 다시 출발'); me.x = W.CAMP.x; me.z = W.CAMP.z; me.y = groundY(me.x, me.z) + 6; me.vy = 0; me.kx = me.kz = 0; beep(200, 0.3); }
      break;
    case 'caught':
      toast(`🦖 ${m.n} 잡혔다! 캠프로 퉁~`); beep(300, 0.2); beep(200, 0.3);
      if (m.to === me.sid) { me.x = W.CAMP.x; me.z = W.CAMP.z; me.y = groundY(me.x, me.z) + 8; me.vy = 0; me.kx = me.kz = 0; }
      break;
    case 'escaped': if (m.to === me.sid) { toast('😮‍💨 휴, 도망쳤다!'); jingle([523, 784]); } break;
    case 'core': toast(m.which === 'rex' ? `${m.n} 🔶 티라노 둥지의 코어를 가져왔어!` : m.which === 'sky' ? `${m.n} 🔮 구름 섬의 하늘 코어를 가져왔어!` : '🔷 로봇들이 고마워하며 코어를 줬어!'); jingle([523, 659, 784, 1047, 1319]); break;
    case 'missionsDone': toast('🏆 오늘의 미션 성공!'); jingle([659, 784, 1047, 1319, 1568]); winUntil = Math.max(winUntil, performance.now() + 6000); noBanner = performance.now() + 6000; break;
    case 'place': beep(600, 0.08); burst(m.x, y, m.z, 0xffffff, 8, 4); break;
    case 'giftDrop': if (!HOST) toast('🎁 섬지기가 선물을 떨어뜨렸어!'); beep(1047, 0.2); burst(m.x, y + 6, m.z, 0xff8a80, 20); break;
    case 'gift': if (mine) { toast(`⭐ 별 조각 ${m.v}개!`); jingle([784, 1047, 1319]); } burst(m.x, y, m.z, 0xfff06a, 24); break;
    case 'meteor': if (!HOST) toast('☄️ 별똥별이 떨어진다! 반짝이는 별을 찾아봐'); jingle([1568, 1319, 1047, 784]); break;
    case 'skyOpen': toast('🔮 수정 우리가 열렸다!'); jingle([523, 659, 784, 1047]); burst(W.CLOUD.x, W.CLOUD.y + 3, W.CLOUD.z, 0xce93d8, 40, 10); break;
    case 'board': toast(m.seat === 1 ? `${m.n} 🤖 거대 로봇 다리 조종!` : `${m.n} 👊 거대 로봇 팔 조종!`); jingle([262, 330, 392, 523]); break;
    case 'punch': punchT = performance.now() / 1000; beep(80, 0.35, 'square'); burst(m.x, y + 3, m.z, 0xdddddd, 14, 8); break;
    case 'boulder': toast('👊 큰 바위가 부서졌다! ⭐ +5'); beep(60, 0.5, 'square'); burst(m.x, y + 2, m.z, 0x8d8478, 50, 14); burst(m.x, y + 3, m.z, 0xfff06a, 20, 8); break;
    case 'rexScared': toast('🦖💦 티라노가 거대 로봇을 보고 도망갔어!'); break;
    case 'win4': win4Until = performance.now() + 15000; win2Until = 0; winUntil = win4Until; jingle([523, 659, 784, 1047, 1319, 1568, 2093]); break;
    case 'win2': win2Until = performance.now() + 15000; winUntil = win2Until; jingle([523, 659, 784, 1047, 784, 1047, 1319, 1568]); break;
  }
}

// ---------- 조작 ----------
const input = { jx: 0, jy: 0, jump: false, keys: new Set() };
function setupControls() {
  const base = $('#stickBase'), knob = $('#stickKnob');
  let stickId = null, sx = 0, sy = 0, lookId = null, lx = 0;
  const surface = renderer.domElement;
  surface.addEventListener('pointerdown', e => {
    const q = toStage(e);
    if (q.x < stage.w * 0.45 && stickId === null) {
      stickId = e.pointerId; sx = q.x; sy = q.y;
      base.style.left = `${sx - 60}px`; base.style.top = `${sy - 60}px`; base.style.bottom = 'auto';
    } else if (lookId === null) { lookId = e.pointerId; lx = q.x; }
  });
  addEventListener('pointermove', e => {
    const q = toStage(e);
    if (e.pointerId === stickId) {
      let dx = q.x - sx, dy = q.y - sy; const len = Math.hypot(dx, dy), max = 50;
      if (len > max) { dx *= max / len; dy *= max / len; }
      input.jx = dx / max; input.jy = -dy / max;
      knob.style.transform = `translate(calc(-50% + ${dx}px), calc(-50% + ${dy}px))`;
    } else if (e.pointerId === lookId) { camYaw -= (q.x - lx) * 0.007; lx = q.x; }
  });
  const end = e => {
    if (e.pointerId === stickId) { stickId = null; input.jx = input.jy = 0; knob.style.transform = 'translate(-50%, -50%)'; }
    if (e.pointerId === lookId) lookId = null;
  };
  addEventListener('pointerup', end); addEventListener('pointercancel', end);
  $('#jumpBtn').addEventListener('pointerdown', e => { e.preventDefault(); input.jump = true; });
  $('#actBtn').addEventListener('pointerdown', e => { e.preventDefault(); doAction(); });
  $('#rideBtn').addEventListener('pointerdown', e => { e.preventDefault(); doRide(); });
  $('#chipDino').addEventListener('pointerdown', () => { track = 'dino'; });
  $('#chipRobot').addEventListener('pointerdown', () => { track = 'robot'; });
  addEventListener('keydown', e => {
    if (e.target.tagName === 'INPUT') return;
    input.keys.add(e.code);
    if (e.code === 'Space') input.jump = true;
    if (e.code === 'KeyE' || e.code === 'Enter') doAction();
    if (e.code === 'KeyF') doRide();
  });
  addEventListener('keyup', e => input.keys.delete(e.code));
  addEventListener('contextmenu', e => e.preventDefault());
  // ✨ 강화 고르기
  for (const [k, d] of Object.entries(W.UPGRADES)) {
    const el = document.createElement('div'); el.className = 'item'; el.dataset.up = k; el.innerHTML = `${d.icon}<b>${d.name}</b><small></small><i>${d.text}</i>`;
    el.addEventListener('pointerdown', e => { e.preventDefault(); e.stopPropagation(); sendMsg({ t: 'up', k }); });
    $('#upRow').append(el);
  }
  // 🔨 짓기와 옷장
  for (const [k, d] of Object.entries(W.BUILDS)) {
    const el = document.createElement('div'); el.className = 'item'; el.dataset.build = k; el.innerHTML = `${d.icon}<small>⭐${d.cost}</small>`;
    el.addEventListener('pointerdown', e => { e.preventDefault(); if (me.wallet < d.cost) toast(`⭐ 별 조각이 ${d.cost}개 필요해!`); else sendMsg({ t: 'build', k }); });
    $('#shopBuilds').append(el);
  }
  const del = document.createElement('div'); del.className = 'item'; del.innerHTML = '🗑️<small>지우기</small>';
  del.addEventListener('pointerdown', e => { e.preventDefault(); sendMsg({ t: 'unbuild' }); });
  $('#shopBuilds').append(del);
  W.HATS.forEach((d, i) => {
    const el = document.createElement('div'); el.className = 'item'; el.dataset.hat = i; el.innerHTML = `${d.icon}<small></small>`;
    el.addEventListener('pointerdown', e => { e.preventDefault(); if (!me.hats.includes(i) && me.wallet < d.cost) toast(`⭐ 별 조각이 ${d.cost}개 필요해!`); else sendMsg({ t: 'hat', i }); });
    $('#shopHats').append(el);
  });
  $('#shopBtn').addEventListener('pointerdown', e => { e.preventDefault(); shopOpen = !shopOpen; $('#shop').classList.toggle('hidden', !shopOpen); refreshShop(); });
  // 전체 화면 켜고 끄기
  const fs = $('#fsBtn');
  if (!canFullscreen) fs.classList.add('hidden');
  fs.addEventListener('pointerdown', e => { e.preventDefault(); if (document.fullscreenElement) leaveFullscreen(); else enterFullscreen(); });
  // 나가기: 실수로 눌리지 않게 두 번 눌러야 나간다
  const ex = $('#exitBtn'); let sureTimer = null;
  ex.addEventListener('pointerdown', e => {
    e.preventDefault();
    if (!ex.classList.contains('sure')) {
      ex.classList.add('sure'); ex.textContent = '🚪 한 번 더 누르면 나가요';
      sureTimer = setTimeout(() => { ex.classList.remove('sure'); ex.textContent = '🚪'; }, 3000);
      return;
    }
    clearTimeout(sureTimer);
    leaving = true; if (ws) ws.close();
    leaveFullscreen().then(() => location.reload()); // 이름·색 고르는 첫 화면으로
  });
}

function refreshShop() {
  $('#shopTitle').textContent = `⭐ ${me.wallet}  ·  앞에 놓여요`;
  document.querySelectorAll('#shopBuilds [data-build]').forEach(el => el.classList.toggle('dim', me.wallet < W.BUILDS[el.dataset.build].cost));
  document.querySelectorAll('#shopHats [data-hat]').forEach(el => {
    const i = +el.dataset.hat, own = me.hats.includes(i);
    el.classList.toggle('dim', !own && me.wallet < W.HATS[i].cost); el.classList.toggle('on', me.hat === i);
    el.querySelector('small').textContent = own ? (me.hat === i ? '쓰는 중' : '쓰기') : `⭐${W.HATS[i].cost}`;
  });
}

// 지금 버튼을 누르면 무슨 일이 일어날지 결정한다
function currentAction() {
  const D = net.def;
  if (D.on && !me.seat) {
    const fallen = builds.find(b => D.dn.includes(b.i) && dist(me, b) < 4);
    if (fallen && !me.riding) return { icon: '🔧', run: () => sendMsg({ t: 'act', a: 'repair' }) };
    const mt = me.riding && net.dinos.find(d => d.i === me.riding);
    if (mt && mt.t && !me.grounded) return { icon: '🪨', run: () => sendMsg({ t: 'act', a: 'shoot' }) };
    if (!me.riding) return { icon: '🔫', run: () => sendMsg({ t: 'act', a: 'shoot' }) };
  }
  if (!D.on && !me.seat && !me.riding && dist(me, W.BELL) < 4.5) return { icon: '🔔', run: () => sendMsg({ t: 'act', a: 'alarm' }) };
  if (!me.ptero) {
    const wildP = net.dinos.filter(d => d.t && d.o < 0 && dist(me, d) < 5.5)[0];
    if (wildP) {
      if (me.wallet >= W.PTERO_COST) return { icon: '⭐', run: () => sendMsg({ t: 'act', a: 'tame', dino: wildP.i }) };
      return { icon: '⭐', dim: true, run: () => toast(`⭐ 별 조각이 ${W.PTERO_COST}개 필요해! (지금 ${me.wallet}개)`) };
    }
  }
  if (!me.dino) {
    const wild = net.dinos.filter(d => !d.t && d.o < 0 && dist(me, d) < 5.5)[0];
    if (wild) {
      if (me.berryCount >= W.BERRIES_NEEDED) return { icon: '🍓', run: () => sendMsg({ t: 'act', a: 'tame', dino: wild.i }) };
      return { icon: '🍓', dim: true, run: () => toast(`🍓 열매가 ${W.BERRIES_NEEDED}개 필요해! (지금 ${me.berryCount}개)`) };
    }
  }
  if (!me.robot && dist(me, W.BENCH) < 5) {
    if (me.parts.length >= W.PARTS_NEEDED) return { icon: '🔧', run: () => sendMsg({ t: 'act', a: 'build' }) };
    return { icon: '🔧', dim: true, run: () => toast(`⚙️ 부품이 ${W.PARTS_NEEDED}개 필요해! (지금 ${me.parts.length}개)`) };
  }
  if (!world.gate && dist(me, W.PANEL) < 4.5) {
    if (!me.robot) return { icon: '🔒', dim: true, run: () => toast('🤖 로봇이 있어야 열 수 있어!') };
    if (!world.plate) return { icon: '🔒', dim: true, run: () => toast('🦕 공룡을 탄 친구가 발판을 밟아줘야 해!') };
    return { icon: '🔓', run: () => sendMsg({ t: 'act', a: 'open' }) };
  }
  const rogue = (net.rogues || []).filter(r => r.s !== 2 && dist(me, r) < 4).sort((a, b) => dist(me, a) - dist(me, b))[0];
  if (rogue) {
    const d = dist(me, rogue) || 1, behind = ((me.x - rogue.x) / d) * Math.sin(rogue.r) + ((me.z - rogue.z) / d) * Math.cos(rogue.r) < -0.2;
    if (behind) return { icon: '🔴', run: () => sendMsg({ t: 'act', a: 'stop', id: rogue.i }) };
    return { icon: '🔴', dim: true, run: () => toast('🤖 등 뒤로 돌아가서 빨간 버튼을 눌러!') };
  }
  return { icon: '👋', run: () => sendMsg({ t: 'emote' }) };
}
function doAction() { if (me.sid) currentAction().run(); }
// 타고 내리기는 따로 있는 탑승 버튼이 맡는다 (탈 것이 가까이 없으면 버튼이 사라진다)
function rideAction() {
  if (me.seat) return { icon: '⬇️', run: () => sendMsg({ t: 'act', a: 'leave' }) };
  if (me.riding) return { icon: '⬇️', run: () => sendMsg({ t: 'act', a: 'dismount' }) };
  const myMount = net.dinos.filter(d => (d.i === me.dino || d.i === me.ptero) && dist(me, d) < 5).sort((a, b) => dist(me, a) - dist(me, b))[0];
  if (myMount) return { icon: myMount.t ? '🐉' : '🦕', run: () => sendMsg({ t: 'act', a: 'mount' }) };
  const G = net.giant;
  if (G.a && dist(me, G) < 10 && !(G.p && G.m)) return { icon: '🤖', run: () => sendMsg({ t: 'act', a: 'board' }) };
  return null;
}
function doRide() { const r = me.sid && rideAction(); if (r) r.run(); }

// 다음에 갈 곳
function guide() {
  const team = net.players, teamDino = me.dino || team.some(p => p.k), teamRobot = me.robot || team.some(p => p.b);
  const nearest = (list, taken) => list.filter(i => !taken.includes(i.id)).sort((a, b) => dist(me, a) - dist(me, b))[0];
  // 티라노 둥지 근처에서는 눈치 보기 안내가 가장 먼저
  const rex = net.rex;
  if (net.def.on) {
    const e = [...net.en].sort((a, b) => dist(W.SHIP, a) - dist(W.SHIP, b))[0];
    const how = me.seat ? '👊로 날려 버려!' : me.riding ? (me.ptero === me.riding ? '날아올라 🪨을 떨어뜨려!' : '공룡으로 들이받아!') : '🔫 버튼으로 쏴! 방패 로봇은 뒤에서';
    return { ico: '🚀 🛡️ 👾', txt: `탐험선을 지켜라! ${how}`, at: e || W.SHIP };
  }
  if (rex.c === me.sid) return { ico: '🏃 💨 🦖', txt: '코어를 들고 멀리 도망쳐!', at: W.CAMP };
  if (dist(me, rex) < 30 && !world.c3) {
    if (rex.s === 'sleep') return { ico: '💤 🏃', txt: '쿨쿨 자는 중! 지금 다가가서 🔶 코어를 집어', at: W.NEST_CORE };
    if (rex.s === 'stir') return { ico: '❗ ✋', txt: '뒤척인다! 멈출 준비!' };
    if (rex.s === 'peek') return { ico: '👁️ 🛑', txt: '눈 떴다! 움직이지 마!!' };
    return { ico: '🦖 😡', txt: '도망쳐!' };
  }
  if (world.core) {
    const active = (net.rogues || []).filter(r => r.s !== 2).sort((a, b) => dist(me, a) - dist(me, b))[0];
    if (!world.c2 && active) return { ico: '🦕 💫 🤖 🔴', txt: '공룡으로 쿵! 어질어질할 때 등 뒤 빨간 버튼을 눌러', at: active };
    if (!world.c3) return { ico: '🦖 💤 🔶', txt: '티라노 둥지에서 코어를 몰래 가져오자 (공룡을 타면 빨리 도망쳐!)', at: W.NEST_CORE };
    const star = nearest(stars, me.stars);
    if (world.c2 && world.c3 && !world.c4) {
      if (!me.ptero) {
        if (me.wallet < W.PTERO_COST && star) return { ico: '⭐ ➡️ 🐉', txt: `별 조각 ${W.PTERO_COST}개를 모아 하늘 언덕의 드래곤에게 주자 (지금 ${me.wallet}개)`, at: star };
        return { ico: '⭐ ➡️ 🐉', txt: '북쪽 하늘 언덕 꼭대기의 드래곤에게 별 조각을 주자', at: net.dinos.filter(d => d.t && d.o < 0)[0] || W.CLIFF };
      }
      if (!onCloud(me.x, me.z, me.y)) return { ico: '🐉 ⬆️ ☁️', txt: '드래곤을 타고 ⬆️를 계속 눌러 구름 섬까지 날아가자', at: W.CLOUD };
      if (!world.so) return { ico: '👣 👣', txt: '보라색 발판 두 개를 둘이 하나씩 동시에 밟자', at: W.CLOUD_PLATES[world.sp && world.sp[0] ? 1 : 0] };
      return { ico: '🔮', txt: '하늘 코어를 집어!', at: W.CLOUD };
    }
    if (net.giant.a && !me.seat && !(net.giant.p && net.giant.m)) return { ico: '🤖 🚀', txt: '거대 로봇에 올라타자! 둘이 타면 다리와 팔을 나눠 조종해', at: net.giant };
    if (me.seat) return { ico: '🤖 👊 🪨', txt: me.seat === 1 && net.giant.m ? '큰 바위 앞으로 걸어가! 팔 담당이 👊' : '큰 바위 앞에서 👊 버튼!', at: W.BOULDERS.filter(b => (world.bo || []).includes(b.id)).sort((a, b) => dist(me, a) - dist(me, b))[0] };
    if (!daily.done && star && daily.missions.some(q => q.id === 'stars' && q.n < W.MISSIONS.stars.goal)) return { ico: '⭐', txt: '오늘의 미션: 별 조각을 모으자', at: star };
    return { ico: '🎉', txt: daily.done ? '오늘의 미션 성공! 섬을 마음껏 탐험해 봐' : '오른쪽 위 오늘의 미션을 해 보자', at: !daily.done && active ? active : undefined };
  }
  if (teamDino && teamRobot && (me.dino || me.robot)) {
    if (world.rock > 0) return me.dino
      ? { ico: '🦕 💥 🪨', txt: '공룡을 타고 큰 바위에 쿵! 부딪혀', at: W.ROCK }
      : { ico: '🦕 💥 🪨', txt: '공룡을 탄 친구가 바위를 부숴줄 거야', at: W.ROCK };
    if (!world.gate) return (me.riding || !me.robot)
      ? { ico: '🦕 ➡️ 🟠', txt: '공룡을 타고 주황 발판 위에 서 있어', at: W.PLATE }
      : { ico: '🤖 ➡️ 🔓', txt: world.plate ? '지금이야! 조종판에서 버튼을 눌러' : '조종판으로 가서 친구가 발판을 밟길 기다려', at: W.PANEL };
    return { ico: '💎', txt: '거대 로봇의 심장을 가져와!', at: W.CORE };
  }
  let t = track;
  if (t === 'dino' && me.dino) t = 'robot'; else if (t === 'robot' && me.robot) t = 'dino';
  if (t === 'dino' && !me.dino) {
    if (me.berryCount < W.BERRIES_NEEDED) return { ico: '🍓 🍓 🍓', txt: '열매 3개를 모으자', at: nearest(W.BERRIES, me.berries) };
    const wild = net.dinos.filter(d => !d.t && d.o < 0).sort((a, b) => dist(me, a) - dist(me, b))[0];
    return { ico: '🍓 ➡️ 🦕', txt: '공룡에게 열매를 주자', at: wild };
  }
  if (!me.robot) {
    if (me.parts.length < W.PARTS_NEEDED) return { ico: '⚙️ ⚙️ ⚙️', txt: '반짝이는 로봇 부품 5개를 모으자', at: nearest(W.PARTS, me.parts) };
    return { ico: '⚙️ ➡️ 🔧', txt: '캠프 작업대에서 로봇을 조립하자', at: W.BENCH };
  }
  return { ico: '🦕 🤖', txt: '친구를 도와주자', at: W.RUINS };
}

// ---------- 매 프레임 ----------
function updateMe(dt, now) {
  const k = input.keys;
  let fwd = input.jy + (k.has('KeyW') || k.has('ArrowUp') ? 1 : 0) - (k.has('KeyS') || k.has('ArrowDown') ? 1 : 0);
  let side = input.jx + (k.has('KeyD') || k.has('ArrowRight') ? 1 : 0) - (k.has('KeyA') || k.has('ArrowLeft') ? 1 : 0);
  if (k.has('KeyQ')) camYaw += 2 * dt;
  if (k.has('KeyR')) camYaw -= 2 * dt;
  const len = Math.hypot(fwd, side);
  if (len > 1) { fwd /= len; side /= len; }
  me.moving = len > 0.15;
  const mount = me.riding ? net.dinos.find(d => d.i === me.riding) : null, flying = !!(mount && mount.t);
  const G = net.giant;
  if (me.seat === 2) { // 팔 담당은 로봇에 실려 가고, ⬆️ 자리의 👊 버튼으로 주먹을 날린다
    me.x = G.x; me.z = G.z; me.y = groundY(me.x, me.z); me.ry = G.r; me.moving = false; me.vy = 0; me.grounded = true;
    if (input.jump) sendMsg({ t: 'act', a: 'punch' });
    input.jump = false;
    return;
  }
  const air = (flying && !me.grounded) || onCloud(me.x, me.z, me.y);
  const swimming = W.height(me.x, me.z) < -0.4 && me.y < 0.3;
  const speed = me.seat === 1 ? 9 : swimming ? 3.5 : flying ? (me.grounded ? 9 : 15) : me.riding ? 12 : 7;
  let nx = me.x + me.kx * dt, nz = me.z + me.kz * dt;
  me.kx *= Math.exp(-5 * dt); me.kz *= Math.exp(-5 * dt);
  if (me.moving) {
    camYaw -= side * 1.1 * dt;
    const fx = -Math.sin(camYaw), fz = -Math.cos(camYaw), rx = Math.cos(camYaw), rz = -Math.sin(camYaw);
    const mx = fx * fwd + rx * side, mz = fz * fwd + rz * side;
    nx += mx * speed * dt; nz += mz * speed * dt;
    me.ry = Math.atan2(mx, mz);
  }
  const n = W.resolveMove(me.x, me.z, nx, nz, world, air);
  me.x = n.x; me.z = n.z;
  const gy = surfaceY(me.x, me.z, me.y);
  if (input.jump) {
    if (me.seat === 1) { if (!G.m) sendMsg({ t: 'act', a: 'punch' }); else if (me.grounded) { me.vy = 5; me.grounded = false; beep(120, 0.2, 'square'); } }
    else if (flying) { if (now - lastFlap > 200) { lastFlap = now; me.vy = 9; me.grounded = false; beep(440, 0.06); } } // 날갯짓
    else if (me.grounded) { me.vy = me.riding ? 9 : 8; me.grounded = false; beep(520, 0.08); sendMsg({ t: 'jump' }); }
  }
  input.jump = false;
  if (flying && !me.grounded) me.vy = Math.max(me.vy - 15 * dt, -3.5); // 익룡은 천천히 미끄러지듯 내려온다
  else me.vy -= 22 * dt;
  me.y += me.vy * dt;
  if (me.y > 75) { me.y = 75; me.vy = Math.min(me.vy, 0); }
  if (me.y <= gy) { me.y = gy; me.vy = 0; me.grounded = true; }
  // 깊은 바다에 내려앉으면 캠프로 돌아온다
  if (me.y <= -0.6 && W.height(me.x, me.z) < -2.5) {
    me.x = W.CAMP.x; me.z = W.CAMP.z; me.y = groundY(me.x, me.z) + 6; me.vy = 0; me.kx = me.kz = 0;
    toast('🌊 첨벙! 캠프로 돌아왔어');
  }
  // 방방: 올라서면 높이 튀어 오른다
  if (me.grounded && !me.riding && !me.seat && builds.some(q => q.k === 'tramp' && dist(me, q) < 1.5)) { me.vy = 17; me.grounded = false; beep(330, 0.15); beep(660, 0.2); }
  if (world.so && !world.c4 && dist(me, W.CLOUD) < 2.6 && me.y > W.CLOUD.y - 2 && now - lastGrab > 500) { lastGrab = now; sendMsg({ t: 'pick', k: 'skycore', id: 0 }); }

  // 줍기는 가까이 가면 자동
  for (const p of W.PARTS) if (!me.parts.includes(p.id) && dist(me, p) < 2.4) { me.parts.push(p.id); sendMsg({ t: 'pick', k: 'part', id: p.id }); }
  for (const b of W.BERRIES) if (!me.berries.includes(b.id) && dist(me, b) < 2.6) { me.berries.push(b.id); sendMsg({ t: 'pick', k: 'berry', id: b.id }); }
  if (world.gate && !world.core && dist(me, W.CORE) < 3) sendMsg({ t: 'pick', k: 'core', id: 0 });
  for (const st of stars) if (!me.stars.includes(st.id) && dist(me, st) < 2.6) { me.stars.push(st.id); sendMsg({ t: 'pick', k: 'star', id: st.id }); }
  if (!world.c3 && !net.rex.c && ['sleep', 'stir', 'peek'].includes(net.rex.s) && dist(me, W.NEST_CORE) < 2.8 && now - lastGrab > 500) { lastGrab = now; sendMsg({ t: 'pick', k: 'rexcore', id: 0 }); }
  // 공룡을 타고 바위에 부딪히면 자동으로 쿵
  if (me.riding && world.rock > 0 && me.moving && dist(me, W.ROCK) < 6.6 && now - lastSmash > 900) {
    lastSmash = now; sendMsg({ t: 'act', a: 'smash' });
    const d = dist(me, W.ROCK) || 1;
    me.kx = ((me.x - W.ROCK.x) / d) * 22; me.kz = ((me.z - W.ROCK.z) / d) * 22;
  }
}

function updateViews(dt, t) {
  const a = 1 - Math.exp(-12 * dt);
  const riderOf = new Map();
  // 거대 로봇: 코어 4개가 모이면 일어서서 조종사를 따라 걷는다
  const G = net.giant, gu0 = giant.userData;
  giantStand += ((G.a ? 1 : 0) - giantStand) * (1 - Math.exp(-1.5 * dt));
  let giantMoving = false;
  if (G.a) {
    const piloting = me.seat === 1, tx = piloting ? me.x : G.x, tz = piloting ? me.z : G.z, tr = piloting ? me.ry : G.r;
    giantMoving = G.p ? (piloting ? me.moving : Math.hypot(tx - giant.position.x, tz - giant.position.z) > 0.2) : false;
    const target = new THREE.Vector3(tx, W.height(tx, tz), tz);
    if (piloting) giant.position.copy(target); else giant.position.lerp(target, 1 - Math.exp(-8 * dt));
    giant.rotation.y += W.angDiff(tr, giant.rotation.y) * a;
  } else { giant.position.copy(giantSeat.pos); giant.rotation.y = giantSeat.ry; }
  const lift = giantStand * 3.4, step = giantMoving ? Math.sin(t * 5) * 0.55 : 0;
  gu0.top.position.y = lift + (giantMoving ? Math.abs(Math.sin(t * 5)) * 0.25 : 0);
  gu0.legL.position.y = gu0.legR.position.y = 1.7 + lift;
  gu0.legL.rotation.x = -Math.PI / 2 * (1 - giantStand) + step; gu0.legR.rotation.x = -Math.PI / 2 * (1 - giantStand) - step;
  for (const p of net.players) {
    const v = playerView(p), mine = p.i === me.sid;
    if (mine) { v.moving = me.moving; v.r = me.ry; v.pos.set(me.x, me.y, me.z); }
    else {
      v.moving = Math.hypot(p.x - v.pos.x, p.z - v.pos.z) > 0.15;
      v.pos.lerp(new THREE.Vector3(p.x, p.y, p.z), a); v.r = p.r;
    }
    v.g.position.copy(v.pos);
    const riding = mine ? me.riding : p.d, seat = mine ? me.seat : p.g;
    if (riding) { riderOf.set(riding, v); const md = net.dinos.find(d => d.i === riding); v.off = md && md.t ? 1.7 : 2.5; }
    v.g.rotation.y += W.angDiff(v.r, v.g.rotation.y) * a;
    M.animateWalk(v.g, t, v.moving && !riding);
    v.g.userData.label.visible = !mine;
    v.bar.visible = net.def.on || (p.q ?? 100) < 100; v.bar.userData.set((p.q ?? 100) / 100);
    if (mine) me.hp = p.q ?? 100;
    // 도우미 로봇이 뒤를 졸졸 따라온다
    { // 펫은 주인 뒤를 졸졸 따라온다 (하늘이나 거대 로봇 위에서는 잠깐 숨는다)
      const pp = v.pet.position, gp2 = v.g.position, d = Math.hypot(gp2.x - pp.x, gp2.z - pp.z);
      v.pet.visible = v.g.visible && Math.abs(gp2.y - W.height(gp2.x, gp2.z)) < 6;
      if (d > 30) pp.set(gp2.x - 1.5, 0, gp2.z - 1.5);
      const run = d > 2.4;
      if (run) { const sp = Math.min(d - 2.2, (d > 7 ? 16 : 8) * dt); pp.x += (gp2.x - pp.x) / d * sp; pp.z += (gp2.z - pp.z) / d * sp; v.pet.rotation.y = Math.atan2(gp2.x - pp.x, gp2.z - pp.z); }
      pp.y = Math.max(W.height(pp.x, pp.z), 0);
      if (v.pet.userData.anim) M.pose(v.pet, performance.now() < (v.petBite || 0) ? 'attack' : run ? 'run' : 'idle');
    }
    v.robot.visible = !!p.b;
    if (p.b) {
      const gp = v.g.position, tx = gp.x - Math.sin(v.g.rotation.y) * 1.6 + Math.cos(v.g.rotation.y) * 1.2, tz = gp.z - Math.cos(v.g.rotation.y) * 1.6 - Math.sin(v.g.rotation.y) * 1.2;
      v.robot.position.lerp(new THREE.Vector3(tx, gp.y + 1.2 + Math.sin(t * 3 + p.i) * 0.2 + (riding ? 2 : 0), tz), 1 - Math.exp(-5 * dt));
      v.robot.rotation.y = v.g.rotation.y;
    }
    if (riding) v.g.position.y += v.off;
    if (seat && G.a) { // 거대 로봇 위: 조종사는 머리 위, 팔 담당은 어깨 위
      const r = giant.rotation.y, lx = seat === 1 ? 0 : 2.5, ly = (seat === 1 ? 10.6 : 7.3) * 0.75 + giantStand * 3.4 * 0.75;
      v.g.position.set(giant.position.x + lx * Math.cos(r), giant.position.y + ly, giant.position.z - lx * Math.sin(r));
      v.g.rotation.y = r;
    }
  }
  for (const d of net.dinos) {
    const v = dinoView(d), rider = riderOf.get(d.i);
    const g = v.g;
    if (rider) {
      g.position.set(rider.g.position.x, rider.g.position.y - rider.off, rider.g.position.z);
      g.rotation.y = rider.g.rotation.y; v.moving = rider.moving;
    } else {
      v.moving = Math.hypot(d.x - g.position.x, d.z - g.position.z) > 0.1;
      const gy = d.t && Math.hypot(d.x - W.CLOUD.x, d.z - W.CLOUD.z) < W.CLOUD.r ? W.CLOUD.y : W.height(d.x, d.z); // 익룡은 구름 위에도 앉는다
      g.position.lerp(new THREE.Vector3(d.x, gy, d.z), 1 - Math.exp(-6 * dt));
      g.rotation.y += W.angDiff(d.r, g.rotation.y) * a;
    }
    M.animateDino(g, t, v.moving);
    const u = g.userData;
    u.saddle.visible = d.o >= 0;
    if (d.o >= 0) u.saddle.material.color.setHex(W.COLORS[d.o]);
    u.icon.visible = !HOST && d.o < 0 && !(d.t ? me.ptero : me.dino);
    if (d.t) { // 날개: 날 때는 크게, 걸을 때는 작게 퍼덕이고 쉴 때는 접는다
      const inAir = rider && rider.pos.y > groundY(rider.pos.x, rider.pos.z) + 0.6 && !onCloud(rider.pos.x, rider.pos.z, rider.pos.y);
      const flap = inAir ? Math.sin(t * 11) * 0.65 : v.moving ? Math.sin(t * 8) * 0.25 - 0.3 : -0.95;
      u.wingL.rotation.z = -flap; u.wingR.rotation.z = flap;
    }
  }

  // 지은 것들, 선물, 큰 바위, 구름 섬
  for (const [id, m] of buildViews) if (m.userData.flame) m.userData.flame.scale.setScalar(0.85 + Math.abs(Math.sin(t * 9 + id)) * 0.4);
  for (const g of net.gifts || []) if (!giftViews.has(g.i)) giftViews.set(g.i, place(M.makeGift(g.k), g));
  for (const [id, m] of giftViews) {
    if (!(net.gifts || []).some(g => g.i === id)) { scene.remove(m); giftViews.delete(id); continue; }
    m.userData.spin.rotation.y = t * 2; m.userData.spin.position.y = (m.userData.spin.geometry ? 1.3 : 0) + Math.abs(Math.sin(t * 3 + id)) * 0.5;
  }
  for (const [id, m] of boulderViews) m.visible = !world.bo || world.bo.includes(id);
  const cu = cloud.userData, sp = world.sp || [false, false];
  cu.plateMeshes.forEach((m, i) => { m.material.emissive.setHex(sp[i] ? 0x7e57c2 : 0); m.position.y = sp[i] ? 0.05 : 0.15; });
  cu.cage.visible = !world.so; cu.cage.rotation.y = t * 0.4;
  cu.gem.visible = cu.beam.visible = !world.c4; cu.gem.rotation.y = t * 2;
  pteroIcon.visible = !HOST && !me.ptero && world.c2 && world.c3;

  // 디펜스: 경보 종, 적 로봇, 쓰러진 시설, 포탑 머리, 총알 자국
  const D = net.def;
  bell.userData.icon.visible = !HOST && !D.on; bell.userData.bell.rotation.z = D.on ? Math.sin(t * 14) * 0.5 : 0;
  for (const e of net.en || []) {
    let g = enemyViews.get(e.i);
    if (!g) {
      g = M.makeEnemy(e.k); g.position.set(e.x, W.height(e.x, e.z), e.z); scene.add(g); enemyViews.set(e.i, g);
      const big = W.isBoss(e.k), eh = big ? W.ENEMIES[e.k].h : W.ENEMY_H[e.k];
      const bar = M.hpBar(big ? 4 : 1.4); bar.position.y = eh + (big ? 2.4 : 0.7); g.add(bar); g.userData.bar = bar;
      if (big) { const nm = M.labelSprite(W.ENEMIES[e.k].name, '#ff8a80'); nm.position.y = eh + 3.3; nm.scale.multiplyScalar(1.6); g.add(nm); }
    }
    g.userData.bar.userData.set(e.h / (e.m || 1));
    if (g.userData.model) { g.userData.model.rotation.x += ((e.f ? -1.4 : 0) - g.userData.model.rotation.x) * a; g.userData.model.position.y = e.f ? 1 : 0; }
    if (g.userData.anim && W.isBoss(e.k)) M.pose(g, e.k === 8 ? (e.g ? 'run' : 'walk') : e.g ? 'running' : 'walking');
    g.position.lerp(new THREE.Vector3(e.x, W.height(e.x, e.z) + Math.abs(Math.sin(t * 9 + e.i)) * 0.15, e.z), 1 - Math.exp(-8 * dt));
    g.rotation.y += W.angDiff(e.r, g.rotation.y) * a;
  }
  for (const [id, g] of enemyViews) if (!(net.en || []).some(e => e.i === id)) { scene.remove(g); enemyViews.delete(id); }
  for (const b of builds) {
    const m = buildViews.get(b.i); if (!m) continue;
    m.rotation.x += ((D.dn.includes(b.i) ? 1.35 : 0) - m.rotation.x) * a;
    if (m.userData.head) {
      const e = (net.en || []).filter(q => dist(q, b) < 15).sort((p, q) => dist(b, p) - dist(b, q))[0];
      if (e) m.userData.head.rotation.y = Math.atan2(e.x - b.x, e.z - b.z) - b.r;
    }
  }
  for (let i = tracers.length - 1; i >= 0; i--) if (performance.now() > tracers[i].userData.until) { scene.remove(tracers[i]); tracers[i].geometry.dispose(); tracers.splice(i, 1); }

  // 고장 난 로봇
  for (const r of net.rogues || []) {
    let g = rogueViews.get(r.i);
    if (!g) { g = M.makeRogue(); g.position.set(r.x, W.height(r.x, r.z), r.z); scene.add(g); rogueViews.set(r.i, g); }
    g.position.lerp(new THREE.Vector3(r.x, W.height(r.x, r.z) + (r.s === 2 ? -0.3 : Math.abs(Math.sin(t * 6 + r.i)) * 0.15), r.z), 1 - Math.exp(-8 * dt));
    g.rotation.y += W.angDiff(r.r, g.rotation.y) * a;
    g.rotation.z = r.s === 1 ? Math.sin(t * 14) * 0.12 : 0;
    const u = g.userData, blink = Math.sin(t * 8) > 0;
    M.pose(g, r.s === 3 ? (Math.hypot(r.x - g.position.x, r.z - g.position.z) > 0.3 ? 'walking' : 'idle') : r.s === 2 ? 'wave' : r.s === 1 ? 'no' : 'walking');
    u.eye.color.setHex(r.s >= 2 ? 0x2ed573 : 0xff2d2d); u.eye.emissive.setHex(r.s >= 2 ? 0x118833 : 0xaa0000);
    u.button.emissive.setHex(r.s === 2 ? 0x000000 : blink ? 0xff2222 : 0x551111);
    u.button.color.setHex(r.s === 2 ? 0x555555 : 0xff3b3b);
    u.dizzy.visible = r.s === 1; u.ok.visible = r.s === 2;
  }
  // 티라노
  {
    const r = net.rex, g = rexView, u = g.userData, asleep = ['sleep', 'stir', 'peek'].includes(r.s), running = r.s === 'chase' || r.s === 'return';
    g.position.lerp(new THREE.Vector3(r.x, W.height(r.x, r.z), r.z), 1 - Math.exp(-10 * dt));
    g.rotation.y += W.angDiff(r.r, g.rotation.y) * a;
    M.pose(g, r.s === 'roar' ? 'attack' : running ? 'run' : 'idle', asleep ? 0.3 : 1);
    const lie = asleep ? 1 : 0; // 잘 때는 옆으로 누워 있다
    u.body.rotation.z += (lie * 1.35 - u.body.rotation.z) * (1 - Math.exp(-6 * dt));
    u.body.position.y = u.body.rotation.z * 1.1;
    const sw = running ? Math.sin(t * 11) * 0.7 : 0;
    u.legL.rotation.x = sw; u.legR.rotation.x = -sw;
    u.jaw.rotation.x = r.s === 'roar' ? 0.5 : running ? 0.2 + Math.sin(t * 9) * 0.15 : asleep ? Math.sin(t * 1.5) * 0.05 + 0.05 : 0;
    u.icons.sleep.visible = r.s === 'sleep'; u.icons.stir.visible = r.s === 'stir'; u.icons.peek.visible = r.s === 'peek';
    u.icons.angry.visible = !r.f && (r.s === 'roar' || r.s === 'chase');
    if (r.f) { u.icons.stir.visible = u.icons.peek.visible = false; }
    nestCore.visible = !world.c3 && !r.c;
    nestCore.userData.gem.rotation.y = t * 2;
    const carrier = r.c && playerViews.get(r.c);
    carryCore.visible = !!carrier;
    if (carrier) { carryCore.position.set(carrier.g.position.x, carrier.g.position.y + 3.4, carrier.g.position.z); carryCore.rotation.y = t * 4; }
  }
  for (const [id, m] of starMeshes) { m.visible = !HOST && !me.stars.includes(id); m.userData.gem.rotation.y = t * 3; m.userData.gem.position.y = 1.2 + Math.sin(t * 2.5 + id) * 0.2; }

  // 각자 보이는 부품과 열매
  for (const [id, m] of partMeshes) { m.visible = HOST || !me.parts.includes(id); m.userData.spin.rotation.y = t * 2; m.userData.spin.position.y = Math.sin(t * 2 + id) * 0.2; }
  for (const [id, m] of bushMeshes) m.userData.berries.visible = HOST || !me.berries.includes(id);

  // 유적 장치
  rock.visible = world.rock > 0;
  rock.scale.setScalar(0.55 + 0.45 * (world.rock / W.ROCK_HP));
  gateOpenAmt += ((world.gate ? 1 : 0) - gateOpenAmt) * (1 - Math.exp(-1.5 * dt));
  slabL.position.x = -2.35 - gateOpenAmt * 4.4; slabR.position.x = 2.35 + gateOpenAmt * 4.4;
  lock.visible = !world.gate;
  plate.userData.top.position.y = world.plate ? 0.05 : 0.2;
  plate.userData.top.material.emissive.setHex(world.plate ? 0x886600 : 0);
  plate.userData.icon.visible = !world.gate;
  panel.userData.screen.color.setHex(world.gate || world.plate ? 0x2ed573 : 0xff5252);
  panel.userData.screen.emissive.setHex(world.gate || world.plate ? 0x116622 : 0x880000);
  panel.userData.icon.visible = !world.gate;
  core.visible = !world.core;
  core.userData.gem.rotation.y = t * 1.5;
  giant.userData.eyeMat.emissive.setHex(world.core ? 0x18dcff : 0);
  giant.userData.eyeMat.color.setHex(world.core ? 0x7efff5 : 0x222831);
  // 코어 세 개: 만세. 네 개: 일어서서 출동. 주먹은 오른팔을 앞으로 뻗는다
  if ((world.pk || []).includes('gundam')) M.upgradeGiant(giant);
  const threeCores = world.core && world.c2 && world.c3, gu = giant.userData, pt = t - punchT;
  if (G.a) M.pose(giant, pt >= 0 && pt < 0.7 ? 'punch' : giantMoving ? 'walking' : 'idle', pt < 0.7 ? 1.6 : 1);
  else if (threeCores) M.pose(giant, 'dance'); else M.pose(giant, 'sitting', 1, true);
  giantAwake += ((threeCores && !G.a ? 1 : 0) - giantAwake) * (1 - Math.exp(-1.2 * dt));
  const idle = -2.7 * giantAwake - (threeCores && !G.a ? Math.sin(t * 3) * 0.15 : 0) + (giantMoving ? Math.sin(t * 5) * 0.3 : 0);
  gu.armL.rotation.x = idle;
  gu.armR.rotation.x = pt >= 0 && pt < 0.6 ? -1.7 * Math.sin((pt / 0.6) * Math.PI) : idle - (giantMoving ? Math.sin(t * 5) * 0.6 : 0);
  gu.head.rotation.y = threeCores && !G.p ? Math.sin(t * 0.8) * 0.6 : 0;
  gu.chest.emissive.setHex(world.c4 ? 0xce93d8 : threeCores ? 0xff9f1a : world.c2 || world.c3 ? 0x553300 : 0);
  bench.children[bench.children.length - 1].visible = !HOST && !me.robot;
}

let hudTimer = 0, lastGrab = 0;
function updateHud(dt, t) {
  const g = guide();
  // 화살표
  if (g.at && dist(me, g.at) > 5) {
    const dir = Math.atan2(g.at.x - me.x, g.at.z - me.z);
    arrow.visible = true;
    arrow.position.set(me.x + Math.sin(dir) * (3 + Math.sin(t * 5) * 0.4), me.y + 1.3 + (me.riding ? 2.5 : 0), me.z + Math.cos(dir) * (3 + Math.sin(t * 5) * 0.4));
    arrow.rotation.set(Math.PI / 2, dir, 0);
  } else arrow.visible = false;
  hudTimer -= dt; if (hudTimer > 0) return; hudTimer = 0.2;
  $('#hint .ico').textContent = g.ico; $('#hint .txt').textContent = g.txt;
  const cd = $('#chipDino'), cr = $('#chipRobot');
  cd.textContent = me.dino ? '🦕 ✅' : `🍓 ${Math.min(me.berryCount, W.BERRIES_NEEDED)}/${W.BERRIES_NEEDED} → 🦕`;
  cr.textContent = me.robot ? '🤖 ✅' : `⚙️ ${Math.min(me.parts.length, W.PARTS_NEEDED)}/${W.PARTS_NEEDED} → 🤖`;
  cd.classList.toggle('done', !!me.dino); cr.classList.toggle('done', me.robot);
  cd.classList.toggle('sel', track === 'dino' && !me.dino); cr.classList.toggle('sel', track === 'robot' && !me.robot);
  $('#chipCore').textContent = `💎 ${[world.core, world.c2, world.c3, world.c4].filter(Boolean).length}/4`;
  $('#chipStar').textContent = `⭐ ${me.wallet}`;
  const dl = world.dl ?? -1;
  $('#chipTime').textContent = net.def.on ? `🌙 ${net.def.lv}단계 전투` : dl > 0 ? `☀️ ${Math.floor(dl / 60)}:${String(dl % 60).padStart(2, '0')}` : world.night ? '🌙 밤' : '☀️ 낮';
  $('#chipTime').classList.toggle('sel', dl > 0 && dl <= 30);
  $('#meHp').style.width = `${me.hp}%`; $('#meHp').style.background = me.hp > 50 ? '#4caf50' : me.hp > 25 ? '#ffb300' : '#f44336';
  $('#meHpTxt').textContent = `❤️ ${Math.round(W.maxHp(me.up) * me.hp / 100)}  ⚔️${me.up.atk} ⚡${me.up.rate}`;
  $('#over').classList.toggle('hidden', performance.now() > overUntil);
  $('#bossBanner').classList.toggle('hidden', performance.now() > bossUntil);
  $('#hurt').style.opacity = performance.now() < hurtFlash ? 0.35 : 0;
  const upOpen = me.upPts > 0 && Object.keys(W.UPGRADES).some(k => me.up[k] < W.UP_MAX); $('#upPanel').classList.toggle('hidden', !upOpen);
  if (upOpen) {
    $('#upTitle').textContent = `✨ 강화를 골라! (남은 선택 ${me.upPts})`;
    document.querySelectorAll('#upPanel [data-up]').forEach(el => { const k = el.dataset.up, lv = me.up[k]; el.querySelector('small').textContent = lv >= W.UP_MAX ? '최고 단계' : `${lv} → ${lv + 1}단계`; el.classList.toggle('dim', lv >= W.UP_MAX); });
  }
  $('#jumpBtn').textContent = me.seat === 2 || (me.seat === 1 && !net.giant.m) ? '👊' : '⬆️';
  if (shopOpen) refreshShop();
  $('#missions').innerHTML = missionsHtml();
  const D = net.def; $('#defBar').classList.toggle('hidden', !D.on);
  if (D.on) { $('#defHp').style.width = `${D.hp}%`; $('#defTxt').textContent = D.nx ? `🚀 ${D.hp}  ·  다음 물결까지 ${D.nx}초` : `🚀 ${D.hp}  ·  물결 ${D.w}/${W.DEF_WAVES}  ·  👾 ${D.left}`; }
  const ride = rideAction(), rb = $('#rideBtn'); rb.classList.toggle('hidden', !ride); if (ride) rb.textContent = ride.icon;
  const act = currentAction(), btn = $('#actBtn');
  btn.textContent = act.icon; btn.style.opacity = act.dim ? 0.55 : 1;
}

function missionsHtml(withText) {
  const rows = daily.missions.map(q => {
    const d = W.MISSIONS[q.id], ok = q.n >= d.goal;
    return `<div class="${ok ? 'ok' : ''}">${d.icon} ${withText ? `${d.text} ` : ''}${q.n}/${d.goal}${ok ? ' ✅' : ''}</div>`;
  }).join('');
  return `<b>오늘의 미션${daily.trophies ? ` 🏆${daily.trophies}` : ''}</b>${rows}`;
}

function updateHostPanel(dt) {
  hudTimer -= dt; if (hudTimer > 0) return; hudTimer = 0.5;
  $('#hostPlayers').innerHTML = '';
  for (const p of net.players) {
    const li = document.createElement('li');
    li.textContent = `${p.n}  ⚙️${p.p} ${p.k ? '🦕' : ''}${p.b ? '🤖' : ''}`;
    li.style.color = `#${W.COLORS[p.c].toString(16).padStart(6, '0')}`;
    $('#hostPlayers').append(li);
  }
  if (!net.players.length) $('#hostPlayers').innerHTML = '<li>QR을 찍고 들어와요!</li>';
  $('#hostProg').textContent = `${world.core ? '💎' : '❔'} ${world.c2 ? '🔷' : '❔'} ${world.c3 ? '🔶' : '❔'} ${world.c4 ? '🔮' : '❔'} ${world.night ? '🌙' : '☀️'}`;
  if (net.def.on) $('#hostProg').textContent += `\n🚀 ${net.def.hp} · 물결 ${net.def.w}/${W.DEF_WAVES} · 👾 ${net.def.left}`;
  $('#over').classList.toggle('hidden', performance.now() > overUntil);
  $('#hostProg').textContent += `\n👾 ${net.def.lv}단계 · 🏆 최고 ${net.def.best || 0}번`;
  $('#toolEasy').classList.toggle('on', !!net.def.ez); $('#toolAuto').classList.toggle('on', !!world.aa);
  if (!net.def.on && (world.dl ?? -1) >= 0) $('#hostProg').textContent += `\n☀️ 밤까지 ${Math.floor(world.dl / 60)}:${String(world.dl % 60).padStart(2, '0')}`;
  $('#hostMissions').innerHTML = missionsHtml(true);
}

function updateCamera(dt, t) {
  if (HOST) {
    // 큰 화면: 아이들이 있는 곳을 천천히 돌며 내려다본다
    const c = new THREE.Vector3(0, 4, 30);
    if (net.players.length) { c.set(0, 0, 0); for (const p of net.players) c.add(new THREE.Vector3(p.x, p.y, p.z)); c.divideScalar(net.players.length); }
    let spread = 0; for (const p of net.players) spread = Math.max(spread, Math.hypot(p.x - c.x, p.z - c.z));
    if (hostMap) { // 지도 보기: 섬 전체를 위에서
      scene.fog.far = 900; camera.position.set(0, 300, 40); camera.lookAt(0, 0, 0); return;
    }
    scene.fog.far = 300;
    const r = net.players.length ? 28 + spread * 1.3 : 150, a = t * 0.06;
    hostTarget.lerp(c, 1 - Math.exp(-2 * dt)); hostR += (r - hostR) * (1 - Math.exp(-2 * dt));
    camera.position.set(hostTarget.x + Math.sin(a) * hostR, hostTarget.y + hostR * 0.7, hostTarget.z + Math.cos(a) * hostR);
    camera.lookAt(hostTarget);
    return;
  }
  const back = me.seat ? 26 : me.riding ? 12 : 8.5, up = me.seat ? 15 : me.riding ? 7 : 5;
  let cx = me.x + Math.sin(camYaw) * back, cz = me.z + Math.cos(camYaw) * back;
  const cy = Math.max(me.y + up, W.height(cx, cz) + 1.5);
  camera.position.lerp(new THREE.Vector3(cx, cy, cz), 1 - Math.exp(-8 * dt));
  camera.lookAt(me.x, me.y + (me.seat ? 9 : me.riding ? 4 : 2), me.z);
}
const hostTarget = new THREE.Vector3(0, 4, 30); let hostR = 150;

let lastT = performance.now(), sendTimer = 0, fwTimer = 0;
function frame(now) {
  requestAnimationFrame(frame);
  const dt = Math.min(0.05, (now - lastT) / 1000), t = now / 1000; lastT = now;
  if (!HOST && me.sid) {
    updateMe(dt, now);
    sendTimer -= dt;
    if (sendTimer <= 0) { sendTimer = 0.08; sendMsg({ t: 'pos', x: +me.x.toFixed(2), y: +me.y.toFixed(2), z: +me.z.toFixed(2), r: +me.ry.toFixed(2) }); }
  }
  updateViews(dt, t);
  M.tick(dt);
  if (HOST) updateHostPanel(dt); else if (me.sid) updateHud(dt, t);
  // 성공 축하 불꽃놀이
  const winning = now < winUntil;
  if (!HOST) {
    $('#win').classList.toggle('hidden', !winning || now < noBanner);
    $('#win .b').innerHTML = now < win4Until ? '거대 로봇 출동!<br>4단계 성공!' : now < win2Until ? '거대 로봇이 깨어났다!<br>2단계 성공!' : '거대 로봇의 심장을 찾았다!<br>1단계 성공!';
  }
  if (winning && (fwTimer -= dt) <= 0) {
    fwTimer = 0.35;
    const p = W.polar(Math.random() * 14, Math.random() * 6.28);
    burst(p.x, 18 + Math.random() * 10, p.z, W.COLORS[(Math.random() * 6) | 0], 30, 12);
    beep(300 + Math.random() * 600, 0.1);
  }
  updateParticles(dt);
  updateCamera(dt, t);
  updateEnv(dt, t);
  if (performance.now() < shakeUntil) { camera.position.x += (Math.random() - 0.5) * 0.5; camera.position.y += (Math.random() - 0.5) * 0.5; }
  renderer.render(scene, camera);
}

// ---------- 시작 ----------
function startGame() {
  $('#join').classList.add('hidden'); $('#hud').classList.remove('hidden');
  try { audio = new (window.AudioContext || window.webkitAudioContext)(); } catch { /* 소리 없이 진행 */ }
  setupControls(); connect();
  if (coarse) enterFullscreen(); // 휴대폰은 시작하면서 바로 전체 화면
}

if (HOST) {
  $('#hostPanel').classList.remove('hidden');
  fetch('/join-url').then(r => r.text()).then(u => { $('#hostUrl').textContent = u; });
  // 섬지기 도구: 선물을 고른 뒤 섬을 누르면 그 자리에 떨어진다
  const ray = new THREE.Raycaster();
  const setTool = tool => { hostTool = hostTool === tool ? '' : tool; $('#toolGift').classList.toggle('on', hostTool === 'gift'); renderer.domElement.style.cursor = hostTool ? 'crosshair' : ''; };
  $('#toolGift').onclick = () => setTool('gift');
  $('#toolMap').onclick = () => { hostMap = !hostMap; $('#toolMap').classList.toggle('on', hostMap); };
  $('#toolMeteor').onclick = () => sendMsg({ t: 'host', a: 'meteor' });
  $('#toolZap').onclick = () => sendMsg({ t: 'host', a: 'zap' });
  $('#toolEasy').onclick = () => sendMsg({ t: 'host', a: 'easy' });
  $('#toolAuto').onclick = () => sendMsg({ t: 'host', a: 'autoAtk' });
  document.querySelectorAll('[data-wx]').forEach(b => { b.onclick = () => sendMsg({ t: 'host', a: 'weather', v: b.dataset.wx }); });
  document.querySelectorAll('[data-time]').forEach(b => { b.onclick = () => sendMsg({ t: 'host', a: 'time', v: b.dataset.time }); });
  renderer.domElement.addEventListener('pointerdown', e => {
    if (hostTool !== 'gift') return;
    ray.setFromCamera(new THREE.Vector2((e.clientX / innerWidth) * 2 - 1, -(e.clientY / innerHeight) * 2 + 1), camera);
    const hit = ray.intersectObject(terrainMesh)[0];
    if (hit) sendMsg({ t: 'host', a: 'gift', x: +hit.point.x.toFixed(1), z: +hit.point.z.toFixed(1) });
  });
  $('#resetBtn').onclick = () => { if (confirm('모두의 진행 상황을 지우고 처음부터 다시 할까요?')) sendMsg({ t: 'reset' }); };
  connect();
} else {
  let saved = {};
  try { saved = JSON.parse(localStorage.getItem('dri-profile')) || {}; } catch { /* 없음 */ }
  profile = { pid: saved.pid || `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`, name: saved.name || '', color: saved.color ?? (Math.random() * W.COLORS.length) | 0, ch: saved.ch || 0 };
  $('#join').classList.remove('hidden');
  $('#name').value = profile.name;
  W.COLORS.forEach((c, i) => {
    const b = document.createElement('button');
    b.style.background = `#${c.toString(16).padStart(6, '0')}`;
    b.classList.toggle('on', i === profile.color);
    b.onclick = () => { profile.color = i; document.querySelectorAll('#colors button').forEach((x, j) => x.classList.toggle('on', j === i)); };
    $('#colors').append(b);
  });
  M.CHARS.forEach((c, i) => {
    const b = document.createElement('button');
    b.innerHTML = `${c.icon}<small>${c.name}</small>`;
    b.classList.toggle('on', i === profile.ch);
    b.onclick = () => { profile.ch = i; document.querySelectorAll('#chars button').forEach((x, j) => x.classList.toggle('on', j === i)); };
    $('#chars').append(b);
  });
  $('#go').onclick = () => {
    profile.name = $('#name').value.trim() || '탐험가';
    try { localStorage.setItem('dri-profile', JSON.stringify(profile)); } catch { /* 저장 불가 */ }
    startGame();
  };
}
if (new URLSearchParams(location.search).has('debug')) window.__game = { me, get world() { return world; }, get net() { return net; }, W, yaw: v => { camYaw = v; } };
requestAnimationFrame(frame);
