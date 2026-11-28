// «АНОМАЛИЯ · ОБОРОНА» — самостоятельная игра.
// Механика перенесена из задания 1 квеста «АНОМАЛИЯ»; сетевой части (комнаты, капитан) здесь нет.
(() => {
'use strict';

const $ = id => document.getElementById(id);
const asset = name => 'assets/' + encodeURIComponent(name);

// ===== Правила и числа =====
// Очки: чем крепче тварь, тем больше награда. Числа совпадают с квестом (TYPES задания 1).
const TYPES = {
  spider:  { hp: 3, points: 30, speed: .046 },
  sphere:  { hp: 1, points: 15, speed: .11  },
  octopus: { hp: 2, points: 20, speed: .067 },
  eye:     { hp: 1, points: 25, speed: .13  }
};
const DURATION = 90;          // длительность раунда, секунд
const MOTHER_SCORE = 100;     // материнская сфера: попадание в раскрытие
const STUN_SECONDS = 5;       // на сколько раскрытие останавливает поток тварей

// Ссылка на квест. Адрес заменить, когда будет готова страница-описание квеста.
const QUEST_URL = 'https://lg603108-ux.github.io/kwest/';
const QUEST_TEXT_MAIN = '«АНОМАЛИЯ» — командный квест на вечеринку или в подарок. От двух человек, каждому нужен телефон.';
const QUEST_TEXT_END = 'В квесте такая оборона длится пять минут и стоит первым из десяти заданий.';

const files = {
  spider:  'mon_spider_move_green.webm',
  sphere:  'boss_sphere_closed_green 1.webm',
  octopus: 'mon_octopus_move_green.webm',
  eye:     'mon_eye_idle_green.webm',
  mother:  'boss_sphere_closed_green.webm'
};
const sfxFiles = {
  impulse: 'sfx_impulse.mp3',
  spider:  'sfx_spider_death.mp3',
  sphere:  'sfx_sphere_death.mp3',
  octopus: 'sfx_octopus_death.mp3',
  eye:     'sfx_eye_death.mp3',
  mother:  'sfx_mother_stun.mp3'
};
// Кадры клипов подрезаны на 10 пикселей внутрь: по периметру остаётся полупрозрачная кромка,
// на телефоне она видна тонкими полосками по границе нарисованного прямоугольника.
const CROPS = {
  spider:  [276, 10, 1230, 1060],
  sphere:  [16, 16, 1888, 1048],
  octopus: [16, 16, 1888, 1048],
  eye:     [560, 48, 779, 983],
  mother:  [527, 10, 864, 1044]
};
const MOTHER_OPEN_START = 1.5, MOTHER_OPEN_END = 2.8;

// ===== Состояние =====
let current = 'home';
let game = null;
let videos = {};
let assetsReady = false;
let assetsPromise = null;
const canvas = $('field');
const ctx = canvas.getContext('2d');
let width = 0, height = 0;

// ===== Звук =====
const pools = {};
function sound(name, volume = 1) {
  let pool = pools[name];
  if (!pool) {
    pool = pools[name] = [];
    const count = name === sfxFiles.impulse ? 4 : 2;
    for (let i = 0; i < count; i++) {
      const a = new Audio(asset(name));
      a.preload = 'auto';
      pool.push(a);
    }
  }
  const free = pool.find(a => a.paused || a.ended);
  if (!free) return null;            // все копии звучат — пропускаем удар, а не обрываем звук
  try {
    free.currentTime = 0;
    free.volume = volume;
    free.play().catch(() => {});
  } catch (e) {}
  return free;
}
const music = new Audio(asset('music_defense_loop.mp3'));
music.loop = true;
music.volume = .45;

function startMusic() { try { music.currentTime = 0; music.play().catch(() => {}); } catch (e) {} }
function stopAudio() {
  Object.values(pools).forEach(p => p.forEach(a => { try { a.pause(); } catch (e) {} }));
  try { music.pause(); } catch (e) {}
}

// ===== Утилиты =====
function store(k, v) { try { localStorage.setItem(k, v); } catch (e) {} }
function read(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
function timeLabel(seconds) {
  const n = Math.max(0, Math.ceil(seconds));
  return String(Math.floor(n / 60)).padStart(2, '0') + ':' + String(n % 60).padStart(2, '0');
}
function toast(text) {
  const t = $('toast');
  t.textContent = text;
  t.style.display = 'block';
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => { t.style.display = 'none'; }, 5000);
}
function screen(id) {
  document.querySelectorAll('.screen').forEach(el => el.classList.toggle('active', el.id === id));
  current = id;
}

// ===== Волны =====
function waveAt(elapsed, duration) { return Math.min(4, Math.max(0, Math.floor(elapsed / (duration / 5)))); }
function chooseType(wave, r = Math.random()) {
  const list = wave === 0 ? [['spider', .8], ['sphere', 1]]
    : wave === 1 ? [['sphere', .5], ['octopus', .8], ['eye', 1]]
    : wave === 2 ? [['spider', .6], ['octopus', .9], ['sphere', 1]]
    : [['spider', .25], ['sphere', .5], ['octopus', .75], ['eye', 1]];
  const hit = list.find(([, limit]) => r < limit);
  return hit ? hit[0] : 'eye';
}
function applyHit(monster) {
  if (monster.dead) return { points: 0, killed: false };
  monster.hp--;
  if (monster.hp <= 0) {
    monster.dead = true;
    return { points: TYPES[monster.type].points, killed: true };
  }
  return { points: 0, killed: false };
}

// ===== Загрузка клипов =====
function loadAssets() {
  if (assetsReady) return Promise.resolve();
  if (assetsPromise) return assetsPromise;      // одна загрузка: повторный вызов не качает клипы заново
  const loaded = {};
  const note = $('loading-note');
  const total = Object.keys(files).length;
  let done = 0;
  const progress = () => {
    if (note && current === 'brief') note.textContent = 'Готовим оборону… ' + done + ' из ' + total;
  };
  assetsPromise = Promise.all(Object.entries(files).map(([key, name]) => new Promise((resolve, reject) => {
    const v = document.createElement('video');
    v.src = asset(name);
    v.muted = true;
    v.loop = true;
    v.playsInline = true;
    v.setAttribute('playsinline', '');
    v.preload = 'auto';
    v.style.cssText = 'position:fixed;left:0;bottom:0;width:4px;height:4px;opacity:.01;pointer-events:none';
    document.body.appendChild(v);
    const timeout = setTimeout(() => reject(new Error(name)), 90000);
    v.onloadeddata = () => { clearTimeout(timeout); done++; progress(); resolve(); };
    v.onerror = () => { clearTimeout(timeout); reject(new Error(name)); };
    loaded[key] = v;
  }))).then(() => {
    videos = loaded;
    assetsReady = true;
  }).catch(err => {
    Object.values(loaded).forEach(v => { v.removeAttribute('src'); v.load(); });
    assetsPromise = null;                        // неудачу не запоминаем: следующий вызов попробует снова
    throw err;
  });
  return assetsPromise;
}

function playSources() {
  return Promise.all(Object.values(videos).map(v => v.play().catch(() => {
    throw new Error('не удалось запустить видео');
  })));
}
function stopMonsters() { Object.values(videos).forEach(v => v.pause()); }

// ===== Отрисовка =====
function resize() {
  const r = canvas.getBoundingClientRect();
  width = r.width || innerWidth;
  height = r.height || innerHeight;
  const dpr = Math.min(devicePixelRatio || 1, 2);
  canvas.width = Math.round(width * dpr);
  canvas.height = Math.round(height * dpr);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
}

// Размер твари считаем от высоты кадра. От ширины он на горизонтальном телефоне
// выходил мелким и приплюснутым: широкий экран давал большую «ширину», а высоты не хватало.
function fieldSize() { return Math.max(110, Math.min(width * .17, height * .34)); }
function bossSize() { return Math.min(height * .72, width * .30); }

function positionMonster(key, x, y, size) {
  const v = videos[key];
  if (!v || v.readyState < 2) return;
  const crop = CROPS[key];
  const scale = size / Math.max(crop[2], crop[3]);
  // только целые пиксели: дробный край давал сглаженную полосу на телефоне
  const dw = Math.round(crop[2] * scale), dh = Math.round(crop[3] * scale);
  const dx = Math.round(x - dw / 2), dy = Math.round(y - dh / 2);
  ctx.drawImage(v, crop[0], crop[1], crop[2], crop[3], dx, dy, dw, dh);
}

function motherCanHit() {
  if (!game || !game.boss || game.elapsed < game.stunnedUntil) return false;
  const t = game.boss.video.currentTime;
  return t >= MOTHER_OPEN_START && t <= MOTHER_OPEN_END && !game.boss.hitThisCycle;
}

function spawn(type, origin = null) {
  const child = !!origin;
  const ground = type === 'spider';
  // Нижнюю дорожку держим выше края: крупная тварь иначе обрезается снизу.
  const lane = .70 + Math.random() * .07;
  game.monsters.push({
    type,
    hp: TYPES[type].hp,
    maxHp: TYPES[type].hp,
    x: origin ? origin.x : .43 + Math.random() * .14,
    y: origin ? origin.y : (ground ? lane : .40 + Math.random() * .12),
    angle: ground ? (Math.random() < .5 ? 0 : Math.PI) : (.25 + Math.random() * .5) * Math.PI,
    age: 0,
    phase: Math.random() * 6,
    dead: false,
    flash: 0,
    child,
    scale: child ? .42 : 1,
    lane,
    vx: (Math.random() - .5) * .3,
    vy: child ? .20 : 0
  });
}

function animateMonster(m, dt) {
  m.age += dt;
  const speed = TYPES[m.type].speed;
  if (m.child && m.age < .65) {
    m.vy += .65 * dt;
    m.x += m.vx * dt;
    m.y += m.vy * dt;
    return;
  }
  if (m.type === 'spider') {
    const direction = Math.cos(m.angle) >= 0 ? 1 : -1;
    m.x += direction * speed * 2.3 * dt;
    m.y += (m.lane - m.y) * Math.min(1, dt * 9);
  } else {
    m.x += Math.cos(m.angle) * speed * 1.5 * dt;
    m.y += Math.sin(m.angle) * speed * 1.5 * dt;
    if (m.type === 'eye') m.angle += Math.sin(m.age * 3 + m.phase) * 1.7 * dt;
    if (m.type === 'octopus') m.x += Math.sin(m.age * 4 + m.phase) * .055 * dt;
  }
}

function drawMonster(m, size) {
  const x = Math.round(m.x * width), y = Math.round(m.y * height);
  const actual = size * m.scale;
  ctx.save();
  ctx.translate(x, y);
  const bob = m.type === 'spider' ? Math.sin(m.age * 17 + m.phase) * actual * .012 : Math.sin(m.age * 7 + m.phase) * actual * .025;
  const tilt = m.type === 'spider' ? Math.sin(m.age * 13 + m.phase) * .025 : Math.sin(m.age * 5 + m.phase) * .06;
  ctx.rotate(tilt);
  if (m.type === 'spider') {
    ctx.save();
    ctx.fillStyle = 'rgba(0,0,0,.28)';
    ctx.beginPath();
    ctx.ellipse(0, actual * .32, actual * .36, actual * .06, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }
  positionMonster(m.type, 0, bob, actual);
  ctx.restore();
}

// ===== Бой =====
function begin(duration = DURATION) {
  if (game) return;
  stopAudio();
  Object.values(videos).forEach(v => { v.currentTime = .12; v.play().catch(() => {}); });
  startMusic();
  screen('battle');
  resize();
  game = {
    duration, elapsed: 0, score: 0, kills: 0, stuns: 0, stunnedUntil: 0,
    monsters: [], sparks: [], spawn: 0, last: performance.now(),
    paused: false, mother: false, boss: null
  };
  $('pause-modal').classList.add('hidden');
  $('boss-tip').classList.add('hidden');
  const street = $('street');
  street.currentTime = 0;
  street.play().catch(() => {});
  $('score').textContent = '0';
  $('clock').textContent = timeLabel(duration);
  requestAnimationFrame(tick);
}

function tick(now) {
  if (!game) return;
  if (game.paused) { game.last = now; requestAnimationFrame(tick); return; }

  const dt = Math.min((now - game.last) / 1000, .1);
  game.last = now;
  game.elapsed += dt;
  if (game.elapsed >= game.duration) { finish(); return; }

  const wave = waveAt(game.elapsed, game.duration);
  const size = fieldSize();

  // появление волн
  game.spawn += dt;
  const interval = [1.3, .85, .95, .7, .85][wave];
  if (wave < 4 && game.spawn >= interval && game.monsters.length < 16 && game.elapsed >= game.stunnedUntil) {
    game.spawn = 0;
    const count = wave === 1 ? 3 : wave === 3 ? 2 : 1;
    for (let i = 0; i < count; i++) spawn(chooseType(wave));
  }

  game.mother = wave === 4;
  $('clock').textContent = timeLabel(game.duration - game.elapsed);
  $('score').textContent = game.score;

  ctx.clearRect(0, 0, width, height);

  // материнская сфера
  if (game.mother) {
    if (!game.boss) {
      game.boss = { video: videos.mother, lastTime: 0, hitThisCycle: false, spawnClock: 0 };
      videos.mother.currentTime = .12;
    }
    positionMonster('mother', width * .5, height * .43, bossSize());
  }

  for (const m of game.monsters) {
    animateMonster(m, dt);
    drawMonster(m, size);

    const x = m.x * width, y = m.y * height, actual = size * m.scale;
    if (m.maxHp > 1) {
      for (let i = 0; i < m.maxHp; i++) {
        ctx.beginPath();
        ctx.arc(x + (i - (m.maxHp - 1) / 2) * 10, y - actual * .32, 3, 0, Math.PI * 2);
        ctx.fillStyle = i < m.hp ? '#43f1de' : '#405c60';
        ctx.fill();
      }
    }
    if (m.flash > 0) {
      m.flash -= dt;
      ctx.strokeStyle = '#dffffb';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(x, y, actual * .3, 0, Math.PI * 2);
      ctx.stroke();
    }
    if (m.x < -.12 || m.x > 1.12 || m.y < -.15 || m.y > 1.15) m.dead = true;
  }
  game.monsters = game.monsters.filter(m => !m.dead);

  // материнская сфера выплёвывает тварей, пока кадр «раскрыта»
  if (game.mother && game.boss) {
    const boss = game.boss, t = boss.video.currentTime;
    if (t < boss.lastTime) boss.hitThisCycle = false;
    boss.lastTime = t;
    if (motherCanHit() && game.elapsed >= game.stunnedUntil) {
      boss.spawnClock += dt;
      if (boss.spawnClock >= .13 && game.monsters.length < 36) {
        boss.spawnClock = 0;
        const types = ['spider', 'sphere', 'octopus', 'eye'];
        const type = types[Math.floor(Math.random() * types.length)];
        const s = bossSize();
        spawn(type, { x: .5 + (Math.random() - .5) * .04, y: .43 + s * .23 / height });
      }
    } else {
      boss.spawnClock = 0;
    }
    $('boss-tip').classList.toggle('hidden', !motherCanHit());
  }

  // искры от попаданий
  for (const s of game.sparks) {
    s.life -= dt;
    ctx.globalAlpha = Math.max(0, s.life / .6);
    ctx.strokeStyle = '#45eee2';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(s.x, s.y, (.6 - s.life) * 70 + 8, 0, Math.PI * 2);
    ctx.stroke();
    if (s.text) {
      ctx.fillStyle = '#30e5dc';
      ctx.font = '700 28px QuestSans, Arial';
      ctx.textAlign = 'center';
      ctx.fillText(s.text, s.x, s.y - 20 - (.6 - s.life) * 35);
    }
    ctx.globalAlpha = 1;
  }
  game.sparks = game.sparks.filter(s => s.life > 0);

  requestAnimationFrame(tick);
}

canvas.addEventListener('pointerdown', e => {
  if (!game || game.paused || e.button > 0) return;
  e.preventDefault();
  const r = canvas.getBoundingClientRect();
  const x = e.clientX - r.left, y = e.clientY - r.top;
  const size = fieldSize();
  let points = 0;
  let hitMonster = false;

  for (let i = game.monsters.length - 1; i >= 0; i--) {
    const m = game.monsters[i];
    if (!m.dead && Math.hypot(x - m.x * width, y - m.y * height) < size * m.scale * .38) {
      hitMonster = true;
      const hit = applyHit(m);
      m.flash = .15;
      points = hit.points;
      if (hit.killed) {
        game.kills++;
        sound(sfxFiles[m.type]);
      }
      break;
    }
  }

  if (!hitMonster && game.mother && motherCanHit()
      && Math.hypot(x - width * .5, y - height * .43) < bossSize() * .35) {
    game.boss.hitThisCycle = true;
    points = MOTHER_SCORE;
    game.stuns++;
    game.stunnedUntil = game.elapsed + STUN_SECONDS;
    sound(sfxFiles.mother);
  }

  game.score += points;
  $('score').textContent = game.score;
  game.sparks.push({ x, y, life: .6, text: points ? '+' + points : '' });
  sound(sfxFiles.impulse, .25);
});

// ===== Пауза и конец раунда =====
function pause() {
  if (!game || game.paused) return;
  game.paused = true;
  Object.values(videos).forEach(v => v.pause());
  $('street').pause();
  stopAudio();
  $('pause-modal').classList.remove('hidden');
}
function resume() {
  if (!game) return;
  game.paused = false;
  Object.entries(videos).forEach(([, v]) => v.play().catch(() => {}));
  startMusic();
  game.last = performance.now();
  $('pause-modal').classList.add('hidden');
  $('street').play().catch(() => {});
}

function finish() {
  const g = game;
  game = null;
  $('clock').textContent = '00:00';
  $('boss-tip').classList.add('hidden');
  stopMonsters();
  $('street').pause();
  stopAudio();
  screen('result');

  const best = Math.max(Number(read('oborona-best') || 0), g.score);
  store('oborona-best', String(best));
  store('oborona-last', JSON.stringify({ score: g.score, kills: g.kills + g.stuns, stuns: g.stuns, at: Date.now() }));

  $('res-score').textContent = g.score;
  $('res-kills').textContent = g.kills + g.stuns;
  $('res-best').textContent = best;
  $('best').textContent = best;
}

document.addEventListener('visibilitychange', () => {
  if (document.hidden && game && !game.paused) pause();
});

// Телефон повернули в вертикаль — ставим бой на паузу (игра горизонтальная).
function onOrientationChange() {
  setTimeout(() => {
    if (!game) return;
    resize();
    if (innerHeight > innerWidth && !game.paused) pause();
  }, 250);
}
window.addEventListener('orientationchange', onOrientationChange);
window.addEventListener('resize', onOrientationChange);

// ===== Экраны и кнопки =====
function questBlock(id, text, linkText) {
  const box = $(id);
  box.innerHTML = '';
  const span = document.createElement('span');
  span.textContent = text;
  const a = document.createElement('a');
  a.href = QUEST_URL;
  a.target = '_blank';
  a.rel = 'noopener';
  a.textContent = linkText;
  box.append(span, a);
}

function goBrief() {
  screen('brief');
  $('loading-note').textContent = assetsReady ? '' : 'Готовим оборону…';
  loadAssets()
    .then(() => { $('loading-note').textContent = ''; })
    .catch(() => { $('loading-note').textContent = 'Не удалось загрузить тварей. Проверьте связь и попробуйте снова.'; });
}

$('play').onclick = goBrief;
$('howto').onclick = goBrief;

$('start').onclick = async () => {
  const btn = $('start');
  btn.disabled = true;
  $('loading-note').textContent = 'Подготовка обороны…';
  try {
    await loadAssets();
    await playSources();
    $('loading-note').textContent = '';
    begin(DURATION);
  } catch (e) {
    $('loading-note').textContent = 'Не удалось загрузить тварей: ' + e.message;
  } finally {
    btn.disabled = false;
  }
};

$('pause').onclick = pause;
$('resume').onclick = resume;
$('quit').onclick = () => {
  const g = game;
  game = null;
  stopMonsters();
  $('street').pause();
  stopAudio();
  $('pause-modal').classList.add('hidden');
  if (g) {
    // досрочный выход — раунд не засчитывается, но счёт показываем
    $('res-score').textContent = g.score;
    $('res-kills').textContent = g.kills + g.stuns;
    $('res-best').textContent = read('oborona-best') || 0;
    screen('result');
  } else {
    screen('home');
  }
};

$('again').onclick = () => {
  if (assetsReady) { begin(DURATION); }
  else { goBrief(); }
};
$('to-menu').onclick = () => screen('home');

// ===== Старт =====
$('street').src = asset('defense_street.mp4');
questBlock('quest-home', QUEST_TEXT_MAIN, 'Подробнее →');
questBlock('quest-result', QUEST_TEXT_END, 'Пройти всей компанией →');
$('best').textContent = read('oborona-best') || 0;
$('clock').textContent = timeLabel(DURATION);

// Отладочные хуки для проверки на устройствах (в интерфейсе их нет).
window.__oborona = {
  state: () => game,
  skipToLastWave: () => { if (game) game.elapsed = game.duration * .81; },
  finishNow: () => { if (game) game.elapsed = game.duration; }
};
})();
