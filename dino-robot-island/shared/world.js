// 서버와 클라이언트가 함께 쓰는 섬 정의 (지형, 배치, 이동 규칙)

export const ISLAND_R = 110;
export const COLORS = [0xe74c3c, 0x3498db, 0x2ecc71, 0xf39c12, 0x9b59b6, 0x1abc9c];
export const PARTS_NEEDED = 5;
export const BERRIES_NEEDED = 3;

export const CAMP = { x: 0, z: 88 };
export const BENCH = { x: 7, z: 83 };
export const DINO_HOME = { x: 40, z: 25 };
// 2단계: 티라노 둥지와 고장 난 로봇 숲
export const NEST = { x: 55, z: -50 };
export const NEST_CORE = { x: 50, z: -46.5 };
export const NEST_SAFE = 45;   // 여기까지 도망치면 성공
export const REX_SENSE = 20;   // 눈 뜬 티라노가 움직임을 알아채는 거리
export const ROGUE_HOME = { x: -58, z: 24 };
export const ROGUE_COUNT = 3;
// 4단계: 하늘 언덕(익룡), 구름 섬, 거대 로봇
export const CLIFF = { x: -5, z: -84 };
export const CLIFF_H = 20;
export const PTERO_COUNT = 3;
export const PTERO_COST = 5;
export const CLOUD = { x: -92, z: -62, y: 34, r: 13 };
export const CLOUD_PLATES = [{ x: CLOUD.x - 7.5, z: CLOUD.z }, { x: CLOUD.x + 7.5, z: CLOUD.z }];

// 고대 로봇 유적: 바깥 고리(바위로 막힘)와 안쪽 고리(문으로 막힘)
export const RUINS = {
  x: -25, z: -30,
  outer: 20, inner: 11,
  gap: Math.atan2(118, 25), // 캠프 쪽을 향한 입구 방향
  outerHalf: 0.3, innerHalf: 0.42,
};
export function polar(r, a) {
  return { x: RUINS.x + r * Math.cos(a), z: RUINS.z + r * Math.sin(a) };
}
export const ROCK = polar(RUINS.outer, RUINS.gap);
export const GATE = polar(RUINS.inner, RUINS.gap);
export const PLATE = polar(15.5, RUINS.gap - 0.9);
export const PANEL = polar(13, RUINS.gap + 0.6);
export const CORE = { x: RUINS.x, z: RUINS.z };
export const ROCK_HP = 3;

function smooth(t) { t = Math.max(0, Math.min(1, t)); return t * t * (3 - 2 * t); }
function flatten(h, x, z, c, rIn, rOut, target) {
  const d = Math.hypot(x - c.x, z - c.z);
  if (d >= rOut) return h;
  const w = 1 - smooth((d - rIn) / (rOut - rIn));
  return h + (target - h) * w;
}

export function height(x, z) {
  const d = Math.hypot(x, z), a = Math.atan2(z, x);
  const R = ISLAND_R + 8 * Math.sin(3 * a) + 5 * Math.sin(5 * a + 1);
  const t = 1 - d / R;
  let h;
  if (t < 0) h = Math.max(-6, t * 30);
  else {
    h = 0.3 + 7 * smooth(t * 2.5)
      + (2.2 * Math.sin(x * 0.05) * Math.cos(z * 0.06) + 1.3 * Math.sin(x * 0.11 + z * 0.08)) * smooth(t * 3);
  }
  h = flatten(h, x, z, RUINS, 24, 36, 6);
  h = flatten(h, x, z, CAMP, 8, 18, 1.4);
  h = flatten(h, x, z, NEST, 13, 26, 4.5);
  h = flatten(h, x, z, CLIFF, 7, 22, CLIFF_H);
  return h;
}

export function angDiff(a, b) {
  let d = a - b;
  while (d > Math.PI) d -= 2 * Math.PI;
  while (d < -Math.PI) d += 2 * Math.PI;
  return d;
}

// 유적 고리를 통과할 수 있는지 판정해서 이동 위치를 보정한다.
// w: { rock: 남은 바위 체력, gate: 문이 열렸는지 }
// air: 날고 있거나 구름 위에 있을 때 (바다 위로도 갈 수 있다)
export function resolveMove(px, pz, nx, nz, w, air) {
  const rings = [
    { r: RUINS.outer, half: RUINS.outerHalf, open: w.rock <= 0 },
    { r: RUINS.inner, half: RUINS.innerHalf, open: !!w.gate },
  ];
  const T = 1.3;
  for (const ring of rings) {
    const pr = Math.hypot(px - RUINS.x, pz - RUINS.z);
    const nr = Math.hypot(nx - RUINS.x, nz - RUINS.z);
    const a = Math.atan2(nz - RUINS.z, nx - RUINS.x);
    if (ring.open && Math.abs(angDiff(a, RUINS.gap)) < ring.half - 0.08) continue;
    let r2 = nr;
    if (pr >= ring.r && nr < ring.r + T) r2 = ring.r + T;
    else if (pr < ring.r && nr > ring.r - T) r2 = ring.r - T;
    if (r2 !== nr) { nx = RUINS.x + r2 * Math.cos(a); nz = RUINS.z + r2 * Math.sin(a); }
  }
  // 깊은 바다로는 못 나간다
  if (air) return Math.hypot(nx, nz) > 175 ? { x: px, z: pz } : { x: nx, z: nz };
  if (height(nx, nz) < -2.5) return { x: px, z: pz };
  return { x: nx, z: nz };
}

// 고정 시드 난수: 서버와 모든 클라이언트가 같은 배치를 만든다
function rng(seed) {
  return () => {
    seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const dist = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);

function scatter(rand, n, ok, minGap) {
  const out = [];
  let guard = 0;
  while (out.length < n && guard++ < 20000) {
    const p = { x: (rand() * 2 - 1) * ISLAND_R, z: (rand() * 2 - 1) * ISLAND_R };
    if (height(p.x, p.z) < 0.9) continue;
    if (dist(p, RUINS) < 40 || dist(p, NEST) < 30 || dist(p, CLIFF) < 25) continue;
    if (!ok(p)) continue;
    if (out.some(q => dist(p, q) < minGap)) continue;
    out.push({ id: out.length + 1, x: +p.x.toFixed(1), z: +p.z.toFixed(1) });
  }
  return out;
}

const r1 = rng(7);
// 로봇 부품 10개: 처음 3개는 캠프 근처, 나머지는 섬 곳곳
export const PARTS = [
  ...scatter(r1, 3, p => dist(p, CAMP) > 10 && dist(p, CAMP) < 30 && dist(p, BENCH) > 5, 8),
  ...scatter(r1, 7, p => dist(p, CAMP) > 35, 22),
].map((p, i) => ({ ...p, id: i + 1 }));

// 열매 덤불 8개: 공룡 풀밭 주변
export const BERRIES = scatter(rng(21), 8, p => dist(p, DINO_HOME) > 8 && dist(p, DINO_HOME) < 42, 9);

// 나무: 캠프·풀밭·유적을 피해서
export const TREES = scatter(rng(99), 150,
  p => dist(p, CAMP) > 18 && dist(p, DINO_HOME) > 26 && dist(p, ROGUE_HOME) > 22 && height(p.x, p.z) > 2.2, 5);

export const DINO_COUNT = 4;

// ---------- 2단계: 오늘의 미션과 별 조각 ----------
export const STAR_COUNT = 12;
// 날짜(예: 20261231)마다 별 조각 위치가 달라진다
export function starsFor(day) {
  return scatter(rng(day), STAR_COUNT, p => dist(p, CAMP) > 14, 16);
}

export const MISSIONS = {
  stars: { icon: '⭐', text: '별 조각 모으기', goal: 10 },
  rogue: { icon: '🤖', text: '고장 난 로봇 멈추기', goal: 3 },
  rex: { icon: '🦖', text: '티라노에게서 도망치기', goal: 1 },
  jump: { icon: '⬆️', text: '폴짝 점프하기', goal: 40 },
  wave: { icon: '👋', text: '서로 인사하기', goal: 8 },
  ride: { icon: '🦕', text: '공룡 타고 달리기', goal: 400 },
};
// 별 조각은 매일 나오고, 나머지 중 두 개를 날짜에 따라 고른다
export function missionsFor(day) {
  const rest = Object.keys(MISSIONS).filter(k => k !== 'stars'), r = rng(day * 7 + 1);
  for (let i = rest.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [rest[i], rest[j]] = [rest[j], rest[i]]; }
  return ['stars', rest[0], rest[1]];
}

// ---------- 3단계: 짓기와 꾸미기 (별 조각으로 산다) ----------
export const BUILDS = {
  fence: { icon: '🪵', name: '울타리', cost: 1 },
  flower: { icon: '🌼', name: '꽃밭', cost: 1 },
  torch: { icon: '🔥', name: '횃불', cost: 1 },
  flag: { icon: '🚩', name: '깃발', cost: 2 },
  tent: { icon: '⛺', name: '텐트', cost: 3 },
  tramp: { icon: '🤸', name: '방방', cost: 4 },
  statue: { icon: '🗿', name: '공룡 동상', cost: 5 },
  turret: { icon: '🔫', name: '포탑', cost: 4 },
  goo: { icon: '🟢', name: '끈끈이', cost: 2 },
};
export const HATS = [
  { icon: '🧢', name: '모자', cost: 0 },
  { icon: '🦖', name: '공룡 후드', cost: 3 },
  { icon: '🤖', name: '로봇 헬멧', cost: 3 },
  { icon: '🤠', name: '탐험가 모자', cost: 4 },
  { icon: '🐂', name: '뿔 투구', cost: 5 },
  { icon: '👑', name: '왕관', cost: 6 },
];
export const MAX_BUILDS = 150;
export function canBuildAt(x, z) {
  const p = { x, z };
  return height(x, z) > 0.6 && dist(p, RUINS) > 38 && dist(p, NEST) > 28 && dist(p, BENCH) > 4 && dist(p, SHIP) > 7 && dist(p, BELL) > 3;
}

// ---------- 4단계 ----------
export const GIANT_START = polar(31, RUINS.gap);
// 거대 로봇 주먹으로만 부술 수 있는 큰 바위 (매일 다시 생긴다)
export const BOULDERS = scatter(rng(55), 6, p => dist(p, CAMP) > 25 && dist(p, DINO_HOME) > 22 && dist(p, ROGUE_HOME) > 20, 28);

// ---------- 디펜스 모드: 밤의 로봇 군단 ----------
export const SHIP = { x: CAMP.x - 14, z: CAMP.z + 1 };
export const BELL = { x: CAMP.x - 5, z: CAMP.z - 5 };
export const DEF_WAVES = 5;
export const SHIP_HP = 100;
// 적 로봇: 꼬마, 돌격, 방패, 폭탄, 대장
export const ENEMIES = [
  { name: '꼬마 로봇', hp: 2, speed: 3, hit: 2, size: 0.7 },
  { name: '돌격 로봇', hp: 2, speed: 6, hit: 2, size: 0.8 },
  { name: '방패 로봇', hp: 5, speed: 2.5, hit: 3, size: 1 },
  { name: '폭탄 로봇', hp: 2, speed: 4, hit: 8, size: 0.8 },
  { name: '대장 로봇', hp: 40, speed: 1.8, hit: 6, size: 2.2, h: 6, tip: '부하를 계속 불러내요. 빨리 쓰러뜨려요!' },
  { name: '폭격 로봇', hp: 45, speed: 2, hit: 4, size: 2, h: 5.5, tip: '멀리서 폭탄을 던져요. 가까이 붙어서 공격!' },
  { name: '방패 대장', hp: 55, speed: 1.6, hit: 6, size: 2.2, h: 6, tip: '앞은 무적! 한 명이 시선을 끌고 뒤에서 공격!' },
  { name: '쌍둥이 로봇', hp: 30, speed: 2.2, hit: 4, size: 1.8, h: 4.6, tip: '둘 다 쓰러뜨려야 해요. 하나만 남으면 다시 일어나요!' },
  { name: '로봇 티라노', hp: 90, speed: 2, hit: 9, size: 3, h: 8, tip: '돌진과 포효를 조심! 거대 로봇으로 맞서요!' },
];
export const isBoss = k => k >= 4;
// 단계마다 다른 보스가 나온다 (5단계 뒤에는 처음부터 더 세게 되풀이)
export const bossFor = level => 4 + ((level - 1) % 5);
export const ENEMY_H = [1.7, 1.9, 2.6, 1.8];
// 군단이 나타나는 자리: 탐험선에서 45쯤 떨어진 땅
export const DEF_SPAWNS = (() => {
  const out = [];
  for (let i = 0; i < 48; i++) {
    const a = (i / 48) * Math.PI * 2, p = { x: SHIP.x + Math.cos(a) * 46, z: SHIP.z + Math.sin(a) * 46 };
    let ok = true;
    for (let k = 0; k <= 8; k++) if (height(SHIP.x + (p.x - SHIP.x) * k / 8, SHIP.z + (p.z - SHIP.z) * k / 8) < 0.5) ok = false;
    if (ok) out.push(p);
  }
  return out;
})();

// 하루의 길이(초): 낮이 끝나면 밤이 되고 로봇 군단이 온다. 물결 사이에는 쉬는 시간이 있다
export const DAY_LEN = 360;
export const WAVE_REST = 12;
// 물결을 막을 때마다 하나씩 고르는 강화 (각 5단계까지)
export const UPGRADES = {
  atk: { icon: '⚔️', name: '공격력', text: '총·들이받기·돌이 더 세져요' },
  hp: { icon: '❤️', name: '체력', text: '체력이 25 늘어요' },
  rate: { icon: '⚡', name: '빠른 손', text: '총과 도우미 로봇이 더 빨리 쏴요' },
};
export const UP_MAX = 5;
export const maxHp = up => 100 + 25 * ((up && up.hp) || 0);

// 보스를 처음 쓰러뜨리면 받는 특별 보상 (게임 오버가 되어도 남는다)
export const PERKS = {
  guards: { boss: 4, icon: '🤖🛡️', name: '로봇 수비대', text: '멈춰 둔 로봇들이 탐험선을 지켜요' },
  rex: { boss: 5, icon: '🦖💚', name: '티라노 길들이기', text: '티라노가 친구가 되어 함께 싸워요' },
  gundam: { boss: 6, icon: '🤖✨', name: '거대 로봇 강화', text: '거대 로봇이 멋진 갑옷을 입고 주먹이 세져요' },
  armor: { boss: 7, icon: '🛡️⚔️', name: '기사 갑옷', text: '갑옷을 입어 덜 다쳐요' },
  champion: { boss: 8, icon: '👑⭐', name: '섬의 수호자', text: '별 조각 20개를 받아요' },
};
export const GUARD_POSTS = [{ x: SHIP.x + 7, z: SHIP.z - 7 }, { x: SHIP.x - 8, z: SHIP.z - 5 }, { x: SHIP.x, z: SHIP.z - 10 }];
