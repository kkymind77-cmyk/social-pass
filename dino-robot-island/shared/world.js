// 서버와 클라이언트가 함께 쓰는 섬 정의 (지형, 배치, 이동 규칙)

export const ISLAND_R = 110;
export const COLORS = [0xe74c3c, 0x3498db, 0x2ecc71, 0xf39c12, 0x9b59b6, 0x1abc9c];
export const PARTS_NEEDED = 5;
export const BERRIES_NEEDED = 3;

export const CAMP = { x: 0, z: 88 };
export const BENCH = { x: 7, z: 83 };
export const DINO_HOME = { x: 40, z: 25 };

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
export function resolveMove(px, pz, nx, nz, w) {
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
    if (dist(p, RUINS) < 40) continue;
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
  p => dist(p, CAMP) > 18 && dist(p, DINO_HOME) > 26 && height(p.x, p.z) > 2.2, 5);

export const DINO_COUNT = 4;
