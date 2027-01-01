// 상자와 원뿔로 만든 로우폴리 모델들. 모든 모델은 +Z 방향을 바라본다.
import * as THREE from '/lib/three.module.js';
import { GLTFLoader } from '/jsm/loaders/GLTFLoader.js';
import { clone as cloneSkinned } from '/jsm/utils/SkeletonUtils.js';

// ---------- 무료 에셋 팩 (Quaternius, CC0) ----------
// 모델 파일을 먼저 모두 불러온다. 불러오지 못한 것은 아래의 상자 모델이 대신한다.
const lib = {}, anims = [];
const NATURE = { Leaves: 0x3c9a4a, Tree: 0x7a5230, Rock: 0x8d8478 };
async function loadAsset(name) {
  try {
    const gltf = await new GLTFLoader().loadAsync(`/assets/${name}.glb`);
    const drop = [];
    gltf.scene.traverse(o => {
      if (o.isLight || o.isCamera) drop.push(o);
      if (!o.isMesh) return;
      const one = m => new THREE.MeshLambertMaterial({ name: m.name, color: m.color, map: m.map });
      o.material = Array.isArray(o.material) ? o.material.map(one) : one(o.material);
      o.frustumCulled = false;
    });
    drop.forEach(o => o.removeFromParent());
    lib[name] = { scene: gltf.scene, clips: gltf.animations };
  } catch (e) { console.warn('모델을 불러오지 못했어요:', name, e); }
}
await Promise.all(['Kid', 'Knight', 'PipJet', 'Velociraptor', 'Robot', 'Dragon', 'T_Rex', 'Triceratops', 'Stegosaurus', 'Tree2', 'Tree3', 'Tree4', 'Bush1', 'Rock2', 'Rock3', 'Ship', 'Tent', 'Torch', 'Turret', 'TurretBase'].map(loadAsset));
if (lib.Ship) {
  try {
    const tex = await new THREE.TextureLoader().loadAsync('/assets/Ship.png'); tex.flipY = false; tex.colorSpace = THREE.SRGBColorSpace;
    lib.Ship.scene.traverse(o => { if (o.isMesh) { o.material.map = tex; o.material.color.set(0xffffff); } });
  } catch (e) { /* 무늬 없이 쓴다 */ }
}
export const hasAsset = name => !!lib[name];

// 모델 하나를 복사해 높이 h(또는 길이 len)에 맞추고 발이 바닥에 오게 한다. tint: { 재질 이름: 색 }
function asset(name, { h, len, tint = {}, all, ry = 0, anim = true } = {}) {
  const src = lib[name]; if (!src) return null;
  const inner = cloneSkinned(src.scene), g = new THREE.Group();
  inner.traverse(o => {
    if (!o.isMesh) return;
    const c = all !== undefined ? all : tint[o.material.name] ?? NATURE[o.material.name] ?? (/^Material/.test(o.material.name) ? NATURE.Rock : undefined);
    if (c !== undefined) { o.material = o.material.clone(); o.material.color.set(c); }
  });
  inner.updateMatrixWorld(true);
  const bb = new THREE.Box3().setFromObject(inner, true), size = bb.getSize(new THREE.Vector3());
  const k = len ? len / Math.max(size.x, size.z) : h / size.y;
  inner.scale.multiplyScalar(k);
  inner.position.set(-(bb.min.x + bb.max.x) / 2 * k, -bb.min.y * k, -(bb.min.z + bb.max.z) / 2 * k);
  const turn = new THREE.Group(); turn.rotation.y = ry; turn.add(inner); g.add(turn);
  g.userData.model = turn; g.userData.size = size.multiplyScalar(k);
  if (anim && src.clips.length) {
    const mixer = new THREE.AnimationMixer(inner), actions = {};
    for (const c of src.clips) actions[c.name.split(/[|_]/).pop().toLowerCase()] = mixer.clipAction(c);
    g.userData.anim = { mixer, actions, cur: '', root: g, born: performance.now() };
    anims.push(g.userData.anim);
  }
  return g;
}
// 동작 바꾸기: pose(g, 'walk'). 모델에 그 동작이 없으면 아무 일도 없다.
export function pose(g, name, speed = 1, once = false) {
  const a = g.userData.anim; if (!a) return;
  const next = a.actions[name]; if (!next) return;
  next.timeScale = speed;
  if (a.cur === name) return;
  const prev = a.actions[a.cur];
  next.reset(); next.setLoop(once ? THREE.LoopOnce : THREE.LoopRepeat); next.clampWhenFinished = once;
  next.fadeIn(0.2).play(); if (prev) prev.fadeOut(0.2);
  a.cur = name;
}
export function tick(dt) {
  const now = performance.now();
  for (let i = anims.length - 1; i >= 0; i--) {
    const a = anims[i];
    let top = a.root; while (top.parent) top = top.parent;
    if (top.isScene) { if (a.root.visible) a.mixer.update(dt); }
    else if (now - a.born > 5000) anims.splice(i, 1); // 화면에서 사라진 모델
  }
}
const dummy = () => new THREE.Object3D();

const mats = new Map();
export function mat(color, opts) {
  if (opts) return new THREE.MeshLambertMaterial({ color, ...opts });
  if (!mats.has(color)) mats.set(color, new THREE.MeshLambertMaterial({ color }));
  return mats.get(color);
}
const boxGeo = new THREE.BoxGeometry(1, 1, 1);
export function box(w, h, d, color, x = 0, y = 0, z = 0) {
  const m = new THREE.Mesh(boxGeo, typeof color === 'number' ? mat(color) : color);
  m.scale.set(w, h, d); m.position.set(x, y, z);
  return m;
}
function cone(r, h, color, x, y, z, seg = 6) {
  const m = new THREE.Mesh(new THREE.ConeGeometry(r, h, seg), mat(color));
  m.position.set(x, y, z);
  return m;
}

export function emojiSprite(emoji, size = 1.6) {
  const c = document.createElement('canvas'); c.width = c.height = 128;
  const g = c.getContext('2d');
  g.font = '96px sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillText(emoji, 64, 70);
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(c), depthTest: false }));
  s.scale.set(size, size, 1);
  return s;
}

export function labelSprite(text, color = '#fff') {
  const c = document.createElement('canvas'); c.width = 256; c.height = 64;
  const g = c.getContext('2d');
  g.font = 'bold 38px sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.lineWidth = 8; g.strokeStyle = 'rgba(0,0,0,.65)'; g.strokeText(text, 128, 34);
  g.fillStyle = color; g.fillText(text, 128, 34);
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(c), depthTest: false }));
  s.scale.set(3.2, 0.8, 1);
  return s;
}

// 모자 6종 (W.HATS 순서와 같다)
function makeHat(i, color) {
  const g = new THREE.Group();
  if (i === 1) { // 공룡 후드
    g.add(box(0.74, 0.5, 0.74, 0x4caf50, 0, 2.0, -0.02));
    for (let k = 0; k < 3; k++) g.add(cone(0.14, 0.34, 0xffb74d, 0, 2.4, 0.2 - k * 0.24, 4));
    g.add(box(0.1, 0.12, 0.06, 0xffffff, -0.2, 2.2, 0.37), box(0.1, 0.12, 0.06, 0xffffff, 0.2, 2.2, 0.37));
  } else if (i === 2) { // 로봇 헬멧
    g.add(box(0.76, 0.42, 0.76, 0xb0bec5, 0, 2.1, 0), box(0.5, 0.12, 0.06, mat(0x00e5ff, { emissive: 0x0097a7 }), 0, 2.08, 0.4),
      box(0.05, 0.4, 0.05, 0x607d8b, 0, 2.5, 0), box(0.14, 0.14, 0.14, mat(0xff5252, { emissive: 0xaa1111 }), 0, 2.75, 0));
  } else if (i === 3) { // 탐험가 모자
    g.add(box(1.25, 0.08, 1.25, 0x8d6e63, 0, 2.1, 0), box(0.68, 0.34, 0.68, 0x8d6e63, 0, 2.3, 0), box(0.7, 0.1, 0.7, 0x4e342e, 0, 2.2, 0));
  } else if (i === 4) { // 뿔 투구
    g.add(box(0.74, 0.34, 0.74, 0x90a4ae, 0, 2.15, 0));
    for (const sx of [-1, 1]) { const h = cone(0.14, 0.6, 0xfff3d6, sx * 0.5, 2.45, 0, 5); h.rotation.z = -sx * 0.6; g.add(h); }
  } else if (i === 5) { // 왕관
    const gold = mat(0xffd54f, { emissive: 0x7a5c00 });
    g.add(box(0.7, 0.22, 0.7, gold, 0, 2.15, 0));
    for (const [x, z] of [[-0.28, 0.28], [0.28, 0.28], [-0.28, -0.28], [0.28, -0.28], [0, 0.3]]) g.add(box(0.14, 0.26, 0.14, gold, x, 2.36, z));
    g.add(box(0.12, 0.12, 0.06, mat(0xe53935, { emissive: 0x7a0000 }), 0, 2.16, 0.36));
  } else g.add(box(0.7, 0.2, 0.7, color, 0, 2.15, 0), box(0.7, 0.08, 0.3, color, 0, 2.08, 0.45)); // 기본 모자
  return g;
}

export const CHARS = [{ icon: '🧒', name: '어린이' }, { icon: '🤖', name: '로봇' }, { icon: '🛡️', name: '기사' }, { icon: '🚀', name: '핍젯' }];
export function makePlayer(color, name, hat = 0, armor = false, ch = 0) {
  if (ch === 1) { // 로봇 탐험가 (갑옷 보상을 받으면 금빛 장갑)
    const r = asset('Robot', { h: 2.2, tint: { Main: color, Grey: armor ? 0xffc940 : 0xb0bec5 } });
    if (r) {
      const hatG = makeHat(hat, color); hatG.position.y += 0.35; hatG.visible = hat !== 0;
      const label = labelSprite(name); label.position.y = 3.0;
      r.add(hatG, label); r.userData.label = label; r.userData.walkClip = 'running'; return r;
    }
  }
  if (ch === 3) { // 핍젯: 추진기를 단 꼬마 로봇 (포인트 색이 플레이어 색, 갑옷 보상을 받으면 금빛 장갑)
    const r = asset('PipJet', { h: 2.2, tint: { Accent: color, ...(armor ? { Armor: 0xffc940 } : {}) } });
    if (r) {
      const hatG = makeHat(hat, color); hatG.position.y += 0.3; hatG.visible = hat !== 0;
      const label = labelSprite(name); label.position.y = 3.0;
      r.add(hatG, label); r.userData.label = label; return r;
    }
  }
  armor = armor || ch === 2;
  const a = (armor && asset('Knight', { h: 2.2, tint: { Armor: 0xffc940, Armor_Dark: 0x546e7a, Skin: 0xf2c49b, Detail: color, Red: color } }))
    || asset('Kid', { h: 2.05, tint: { Shirt: color, Skin: 0xf2c49b, Face: 0xf2c49b, Pants: 0x34495e, Hair: 0x4e342e, Belt: 0x6d4c41 } });
  if (a) {
    const hatG = armor && hat === 0 ? new THREE.Group() : makeHat(hat, color); /* 기사 투구 위에는 기본 모자를 씌우지 않는다 */ hatG.position.y -= 0.12; hatG.scale.setScalar(0.8); hatG.position.y += 0.42;
    const label = labelSprite(name); label.position.y = 2.9;
    a.add(hatG, label); a.userData.label = label;
    return a;
  }
  const g = new THREE.Group();
  const legL = box(0.3, 0.7, 0.3, 0x34495e, -0.2, 0.35, 0);
  const legR = box(0.3, 0.7, 0.3, 0x34495e, 0.2, 0.35, 0);
  const armL = box(0.22, 0.65, 0.22, color, -0.55, 1.1, 0);
  const armR = box(0.22, 0.65, 0.22, color, 0.55, 1.1, 0);
  g.add(legL, legR, armL, armR,
    box(0.8, 0.8, 0.5, color, 0, 1.1, 0),
    box(0.5, 0.6, 0.25, 0x7f8c8d, 0, 1.15, -0.36), // 배낭
    box(0.6, 0.6, 0.6, 0xffd9b3, 0, 1.8, 0),
    makeHat(hat, color),
    box(0.1, 0.1, 0.05, 0x222222, -0.15, 1.85, 0.31),
    box(0.1, 0.1, 0.05, 0x222222, 0.15, 1.85, 0.31));
  const label = labelSprite(name);
  label.position.y = 2.9;
  g.add(label);
  g.userData = { legL, legR, armL, armR, label };
  return g;
}

export function animateWalk(g, t, moving) {
  if (g.userData.anim) return pose(g, moving ? g.userData.walkClip || 'walk' : 'idle', moving && !g.userData.walkClip ? 1.6 : 1);
  const { legL, legR, armL, armR } = g.userData;
  const s = moving ? Math.sin(t * 12) * 0.7 : 0;
  legL.rotation.x = s; legR.rotation.x = -s;
  armL.rotation.x = -s; armR.rotation.x = s;
}

export function makeDino(tint) {
  const body = [0x6ab04c, 0x48a9a6, 0xd4a24c, 0x8e7cc3][tint % 4];
  const a = asset('Triceratops', { len: 6.2, tint: { Purple: body } });
  if (a) {
    const saddle = box(1.2, 0.22, 1.1, 0xffffff, 0, a.userData.size.y * 0.8, -0.3); saddle.material = mat(0xffffff, {}); saddle.visible = false;
    const icon = emojiSprite('🍓', 1.4); icon.position.y = 4.4; icon.visible = false;
    a.add(saddle, icon); Object.assign(a.userData, { legs: [], saddle, icon });
    return a;
  }
  const g = new THREE.Group();
  const dark = new THREE.Color(body).multiplyScalar(0.75).getHex();
  const legs = [[-0.6, 1.0], [0.6, 1.0], [-0.6, -1.0], [0.6, -1.0]].map(([x, z]) => box(0.55, 1.1, 0.55, dark, x, 0.55, z));
  const frill = new THREE.Mesh(new THREE.CylinderGeometry(1.25, 1.25, 0.2, 9), mat(dark));
  frill.rotation.x = Math.PI / 2 - 0.35; frill.position.set(0, 2.25, 1.55);
  const horn = (x, y, z, r, h) => { const c = cone(r, h, 0xfff3d6, x, y, z); c.rotation.x = 1.0; return c; };
  const tail = cone(0.5, 1.8, body, 0, 1.5, -2.2); tail.rotation.x = -Math.PI / 2;
  const saddle = box(1.3, 0.25, 1.1, 0xffffff, 0, 2.45, -0.1);
  saddle.material = mat(0xffffff, {});
  saddle.visible = false;
  g.add(...legs, frill, tail, saddle,
    box(1.8, 1.4, 3.0, body, 0, 1.6, 0),
    box(1.1, 1.0, 1.3, body, 0, 1.6, 2.1),
    box(0.7, 0.6, 0.5, dark, 0, 1.4, 2.9),
    horn(-0.35, 2.3, 2.5, 0.14, 0.9), horn(0.35, 2.3, 2.5, 0.14, 0.9), horn(0, 1.85, 3.1, 0.12, 0.5),
    box(0.12, 0.14, 0.12, 0x111111, -0.56, 1.8, 2.4), box(0.12, 0.14, 0.12, 0x111111, 0.56, 1.8, 2.4));
  const icon = emojiSprite('🍓', 1.4); icon.position.y = 4.2; icon.visible = false;
  g.add(icon);
  g.userData = { legs, saddle, icon };
  return g;
}

export function animateDino(g, t, moving) {
  if (g.userData.anim) return g.userData.anim.actions.flying ? pose(g, 'flying', moving ? 1.3 : 0.6) : pose(g, moving ? 'run' : 'idle');
  const s = moving ? Math.sin(t * 9) * 0.5 : 0;
  g.userData.legs.forEach((l, i) => { l.rotation.x = (i === 0 || i === 3) ? s : -s; });
}

export function makeRobot(color) {
  const a = asset('Robot', { h: 1.5, tint: { Main: color } });
  if (a) { a.userData.model.position.y = -1.2; pose(a, 'idle'); return a; } // 주인 옆을 걸어서 따라다닌다
  const g = new THREE.Group();
  const eye = box(0.42, 0.12, 0.05, mat(0x00e5ff, { emissive: 0x00a5c0 }), 0, 0.72, 0.26);
  g.add(box(0.6, 0.55, 0.5, 0xdfe6e9, 0, 0.3, 0),
    box(0.62, 0.12, 0.52, color, 0, 0.3, 0),
    box(0.5, 0.4, 0.5, 0xb2bec3, 0, 0.75, 0), eye,
    box(0.05, 0.3, 0.05, 0x636e72, 0, 1.1, 0), box(0.14, 0.14, 0.14, 0xff5252, 0, 1.3, 0),
    box(0.14, 0.4, 0.14, 0x636e72, -0.42, 0.3, 0.08), box(0.14, 0.4, 0.14, 0x636e72, 0.42, 0.3, 0.08));
  return g;
}

export function makeGiantRobot() {
  const a = asset('Robot', { h: 14, tint: { Main: 0x3f6fb5 } });
  if (a) {
    const chest = mat(0xffd54f, {}), eyeMat = mat(0x222831, {});
    a.add(box(1.6, 1.6, 0.4, chest, 0, 7.4, 2.6));
    Object.assign(a.userData, { eyeMat, head: dummy(), armL: dummy(), armR: dummy(), chest, top: dummy(), legL: dummy(), legR: dummy() });
    pose(a, 'sitting', 1, true);
    return a;
  }
  const g = new THREE.Group(), top = new THREE.Group();
  const eyeMat = mat(0x222831, { emissive: 0x000000 });
  const steel = 0x7f8fa6, rust = 0x9c6b4a;
  const head = new THREE.Group(); head.position.y = 8.6;
  head.add(box(3, 2.6, 3, steel), box(0.7, 0.5, 0.1, eyeMat, -0.7, 0.3, 1.53), box(0.7, 0.5, 0.1, eyeMat, 0.7, 0.3, 1.53), box(0.3, 1.4, 0.3, rust, 0, 2, 0));
  const arm = x => { const a = new THREE.Group(); a.position.set(x, 6.6, 0.3); a.add(box(1.4, 5, 1.6, steel, 0, -2.2, 0), box(1.7, 1.5, 1.9, rust, 0, -4.9, 0)); return a; };
  const armL = arm(-3.3), armR = arm(3.3);
  const chest = box(1.6, 1.6, 0.2, mat(0x222831, { emissive: 0x000000 }), 0, 5, 1.8);
  top.add(head, armL, armR, chest, box(5, 6, 3.5, steel, 0, 4.2, 0), box(3.4, 1.2, 3.7, rust, 0, 3.2, 0));
  // 다리는 엉덩이를 축으로 돈다: 앉아 있을 때는 앞으로 뻗고, 일어서면 아래로 내린다
  const leg = x => { const l = new THREE.Group(); l.position.set(x, 1.7, 0); l.add(box(1.8, 4.9, 1.8, steel, 0, -2.45, 0), box(2, 1.2, 2.8, rust, 0, -4.5, 0.4)); l.rotation.x = -Math.PI / 2; return l; };
  const legL = leg(-1.4), legR = leg(1.4);
  g.add(top, legL, legR);
  g.userData = { eyeMat, head, armL, armR, chest: chest.material, top, legL, legR };
  return g;
}

// 고장 난 로봇: 등 뒤에 빨간 버튼이 있다
export function makeRogue() {
  const a = asset('Robot', { h: 3.5, tint: { Main: 0x8b2020 } });
  if (a) {
    const eye = mat(0xff2d2d, { emissive: 0xaa0000 }), button = mat(0xff3b3b, { emissive: 0x991111 });
    const dizzy = emojiSprite('💫', 1.8); dizzy.position.y = 4.6;
    const ok = emojiSprite('💚', 1.5); ok.position.y = 4.4;
    a.add(box(0.8, 0.8, 0.3, button, 0, 1.9, -0.95), box(0.9, 0.16, 0.1, eye, 0, 3.75, 0.2), dizzy, ok);
    Object.assign(a.userData, { eye, button, dizzy, ok });
    return a;
  }
  const g = new THREE.Group();
  const eye = mat(0xff2d2d, { emissive: 0xaa0000 });
  const button = mat(0xff3b3b, { emissive: 0x991111 });
  g.add(box(1.5, 1.6, 1.2, 0x57606f, 0, 1.5, 0), box(1.52, 0.3, 1.22, 0xe1b12c, 0, 1.1, 0),
    box(1.1, 0.9, 1.0, 0x747d8c, 0, 2.75, 0), box(0.9, 0.22, 0.08, eye, 0, 2.85, 0.52),
    box(0.5, 0.7, 1.5, 0x2f3542, -0.75, 0.35, 0), box(0.5, 0.7, 1.5, 0x2f3542, 0.75, 0.35, 0),
    box(0.3, 0.3, 1.2, 0x2f3542, -0.95, 1.8, 0.5), box(0.3, 0.3, 1.2, 0x2f3542, 0.95, 1.8, 0.5),
    box(0.7, 0.7, 0.25, button, 0, 1.7, -0.7), box(0.08, 0.5, 0.08, 0x2f3542, 0.3, 3.4, 0));
  const dizzy = emojiSprite('💫', 1.8); dizzy.position.y = 4.4;
  const ok = emojiSprite('💚', 1.5); ok.position.y = 4.2;
  g.add(dizzy, ok);
  g.userData = { eye, button, dizzy, ok };
  return g;
}

export function makeRex() {
  const a = asset('T_Rex', { h: 7.5 });
  if (a) {
    const icons = {};
    for (const [k, e] of [['sleep', '💤'], ['stir', '❗'], ['peek', '👁️'], ['angry', '😡']]) {
      const sp = emojiSprite(e, 3.2); sp.position.y = 9.5; sp.visible = false; a.add(sp); icons[k] = sp;
    }
    Object.assign(a.userData, { body: a.userData.model, legL: dummy(), legR: dummy(), jaw: dummy(), icons });
    return a;
  }
  const g = new THREE.Group(), body = new THREE.Group();
  const red = 0xa83c2e, dark = 0x7a2a20;
  const legL = box(1.1, 3, 1.4, dark, -1, 1.5, -0.3), legR = box(1.1, 3, 1.4, dark, 1, 1.5, -0.3);
  const tail = cone(1.1, 5.5, red, 0, 4, -4.8); tail.rotation.x = -Math.PI / 2;
  const jaw = box(1.9, 0.6, 2.6, dark, 0, 4.55, 3.9);
  const eye = mat(0xffe066, { emissive: 0x886600 });
  body.add(legL, legR, tail, jaw,
    box(2.6, 2.7, 5, red, 0, 4, 0), box(2.2, 1.9, 3.1, red, 0, 5.8, 3.6),
    box(0.25, 0.3, 0.25, eye, -1.12, 6.2, 4.2), box(0.25, 0.3, 0.25, eye, 1.12, 6.2, 4.2),
    box(0.35, 1.0, 0.35, dark, -1.3, 3.6, 2.2), box(0.35, 1.0, 0.35, dark, 1.3, 3.6, 2.2));
  for (let i = 0; i < 5; i++) body.add(box(0.22, 0.35, 0.22, 0xffffff, -0.8 + i * 0.4, 4.75, 5.05));
  g.add(body);
  const icons = {};
  for (const [k, e] of [['sleep', '💤'], ['stir', '❗'], ['peek', '👁️'], ['angry', '😡']]) {
    const sp = emojiSprite(e, 3.2); sp.position.y = 9.5; sp.visible = false; g.add(sp); icons[k] = sp;
  }
  g.userData = { body, legL, legR, jaw, icons };
  return g;
}

export function makeStar() {
  const g = new THREE.Group();
  const gem = new THREE.Mesh(new THREE.OctahedronGeometry(0.5, 0), mat(0xfff06a, { emissive: 0x9a7d00 }));
  gem.position.y = 1.2;
  const icon = emojiSprite('⭐', 1.3); icon.position.y = 2.6;
  g.add(gem, icon);
  g.userData.gem = gem;
  return g;
}

export function makeNestCore() {
  const g = new THREE.Group();
  const gem = new THREE.Mesh(new THREE.OctahedronGeometry(0.8, 0), mat(0xff9f1a, { emissive: 0xaa4400 }));
  gem.position.y = 1.3;
  const beam = new THREE.Mesh(new THREE.CylinderGeometry(0.4, 0.4, 24, 6, 1, true),
    new THREE.MeshBasicMaterial({ color: 0xffb84d, transparent: true, opacity: 0.3, depthWrite: false }));
  beam.position.y = 12;
  g.add(gem, beam);
  g.userData = { gem, beam };
  return g;
}

export function makeGear() {
  const g = new THREE.Group();
  const gold = mat(0xffc93c, { emissive: 0x5a3d00 });
  const ring = new THREE.Mesh(new THREE.TorusGeometry(0.42, 0.15, 5, 8), gold);
  g.add(ring);
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    const t = box(0.2, 0.2, 0.22, gold, Math.cos(a) * 0.62, Math.sin(a) * 0.62, 0);
    t.rotation.z = a; g.add(t);
  }
  const beam = new THREE.Mesh(new THREE.CylinderGeometry(0.25, 0.25, 14, 6, 1, true),
    new THREE.MeshBasicMaterial({ color: 0xffe066, transparent: true, opacity: 0.28, depthWrite: false }));
  beam.position.y = 7;
  const wrap = new THREE.Group(); wrap.add(g, beam);
  wrap.userData.spin = g;
  return wrap;
}

export function makeBush() {
  const g = new THREE.Group();
  const leaf = asset('Bush1', { h: 1.5, tint: { Leaves: 0x2e8b57 } }) || new THREE.Mesh(new THREE.DodecahedronGeometry(1.0, 0), mat(0x2e8b57));
  if (leaf.isMesh) { leaf.position.y = 0.7; leaf.scale.y = 0.8; }
  const berries = new THREE.Group();
  [[0.6, 1.0, 0.5], [-0.5, 1.2, 0.4], [0.1, 1.45, -0.2], [-0.2, 0.8, 0.85], [0.7, 0.9, -0.4]].forEach(([x, y, z]) => {
    const b = new THREE.Mesh(new THREE.IcosahedronGeometry(0.2, 0), mat(0xff3b5c, { emissive: 0x550011 }));
    b.position.set(x, y, z); berries.add(b);
  });
  const icon = emojiSprite('🍓', 1.3); icon.position.y = 2.6; berries.add(icon);
  g.add(leaf, berries);
  g.userData.berries = berries;
  return g;
}

export function makeBench() {
  const g = new THREE.Group();
  g.add(box(3, 0.25, 1.6, 0x8d6e63, 0, 1.0, 0),
    box(0.25, 1, 0.25, 0x5d4037, -1.3, 0.5, -0.6), box(0.25, 1, 0.25, 0x5d4037, 1.3, 0.5, -0.6),
    box(0.25, 1, 0.25, 0x5d4037, -1.3, 0.5, 0.6), box(0.25, 1, 0.25, 0x5d4037, 1.3, 0.5, 0.6),
    box(0.6, 0.5, 0.5, 0xb2bec3, -0.6, 1.4, 0), box(0.3, 0.3, 0.9, 0xe17055, 0.6, 1.3, 0));
  const icon = emojiSprite('🔧', 1.8); icon.position.y = 3.2; g.add(icon);
  return g;
}

export function makeShip() {
  const a = asset('Ship', { len: 11, ry: Math.PI / 2 });
  if (a) { a.userData.model.position.y = 0.6; return a; }
  const g = new THREE.Group();
  const hull = new THREE.Mesh(new THREE.CapsuleGeometry(1.6, 4.5, 3, 8), mat(0xecf0f1));
  hull.rotation.z = Math.PI / 2 - 0.25; hull.position.y = 1.6;
  const nose = cone(1.5, 2.2, 0xe74c3c, 4.0, 2.65, 0, 8); nose.rotation.z = -Math.PI / 2 - 0.25;
  g.add(hull, nose, box(0.3, 2.2, 2.6, 0xe74c3c, -3.0, 2.0, 0), box(1.2, 0.9, 0.2, 0x74b9ff, 1.2, 2.4, 1.5));
  return g;
}

export function makePanel() {
  const g = new THREE.Group();
  const screen = box(0.9, 0.6, 0.1, mat(0xff5252, { emissive: 0x880000 }), 0, 1.75, 0.3);
  g.add(box(1.2, 1.4, 0.6, 0x57606f, 0, 0.7, 0), box(1.3, 0.9, 0.5, 0x2f3542, 0, 1.75, 0), screen);
  const icon = emojiSprite('🤖', 1.5); icon.position.y = 3.3; g.add(icon);
  g.userData = { screen: screen.material, icon };
  return g;
}

export function makePlate() {
  const g = new THREE.Group();
  const top = new THREE.Mesh(new THREE.CylinderGeometry(2.6, 2.8, 0.3, 10), mat(0xffa502, { emissive: 0x000000 }));
  top.position.y = 0.2;
  const icon = emojiSprite('🦕', 1.8); icon.position.y = 2.6;
  g.add(top, icon);
  g.userData = { top, icon };
  return g;
}

export function makeCore() {
  const g = new THREE.Group();
  const gem = new THREE.Mesh(new THREE.OctahedronGeometry(0.9, 0), mat(0x18dcff, { emissive: 0x0077aa }));
  gem.position.y = 2;
  const beam = new THREE.Mesh(new THREE.CylinderGeometry(0.5, 0.5, 30, 6, 1, true),
    new THREE.MeshBasicMaterial({ color: 0x7efff5, transparent: true, opacity: 0.3, depthWrite: false }));
  beam.position.y = 15;
  g.add(gem, beam, box(1.6, 0.8, 1.6, 0x57606f, 0, 0.4, 0));
  g.userData.gem = gem;
  return g;
}

// ---------- 3~4단계 모델 ----------
export function makePtero(tint) {
  const col = [0xe07a5f, 0x3d9bd4, 0xb56576][tint % 3];
  const a = asset('Dragon', { len: 6.5, tint: { Main: col, Wings: new THREE.Color(col).multiplyScalar(0.6).getHex() } });
  if (a) { // 익룡 모델이 없어 하늘을 나는 드래곤이 대신한다
    const saddle = box(0.8, 0.2, 0.8, 0xffffff, 0, a.userData.size.y * 0.62, 0); saddle.material = mat(0xffffff, {}); saddle.visible = false;
    const icon = emojiSprite('⭐', 1.3); icon.position.y = 4; icon.visible = false;
    a.add(saddle, icon); Object.assign(a.userData, { wingL: dummy(), wingR: dummy(), saddle, icon, legs: [] });
    return a;
  }
  const g = new THREE.Group();
  const dark = new THREE.Color(col).multiplyScalar(0.7).getHex(); dark = new THREE.Color(col).multiplyScalar(0.7).getHex();
  const wing = sx => {
    const w = new THREE.Group(); w.position.set(sx * 0.45, 1.5, 0.1);
    w.add(box(3.2, 0.1, 1.5, dark, sx * 1.6, 0, 0), box(1.6, 0.1, 0.9, col, sx * 3.6, 0, -0.2));
    return w;
  };
  const wingL = wing(-1), wingR = wing(1);
  const beak = cone(0.2, 1.4, 0xffd166, 0, 1.75, 2.35, 5); beak.rotation.x = Math.PI / 2;
  const crest = cone(0.18, 1.0, dark, 0, 2.2, 1.0, 4); crest.rotation.x = -1.2;
  const saddle = box(0.8, 0.2, 0.8, 0xffffff, 0, 1.75, -0.1); saddle.material = mat(0xffffff, {}); saddle.visible = false;
  g.add(wingL, wingR, beak, crest, saddle,
    box(0.9, 0.7, 2.2, col, 0, 1.35, 0), box(0.55, 0.55, 0.9, col, 0, 1.75, 1.4),
    box(0.1, 0.12, 0.1, 0x111111, -0.29, 1.85, 1.6), box(0.1, 0.12, 0.1, 0x111111, 0.29, 1.85, 1.6),
    box(0.16, 1.0, 0.16, dark, -0.25, 0.5, -0.3), box(0.16, 1.0, 0.16, dark, 0.25, 0.5, -0.3),
    box(0.3, 0.2, 1.0, dark, 0, 1.3, -1.5));
  const icon = emojiSprite('⭐', 1.3); icon.position.y = 3.6; icon.visible = false; g.add(icon);
  g.userData = { wingL, wingR, saddle, icon, legs: [] };
  return g;
}

export function makeBuild(kind, color) {
  const dark = new THREE.Color(color).multiplyScalar(0.65).getHex();
  if (kind === 'tent') { const a = asset('Tent', { h: 2.6, tint: { LightGreen: color, Green: dark } }); if (a) return a; }
  if (kind === 'torch') { const a = asset('Torch', { h: 2.3, tint: { Fire: 0xffa726 } }); if (a) { a.userData.flame = dummy(); return a; } }
  if (kind === 'statue') { const a = asset('Stegosaurus', { len: 4.5, all: 0xb0b0b0, anim: false }); if (a) { a.add(box(2.2, 0.4, 4.8, 0x8e8e8e, 0, 0.2, 0)); a.userData.model.position.y = 0.4; return a; } }
  if (kind === 'turret') {
    const base = asset('TurretBase', { h: 0.9 }), head = asset('Turret', { len: 2.4, tint: { Light: color } });
    if (base && head) { head.position.y = 0.8; base.add(head); base.userData.head = head; return base; }
  }
  const g = new THREE.Group();
  switch (kind) {
    case 'fence':
      g.add(box(2.4, 0.16, 0.14, 0xa1887f, 0, 0.9, 0), box(2.4, 0.16, 0.14, 0xa1887f, 0, 0.45, 0),
        box(0.2, 1.2, 0.2, 0x6d4c41, -1.05, 0.6, 0), box(0.2, 1.2, 0.2, 0x6d4c41, 1.05, 0.6, 0));
      break;
    case 'flower':
      g.add(box(1.6, 0.14, 1.6, 0x5d9c3f, 0, 0.07, 0));
      [[-0.5, -0.4, 0xff6b9d], [0.4, -0.5, 0xffd93d], [0, 0.1, 0xffffff], [-0.4, 0.5, 0xff8a3d], [0.5, 0.4, 0xb388ff]].forEach(([x, z, c]) =>
        g.add(box(0.06, 0.45, 0.06, 0x2e7d32, x, 0.3, z), box(0.26, 0.2, 0.26, c, x, 0.6, z)));
      break;
    case 'torch': {
      const flame = cone(0.22, 0.55, 0xffa726, 0, 2.0, 0, 5); flame.material = mat(0xffa726, { emissive: 0xff6f00 });
      g.add(box(0.18, 1.7, 0.18, 0x6d4c41, 0, 0.85, 0), box(0.34, 0.16, 0.34, 0x424242, 0, 1.7, 0), flame);
      g.userData.flame = flame;
      break;
    }
    case 'flag':
      g.add(box(0.12, 3.4, 0.12, 0xeceff1, 0, 1.7, 0), box(1.3, 0.8, 0.06, color, 0.7, 2.9, 0));
      break;
    case 'tent': {
      const t = new THREE.Mesh(new THREE.ConeGeometry(2.1, 2.6, 4), mat(color)); t.position.y = 1.3; t.rotation.y = Math.PI / 4;
      g.add(t, box(0.9, 1.3, 0.1, 0x3e2723, 0, 0.65, 1.42));
      break;
    }
    case 'tramp':
      g.add(new THREE.Mesh(new THREE.CylinderGeometry(1.5, 1.5, 0.12, 12), mat(0x263238)).translateY(0.62),
        new THREE.Mesh(new THREE.TorusGeometry(1.5, 0.14, 6, 14), mat(color)).rotateX(Math.PI / 2).translateZ(-0.62));
      for (let i = 0; i < 4; i++) g.add(box(0.12, 0.6, 0.12, 0x90a4ae, Math.cos(i * 1.57 + 0.78) * 1.3, 0.3, Math.sin(i * 1.57 + 0.78) * 1.3));
      break;
    case 'turret': {
      const head = new THREE.Group(); head.position.y = 1.5;
      head.add(box(0.9, 0.6, 0.9, color), box(0.22, 0.22, 1.2, 0x37474f, 0, 0, 0.8));
      g.add(box(1.1, 0.3, 1.1, 0x546e7a, 0, 0.15, 0), box(0.35, 1.0, 0.35, 0x78909c, 0, 0.8, 0), head);
      g.userData.head = head;
      break;
    }
    case 'goo':
      g.add(new THREE.Mesh(new THREE.CylinderGeometry(2.4, 2.6, 0.12, 10), mat(0x7ed957, { emissive: 0x1b5e20 })).translateY(0.08));
      break;
    case 'statue':
      g.add(box(1.6, 0.5, 2.2, 0x9e9e9e, 0, 0.25, 0), box(0.8, 0.8, 1.5, 0xbdbdbd, 0, 1.2, 0), box(0.55, 0.6, 0.7, 0xbdbdbd, 0, 1.75, 0.9),
        box(0.25, 0.6, 0.25, 0xbdbdbd, -0.25, 0.75, 0.4), box(0.25, 0.6, 0.25, 0xbdbdbd, 0.25, 0.75, 0.4),
        box(0.25, 0.6, 0.25, 0xbdbdbd, -0.25, 0.75, -0.4), box(0.25, 0.6, 0.25, 0xbdbdbd, 0.25, 0.75, -0.4),
        cone(0.2, 0.9, 0xbdbdbd, 0, 1.3, -1.1, 4).rotateX(-Math.PI / 2));
      break;
  }
  return g;
}

export function makeGift(star) {
  const g = new THREE.Group();
  if (star) {
    const gem = new THREE.Mesh(new THREE.OctahedronGeometry(0.7, 0), mat(0xfff06a, { emissive: 0xb38f00 })); gem.position.y = 1.3;
    g.add(gem); g.userData.spin = gem;
  } else {
    const b = new THREE.Group();
    b.add(box(1.2, 1.0, 1.2, 0xe53935, 0, 0.6, 0), box(1.26, 0.2, 0.3, 0xffeb3b, 0, 0.7, 0), box(0.3, 0.2, 1.26, 0xffeb3b, 0, 0.7, 0), box(0.5, 0.3, 0.3, 0xffeb3b, 0, 1.25, 0));
    g.add(b); g.userData.spin = b;
  }
  const beam = new THREE.Mesh(new THREE.CylinderGeometry(0.3, 0.3, 18, 6, 1, true),
    new THREE.MeshBasicMaterial({ color: star ? 0xfff06a : 0xff8a80, transparent: true, opacity: 0.3, depthWrite: false }));
  beam.position.y = 9; g.add(beam);
  return g;
}

export function makeBoulder() {
  const a = asset('Rock2', { h: 4.2 }); if (a) return a;
  const g = new THREE.Group();
  const r = new THREE.Mesh(new THREE.DodecahedronGeometry(3.2, 0), mat(0x8d8478)); r.position.y = 2.2;
  const icon = emojiSprite('👊', 2); icon.position.y = 7;
  g.add(r, new THREE.Mesh(new THREE.OctahedronGeometry(0.6, 0), mat(0xfff06a, { emissive: 0xb38f00 })).translateY(5.6), icon);
  return g;
}

// 구름 섬: 발판 두 개와 수정 우리 안의 하늘 코어
export function makeCloud(r, plates) {
  const g = new THREE.Group();
  const white = mat(0xffffff, { emissive: 0x666666 });
  g.add(new THREE.Mesh(new THREE.CylinderGeometry(r, r * 0.8, 1.2, 20), white).translateY(-0.6));
  for (let i = 0; i < 16; i++) {
    const a = (i / 16) * Math.PI * 2, puff = new THREE.Mesh(new THREE.IcosahedronGeometry(3 + (i % 3), 1), white);
    puff.position.set(Math.cos(a) * (r - 1), -1.8 - (i % 2), Math.sin(a) * (r - 1)); puff.scale.y = 0.6; g.add(puff);
  }
  const plateMeshes = plates.map(p => {
    const m = new THREE.Mesh(new THREE.CylinderGeometry(2, 2.2, 0.3, 10), mat(0x7e57c2, { emissive: 0x000000 }));
    m.position.set(p.x, 0.15, p.z); g.add(m);
    const icon = emojiSprite('👣', 1.6); icon.position.set(p.x, 2.2, p.z); g.add(icon);
    return m;
  });
  const cage = new THREE.Group();
  const bar = mat(0xb39ddb, { emissive: 0x4527a0, transparent: true, opacity: 0.75 });
  for (let i = 0; i < 8; i++) { const a = (i / 8) * Math.PI * 2; cage.add(box(0.25, 4, 0.25, bar, Math.cos(a) * 1.8, 2, Math.sin(a) * 1.8)); }
  cage.add(box(4, 0.3, 4, bar, 0, 4.1, 0));
  const gem = new THREE.Mesh(new THREE.OctahedronGeometry(0.9, 0), mat(0xce93d8, { emissive: 0x7b1fa2 })); gem.position.y = 1.8;
  const beam = new THREE.Mesh(new THREE.CylinderGeometry(0.5, 0.5, 40, 6, 1, true),
    new THREE.MeshBasicMaterial({ color: 0xe1bee7, transparent: true, opacity: 0.3, depthWrite: false }));
  beam.position.y = 20;
  g.add(cage, gem, beam);
  g.userData = { plateMeshes, cage, gem, beam };
  return g;
}

// 디펜스 모드의 적 로봇: 0 꼬마, 1 돌격, 2 방패, 3 폭탄, 4 대장
export function makeEnemy(k) {
  const H = [1.7, 1.9, 2.6, 1.8, 6, 5.5, 6, 4.6, 8][k];
  if (k === 8) { // 로봇 티라노: 쇠로 된 티라노
    const r = asset('T_Rex', { h: H, tint: { LightYellow: 0x78909c, LightGreen: 0x546e7a, Green: 0x37474f, Red: 0xff1744, Black: 0xff1744 } });
    if (r) { r.add(box(1.2, 0.5, 0.3, mat(0xff1744, { emissive: 0xff0000 }), 0, H * 0.55, 1.2)); pose(r, 'walk'); return r; }
  }
  const a = asset('Robot', { h: H, tint: { Main: [0x8d6e63, 0xef6c00, 0x546e7a, 0x212121, 0x6a1b9a, 0xd84315, 0x1565c0, 0x00897b, 0x607d8b][k], Grey: k === 3 || k === 5 ? 0x424242 : 0x9e9e9e } });
  if (a) {
    if (k === 5) a.add(new THREE.Mesh(new THREE.SphereGeometry(0.8, 8, 6), mat(0x212121)).translateY(H + 0.9), box(0.25, 0.25, 0.25, mat(0xff5252, { emissive: 0xff0000 }), 0, H + 1.85, 0));
    if (k === 6) a.add(box(5, 5.4, 0.3, 0x90caf9, 0, 3, 2.2), box(1.2, 1.2, 0.3, 0xffd54f, 0, 3.2, 2.4));
    if (k === 7) a.add(cone(0.4, 1, 0xffeb3b, 0, H + 0.4, 0, 4));
    const red = mat(0xff5252, { emissive: 0xff0000 });
    if (k === 2) a.add(box(2.2, 2.4, 0.16, 0x90caf9, 0, 1.4, 1.0), box(0.5, 0.5, 0.2, 0x1565c0, 0, 1.5, 1.08));
    if (k === 3) a.add(box(0.35, 0.35, 0.35, red, 0, H + 0.25, 0));
    if (k === 4) a.add(cone(0.5, 1.2, 0xffd54f, -0.7, H + 0.5, 0, 4), cone(0.5, 1.2, 0xffd54f, 0.7, H + 0.5, 0, 4), cone(0.5, 1.4, 0xffd54f, 0, H + 0.6, 0, 4));
    pose(a, k === 1 ? 'running' : 'walking');
    return a;
  }
  const kk = k; k = Math.min(k, 4);
  const g = new THREE.Group(), eye = mat(0xff2d2d, { emissive: 0xcc0000 });
  const body = [0x8d6e63, 0xef6c00, 0x546e7a, 0x212121, 0x4a148c][k];
  if (k === 3) {
    g.add(new THREE.Mesh(new THREE.SphereGeometry(0.9, 8, 6), mat(body)).translateY(1.1), box(0.2, 0.5, 0.2, 0x9e9e9e, 0, 2.1, 0),
      box(0.3, 0.3, 0.3, mat(0xff5252, { emissive: 0xff0000 }), 0, 2.45, 0), box(0.8, 0.18, 0.1, eye, 0, 1.2, 0.86),
      box(0.3, 0.4, 0.5, 0x424242, -0.45, 0.2, 0), box(0.3, 0.4, 0.5, 0x424242, 0.45, 0.2, 0));
  } else {
    g.add(box(1.3, 1.3, 1.0, body, 0, 1.25, 0), box(1.0, 0.8, 0.9, 0x9e9e9e, 0, 2.3, 0), box(0.8, 0.2, 0.08, eye, 0, 2.35, 0.47),
      box(0.4, 0.6, 0.6, 0x37474f, -0.4, 0.3, 0), box(0.4, 0.6, 0.6, 0x37474f, 0.4, 0.3, 0),
      box(0.28, 1.0, 0.28, 0x616161, -0.8, 1.3, 0.1), box(0.28, 1.0, 0.28, 0x616161, 0.8, 1.3, 0.1));
    if (k === 1) g.add(cone(0.35, 0.9, 0xffca28, 0, 2.3, 0.9, 5).rotateX(Math.PI / 2));
    if (k === 2) g.add(box(1.9, 2.2, 0.16, 0x90caf9, 0, 1.4, 0.85), box(0.5, 0.5, 0.2, 0x1565c0, 0, 1.5, 0.92));
    if (k === 4) g.add(cone(0.3, 0.8, 0xffd54f, -0.35, 3.1, 0, 4), cone(0.3, 0.8, 0xffd54f, 0.35, 3.1, 0, 4), box(1.6, 0.3, 1.2, 0xffd54f, 0, 1.9, 0));
  }
  g.scale.setScalar([0.75, 0.85, 1, 0.9, 2.3][k]);
  return g;
}
export function makeBell() {
  const g = new THREE.Group();
  const bell = cone(0.7, 0.9, 0xffc107, 0, 2.5, 0, 8); bell.material = mat(0xffc107, { emissive: 0x6d4c00 });
  g.add(box(0.2, 3.2, 0.2, 0x6d4c41, -0.9, 1.6, 0), box(0.2, 3.2, 0.2, 0x6d4c41, 0.9, 1.6, 0), box(2.2, 0.2, 0.3, 0x6d4c41, 0, 3.2, 0), bell);
  const icon = emojiSprite('🔔', 2); icon.position.y = 4.6; g.add(icon);
  g.userData = { bell, icon };
  return g;
}

// 나무 모델들을 한꺼번에 그리기 위한 재료: [{ geometry, material, matrix }] 묶음을 나무 종류별로 돌려준다
export function treeKinds() {
  const out = [];
  for (const [name, h] of [['Tree2', 5.5], ['Tree3', 5], ['Tree4', 6]]) {
    const a = asset(name, { h, anim: false }); if (!a) continue;
    a.updateMatrixWorld(true);
    const parts = [];
    a.traverse(o => { if (o.isMesh) parts.push({ geometry: o.geometry, material: o.material, matrix: o.matrixWorld.clone() }); });
    out.push(parts);
  }
  return out;
}

// 머리 위 체력바. set(0~1)로 채운다
export function hpBar(w = 1.3) {
  const g = new THREE.Group();
  const bg = new THREE.Sprite(new THREE.SpriteMaterial({ color: 0x222222, depthTest: false })); bg.scale.set(w + 0.1, 0.24, 1);
  const fg = new THREE.Sprite(new THREE.SpriteMaterial({ color: 0x4caf50, depthTest: false })); fg.scale.set(w, 0.16, 1); // 보는 방향과 상관없이 가운데에서 줄어든다
  bg.renderOrder = 10; fg.renderOrder = 11; g.add(bg, fg);
  g.userData.set = f => { f = Math.max(0, Math.min(1, f)); fg.scale.x = Math.max(0.001, w * f); fg.material.color.setHex(f > 0.5 ? 0x4caf50 : f > 0.25 ? 0xffb300 : 0xf44336); };
  return g;
}

// 거대 로봇 강화: 흰 장갑, 금색 뿔, 어깨 장갑, 날개 추진기, 방패를 단다
export function upgradeGiant(g) {
  if (g.userData.upgraded) return; g.userData.upgraded = true;
  const white = 0xf5f5f5, blue = 0x1e4fbf, red = 0xe53935, gold = 0xffd54f;
  g.traverse(o => { if (o.isMesh && o.material.name === 'Main') { o.material = o.material.clone(); o.material.color.set(white); } else if (o.isMesh && o.material.name === 'Grey') { o.material = o.material.clone(); o.material.color.set(blue); } });
  const p = new THREE.Group(), glow = mat(0x69f0ae, { emissive: 0x00e676 });
  const fin = sx => { const c = cone(0.35, 3.2, gold, sx * 1.1, 14.6, 1.0, 4); c.rotation.z = -sx * 0.75; return c; };
  p.add(fin(-1), fin(1), box(0.7, 0.7, 0.5, red, 0, 13.4, 1.9),
    box(3.4, 1.6, 3.2, blue, -4.3, 10.2, 0), box(3.4, 1.6, 3.2, blue, 4.3, 10.2, 0), box(3.6, 0.5, 3.4, gold, -4.3, 11.1, 0), box(3.6, 0.5, 3.4, gold, 4.3, 11.1, 0),
    box(3.2, 2.2, 0.6, red, 0, 8.4, 2.4), box(1.2, 1.2, 0.4, glow, 0, 8.5, 2.75),
    box(1.6, 5, 1.6, white, -2, 9, -2.6), box(1.6, 5, 1.6, white, 2, 9, -2.6), box(0.9, 0.9, 0.9, mat(0xff9100, { emissive: 0xff6d00 }), -2, 6.2, -2.6), box(0.9, 0.9, 0.9, mat(0xff9100, { emissive: 0xff6d00 }), 2, 6.2, -2.6));
  const wing = sx => { const w = box(5.5, 0.4, 2.2, blue, sx * 4.6, 11.6, -3.2); w.rotation.z = sx * 0.55; w.rotation.y = -sx * 0.3; return w; };
  p.add(wing(-1), wing(1), box(0.5, 6, 4.2, red, -6.6, 7, 0.8), box(0.3, 2.6, 2.6, gold, -6.95, 7.4, 0.8));
  g.add(p); g.userData.armorParts = p;
}

// 펫: 주인 색 목도리를 한 아기 랩터
export function makePet(color) {
  const a = asset('Velociraptor', { len: 1.9, tint: { LightBrown: 0xffcc80, Brown: 0x26a69a, Black: 0x263238 } });
  const g = a || new THREE.Group();
  if (!a) g.add(box(0.5, 0.5, 1.1, 0x26a69a, 0, 0.6, 0), box(0.4, 0.4, 0.5, 0x26a69a, 0, 1.0, 0.6));
  const h = new THREE.Box3().setFromObject(g).max.y;
  g.add(box(0.3, 0.1, 0.3, color, 0, h * 0.74, 0.5));
  return g;
}
