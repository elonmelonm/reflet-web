'use strict';
// Le téléphone tombe, ouvre Reflet, et son image saute sur l'ordinateur. Puis on dessine : les deux écrans montrent la même chose.
// Aucun réseau, aucune donnée gardée.
(() => {
  const $ = s => document.querySelector(s);
  const hero = $('.hero'), space = $('.space'), phone = $('.phone'), pad = $('#pad'), dot = $('.dot'), finger = $('.finger');
  const boards = [pad, $('#pc-canvas')].map(c => c.getContext('2d'));
  const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const W = 1280, H = 600, TOMATE = '#FF5B35', BORDEAUX = '#3B0B20', DRAGEE = '#FFD3E2', FRAMBOISE = '#C2185B';
  const SPRING = 'cubic-bezier(.34,1.56,.64,1)', OUT = 'cubic-bezier(.16,1,.3,1)';

  // ---------- Dessin, identique sur les deux écrans ----------
  const both = f => boards.forEach(f);
  const clear = () => both(g => { g.fillStyle = DRAGEE; g.fillRect(0, 0, W, H); });
  const line = (a, b, color, size = 30) => both(g => { g.strokeStyle = color; g.lineWidth = size; g.lineCap = 'round'; g.beginPath(); g.moveTo(a.x, a.y); g.lineTo(b.x, b.y); g.stroke(); });
  clear();

  let run = 0; // change à chaque relance : les anciennes animations s'arrêtent
  const frame = () => new Promise(requestAnimationFrame);
  const wait = async (ms, id) => { const t = performance.now(); while (performance.now() - t < ms) { await frame(); if (id !== run) throw 0; } };
  const put = (p, o) => { dot.style.left = p.x / W * 100 + '%'; dot.style.top = p.y / H * 100 + '%'; dot.style.opacity = o; };

  const u = x => `M${x} 250v70a42 42 0 0 0 84 0v-70v112`, c = x => `M${x + 78} 268a56 56 0 1 0 0 78`, o = x => `M${x + 56} 250a56 56 0 1 0 1 0`;
  const DRAWINGS = [
    [[BORDEAUX, 'M640 70a230 230 0 1 0 1 0'], [BORDEAUX, 'M560 215v50'], [BORDEAUX, 'M720 215v50'], [TOMATE, 'M510 360c60 110 200 110 260 0']],
    [[TOMATE, c(240)], [TOMATE, o(360)], [TOMATE, u(505)], [BORDEAUX, c(640)], [BORDEAUX, o(760)], [BORDEAUX, u(905)], [FRAMBOISE, 'M1070 170v130'], [FRAMBOISE, 'M1070 362v1']],
    [[TOMATE, 'M400 480C130 300 210 110 330 130c50 8 70 60 70 80c0-20 20-72 70-80c120-20 200 170-70 350'], [BORDEAUX, 'M900 110l58 130l142 14l-107 94l32 139l-125-73l-125 73l32-139l-107-94l142-14z']],
  ];
  const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  const trace = async (d, color, id) => {
    path.setAttribute('d', d); const len = path.getTotalLength(), at = l => path.getPointAtLength(l);
    let l = 0, a = at(0), t = performance.now();
    put(a, 1); line(a, a, color);
    while (l < len) {
      await frame(); if (id !== run) throw 0;
      const now = performance.now(), goal = Math.min(len, l + Math.min(50, now - t) * 1.15); t = now;
      while (l < goal) { l = Math.min(goal, l + 12); const b = at(l); line(a, b, color); a = b; }
      put(a, 1);
    }
  };
  // Effacement par la diagonale du logo.
  const wipe = async id => { const t0 = performance.now(); for (let k = 0; k < 1;) { k = Math.min(1, (performance.now() - t0) / 420); const r = k * (W + H); both(g => { g.fillStyle = DRAGEE; g.beginPath(); g.moveTo(0, 0); g.lineTo(r, 0); g.lineTo(0, r); g.fill(); }); await frame(); if (id !== run) throw 0; } };
  const perform = async id => { for (let i = 0; ; i++) { for (const [color, d] of DRAWINGS[i % DRAWINGS.length]) { await trace(d, color, id); await wait(90, id); } put({ x: W / 2, y: H / 2 }, 0); await wait(1900, id); await wipe(id); await wait(200, id); } };
  const go = f => { const id = ++run; f(id).catch(e => { if (e !== 0) throw e; }); };

  // ---------- Le visiteur dessine ----------
  const INKS = [TOMATE, BORDEAUX, FRAMBOISE]; let ink = 0, last = null, mine = false, idle = 0, live = false;
  // En 3D, le navigateur attribue le toucher tantôt au dessin, tantôt au cadre : seul le cadre écoute, et la position est redressée (téléphone couché).
  const face = $('.face'), glass = $('.screen');
  const at = e => ({ x: W / 2 + (e.offsetY - face.clientHeight / 2) / glass.clientHeight * W, y: H / 2 - (e.offsetX - face.clientWidth / 2) / glass.clientWidth * H });
  face.addEventListener('pointerdown', e => {
    if (!live) return;
    e.preventDefault(); face.setPointerCapture(e.pointerId); clearTimeout(idle); run++;
    if (!mine) { mine = true; clear(); }
    last = at(e); ink = (ink + 1) % INKS.length; line(last, last, INKS[ink]); put(last, 1);
  });
  face.addEventListener('pointermove', e => { if (!last || e.target !== face) return; const p = at(e); line(last, p, INKS[ink]); last = p; put(p, 1); });
  const lift = () => { if (!last) return; last = null; put({ x: W / 2, y: H / 2 }, 0); idle = setTimeout(() => { mine = false; go(async id => { await wipe(id); await perform(id); }); }, 7000); };
  face.addEventListener('pointerup', lift); face.addEventListener('pointercancel', lift);

  // ---------- Le saut ----------
  const pose = (x, y, z, rx, ry, rz, s) => `translate3d(${x}cqw, ${y}cqw, ${z}cqw) rotateX(${rx}deg) rotateY(${ry}deg) rotateZ(${rz}deg) scale(${s})`;
  const UP = pose(0, -120, 40, 50, -330, -50, 1), STAND = pose(-8, 2, 24, 7, -20, 5, 1), CROUCH = pose(-8, 6, 20, 20, -16, 3, .95), LEAP = pose(-12, -9, 34, -8, 12, -48, 1.02), LYING = pose(-19, 12, 16, 12, 16, -94, .92);
  let anims = [];
  const play = (el, frames, options) => { const a = el.animate(frames, { fill: 'both', ...options }); anims.push(a); return a; };
  const add = (cls, style) => { const n = document.createElement('i'); n.className = cls; Object.assign(n.style, style); space.append(n); return n; };
  const tap = (x, y) => play(finger, [{ left: x + '%', top: y + 14 + '%', opacity: 0, transform: 'scale(1.500)' }, { left: x + '%', top: y + '%', opacity: 1, transform: 'scale(1.200)', offset: .55 }, { left: x + '%', top: y + '%', opacity: 1, transform: 'scale(.7)', offset: .75 }, { left: x + '%', top: y + '%', opacity: 0, transform: 'scale(1.600)' }], { duration: 620, easing: 'ease-out' });

  const jump = async id => {
    anims.forEach(a => a.cancel()); anims = []; space.querySelectorAll('.frame, .bit').forEach(n => n.remove());
    live = false; mine = false; last = null; clearTimeout(idle); clear(); put({ x: 0, y: 0 }, 0);
    hero.dataset.state = 'rest'; space.classList.remove('on');
    const shown = $('.s-live'), app = $('.s-app');
    play(shown, [{ opacity: 0 }, { opacity: 0 }], { duration: 1 });
    play($('.pc'), [{ translate: '0 70cqw', opacity: 0 }, { translate: '0 0', opacity: 1 }], { duration: 900, easing: OUT });
    play(phone, [{ transform: UP, easing: 'cubic-bezier(.3,0,.7,1)' }, { transform: CROUCH, offset: .62, easing: 'ease-out' }, { transform: pose(-8, -3, 26, 4, -22, 7, 1.02), offset: .8, easing: 'ease-in-out' }, { transform: STAND }], { duration: 1250, delay: 150 });
    await wait(1500, id);
    tap(39, 85); await wait(430, id);
    play(app, [{ clipPath: 'circle(0% at 38% 88%)' }, { clipPath: 'circle(130% at 38% 88%)' }], { duration: 620, easing: OUT });
    hero.dataset.state = 'wait';
    await wait(1250, id);
    tap(24, 83); await wait(480, id);
    play(phone, [{ transform: STAND, easing: 'ease-in-out' }, { transform: CROUCH, offset: .24, easing: OUT }, { transform: LEAP, offset: .58, easing: 'ease-in' }, { transform: LYING }], { duration: 1150 });
    play(shown, [{ opacity: 0 }, { opacity: 1 }], { duration: 180, delay: 260 });
    await wait(300, id);
    // L'image quitte le téléphone : une traînée d'écrans qui grandissent jusqu'à l'ordinateur.
    [DRAGEE, TOMATE, '#fff', '#FFB08F', DRAGEE, TOMATE].forEach((color, i) => {
      const f = add('frame', { borderColor: color });
      play(f, [{ transform: 'translate3d(-10cqw, 10cqw, 30cqw) rotateZ(-70deg) scale(.45)', opacity: 0 }, { opacity: 1, offset: .2 }, { transform: 'translate3d(6cqw, -20cqw, 34cqw) rotateZ(-24deg) scale(.9)', opacity: 1, offset: .55 }, { transform: 'translate3d(4cqw, -8cqw, 2cqw) rotateY(-7deg) scale(1.420)', opacity: 0 }], { duration: 820, delay: i * 65, easing: 'cubic-bezier(.5,0,.3,1)' }).finished.then(() => f.remove(), () => {});
    });
    await wait(560, id);
    space.classList.add('on'); hero.dataset.state = 'live';
    play($('.pc-screen'), [{ transform: 'none' }, { transform: 'translateZ(-7cqw) scale(.97)', offset: .25 }, { transform: 'none' }], { duration: 620, easing: SPRING });
    for (let i = 0; i < 34; i++) {
      const a = Math.random() * 6.283, r = 22 + Math.random() * 40, x = Math.cos(a) * r, y = Math.sin(a) * r * .6 - 16, s = .5 + Math.random() * 1.1;
      const b = add('bit', { background: [DRAGEE, BORDEAUX, '#fff', '#FFB08F'][i % 4], clipPath: ['polygon(0 0, 0 100%, 100% 100%)', 'polygon(0 0, 100% 0, 100% 100%)', 'circle(50%)'][i % 3] });
      play(b, [{ transform: 'translate3d(0,0,6cqw) scale(0)', opacity: 1, easing: OUT }, { transform: `translate3d(${x}cqw, ${y}cqw, 20cqw) rotate(${r * 9}deg) scale(${s})`, opacity: 1, offset: .42, easing: 'cubic-bezier(.5,0,.9,.6)' }, { transform: `translate3d(${x * 1.25}cqw, ${y + 80}cqw, 20cqw) rotate(${r * 22}deg) scale(${s})`, opacity: 0 }], { duration: 1500 + Math.random() * 700 }).finished.then(() => b.remove(), () => {});
    }
    await wait(620, id); live = true;
    await perform(id);
  };

  $('#replay').addEventListener('click', () => go(jump));
  if (calm) { // Tout est déjà en place, avec un dessin fini.
    live = true; space.classList.add('on'); hero.dataset.state = 'live';
    for (const [color, d] of DRAWINGS[0]) { path.setAttribute('d', d); let a = path.getPointAtLength(0); for (let l = 0, n = path.getTotalLength(); l <= n; l += 8) { const b = path.getPointAtLength(l); line(a, b, color); a = b; } }
    return;
  }
  // La scène suit un peu la souris.
  if (matchMedia('(hover: hover)').matches) hero.addEventListener('pointermove', e => { space.style.setProperty('--mx', (e.clientX / innerWidth - .5).toFixed(3)); space.style.setProperty('--my', (e.clientY / innerHeight - .5).toFixed(3)); });
  go(jump);
})();
