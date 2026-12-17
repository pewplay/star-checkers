// ================================================================
//  STAR CHECKERS — PewPlay
//  Deep redesign: light-wood star on a round tray over a cream
//  marble table, jewel marbles, zero-bar HUD (mode panel top-left,
//  big turn/score scoreboard top-centre, red fullscreen + pause/
//  sound top-right also in the menu, mini ping bottom-left online
//  only). Marbles tapped directly; rules and online unchanged.
//  Original PewPlay game, revised: six-pointed star of 121 holes,
//  ten marbles each, steps and chained jumps over any marble,
//  first to fill the opposite corner wins. The original computer
//  (progress towards the goal tip, Easy/Normal/Hard, Hard looking
//  one move further) and the original 1-rival / 2-rivals races are
//  kept. Added: 2 players on one device and Online with the common
//  lobby. Turn-based with no move clock, so no pewplay-net.js, no
//  latency rule 4a and no lag-test: the host arbitrates every move
//  and broadcasts the authoritative board.
//  Old save keys kept: star-checkers:mode (0 = vs 1, 1 = vs 2),
//  star-checkers:level, star-checkers:stats ({w,games,best}),
//  star-checkers:played, star-checkers:muted (JSON).
// ================================================================
(function () {
  'use strict';
  var GAME_ID = 'star-checkers';
  var LEVELS = ['Easy', 'Normal', 'Hard'];
  var NAMES = ['Red', 'Blue', 'Green'];
  var MARKS = ['★', '◆', '▲'];
  function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }
  function store(k, v) {
    try {
      if (v === undefined) {
        var raw = localStorage.getItem(GAME_ID + ':' + k);
        return raw === null ? null : JSON.parse(raw);
      }
      if (v === null) localStorage.removeItem(GAME_ID + ':' + k);
      else localStorage.setItem(GAME_ID + ':' + k, JSON.stringify(v));
    } catch (e) { return null; }
  }
  var reduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  /* ---------- sound (WebAudio, from code) ---------- */
  var muted = store('muted') === true;
  var AC = null;
  function audio() {
    if (!AC) { try { AC = new (window.AudioContext || window.webkitAudioContext)(); } catch (e) { AC = null; } }
    if (AC && AC.state === 'suspended') AC.resume();
    return AC;
  }
  function tone(freq, dur, type, vol, delay) {
    if (muted) return;
    var ac = audio(); if (!ac) return;
    var o = ac.createOscillator(), g = ac.createGain(), t = ac.currentTime + (delay || 0);
    o.type = type || 'sine'; o.frequency.setValueAtTime(freq, t);
    g.gain.setValueAtTime(vol || 0.06, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g); g.connect(ac.destination); o.start(t); o.stop(t + dur + 0.02);
  }
  function sClick() { tone(660, 0.07, 'triangle', 0.04); }
  function sSelect() { tone(560, 0.05, 'sine', 0.05); }
  function sMove(jumps) {
    tone(jumps > 0 ? 520 : 400, 0.06, 'triangle', 0.09);
    for (var k = 1; k <= jumps; k++) tone(520 + k * 80, 0.05, 'triangle', 0.07, k * 0.11);
  }
  function sBad() { tone(170, 0.08, 'square', 0.05); }
  function sWin() { [392, 523, 659, 784].forEach(function (f, i) { setTimeout(function () { tone(f, 0.2, 'triangle', 0.07); }, i * 110); }); }
  function sLose() { tone(330, 0.28, 'triangle', 0.06); }

  /* ENGINE START — pure rules + computer, no DOM (also used by tests).
     Board is a flat array of 121: -1 empty, else the player index.
     Cells, corners, reach (steps + chained jumps), progress and the
     computer evaluation are the original's. */
  var DIRS = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, -1], [-1, 1]];
  var CELLS = [], INDEX = {};
  for (var q = -8; q <= 8; q++) for (var r = -8; r <= 8; r++) {
    var s = -q - r;
    if (Math.abs(s) > 8) continue;
    var up = q >= -4 && r >= -4 && s >= -4, down = q <= 4 && r <= 4 && s <= 4;
    if (up || down) { INDEX[q + ',' + r] = CELLS.length; CELLS.push([q, r, s]); }
  }
  function at(qq, rr) { var i = INDEX[qq + ',' + rr]; return i === undefined ? -1 : i; }
  var NBR = CELLS.map(function (c) {
    return DIRS.map(function (d) { return at(c[0] + d[0], c[1] + d[1]); });
  });
  function cornerCells(axis, sign) {
    var out = [];
    for (var i = 0; i < CELLS.length; i++) {
      if (sign > 0 ? CELLS[i][axis] >= 5 : CELLS[i][axis] <= -5) out.push(i);
    }
    return out;
  }
  var CORNER = {
    rS: cornerCells(1, 1), rN: cornerCells(1, -1),
    qS: cornerCells(0, 1), qN: cornerCells(0, -1),
    sS: cornerCells(2, 1), sN: cornerCells(2, -1)
  };
  function tipOf(goal) {
    var cells = CORNER[goal], best = cells[0], bd = -1;
    cells.forEach(function (i) {
      var d = Math.max(Math.abs(CELLS[i][0]), Math.abs(CELLS[i][1]), Math.abs(CELLS[i][2]));
      if (d > bd) { bd = d; best = i; }
    });
    return best;
  }
  function hexDist(a, b) {
    return Math.max(Math.abs(CELLS[a][0] - CELLS[b][0]),
      Math.abs(CELLS[a][1] - CELLS[b][1]), Math.abs(CELLS[a][2] - CELLS[b][2]));
  }
  function playersFor(kind) {
    // kind: 'one' (head to head) or 'three' (original vs-2 race)
    if (kind === 'three') {
      return [{ home: 'rS', goal: 'rN' }, { home: 'qS', goal: 'qN' }, { home: 'sS', goal: 'sN' }];
    }
    return [{ home: 'rS', goal: 'rN' }, { home: 'rN', goal: 'rS' }];
  }
  function newBoard(players) {
    var b = new Array(CELLS.length).fill(-1);
    players.forEach(function (p, k) {
      CORNER[p.home].forEach(function (i) { b[i] = k; });
    });
    return b;
  }
  // every destination from i: simple steps + chained jumps (with path)
  function reach(i, b) {
    var res = new Map();
    NBR[i].forEach(function (j) { if (j >= 0 && b[j] < 0) res.set(j, [i, j]); });
    var queue = [[i, [i]]], seen = new Set([i]);
    while (queue.length) {
      var cur = queue.shift(), c = cur[0], p = cur[1];
      for (var d = 0; d < 6; d++) {
        var mid = NBR[c][d];
        if (mid < 0 || b[mid] < 0) continue;
        var land = NBR[mid][d];
        if (land < 0 || b[land] >= 0 || seen.has(land)) continue;
        seen.add(land);
        var np = p.concat(land);
        queue.push([land, np]);
        if (!res.has(land)) res.set(land, np);
      }
    }
    return res;
  }
  function jumpsOf(path) {
    // path holds landings only: a step has hex distance 1, each jump 2
    if (path.length < 2) return 0;
    return hexDist(path[0], path[1]) > 1 ? path.length - 1 : 0;
  }
  function allMoves(b, k) {
    var out = [];
    for (var i = 0; i < CELLS.length; i++) {
      if (b[i] !== k) continue;
      reach(i, b).forEach(function (p, to) {
        out.push({ from: i, to: to, path: p, jumps: jumpsOf(p) });
      });
    }
    return out;
  }
  function homeCount(b, players, k) {
    var n = 0;
    CORNER[players[k].goal].forEach(function (i) { if (b[i] === k) n++; });
    return n;
  }
  function isDone(b, players, k) { return homeCount(b, players, k) === 10; }
  // distance-to-tip and goal membership per goal corner, precomputed:
  // same progress values as the original, just faster to evaluate
  var GOAL_TABLE = {};
  Object.keys(CORNER).forEach(function (g) {
    var tip = tipOf(g), dist = [], inset = [];
    for (var i = 0; i < CELLS.length; i++) {
      dist.push(hexDist(i, tip));
      inset.push(CORNER[g].indexOf(i) >= 0);
    }
    GOAL_TABLE[g] = { dist: dist, inset: inset };
  });
  function progressParts(positions, table) {
    var sum = 0, worst = 0, second = 0, worstCount = 0;
    positions.forEach(function (i) {
      var d = table.dist[i];
      sum += d - (table.inset[i] ? 0.6 : 0);
      if (d > worst) { second = worst; worst = d; worstCount = 1; }
      else if (d === worst) worstCount++;
      else if (d > second) second = d;
    });
    return { sum: sum, worst: worst, second: second, worstCount: worstCount };
  }
  function progressAfter(parts, table, from, to) {
    var sum = parts.sum - table.dist[from] + table.dist[to] +
      (table.inset[from] ? 0.6 : 0) - (table.inset[to] ? 0.6 : 0);
    var worst = (table.dist[from] < parts.worst || parts.worstCount > 1)
      ? Math.max(parts.worst, table.dist[to])
      : Math.max(parts.second, table.dist[to]);
    return sum + worst * 0.6;
  }
  function progress(b, players, k) {
    var positions = [];
    for (var i = 0; i < CELLS.length; i++) if (b[i] === k) positions.push(i);
    var parts = progressParts(positions, GOAL_TABLE[players[k].goal]);
    return parts.sum + parts.worst * 0.6;
  }
  var seenStamp = new Int32Array(CELLS.length), seenToken = 0;
  function destinations(b, i, out) {
    // steps + chained-jump landings from i (no paths; for lookahead)
    var d, j;
    for (d = 0; d < 6; d++) {
      j = NBR[i][d];
      if (j >= 0 && b[j] < 0) out.push(j);
    }
    seenToken++;
    seenStamp[i] = seenToken;
    var queue = [i];
    while (queue.length) {
      var c = queue.shift();
      for (d = 0; d < 6; d++) {
        var mid = NBR[c][d];
        if (mid < 0 || b[mid] < 0) continue;
        var land = NBR[mid][d];
        if (land < 0 || b[land] >= 0 || seenStamp[land] === seenToken) continue;
        seenStamp[land] = seenToken;
        queue.push(land);
        out.push(land);
      }
    }
    return out;
  }
  function positionsKey(positions) {
    return positions.slice().sort(function (a, b) { return a - b; }).join(',');
  }
  function cpuChoose(b, players, k, level, rand, lastFrom, lastTo, seen) {
    rand = rand || Math.random;
    var table = GOAL_TABLE[players[k].goal];
    var positions = [];
    for (var i = 0; i < CELLS.length; i++) if (b[i] === k) positions.push(i);
    var base = progressParts(positions, table);
    var best = null, bv = Infinity;
    var moves = allMoves(b, k);
    for (var m = 0; m < moves.length; m++) {
      var mv = moves[m];
      if (mv.to === lastFrom && mv.from === lastTo) continue; // no immediate undo, as the original
      var v = progressAfter(base, table, mv.from, mv.to);
      // do not leave the goal corner once inside (original penalty)
      if (table.inset[mv.from] && !table.inset[mv.to]) v += 6;
      // anti-cycle: a rival marble trapped in your goal corner can make
      // greedy play oscillate; returning your own marbles to a set of
      // holes they already occupied costs extra each time
      if (seen) {
        var ownKey = positionsKey(positions.map(function (x) {
          return x === mv.from ? mv.to : x;
        }));
        v += 4 * (seen[ownKey] || 0);
      }
      if (level === 2) { b[mv.to] = k; b[mv.from] = -1; }
      if (level === 2) { // also look at the best following move (original Hard)
        var next = v;
        var nbPositions = positions.map(function (x) { return x === mv.from ? mv.to : x; });
        var nbParts = progressParts(nbPositions, table);
        for (var pi = 0; pi < nbPositions.length; pi++) {
          var dests = destinations(b, nbPositions[pi], []);
          for (var di = 0; di < dests.length; di++) {
            var fv = progressAfter(nbParts, table, nbPositions[pi], dests[di]);
            if (fv < next) next = fv;
          }
        }
        v = v * 0.5 + next * 0.5;
      }
      if (level === 2) { b[mv.from] = k; b[mv.to] = -1; }
      v += rand() * (level === 0 ? 3 : 0.2);
      if (v < bv) { bv = v; best = mv; }
    }
    return best;
  }
  /* ENGINE END */

  function $(id) { return document.getElementById(id); }
  var startEl = $('start'), stageEl = $('stage'), boardEl = $('board');
  var resultEl = $('result'), recordEl = $('record'), overlayEl = $('overlay'), ghostEl = $('ghost');
  var hudTurn = $('hud-turn'), hudScore = $('hud-score');
  var hudModeName = $('hud-mode-name'), hudModeSub = $('hud-mode-sub');
  var undoBtn = $('btn-undo'), hintBtn = $('btn-hint'), resignBtn = $('btn-resign');
  var continueBtn = $('btn-continue');

  var level = clamp(store('level') === null ? 1 : store('level'), 0, 2);
  var oppMode = store('mode') === 1 ? 1 : 0; // original: 0 vs 1, 1 vs 2

  var mode = 'cpu';           // cpu | duo | online
  var playing = false, paused = false, panelOpen = false;
  var S = null;               // authoritative state (local modes + online host)
  var G = null;               // guest snapshot view
  var history = [];
  var sel = -1, targets = []; // selected marble + [{to,path,jumps}]
  var hintAt = null;          // {from,to}
  var anim = null;            // {path,color,t}
  var mySlot = 0, redSlot = 0; // online: slot 0 host, 1 guest; redSlot plays Red
  var room = null, stateSeq = 0, appliedSeq = 0, localLock = false;
  var againMe = false, againPeer = false;
  var timers = [], counted = false, resignArmed = false;
  var lastPeerSeen = 0, lastPeerBeat = 0, beatTimer = 0, waitingShown = false, hiddenSince = 0;
  var peerBeatT = 0, rttMs = null;
  var primaryFn = null, secondaryFn = null;
  var cells = [];

  function after(sec, fn) { timers.push({ t: sec, fn: fn }); }
  function xy(i) {
    var xu = Math.sqrt(3) * (CELLS[i][0] + CELLS[i][1] / 2), yu = 1.5 * CELLS[i][1];
    return { x: 50 + xu / 23.38 * 100, y: 50 + yu / 26.6 * 100 };
  }
  function nameOf(k) { return NAMES[k] + ' ' + MARKS[k]; }
  function myColor() {
    if (mode === 'cpu') return 0;
    if (mode === 'online') return mySlot === redSlot ? 0 : 1;
    return -1;
  }
  function view() { return mode === 'online' && room && !room.isHost ? G : S; }
  function myTurn() {
    var v = view();
    if (!v || v.over || !playing || anim) return false;
    if (mode === 'duo') return true;
    return v.turn === myColor();
  }
  function isCpuTurn() {
    return mode === 'cpu' && S && !S.over && S.turn !== 0 &&
      S.finishOrder.indexOf(S.turn) < 0;
  }

  function newState(kind) {
    var players = playersFor(kind);
    return {
      kind: kind, players: players, board: newBoard(players), turn: 0,
      movesArr: players.map(function () { return 0; }), total: 0,
      lastFrom: -1, lastTo: -1, lastPath: [], finishOrder: [], passed: -1,
      over: false, winner: -1, resigned: -1,
      seen: players.map(function () { return {}; })
    };
  }

  /* ---------- core actions (authoritative side) ---------- */
  function applyMove(from, to) {
    if (!S || S.over || anim) return false;
    if (S.board[from] !== S.turn) return false;
    var path = reach(from, S.board).get(to);
    if (!path) return false;
    history.push(JSON.parse(JSON.stringify(S)));
    var mover = S.turn, jumps = jumpsOf(path);
    S.board[to] = mover; S.board[from] = -1;
    S.lastFrom = from; S.lastTo = to; S.lastPath = path;
    S.movesArr[mover]++; S.total++; S.passed = -1;
    if (mode === 'cpu') {
      var own = [];
      for (var bi = 0; bi < S.board.length; bi++) if (S.board[bi] === mover) own.push(bi);
      var key = positionsKey(own);
      S.seen[mover][key] = (S.seen[mover][key] || 0) + 1;
    }
    sel = -1; targets = []; hintAt = null; resignArmed = false;
    sMove(jumps);
    startAnim(path, mover);
    var text = nameOf(mover) + (jumps > 0
      ? ' jumps ' + jumps + (jumps === 1 ? ' marble' : ' marbles in a chain') + '.'
      : ' steps forward.');
    if (isDone(S.board, S.players, mover) && S.finishOrder.indexOf(mover) < 0) {
      S.finishOrder.push(mover);
      text += ' ' + nameOf(mover) + ' fills the opposite corner!';
      if (mode !== 'cpu' || S.finishOrder[0] === 0 ||
          S.finishOrder.length >= S.players.length - 1) {
        finishGame(S.finishOrder[0], text);
        return true;
      }
      text += ' The race for second place goes on.';
    }
    advanceTurn();
    if (S.over) { afterAction(text); return true; }
    if (S.passed >= 0) text += ' ' + nameOf(S.passed) + ' has no move and passes.';
    afterAction(text);
    return true;
  }
  function advanceTurn() {
    var n = S.players.length, tried = 0;
    do {
      S.turn = (S.turn + 1) % n; tried++;
      if (S.finishOrder.indexOf(S.turn) >= 0) continue;
      if (!allMoves(S.board, S.turn).length) {
        if (S.passed < 0) S.passed = S.turn;
        continue;
      }
      return;
    } while (tried <= n * 2);
    // nobody can move: closest to home wins
    var bestK = 0, bestV = Infinity;
    for (var k = 0; k < n; k++) {
      var v = progress(S.board, S.players, k);
      if (v < bestV) { bestV = v; bestK = k; }
    }
    finishGame(bestK, 'No one can move. ' + nameOf(bestK) + ' is closest to home.');
  }
  function finishGame(winner, text) {
    S.over = true; S.winner = winner;
    hintAt = null; resignArmed = false;
    saveContinue();
    if (mode === 'online') broadcast();
    render();
    resultEl.textContent = text;
    countResult();
    if (mode === 'cpu') { if (winner === 0) sWin(); else sLose(); }
    after(anim ? animDuration() + 0.5 : 0.8, gameOverPanel);
  }
  function applyResign(c) {
    if (!S || S.over) return false;
    var winner;
    if (S.players.length === 2) winner = 1 - c;
    else if (S.finishOrder.length) winner = S.finishOrder[0];
    else {
      winner = -1;
      var bestV = Infinity;
      for (var k = 0; k < S.players.length; k++) {
        if (k === c) continue;
        var v = progress(S.board, S.players, k);
        if (v < bestV) { bestV = v; winner = k; }
      }
    }
    S.resigned = c;
    finishGame(winner, nameOf(c) + ' resigns. ' + nameOf(winner) + ' wins the race.');
    return true;
  }
  function countResult() {
    if (counted || mode !== 'cpu' || !S || !S.over) return;
    counted = true;
    var st = store('stats') || { w: 0, games: 0, best: 0 };
    st.games++;
    if (S.winner === 0) {
      st.w++;
      if (!st.best || S.movesArr[0] < st.best) st.best = S.movesArr[0];
    }
    store('stats', st);
  }
  function afterAction(text) {
    saveContinue();
    if (mode === 'online') broadcast();
    render();
    resultEl.textContent = text;
    maybeCpu();
  }
  function maybeCpu() {
    if (!isCpuTurn()) return;
    resultEl.textContent = nameOf(S.turn) + ' is thinking…';
    after(reduced ? 0.3 : 0.65, function () {
      if (!isCpuTurn() || paused || panelOpen) return;
      if (anim) { maybeCpu(); return; }
      var mv = cpuChoose(S.board, S.players, S.turn, level, Math.random, S.lastFrom, S.lastTo, S.seen[S.turn]);
      if (mv) applyMove(mv.from, mv.to);
      else { advanceTurn(); afterAction(nameOf(S.turn) + ' to play.'); }
    });
  }

  /* ---------- marble hop animation ---------- */
  function animDuration() { return anim ? (anim.path.length - 1) * 0.17 : 0; }
  function startAnim(path, color) {
    if (reduced || path.length < 2) { anim = null; return; }
    anim = { path: path, color: color, t: 0 };
    ghostEl.className = 'c' + color;
    ghostEl.querySelector('span').textContent = MARKS[color];
    placeGhost();
  }
  function placeGhost() {
    if (!anim) { ghostEl.classList.add('hidden'); return; }
    var seg = anim.path.length - 1;
    var t = clamp(anim.t, 0, seg), k = Math.min(seg - 1, Math.floor(t)), f = t - k;
    var a = xy(anim.path[k]), b = xy(anim.path[k + 1]);
    var hop = Math.sin(f * Math.PI) * (seg > 1 ? 2.6 : 1.1);
    ghostEl.classList.remove('hidden');
    ghostEl.style.left = (a.x + (b.x - a.x) * f) + '%';
    ghostEl.style.top = (a.y + (b.y - a.y) * f - hop) + '%';
    var sc = 1 + Math.sin(f * Math.PI) * 0.22;
    ghostEl.style.transform = 'translate(-50%,-50%) scale(' + sc + ')';
  }

  /* ---------- continue save (local modes only) ---------- */
  function saveContinue() {
    if (mode === 'online' || !S) return;
    if (S.over) { store('save', null); updateContinue(); return; }
    store('save', { mode: mode, level: level, oppMode: oppMode, S: S, history: history.slice(-80) });
  }
  function updateContinue() {
    var sv = store('save');
    var ok = sv && sv.S && !sv.S.over && (sv.mode === 'cpu' || sv.mode === 'duo');
    continueBtn.classList.toggle('hidden', !ok);
    if (ok) {
      var home = sv.S.players.map(function (p, k) {
        return nameOf(k) + ' ' + homeCount(sv.S.board, sv.S.players, k) + '/10';
      }).join(' · ');
      continueBtn.textContent = 'Continue game · ' + home + ' · move ' + (sv.S.total + 1);
    }
  }

  /* ---------- rendering ---------- */
  function buildBoard() {
    if (cells.length === CELLS.length) return;
    // wooden star backdrop, drawn from the same geometry as the holes
    function starPoints(R, inner) {
      var pts = [];
      for (var k = 0; k < 12; k++) {
        var a = -Math.PI / 2 + k * Math.PI / 6, rr = k % 2 === 0 ? R : R * inner;
        pts.push((116.9 + Math.cos(a) * rr * 10).toFixed(1) + ',' +
                 (133 + Math.sin(a) * rr * 10).toFixed(1));
      }
      return pts.join(' ');
    }
    $('star-poly').setAttribute('points', starPoints(13.15, 0.58));
    $('star-inner').setAttribute('points', starPoints(12.35, 0.58));
    cells = [];
    boardEl.innerHTML = '';
    for (var i = 0; i < CELLS.length; i++) {
      var b = document.createElement('button');
      b.type = 'button'; b.className = 'hole'; b.dataset.i = i;
      var p = xy(i);
      b.style.left = p.x + '%'; b.style.top = p.y + '%';
      var pit = document.createElement('span'); pit.className = 'pit'; b.appendChild(pit);
      var badge = document.createElement('span'); badge.className = 'badge'; b.appendChild(badge);
      b.addEventListener('click', (function (idx, btn) {
        return function () { btn.blur(); humanTap(idx); };
      })(i, b));
      boardEl.appendChild(b);
      cells.push(b);
    }
  }
  function render() {
    var v = view();
    if (!v) return;
    buildBoard();
    var targetMap = {};
    targets.forEach(function (t) { targetMap[t.to] = t; });
    var goalOf = {};
    v.players.forEach(function (p, k) {
      CORNER[p.goal].forEach(function (i) { goalOf[i] = k; });
    });
    for (var i = 0; i < CELLS.length; i++) {
      var b = cells[i], o = v.board[i];
      var cls = 'hole';
      if (goalOf[i] !== undefined) cls += ' goal-' + goalOf[i];
      var showMarble = o >= 0 && !(anim && anim.path[anim.path.length - 1] === i);
      if (showMarble) cls += ' c' + o;
      if (i === sel) cls += ' sel';
      if (targetMap[i]) cls += ' target' + (targetMap[i].jumps > 0 ? ' jump' : '');
      if (i === v.lastTo && !anim) cls += ' last-to';
      if (i === v.lastFrom) cls += ' last-from';
      b.className = cls;
      var marble = b.querySelector('.marble');
      if (showMarble && !marble) {
        marble = document.createElement('span'); marble.className = 'marble';
        b.appendChild(marble);
      } else if (!showMarble && marble) marble.remove();
      if (showMarble && marble) marble.textContent = MARKS[o];
      var badge = b.querySelector('.badge');
      if (badge) badge.textContent = targetMap[i] && targetMap[i].jumps > 0 ? String(targetMap[i].jumps) : '';
      var hm = b.querySelector('.hintmark');
      var isHint = hintAt && (i === hintAt.to || i === hintAt.from);
      if (isHint && !hm) {
        hm = document.createElement('span'); hm.className = 'hintmark'; hm.textContent = '★';
        b.appendChild(hm);
      } else if (!isHint && hm) hm.remove();
      b.setAttribute('aria-label',
        (o >= 0 ? NAMES[o] + ' marble' : 'empty hole') +
        (goalOf[i] !== undefined ? ', ' + NAMES[goalOf[i]] + ' goal corner' : '') +
        (targetMap[i] ? ', legal move' + (targetMap[i].jumps
          ? ', ' + targetMap[i].jumps + (targetMap[i].jumps === 1 ? ' jump' : ' jumps') : ', step') : '') +
        (i === sel ? ', selected' : '') +
        (i === v.lastTo ? ', last move' : ''));
    }
    var home = v.players.map(function (p, k) {
      return nameOf(k) + ' ' + homeCount(v.board, v.players, k) + '/10';
    }).join(' · ');
    hudScore.textContent = home;
    var mine = myTurn();
    hudTurn.textContent = v.over
      ? nameOf(v.winner) + ' wins'
      : mode === 'duo' ? nameOf(v.turn) + ' to play'
      : mine ? 'Your turn · ' + nameOf(v.turn)
      : mode === 'cpu' ? nameOf(v.turn) + ' is thinking…'
      : 'Rival · ' + nameOf(v.turn);
    hudModeName.textContent = mode === 'cpu'
      ? 'vs Computer · ' + LEVELS[level]
      : mode === 'duo' ? '2 players' : 'Online';
    hudModeSub.textContent = mode === 'online'
      ? 'You are ' + nameOf(myColor()) + ' · tap a marble'
      : mode === 'cpu'
        ? (v.players.length === 3 ? '2 rivals' : '1 rival') + ' · tap a marble'
        : 'Tap a marble · chain the jumps';
    var canAct = playing && !v.over && mine && !localLock;
    undoBtn.disabled = !(playing && !v.over && mode !== 'online' && history.length &&
      (mode === 'duo' || (mode === 'cpu' && v.turn === 0 && !anim)));
    undoBtn.classList.toggle('hidden', mode === 'online');
    hintBtn.disabled = !(canAct && mode !== 'online');
    hintBtn.classList.toggle('hidden', mode === 'online');
    resignBtn.disabled = !(playing && !v.over && !anim &&
      (mode === 'duo' || mode === 'online' || (mode === 'cpu' && v.turn === 0)));
    resignBtn.textContent = resignArmed ? 'Tap again to resign' : 'Resign';
    resignBtn.classList.toggle('armed', resignArmed);
  }

  /* ---------- human input ---------- */
  function sendIntent(m) {
    if (!room) return;
    localLock = true; sel = -1; targets = []; render();
    if (!room.sendDirect(m, { reliable: true })) room.send(m.k, m);
  }
  function humanTap(i) {
    if (!playing || paused || panelOpen || localLock) return;
    var v = view();
    if (!v || v.over || anim) return;
    if (!myTurn()) {
      resultEl.textContent = mode === 'cpu'
        ? 'Wait — ' + nameOf(v.turn) + ' is moving.'
        : 'Wait for your rival.';
      sBad(); return;
    }
    var t = null;
    targets.forEach(function (x) { if (x.to === i) t = x; });
    if (t && sel >= 0) {
      var from = sel;
      if (mode === 'online' && room && !room.isHost) {
        sendIntent({ k: 'move', from: from, to: i });
        return;
      }
      applyMove(from, i);
      return;
    }
    if (v.board[i] === v.turn) {
      if (i === sel) { sel = -1; targets = []; render(); return; }
      sel = i;
      targets = [];
      reach(i, v.board).forEach(function (p, to) {
        targets.push({ to: to, path: p, jumps: jumpsOf(p) });
      });
      hintAt = null;
      render();
      if (!targets.length) {
        resultEl.textContent = 'That marble is boxed in — pick another one.';
        sBad();
      } else {
        var best = Math.max.apply(null, targets.map(function (x) { return x.jumps; }));
        resultEl.textContent = best > 0
          ? 'Glowing holes are legal — the badge counts chained jumps (up to ' + best + ').'
          : 'Glowing holes are legal steps.';
        sSelect();
      }
      return;
    }
    if (v.board[i] >= 0) {
      resultEl.textContent = 'That is a ' + NAMES[v.board[i]] + ' marble — move your own ' +
        nameOf(v.turn) + ' marbles.';
      sBad(); return;
    }
    resultEl.textContent = sel >= 0
      ? 'Too far — step to a neighbouring hole, or jump over a marble into the free hole behind it.'
      : 'Tap one of your ' + nameOf(v.turn) + ' marbles first.';
    sBad();
  }
  function humanResign() {
    var v = view();
    if (!playing || paused || panelOpen || !v || v.over || anim) return;
    if (!resignArmed) {
      resignArmed = true; render();
      resultEl.textContent = 'Tap Resign again to give up this race.';
      after(3.5, function () { resignArmed = false; render(); });
      return;
    }
    resignArmed = false;
    if (mode === 'online' && room && !room.isHost) { sendIntent({ k: 'resign' }); return; }
    applyResign(mode === 'duo' ? v.turn : myColor());
  }
  function humanUndo() {
    if (mode === 'online' || !S || S.over || !history.length || paused || panelOpen || anim) return;
    if (mode === 'cpu' && S.turn !== 0) return;
    if (mode === 'duo') {
      S = history.pop();
    } else {
      var popped = 0;
      while (history.length && (popped === 0 || S.turn !== 0)) {
        S = history.pop(); popped++;
      }
    }
    sel = -1; targets = []; hintAt = null; resignArmed = false;
    saveContinue(); render();
    resultEl.textContent = 'Undone. ' + nameOf(S.turn) + ' to play.';
    sClick();
  }
  function humanHint() {
    if (!S || S.over || !myTurn() || mode === 'online') return;
    var mv = cpuChoose(S.board, S.players, S.turn, 2, Math.random, S.lastFrom, S.lastTo, mode === 'cpu' ? S.seen[S.turn] : null);
    if (!mv) return;
    sel = mv.from;
    targets = [];
    reach(mv.from, S.board).forEach(function (p, to) {
      targets.push({ to: to, path: p, jumps: jumpsOf(p) });
    });
    hintAt = { from: mv.from, to: mv.to };
    render();
    resultEl.textContent = 'Hint ★: move the marked marble to the ★ hole' +
      (mv.jumps > 0 ? ' — a chain of ' + mv.jumps + (mv.jumps === 1 ? ' jump.' : ' jumps.') : ' — a simple step.');
    sClick();
  }
  undoBtn.addEventListener('click', function (e) { e.currentTarget.blur(); humanUndo(); });
  hintBtn.addEventListener('click', function (e) { e.currentTarget.blur(); humanHint(); });
  resignBtn.addEventListener('click', function (e) { e.currentTarget.blur(); humanResign(); });

  document.addEventListener('keydown', function (e) {
    if (!playing) return;
    if (e.code === 'Escape' || e.code === 'KeyP') {
      if (e.code === 'Escape' && fsElement()) return; // Esc leaves fullscreen, no pause
      if (panelOpen) { if (mode !== 'online') hidePanel(); }
      else pauseGame();
      return;
    }
    if (panelOpen || paused) return;
    if (e.code === 'KeyZ') { humanUndo(); return; }
    if (e.code === 'KeyH') { humanHint(); return; }
    var dirs = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
    var d = dirs[e.code];
    if (!d) return;
    e.preventDefault();
    buildBoard();
    var cur = cells.indexOf(document.activeElement);
    if (cur < 0) {
      var v = view();
      cur = v && v.lastTo >= 0 ? v.lastTo : 60;
      cells[cur].focus();
      return;
    }
    var a = xy(cur), best = -1, bestScore = Infinity;
    for (var i = 0; i < CELLS.length; i++) {
      if (i === cur) continue;
      var b = xy(i), dx = b.x - a.x, dy = b.y - a.y;
      var along = dx * d[0] + dy * d[1];
      if (along <= 0.5) continue;
      var score = Math.abs(dx * d[1] - dy * d[0]) * 2 + along;
      if (score < bestScore) { bestScore = score; best = i; }
    }
    if (best >= 0) cells[best].focus();
  });

  /* ---------- panels / screens ---------- */
  function showPanel(eyebrow, title, text, primary, pf, secondary, sf) {
    $('ov-title').textContent = eyebrow;
    $('ov-name').textContent = title;
    $('ov-text').textContent = text;
    var p = $('ov-primary'), s = $('ov-secondary');
    p.textContent = primary; s.textContent = secondary;
    primaryFn = pf; secondaryFn = sf;
    /* pp-sec-dup: niente secondo pulsante uguale al primo */
    document.getElementById('ov-secondary').style.display = (!secondary || secondary === primary) ? 'none' : '';
    overlayEl.classList.remove('hidden');
    panelOpen = true;
    p.focus({ preventScroll: true });
  }
  function hidePanel() { overlayEl.classList.add('hidden'); panelOpen = false; paused = false; }
  $('ov-primary').addEventListener('click', function (e) { e.currentTarget.blur(); sClick(); if (primaryFn) primaryFn(); });
  $('ov-secondary').addEventListener('click', function (e) { e.currentTarget.blur(); sClick(); if (secondaryFn) secondaryFn(); });

  function gameOverPanel() {
    var v = view();
    if (!v || !v.over) return;
    var home = v.players.map(function (p, k) {
      return nameOf(k) + ' ' + homeCount(v.board, v.players, k) + '/10 in ' + v.movesArr[k] + ' moves';
    }).join('\n');
    var title;
    if (mode === 'duo') title = NAMES[v.winner] + ' wins';
    else if (v.resigned >= 0 && v.resigned === myColor()) title = 'You resigned';
    else if (v.winner === myColor()) title = 'You win the race!';
    else title = mode === 'cpu' ? NAMES[v.winner] + ' got home first' : 'Rival wins';
    var text = (v.resigned >= 0 ? nameOf(v.resigned) + ' resigned.\n' : '') + home;
    if (mode === 'cpu') {
      var st = store('stats') || { w: 0, games: 0, best: 0 };
      text += '\nWins ' + st.w + ' of ' + st.games +
        (st.best ? ' · fewest moves ' + st.best : '');
    }
    showPanel('Game over', title, text,
      mode === 'online' ? 'Rematch' : 'Play again',
      mode === 'online' ? requestRematch : function () { startLocal(mode); },
      'Main menu', openMenu);
  }
  function pauseGame() {
    if (!playing || panelOpen) return;
    var v = view();
    if (!v || v.over) return;
    if (mode === 'online') {
      showPanel('Paused', 'Star Checkers', 'Online games keep going — your rival can still play.',
        'Resume', hidePanel, 'Leave game', openMenu);
    } else {
      paused = true;
      showPanel('Paused', 'Star Checkers',
        v.players.map(function (p, k) {
          return nameOf(k) + ' ' + homeCount(v.board, v.players, k) + '/10';
        }).join(' · ') + ' · ' + nameOf(v.turn) + ' to play.',
        'Resume', hidePanel, 'Main menu', openMenu);
    }
  }
  function showStage() {
    startEl.classList.add('hidden');
    stageEl.classList.remove('hidden');
    $('hud-mode').classList.remove('hidden');
    $('scoreboard').classList.remove('hidden');
    $('btn-pause').classList.remove('hidden');
    hidePanel();
  }
  function startLocal(m) {
    leaveOnline();
    mode = m; playing = true; paused = false; counted = false; timers = [];
    sel = -1; targets = []; hintAt = null; resignArmed = false; history = []; anim = null;
    ghostEl.classList.add('hidden');
    S = newState(m === 'cpu' && oppMode === 1 ? 'three' : 'one');
    if (m === 'cpu') store('played', (store('played') || 0) + 1);
    showStage();
    saveContinue(); render();
    resultEl.textContent = m === 'duo'
      ? 'Red ★ plays first. Tap a marble, then a glowing hole.'
      : S.players.length === 3
        ? 'You are Red ★, racing Blue ◆ and Green ▲. Tap a marble to see where it can go.'
        : 'You are Red ★. Tap a marble, then a glowing hole — chain jumps to fly.';
  }
  function continueGame() {
    var sv = store('save');
    if (!sv || !sv.S) return;
    leaveOnline();
    mode = sv.mode; level = sv.level; oppMode = sv.oppMode;
    S = sv.S; history = sv.history || [];
    playing = true; paused = false; counted = false; timers = [];
    sel = -1; targets = []; hintAt = null; resignArmed = false; anim = null;
    ghostEl.classList.add('hidden');
    syncSegs();
    showStage(); render();
    resultEl.textContent = 'Welcome back. ' + nameOf(S.turn) + ' to play.';
    maybeCpu();
  }
  function openMenu() {
    leaveOnline();
    playing = false; paused = false; timers = []; anim = null;
    ghostEl.classList.add('hidden');
    hidePanel();
    stageEl.classList.add('hidden');
    $('hud-mode').classList.add('hidden');
    $('scoreboard').classList.add('hidden');
    $('btn-pause').classList.add('hidden');
    syncPing();
    startEl.classList.remove('hidden');
    updateRecord(); updateContinue();
  }
  function updateRecord() {
    var st = store('stats');
    recordEl.textContent = st && st.games
      ? 'Vs Computer — Wins ' + st.w + ' of ' + st.games +
        (st.best ? ' · Fewest moves ' + st.best : '')
      : '';
  }

  /* ---------- online: host arbitrates (turn-based) ---------- */
  function snapshot() {
    return {
      seq: ++stateSeq, kind: S.kind, players: S.players, board: S.board,
      turn: S.turn, movesArr: S.movesArr, total: S.total,
      lastFrom: S.lastFrom, lastTo: S.lastTo, lastPath: S.lastPath,
      finishOrder: S.finishOrder, passed: S.passed,
      over: S.over, winner: S.winner, resigned: S.resigned, redSlot: redSlot
    };
  }
  function broadcast() { if (room) room.replaceState(snapshot()); }
  function hostReceive(m) {
    if (!room || !room.isHost || !S) return;
    var gc = redSlot === 1 ? 0 : 1; // guest slot is 1
    if (m.k === 'again') { againPeer = true; checkRematch(); return; }
    if (S.over) return;
    if (m.k === 'resign') { applyResign(gc); return; }
    if (S.turn !== gc) return; // out of turn
    if (m.k === 'move' && typeof m.from === 'number' && typeof m.to === 'number') {
      if (S.board[m.from | 0] === gc) applyMove(m.from | 0, m.to | 0);
    }
  }
  function applySnapshot(snap) {
    if (!snap || snap.seq <= appliedSeq) return;
    if (room && room.isHost) { appliedSeq = snap.seq; return; }
    var wasOver = G && G.over;
    var prevTotal = G ? G.total : 0;
    appliedSeq = snap.seq; G = snap; redSlot = snap.redSlot;
    localLock = false; sel = -1; targets = []; hintAt = null;
    if (!snap.over) { againMe = false; againPeer = false; if (panelOpen) hidePanel(); }
    if (snap.total > prevTotal && snap.lastPath && snap.lastPath.length > 1) {
      var mover = snap.board[snap.lastTo];
      startAnim(snap.lastPath, mover);
      sMove(jumpsOf(snap.lastPath));
    }
    render();
    if (snap.total === 0 && prevTotal > 0 && !snap.over) {
      resultEl.textContent = 'New game — you are ' + nameOf(myColor()) +
        (snap.turn === myColor() ? ' and play first.' : ', your rival opens.');
    }
    if (snap.total > prevTotal && !snap.over) {
      var jumps = snap.lastPath && snap.lastPath.length > 1 ? jumpsOf(snap.lastPath) : 0;
      resultEl.textContent = 'Rival ' + (jumps > 0
        ? 'jumps ' + jumps + (jumps === 1 ? ' marble.' : ' marbles in a chain.')
        : 'steps forward.') +
        (snap.turn === myColor() ? ' Your turn, ' + nameOf(myColor()) + '.' : '');
    }
    if (snap.over && !wasOver) {
      resultEl.textContent = snap.resigned >= 0
        ? nameOf(snap.resigned) + ' resigns. ' + nameOf(snap.winner) + ' wins the race.'
        : nameOf(snap.winner) + ' fills the opposite corner and wins!';
      if (snap.winner === myColor()) sWin(); else sLose();
      after(anim ? animDuration() + 0.5 : 0.8, gameOverPanel);
    }
  }
  function requestRematch() {
    againMe = true;
    if (room) {
      if (!room.sendDirect({ k: 'again' }, { reliable: true })) room.send('again', { k: 'again' });
    }
    showPanel('Game over', 'Rematch?', 'Waiting for your rival to accept the rematch… Corners swap.',
      'Waiting…', function () {}, 'Leave game', openMenu);
    checkRematch();
  }
  function checkRematch() {
    if (!room || !room.isHost || !againMe || !againPeer) return;
    againMe = false; againPeer = false;
    hidePanel(); counted = false; timers = []; history = [];
    sel = -1; targets = []; hintAt = null; anim = null;
    ghostEl.classList.add('hidden');
    redSlot = 1 - redSlot;
    S = newState('one');
    broadcast(); render();
    resultEl.textContent = redSlot === 0
      ? 'New game — you are Red ★ and play first.'
      : 'New game — you are Blue ◆, your rival opens.';
  }
  function startOnline(r) {
    room = r; mode = 'online'; mySlot = r.isHost ? 0 : 1;
    playing = true; paused = false; counted = false; timers = []; history = [];
    sel = -1; targets = []; hintAt = null; resignArmed = false; localLock = false; anim = null;
    ghostEl.classList.add('hidden');
    againMe = false; againPeer = false;
    stateSeq = 0; appliedSeq = 0; G = null; waitingShown = false;
    redSlot = 0; // host is Red in game one
    peerBeatT = 0; rttMs = null; syncPing();
    lastPeerSeen = performance.now(); lastPeerBeat = 0; beatTimer = 0;
    showStage();
    if (r.isHost) {
      S = newState('one');
      broadcast(); render();
      resultEl.textContent = 'You are Red ★ and play first. Tap a marble, then a glowing hole.';
    } else {
      S = null;
      resultEl.textContent = 'You are Blue ◆. Waiting for the board…';
    }
    r.on('state', function (s) { lastPeerSeen = performance.now(); if (s) applySnapshot(s); });
    function onMsg(m) {
      if (!m || m.mine) return;
      lastPeerSeen = performance.now();
      var d = m.d || m;
      if (!d.k && m.type) d = { k: m.type, from: d.from, to: d.to };
      hostReceive(d);
    }
    r.on('event', onMsg);
    r.on('direct-message', onMsg);
    r.on('players-data', function (all) {
      Object.keys(all || {}).forEach(function (uid) {
        if (uid !== r.uid && all[uid] && all[uid].t && all[uid].t !== lastPeerBeat) {
          lastPeerBeat = all[uid].t; lastPeerSeen = performance.now();
          peerBeatT = all[uid].t;
          if (all[uid].e) {
            var ms = Date.now() - all[uid].e;
            if (ms > 0 && ms < 10000) { rttMs = rttMs === null ? ms : rttMs * 0.7 + ms * 0.3; syncPing(); }
          }
          /* echo each keepalive beat straight back, marked as an
             echo so it is not echoed again: the ping readout then
             measures the real round trip, not the 2s interval */
          if (room && !all[uid].echo) {
            try { room.setMine({ t: Date.now(), e: peerBeatT, echo: 1 }); } catch (e) {}
          }
        }
      });
    });
    r.on('player-left', function () { leftAlone('Your rival left the game.'); });
    r.on('closed', function (ev) { if (ev && ev.reason !== 'left') leftAlone('The game was closed.'); });
  }
  function syncPing() {
    var el = $('ping');
    var show = mode === 'online' && playing && rttMs !== null;
    el.classList.toggle('hidden', !show);
    if (show) {
      $('ping-ms').textContent = Math.round(rttMs) + ' ms';
      el.className = rttMs <= 100 ? '' : rttMs <= 200 ? 'warn' : 'bad';
    }
  }
  function leftAlone(text) {
    if (!playing || mode !== 'online') return;
    showPanel('Online', 'Game over', text, 'Main menu', openMenu, 'Main menu', openMenu);
  }
  function leaveOnline() {
    if (room) { var r = room; room = null; try { r.leave(); } catch (e) {} }
  }

  /* ---------- start screen wiring ---------- */
  function segGroup(selector, attr, apply) {
    document.querySelectorAll(selector).forEach(function (b) {
      b.addEventListener('click', function () {
        apply(+b.dataset[attr]); sClick(); syncSegs(); b.blur();
      });
    });
  }
  function syncSegs() {
    document.querySelectorAll('.seg-btn.lvl').forEach(function (b) {
      var on = +b.dataset.level === level;
      b.classList.toggle('on', on); b.setAttribute('aria-pressed', String(on));
    });
    document.querySelectorAll('.seg-btn.opp').forEach(function (b) {
      var on = +b.dataset.opp === oppMode;
      b.classList.toggle('on', on); b.setAttribute('aria-pressed', String(on));
    });
  }
  segGroup('.seg-btn.lvl', 'level', function (v) { level = v; store('level', v); });
  segGroup('.seg-btn.opp', 'opp', function (v) { oppMode = v; store('mode', v); });
  $('btn-cpu').addEventListener('click', function (e) { e.currentTarget.blur(); sClick(); startLocal('cpu'); });
  $('btn-duo').addEventListener('click', function (e) { e.currentTarget.blur(); sClick(); startLocal('duo'); });
  continueBtn.addEventListener('click', function (e) { e.currentTarget.blur(); sClick(); continueGame(); });
  $('btn-online').addEventListener('click', function (e) {
    e.currentTarget.blur(); sClick();
    if (!window.PewPlayLobby) return;
    window.PewPlayLobby.open({ game: GAME_ID, max: 2, title: 'Play online', gameTitle: 'Star Checkers', onReady: startOnline, onCancel: openMenu });
  });
  $('btn-pause').addEventListener('click', function (e) { e.currentTarget.blur(); pauseGame(); });
  var soundBtn = $('btn-sound');
  function syncSound() {
    soundBtn.setAttribute('aria-pressed', String(!muted));
    soundBtn.setAttribute('aria-label', muted ? 'Sound off' : 'Sound on');
  }
  soundBtn.addEventListener('click', function (e) {
    e.currentTarget.blur(); muted = !muted; store('muted', muted); syncSound();
    if (!muted) sClick();
  });
  syncSegs(); syncSound(); updateRecord(); updateContinue();

  /* fullscreen: red button inside the game, also in the menu.
     Safari iPhone has no element fullscreen: button hidden.
     If the request is refused (iframe) it hides itself. */
  var btnFs = $('btn-fullscreen');
  function fsElement() { return document.fullscreenElement || document.webkitFullscreenElement || null; }
  function fsSupported() {
    var el = document.documentElement;
    return !!((document.fullscreenEnabled || document.webkitFullscreenEnabled) &&
              (el.requestFullscreen || el.webkitRequestFullscreen));
  }
  function syncFs() { btnFs.setAttribute('aria-label', fsElement() ? 'Exit fullscreen' : 'Enter fullscreen'); }
  if (!fsSupported()) btnFs.classList.add('hidden');
  document.addEventListener('fullscreenchange', syncFs);
  document.addEventListener('webkitfullscreenchange', syncFs);
  btnFs.addEventListener('click', function (e) {
    e.currentTarget.blur(); sClick();
    try {
      var pr;
      if (fsElement()) pr = document.exitFullscreen ? document.exitFullscreen() : document.webkitExitFullscreen();
      else {
        var el = document.documentElement;
        pr = el.requestFullscreen ? el.requestFullscreen() : el.webkitRequestFullscreen();
      }
      if (pr && pr.catch) pr.catch(function () { btnFs.classList.add('hidden'); });
    } catch (err) { btnFs.classList.add('hidden'); }
  });

  document.addEventListener('visibilitychange', function () {
    if (document.hidden) {
      hiddenSince = performance.now();
      if (playing && mode !== 'online' && !panelOpen) pauseGame();
    } else hiddenSince = 0;
  });
  window.addEventListener('pagehide', leaveOnline);

  /* ---------- main loop: timers, hop animation, online heartbeat ---------- */
  var last = performance.now();
  function frame(now) {
    requestAnimationFrame(frame);
    var dt = Math.min(0.1, (now - last) / 1000); last = now;
    if (playing && (!paused || mode === 'online')) {
      for (var i = timers.length - 1; i >= 0; i--) {
        timers[i].t -= dt;
        if (timers[i].t <= 0) { var fn = timers[i].fn; timers.splice(i, 1); fn(); }
      }
      if (anim) {
        anim.t += dt / 0.17;
        if (anim.t >= anim.path.length - 1) {
          anim = null;
          ghostEl.classList.add('hidden');
          render();
        } else placeGhost();
      }
    }
    if (mode === 'online' && room && playing) {
      beatTimer -= dt;
      if (beatTimer <= 0) { beatTimer = 2; try { room.setMine({ t: Date.now() }); } catch (e) {} }
      var v = view();
      var silent = (now - lastPeerSeen) / 1000;
      if (silent > 30 && v && !v.over) { leftAlone('Your rival lost the connection or closed the game.'); lastPeerSeen = now; }
      else if (silent > 9 && !panelOpen && v && !v.over && !waitingShown) {
        waitingShown = true;
        showPanel('Online', 'Waiting…', 'Waiting for your rival…', 'Keep waiting', hidePanel, 'Leave game', openMenu);
      }
      if (silent <= 9) waitingShown = false;
      if (hiddenSince && now - hiddenSince > 15000) openMenu();
    }
  }
  requestAnimationFrame(frame);
})();
