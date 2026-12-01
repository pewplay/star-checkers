// ================================================================
//  STAR CHECKERS — PewPlay
//  @bg #1e2230
//  @accent #ff8f3a
//  @files art.js
//  Dama cinese sulla stella da 121 buche: porta le tue dieci biglie
//  nella punta opposta con passi e salti a catena. 2 o 3 giocatori.
// ================================================================
(function () {
  'use strict';
  const { clamp, sfx, store, lerp, easeInOut } = PP;
  const A = PP.art;

  const GAME_ID = 'star-checkers';
  const MODES = [{ label: 'You vs 1', desc: 'Race one computer player' }, { label: 'You vs 2', desc: 'Three players, three corners' }];
  const LEVELS = ['Easy', 'Normal', 'Hard'];
  const DIRS = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, -1], [-1, 1]];
  const COLORS = ['#e8463c', '#2f7fe0', '#2fb35a'];
  const NAMES = ['You', 'Blue', 'Green'];

  // celle della stella in coordinate cubiche (q, r), s = -q-r
  const CELLS = [], INDEX = new Map();
  for (let q = -8; q <= 8; q++) for (let r = -8; r <= 8; r++) {
    const s = -q - r;
    if (Math.abs(s) > 8) continue;
    const up = q >= -4 && r >= -4 && s >= -4, down = q <= 4 && r <= 4 && s <= 4;
    if (up || down) { INDEX.set(q + ',' + r, CELLS.length); CELLS.push([q, r, s]); }
  }
  const at = (q, r) => { const i = INDEX.get(q + ',' + r); return i === undefined ? -1 : i; };
  const NBR = CELLS.map(([q, r]) => DIRS.map(([dq, dr]) => at(q + dq, r + dr)));
  // angoli: 0 basso (r>=5), 1 alto (r<=-5), ecc.
  const CORNER = {
    rS: CELLS.map((c, i) => i).filter(i => CELLS[i][1] >= 5), rN: CELLS.map((c, i) => i).filter(i => CELLS[i][1] <= -5),
    qS: CELLS.map((c, i) => i).filter(i => CELLS[i][0] >= 5), qN: CELLS.map((c, i) => i).filter(i => CELLS[i][0] <= -5),
    sS: CELLS.map((c, i) => i).filter(i => CELLS[i][2] >= 5), sN: CELLS.map((c, i) => i).filter(i => CELLS[i][2] <= -5),
  };
  const TIP = { rN: at(4, -8), qN: at(-8, 4), sN: at(4, 4) };
  const hexDist = (a, b) => { const [q1, r1, s1] = CELLS[a], [q2, r2, s2] = CELLS[b]; return Math.max(Math.abs(q1 - q2), Math.abs(r1 - r2), Math.abs(s1 - s2)); };

  let mode = 0, level = 1;
  let board, players, turn, sel, targets, path, anim, over, moves, thinking, lastFrom, lastTo, finishOrder;
  let geo = {};

  function start() {
    board = new Array(CELLS.length).fill(-1);
    players = mode === 0
      ? [{ home: 'rS', goal: 'rN' }, { home: 'rN', goal: 'rS' }]
      : [{ home: 'rS', goal: 'rN' }, { home: 'qS', goal: 'qN' }, { home: 'sS', goal: 'sN' }];
    players.forEach((p, k) => { p.color = COLORS[k]; for (const i of CORNER[p.home]) board[i] = k; p.tip = tipOf(p.goal); p.moves = 0; });
    turn = 0; sel = -1; targets = []; anim = null; over = false; moves = 0; thinking = 0; lastFrom = lastTo = -1; finishOrder = [];
    store.set('played', store.get('played', 0) + 1);
  }
  function tipOf(goal) {
    const cells = CORNER[goal];
    let best = cells[0], bd = -1;
    for (const i of cells) { const d = Math.max(...CELLS[i].map(Math.abs)); if (d > bd) { bd = d; best = i; } }
    return best;
  }

  // tutte le destinazioni da i: passi semplici + salti a catena (con il percorso)
  function reach(i, b) {
    const res = new Map();
    for (const j of NBR[i]) if (j >= 0 && b[j] < 0) res.set(j, [i, j]);
    const q = [[i, [i]]], seen = new Set([i]);
    while (q.length) {
      const [c, p] = q.shift();
      for (let d = 0; d < 6; d++) {
        const mid = NBR[c][d]; if (mid < 0 || b[mid] < 0) continue;
        const land = NBR[mid][d]; if (land < 0 || b[land] >= 0 || seen.has(land)) continue;
        seen.add(land); const np = p.concat(land); q.push([land, np]);
        if (!res.has(land)) res.set(land, np);
      }
    }
    return res;
  }
  const done = k => CORNER[players[k].goal].every(i => board[i] === k);

  function doMove(from, to, p) {
    board[to] = board[from]; board[from] = -1;
    anim = { path: p.map(i => xy(i)), c: board[to], t: 0, to };
    lastFrom = from; lastTo = to;
    players[turn].moves++; moves++;
    sel = -1; targets = [];
    const jumps = p.length - 2;
    sfx.tone(jumps > 0 ? 520 : 400, 0.05, 'triangle', 0.09);
    for (let k = 1; k <= jumps; k++) setTimeout(() => sfx.tone(520 + k * 80, 0.05, 'triangle', 0.08), k * 110);
    if (done(turn) && !finishOrder.includes(turn)) {
      finishOrder.push(turn);
      if (turn === 0 || finishOrder.length >= players.length - 1) return finish();
    }
    nextTurn();
  }
  function nextTurn() {
    do { turn = (turn + 1) % players.length; } while (finishOrder.includes(turn));
    if (turn !== 0) thinking = 0.6;
  }
  function finish() {
    over = true;
    const win = finishOrder[0] === 0;
    const st = store.get('stats', { w: 0, games: 0, best: 0 });
    st.games++;
    const mine = players[0].moves;
    let rec = false;
    if (win) { st.w++; rec = !st.best || mine < st.best; if (rec) st.best = mine; }
    store.set('stats', st);
    if (win) { sfx.win(); PP.burst(PP.W / 2, PP.H * 0.2, ['#e8463c', '#fff', '#ffd166'], 70, 440, 5, 1.5, 300); } else sfx.lose();
    PP.game.overDelay = 1400;
    PP.result({ title: win ? 'You win the race!' : `${NAMES[finishOrder[0]]} got home first`, score: mine, label: 'your moves', record: rec && win,
      stats: [{ label: 'Best', value: st.best || '–' }, { label: 'Wins', value: st.w }] });
  }

  // ── COMPUTER ────────────────────────────────────
  function progress(k, b) {
    const pl = players[k], goal = new Set(CORNER[pl.goal]);
    let v = 0, worst = 0;
    b.forEach((o, i) => { if (o !== k) return; const d = hexDist(i, pl.tip); v += d; worst = Math.max(worst, d); if (goal.has(i)) v -= 0.6; });
    return v + worst * 0.6;
  }
  function cpuMove() {
    const k = turn, base = progress(k, board);
    let best = null, bv = Infinity;
    for (let i = 0; i < CELLS.length; i++) {
      if (board[i] !== k) continue;
      for (const [to, p] of reach(i, board)) {
        if (to === lastFrom && i === lastTo) continue;
        const b = board.slice(); b[to] = k; b[i] = -1;
        let v = progress(k, b);
        // non uscire dalla punta d'arrivo una volta entrati
        if (CORNER[players[k].goal].includes(i) && !CORNER[players[k].goal].includes(to)) v += 6;
        if (level === 2) { // guarda anche la mossa successiva migliore
          let next = v;
          for (let j = 0; j < CELLS.length; j++) if (b[j] === k) for (const [t2] of reach(j, b)) { const b2 = b.slice(); b2[t2] = k; b2[j] = -1; next = Math.min(next, progress(k, b2)); }
          v = v * 0.5 + next * 0.5;
        }
        if (level === 0) v += Math.random() * 3;
        else v += Math.random() * 0.2;
        if (v < bv) { bv = v; best = [i, to, p]; }
      }
    }
    if (best) doMove(...best); else nextTurn();
    void base;
  }

  // ── GEOMETRIA ───────────────────────────────────
  function layout() {
    const W = PP.W, H = PP.H, top = 54;
    const sz = Math.min((W - 20) / (Math.sqrt(3) * 13.2), (H - top - 14) / (1.5 * 16 + 2.2));
    geo = { W, H, sz, cx: W / 2, cy: top + (H - top) / 2 };
  }
  function xy(i) {
    const [q, r] = CELLS[i], { sz, cx, cy } = geo;
    return { x: cx + sz * Math.sqrt(3) * (q + r / 2), y: cy + sz * 1.5 * r };
  }

  function draw(ctx, W, H) {
    layout();
    // fondo: tavolo scuro
    A.fillTex(ctx, 'leather', { color: '#2b2f42', seed: 9 }, 0, 0, W, H);
    A.vignette(ctx, W, H, 0.6);
    const { sz, cx, cy } = geo;
    // stella di legno chiaro
    const R = sz * 1.5 * 8 + sz * 1.4;
    const star = () => {
      ctx.beginPath();
      for (let k = 0; k < 12; k++) {
        const a = -Math.PI / 2 + k * Math.PI / 6, rr = k % 2 === 0 ? R : R * 0.58;
        ctx.lineTo(cx + Math.cos(a) * rr, cy + Math.sin(a) * rr);
      }
      ctx.closePath();
    };
    A.drop(ctx, 30, 14, 0.6, () => { star(); ctx.fillStyle = '#c9965d'; ctx.fill(); });
    ctx.save(); star(); ctx.clip();
    A.fillTex(ctx, 'wood', { color: '#d4a56b', dark: '#a8743e', rings: 12, seed: 33, warp: 0.9 }, cx - R, cy - R, R * 2, R * 2);
    const g = ctx.createRadialGradient(cx - R * 0.2, cy - R * 0.3, 0, cx, cy, R);
    g.addColorStop(0, 'rgba(255,240,210,.22)'); g.addColorStop(1, 'rgba(60,30,0,.25)'); ctx.fillStyle = g; ctx.fillRect(cx - R, cy - R, R * 2, R * 2);
    // punte colorate dei giocatori (velatura)
    if (players) players.forEach(p => { for (const set of [p.home, p.goal]) for (const i of CORNER[set]) { const q = xy(i); ctx.fillStyle = A.alpha(p.color, set === p.goal ? 0.16 : 0.1); ctx.beginPath(); ctx.arc(q.x, q.y, sz * 0.95, 0, Math.PI * 2); ctx.fill(); } });
    ctx.restore();
    ctx.strokeStyle = 'rgba(60,30,5,.6)'; ctx.lineWidth = 2; star(); ctx.stroke();
    // buche
    const hr = sz * 0.36;
    for (let i = 0; i < CELLS.length; i++) {
      const q = xy(i);
      const hg = ctx.createRadialGradient(q.x, q.y - hr * 0.3, 0, q.x, q.y, hr);
      hg.addColorStop(0, '#3b2410'); hg.addColorStop(1, '#7a5228');
      ctx.fillStyle = hg; ctx.beginPath(); ctx.arc(q.x, q.y, hr, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = 'rgba(255,230,190,.35)'; ctx.lineWidth = 1; ctx.beginPath(); ctx.arc(q.x, q.y + 0.5, hr, 0.1, Math.PI - 0.1); ctx.stroke();
    }
    if (!board) return;
    // destinazioni
    for (const t of targets) { const q = xy(t[0]); ctx.fillStyle = `rgba(255,220,120,${0.55 + 0.25 * Math.sin(PP.time * 6)})`; ctx.beginPath(); ctx.arc(q.x, q.y, hr * 0.75, 0, Math.PI * 2); ctx.fill(); }
    if (lastFrom >= 0 && !anim) { const q = xy(lastFrom); ctx.strokeStyle = 'rgba(255,255,255,.35)'; ctx.setLineDash([3, 3]); ctx.beginPath(); ctx.arc(q.x, q.y, hr * 1.1, 0, Math.PI * 2); ctx.stroke(); ctx.setLineDash([]); }
    // biglie
    const mr = sz * 0.62;
    for (let i = 0; i < CELLS.length; i++) {
      const o = board[i]; if (o < 0 || (anim && anim.to === i)) continue;
      const q = xy(i);
      if (i === sel) A.glow(ctx, q.x, q.y, mr * 2.2, '#ffd166', 0.6);
      A.shadow(ctx, q.x + mr * 0.15, q.y + mr * 0.35, mr * 0.95, mr * 0.55, 0.45);
      A.ball(ctx, q.x, q.y - (i === sel ? 3 : 0), mr, players[o].color);
    }
    if (anim) {
      const seg = anim.path.length - 1, t = clamp(anim.t, 0, seg), k = Math.min(seg - 1, Math.floor(t)), f = easeInOut(t - k);
      const a = anim.path[k], b = anim.path[k + 1];
      const x = lerp(a.x, b.x, f), y = lerp(a.y, b.y, f) - Math.sin(f * Math.PI) * (seg > 1 || anim.path.length > 2 ? sz * 0.9 : sz * 0.3);
      A.shadow(ctx, x, lerp(a.y, b.y, f) + mr * 0.35, mr * 0.9, mr * 0.5, 0.35);
      A.ball(ctx, x, y, mr, players[anim.c].color);
    }
    PP.drawFx();
    // intestazione
    A.ball(ctx, 26, 30, 10, players[turn].color);
    PP.text(over ? 'Game over' : turn === 0 ? (sel >= 0 ? 'Choose where to go' : 'Your move') : `${NAMES[turn]} is thinking…`, 44, 24, 16, '#fff', 'left', 800);
    PP.text(`Moves ${players[0].moves} · ${LEVELS[level]}${finishOrder.length ? ` · ${NAMES[finishOrder[0]]} finished` : ''}`, 44, 43, 11.5, 'rgba(255,255,255,.7)', 'left', 650);
    A.grain(ctx, W, H, 0.04);
  }

  // ── INPUT ───────────────────────────────────────
  function cellAt(p) {
    let best = -1, bd = geo.sz * 0.95;
    for (let i = 0; i < CELLS.length; i++) { const q = xy(i), d = Math.hypot(q.x - p.x, q.y - p.y); if (d < bd) { bd = d; best = i; } }
    return best;
  }
  function pointerDown(p) {
    if (!board || over || turn !== 0 || anim) return;
    const i = cellAt(p); if (i < 0) return;
    const t = targets.find(x => x[0] === i);
    if (t) return doMove(sel, i, t[1]);
    if (board[i] === 0) { sel = i; targets = [...reach(i, board)]; sfx.tone(560, 0.03, 'sine', 0.06); if (!targets.length) PP.floatText('No moves for this marble', p.x, p.y - 20, '#ffd0c0', 13); return; }
    sel = -1; targets = [];
  }
  function update(dt) {
    if (anim) { anim.t += dt * 6.5; if (anim.t >= anim.path.length - 1) anim = null; }
    if (board && !over && turn !== 0 && !anim) { thinking -= dt; if (thinking <= 0) cpuMove(); }
  }

  function demo(n) {
    start();
    const steps = [0, 10, 24, 4][n];
    for (let k = 0; k < steps; k++) { cpuMove(); anim = null; }
    turn = 0; thinking = 99; anim = null;
    if (n === 3) { const i = board.findIndex((o, j) => o === 0 && reach(j, board).size > 2); sel = i; targets = [...reach(i, board)]; }
  }

  function icon(c, S) {
    A.fillTex(c, 'leather', { color: '#2b2f42', seed: 9 }, 0, 0, S, S);
    const cx = S / 2, cy = S / 2, R = S * 0.47;
    c.beginPath(); for (let k = 0; k < 12; k++) { const a = -Math.PI / 2 + k * Math.PI / 6, rr = k % 2 === 0 ? R : R * 0.58; c.lineTo(cx + Math.cos(a) * rr, cy + Math.sin(a) * rr); } c.closePath();
    c.save(); c.clip(); A.fillTex(c, 'wood', { color: '#d4a56b', dark: '#a8743e', rings: 8, seed: 33 }, 0, 0, S, S); c.restore();
    const sz = S * 0.06;
    const P = (q, r) => [cx + sz * Math.sqrt(3) * (q + r / 2), cy + sz * 1.5 * r];
    for (const [q, r] of [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1], [1, -1], [-1, 1]]) { const [x, y] = P(q, r); c.fillStyle = '#5a3a1a'; c.beginPath(); c.arc(x, y, sz * 0.4, 0, 7); c.fill(); }
    A.ball(c, ...P(-1, 0), sz * 0.7, COLORS[0]); A.ball(c, ...P(1, -1), sz * 0.7, COLORS[1]); A.ball(c, ...P(0, 1), sz * 0.7, COLORS[2]); A.ball(c, ...P(1, 0), sz * 0.7, COLORS[0]);
    const tip = P(0, -4); A.ball(c, tip[0], tip[1], sz * 0.75, COLORS[0]);
  }

  PP.run({
    id: GAME_ID,
    title: 'Star Checkers',
    intro: 'Race your ten marbles across the star into the opposite corner.\nStep to a free hole or jump over any marble — chain jumps go a long way.',
    stats: () => { const st = store.get('stats', { w: 0, games: 0, best: 0 }); return [{ label: 'Wins', value: st.w, hi: true }, { label: 'Fewest moves', value: st.best || '–' }, { label: 'Games', value: st.games }]; },
    choices: () => [
      { label: 'Players', style: 'cards', value: mode, options: MODES, onChange: i => { mode = i; store.set('mode', i); } },
      { label: 'Computer', value: level, options: LEVELS, descs: ['Makes casual moves', 'Always heads home', 'Plans its jump chains'], onChange: i => { level = i; store.set('level', i); } },
    ],
    pauseText: () => `${players[0].moves} moves`,
    init() { mode = store.get('mode', 0); level = store.get('level', 1); },
    start, update, draw, pointerDown, demo, icon,
  });
})();
