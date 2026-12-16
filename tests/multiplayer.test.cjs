// Automated multiplayer test (two simulated remote users, relay path).
// Run: node tests/multiplayer.test.cjs [--delay ms] [--jitter ms] [--duplicate 0..1] [--seed n]
// See tests/README.md.
// star-checkers online relay, finto Firebase semantica RTDB vera, diretto off.
// Partita completa + rivincita doppio consenso (ospite accetta per primo, punte scambiate) giocata fino in fondo.
// Bot: motore estratto da game.js (ENGINE), cpuChoose Normal deterministico con anti-ciclo, click DOM sulle buche.
const { chromium } = require('playwright');
const fs = require('fs'), path = require('path'), http = require('http');
const root = path.join(__dirname, '..');
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.json': 'application/json' };
const server = http.createServer((req, res) => {
  let p = decodeURIComponent(req.url.split('?')[0]); if (p === '/') p = '/index.html';
  fs.readFile(path.join(root, p), (e, d) => { if (e) { res.writeHead(404); res.end(); } else { res.writeHead(200, { 'Content-Type': types[path.extname(p)] || 'text/plain' }); res.end(d); } });
});
const sleep = ms => new Promise(r => setTimeout(r, ms));
const logs = [];
let errCount = 0;
function logErr(s) { errCount++; if (logs.length < 25) logs.push(s); }

// engine estratto
const src = fs.readFileSync(path.join(root, 'game.js'), 'utf8');
const eng = src.slice(src.indexOf('var DIRS'), src.indexOf('/* ENGINE END */'));
const E = new Function(eng + '; return { CELLS, CORNER, playersFor, newBoard, allMoves, homeCount, isDone, cpuChoose, positionsKey };')();
const players = E.playersFor('one');

(async () => {
  await new Promise(r => server.listen(0, r));
  const url = 'http://127.0.0.1:' + server.address().port + '/index.html';
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 900, height: 760 }, reducedMotion: 'reduce' });
  const fake = fs.readFileSync(path.join(__dirname, 'fake-firebase.js'), 'utf8');
  await ctx.addInitScript(() => {
    delete window.RTCPeerConnection;
    try { localStorage.setItem('star-checkers:muted', 'true'); } catch (e) {}
  });
  const __arg=(n,d)=>{const i=process.argv.indexOf('--'+n);return i>=0?+process.argv[i+1]:d;};
  await ctx.addInitScript(o=>{window.__FAKE_FB__=o;},{delay:__arg('delay',0),jitter:__arg('jitter',0),duplicate:__arg('duplicate',0),seed:__arg('seed',12345)});
  await ctx.route('https://www.gstatic.com/firebasejs/**', r => r.fulfill({ status: 200, contentType: 'text/javascript', headers: { 'Access-Control-Allow-Origin': '*' }, body: fake }));
  async function mkPage(name) {
    const p = await ctx.newPage();
    p.on('console', m => { if ((m.type() === 'error' || m.type() === 'warning') && !/AudioContext/.test(m.text())) logErr(name + ' console.' + m.type() + ': ' + m.text()); });
    p.on('pageerror', e => logErr(name + ' PAGEERROR: ' + e.message + (e.stack ? ' | ' + e.stack.split('\n').slice(0, 3).join(' ') : '')));
    await p.goto(url);
    return p;
  }
  const host = await mkPage('HOST'), guest = await mkPage('GUEST');
  await sleep(500);
  await host.click('#btn-online');
  await host.waitForSelector('.ppl-btn.primary', { timeout: 20000 });
  await host.click('.ppl-btn.primary');
  await host.waitForSelector('.ppl-code', { timeout: 30000 });
  const code = (await host.$eval('.ppl-code', e => e.textContent)).trim();
  console.log('CODE', code);
  await guest.click('#btn-online');
  await guest.waitForSelector('.ppl-box .ppl-btn', { timeout: 20000 });
  const btns = await guest.$$('.ppl-box .ppl-btn');
  await btns[1].click();
  await guest.fill('.ppl-input', code);
  await guest.keyboard.press('Enter');
  await sleep(2500);

  const dom = p => p.evaluate(() => {
    const holes = [...document.querySelectorAll('#board .hole')];
    const board = holes.map(h => h.classList.contains('c0') ? 0 : h.classList.contains('c1') ? 1 : h.classList.contains('c2') ? 2 : -1);
    return {
      turn: document.getElementById('hud-turn').textContent,
      score: document.getElementById('hud-score').textContent,
      mode: document.getElementById('hud-mode').textContent,
      result: document.getElementById('result').textContent,
      panel: !document.getElementById('overlay').classList.contains('hidden'),
      panelName: document.getElementById('ov-name').textContent,
      panelText: document.getElementById('ov-text').textContent,
      primary: document.getElementById('ov-primary').textContent,
      holes: holes.length,
      red: board.filter(x => x === 0).length,
      blue: board.filter(x => x === 1).length,
      board,
      lastFrom: holes.findIndex(h => h.classList.contains('last-from')),
      lastTo: holes.findIndex(h => h.classList.contains('last-to')),
    };
  });
  const slim = d => JSON.stringify({ turn: d.turn, score: d.score, result: d.result, panel: d.panel, panelName: d.panelName, primary: d.primary, holes: d.holes, red: d.red, blue: d.blue });
  console.log('join HOST', slim(await dom(host)));
  console.log('join GUEST', slim(await dom(guest)));
  console.log('errors at join', errCount); logs.slice(0, 5).forEach(l => console.log(l));

  const clickHole = (p, i) => p.evaluate(idx => {
    const el = document.querySelector('#board .hole[data-i="' + idx + '"]');
    if (!el) throw new Error('hole ' + idx + ' missing');
    el.click();
  }, i);

  async function playMatch(label, timeoutMs) {
    const t0 = Date.now();
    let moves = 0, firstMover = null, stuck = 0, lastSig = '', maxJumps = 0;
    const seen = [{}, {}];
    while (Date.now() - t0 < timeoutMs) {
      const h = await dom(host), g = await dom(guest);
      if (h.panel && g.panel && /wins/.test(h.turn) && /wins/.test(g.turn)) {
        console.log(label, 'ms', Date.now() - t0, 'moves', moves, 'firstMover', firstMover, 'maxJumps', maxJumps);
        console.log(label, 'HOST', slim(h), '|', h.panelName, '|', h.panelText.replace(/\n/g, ' / '));
        console.log(label, 'GUEST', slim(g), '|', g.panelName, '|', g.panelText.replace(/\n/g, ' / '));
        return { h, g, moves, firstMover };
      }
      const hTurn = !h.panel && /^Your turn/.test(h.turn);
      const gTurn = !g.panel && /^Your turn/.test(g.turn);
      if (hTurn || gTurn) {
        const page = hTurn ? host : guest;
        const d = hTurn ? h : g;
        const color = /Red/.test(d.turn) ? 0 : 1;
        const board = d.board.slice();
        const mv = E.cpuChoose(board, players, color, 1, () => 0, d.lastFrom, d.lastTo, seen[color]);
        if (!mv) { console.log(label, 'NO MOVE', slim(d)); return null; }
        if (mv.jumps > maxJumps) maxJumps = mv.jumps;
        const own = [];
        board.forEach((x, i) => { if (x === color) own.push(i === mv.from ? mv.to : i); });
        const key = E.positionsKey(own);
        seen[color][key] = (seen[color][key] || 0) + 1;
        await clickHole(page, mv.from);
        await sleep(60);
        await clickHole(page, mv.to);
        if (firstMover === null) firstMover = hTurn ? 'host' : 'guest';
        moves++;
        if (moves % 20 === 0) console.log(label, 'move', moves, 'HOST', h.turn, h.score, '|| GUEST', g.turn, g.score, 'errors', errCount);
        await sleep(220);
        continue;
      }
      const sig = JSON.stringify([h.turn, h.score, g.turn, g.score, h.panel, g.panel, h.result, g.result, h.board.join(','), g.board.join(',')]);
      if (sig === lastSig) { if (++stuck > 200) { console.log(label, 'STUCK moves', moves, slim(h), slim(g)); return null; } }
      else { stuck = 0; lastSig = sig; }
      await sleep(150);
    }
    console.log(label, 'TIMEOUT moves', moves, slim(await dom(host)), slim(await dom(guest)));
    return null;
  }

  const m1 = await playMatch('match1', 480000);
  let m2 = null, rematchStarted = false;
  if (m1) {
    await guest.click('#ov-primary'); // guest accepts first
    await sleep(800);
    const gWait = await dom(guest);
    console.log('rematch guest waiting panel:', gWait.panel, '|', gWait.panelName, '|', gWait.panelText.replace(/\n/g, ' / '));
    await host.click('#ov-primary');
    for (let i = 0; i < 80 && !rematchStarted; i++) {
      const h = await dom(host), g = await dom(guest);
      rematchStarted = !h.panel && !g.panel
        && h.score === 'Red ★ 0/10 · Blue ◆ 0/10' && g.score === h.score
        && /^Your turn · Red/.test(g.turn) && /^Rival · Red/.test(h.turn)
        && /you are Blue/.test(h.result) // nota: result ospite resta quello precedente finche' non muove (cosmetico)
        && h.red === 10 && h.blue === 10 && g.red === 10 && g.blue === 10;
      if (!rematchStarted) await sleep(300);
    }
    console.log('rematch started (guest Red first, 0-0):', rematchStarted,
      slim(await dom(host)), slim(await dom(guest)), 'errors', errCount);
    if (rematchStarted) m2 = await playMatch('match2', 480000);
  }

  const mirrored = m => m && JSON.stringify(m.h.board) === JSON.stringify(m.g.board)
    && m.h.score === m.g.score && /10\/10/.test(m.h.score);
  const ok = !!(m1 && m2 && rematchStarted && mirrored(m1) && mirrored(m2)
    && m1.firstMover === 'host' && m2.firstMover === 'guest');
  console.log('mirrored complete:', ok,
    'm1 score', m1 && m1.h.score, 'moves', m1 && m1.moves,
    'm2 score', m2 && m2.h.score, 'moves', m2 && m2.moves);
  console.log('ERRORS', errCount);
  logs.slice(0, 20).forEach(l => console.log(l));
  await browser.close();
  server.close();
  process.exit(ok && errCount === 0 ? 0 : 1);
})().catch(e => { console.error('FATAL', e); logs.slice(0, 20).forEach(l => console.log(l)); process.exit(2); });
