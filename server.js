const fs = require('fs');
const path = require('path');
const http = require('http');
const express = require('express');
const { WebSocketServer } = require('ws');
const {
  clampBracketSize,
  TEAM_PALETTE,
  createId,
  createDefaultTeams,
  createInitialState,
  normalizeSeeds,
  buildPublicSnapshot,
  moveTeamToSeed,
  performRandomRespin
} = require('./lib/tournament');
const {
  verifySitePassword,
  createAuthToken,
  isValidSiteAuthRequest,
  setAuthCookie,
  clearAuthCookie,
  sanitizeNextPath
} = require('./lib/auth');

const PORT = Number(process.env.PORT) || 3000;
const HOST = process.env.HOST || '0.0.0.0';
const DATA_DIR = path.join(__dirname, 'data');
const STATE_FILE = path.join(DATA_DIR, 'state.json');

function loadState() {
  try {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
    if (fs.existsSync(STATE_FILE)) {
      const raw = fs.readFileSync(STATE_FILE, 'utf8');
      const parsed = JSON.parse(raw);
      if (parsed && Array.isArray(parsed.teams) && parsed.settings) {
        const base = createInitialState();
        return {
          ...base,
          ...parsed,
          settings: {
            ...base.settings,
            ...parsed.settings,
            paymentMethods: {
              ...base.settings.paymentMethods,
              ...(parsed.settings.paymentMethods || {})
            }
          },
          timer: {
            ...base.timer,
            ...(parsed.timer || {})
          },
          teams: normalizeSeeds(parsed.teams)
        };
      }
    }
  } catch (err) {
    console.error('Failed to load state.json, starting fresh:', err.message);
  }
  const initial = createInitialState();
  saveState(initial);
  return initial;
}

function saveState(state) {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
  state.updatedAt = new Date().toISOString();
  fs.writeFileSync(STATE_FILE, JSON.stringify(state, null, 2), 'utf8');
}

let state = loadState();

const app = express();
app.set('trust proxy', 1);
app.use(express.json({ limit: '1mb' }));

const PUBLIC_GET_PATHS = new Set([
  '/overlay',
  '/overlay.html',
  '/view',
  '/view.html',
  '/api/state',
  '/css/winter.css',
  '/js/snow.js',
  '/js/ws-client.js',
  '/js/bracket-render.js',
  '/js/overlay.js',
  '/assets/usi-esports-logo.png',
  '/assets/usi-esports-logo.jpg'
]);

app.get(['/login', '/login.html'], (req, res) => {
  if (isValidSiteAuthRequest(req)) {
    return res.redirect(sanitizeNextPath(req.query.next));
  }
  res.set('Cache-Control', 'no-store');
  return res.sendFile(path.join(__dirname, 'public', 'login.html'));
});

app.get('/api/site-auth/status', (req, res) => {
  res.set('Cache-Control', 'no-store');
  res.json({ authenticated: isValidSiteAuthRequest(req) });
});

app.post('/api/site-login', (req, res) => {
  const provided = typeof req.body?.password === 'string' ? req.body.password : '';
  if (!verifySitePassword(provided)) {
    return res.status(401).json({
      authenticated: false,
      error: 'Incorrect password.'
    });
  }
  const token = createAuthToken();
  setAuthCookie(req, res, token);
  return res.json({ authenticated: true });
});

app.post('/api/site-logout', (req, res) => {
  clearAuthCookie(req, res);
  return res.json({ authenticated: false });
});

app.get('/health', (_req, res) => {
  res.json({ ok: true });
});

function requireSiteAuth(req, res, next) {
  if (
    req.method === 'GET' &&
    !req.path.includes('..') &&
    PUBLIC_GET_PATHS.has(req.path)
  ) {
    return next();
  }

  if (isValidSiteAuthRequest(req)) {
    return next();
  }

  res.set('Cache-Control', 'no-store');

  if (req.path.startsWith('/api/')) {
    return res.status(401).json({
      error: 'Site password required.',
      code: 'SITE_AUTH_REQUIRED'
    });
  }

  if (
    req.method !== 'GET' ||
    /\.(js|mjs|cjs|css|json|map|svg|png|jpg|jpeg|webp|ico|b64|woff2?|ttf)$/i.test(req.path)
  ) {
    return res.status(401).json({
      error: 'Site password required.',
      code: 'SITE_AUTH_REQUIRED'
    });
  }

  const nextTarget = sanitizeNextPath(req.originalUrl || req.url || '/');
  const redirectUrl = nextTarget === '/' ? '/login' : `/login?next=${encodeURIComponent(nextTarget)}`;
  return res.redirect(302, redirectUrl);
}

app.use(requireSiteAuth);

app.get('/assets/usi-esports-logo.jpg', (_req, res, next) => {
  const jpgPath = path.join(__dirname, 'public', 'assets', 'usi-esports-logo.jpg');
  if (fs.existsSync(jpgPath)) return res.sendFile(jpgPath);
  const b64Path = path.join(__dirname, 'public', 'assets', 'usi-esports-logo.b64');
  if (fs.existsSync(b64Path)) {
    const buf = Buffer.from(fs.readFileSync(b64Path, 'utf8').trim(), 'base64');
    res.set('Content-Type', 'image/jpeg');
    return res.send(buf);
  }
  return next();
});

app.use(express.static(path.join(__dirname, 'public')));

app.get('/overlay', (_req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'overlay.html'));
});

app.get('/view', (_req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'view.html'));
});

const server = http.createServer(app);
const wss = new WebSocketServer({ server });

function broadcast(payload) {
  const message = JSON.stringify(payload);
  wss.clients.forEach((client) => {
    if (client.readyState === 1) {
      client.send(message);
    }
  });
}

function broadcastState(extra = {}) {
  const snapshot = buildPublicSnapshot(state);
  broadcast({ type: 'state', state: snapshot, ...extra });
  return snapshot;
}

wss.on('connection', (ws) => {
  ws.isAlive = true;
  ws.on('pong', () => {
    ws.isAlive = true;
  });
  ws.send(JSON.stringify({ type: 'state', state: buildPublicSnapshot(state) }));
});

const heartbeatInterval = setInterval(() => {
  wss.clients.forEach((ws) => {
    if (ws.isAlive === false) return ws.terminate();
    ws.isAlive = false;
    ws.ping();
  });
}, 25000);
heartbeatInterval.unref();

wss.on('close', () => clearInterval(heartbeatInterval));

function requirePin(req, res, next) {
  const configuredPin = (state.settings.adminPin || '').trim();
  if (!configuredPin) return next();
  const provided = String(req.headers['x-admin-pin'] || '').trim();
  if (provided !== configuredPin) {
    return res.status(401).json({
      error: 'Invalid or missing co-host PIN.',
      code: 'PIN_REQUIRED'
    });
  }
  return next();
}

app.get('/api/state', (_req, res) => {
  res.json(buildPublicSnapshot(state));
});

app.post('/api/auth/check', (req, res) => {
  const configuredPin = (state.settings.adminPin || '').trim();
  const provided = String(req.body?.pin || '').trim();
  if (!configuredPin || provided === configuredPin) {
    return res.json({ authorized: true, hasAdminPin: Boolean(configuredPin) });
  }
  return res.status(401).json({ authorized: false, hasAdminPin: true });
});

app.patch('/api/settings', requirePin, (req, res) => {
  const body = req.body || {};
  const s = state.settings;

  if (typeof body.tournamentName === 'string' && body.tournamentName.trim()) {
    s.tournamentName = body.tournamentName.trim().slice(0, 80);
  }
  if (typeof body.subtitle === 'string') {
    s.subtitle = body.subtitle.trim().slice(0, 120);
  }
  if (body.bracketSize !== undefined) {
    const parsedSize = clampBracketSize(body.bracketSize);
    s.bracketSize = parsedSize;
    state.matchWinners = {};
  }
  if (body.respinPrice !== undefined) {
    s.respinPrice = Math.max(0, Number(body.respinPrice) || 0);
  }
  if (body.basePrizePool !== undefined) {
    s.basePrizePool = Math.max(0, Number(body.basePrizePool) || 0);
  }
  if (body.respinPoolPercent !== undefined) {
    const pct = Number(body.respinPoolPercent);
    if (Number.isFinite(pct)) {
      s.respinPoolPercent = Math.max(0, Math.min(100, pct));
    }
  }
  if (body.respinAdjustment !== undefined) {
    s.respinAdjustment = Number(body.respinAdjustment) || 0;
  }
  if (typeof body.paymentInfo === 'string') {
    s.paymentInfo = body.paymentInfo.trim().slice(0, 140);
  }
  if (typeof body.preshowMode === 'boolean') {
    s.preshowMode = body.preshowMode;
  }
  if (body.paymentMethods && typeof body.paymentMethods === 'object') {
    const pm = body.paymentMethods;
    s.paymentMethods = {
      venmo: typeof pm.venmo === 'string' ? pm.venmo.trim().slice(0, 60) : (s.paymentMethods?.venmo || ''),
      cashapp: typeof pm.cashapp === 'string' ? pm.cashapp.trim().slice(0, 60) : (s.paymentMethods?.cashapp || ''),
      paypal: typeof pm.paypal === 'string' ? pm.paypal.trim().slice(0, 80) : (s.paymentMethods?.paypal || ''),
      otherLabel: typeof pm.otherLabel === 'string' ? pm.otherLabel.trim().slice(0, 30) : (s.paymentMethods?.otherLabel || ''),
      otherValue: typeof pm.otherValue === 'string' ? pm.otherValue.trim().slice(0, 80) : (s.paymentMethods?.otherValue || '')
    };
  }
  if (typeof body.paymentLabel === 'string') {
    s.paymentLabel = body.paymentLabel.trim().slice(0, 60);
  }
  if (typeof body.includeRespinsInTotalPot === 'boolean') {
    s.includeRespinsInTotalPot = body.includeRespinsInTotalPot;
  }
  if (typeof body.overlayShowSnow === 'boolean') {
    s.overlayShowSnow = body.overlayShowSnow;
  }
  if (typeof body.overlayShowLights === 'boolean') {
    s.overlayShowLights = body.overlayShowLights;
  }
  if (typeof body.overlayShowTicker === 'boolean') {
    s.overlayShowTicker = body.overlayShowTicker;
  }
  if (typeof body.overlayShowTeamRespins === 'boolean') {
    s.overlayShowTeamRespins = body.overlayShowTeamRespins;
  }
  if (typeof body.adminPin === 'string') {
    s.adminPin = body.adminPin.trim().slice(0, 32);
  }

  saveState(state);
  const snapshot = broadcastState();
  res.json(snapshot);
});

app.post('/api/teams', requirePin, (req, res) => {
  const { name, tag, color, seed, purchasedLabel } = req.body || {};
  if (!name || typeof name !== 'string' || !name.trim()) {
    return res.status(400).json({ error: 'Team name is required.' });
  }
  if (state.teams.length >= 64) {
    return res.status(400).json({ error: 'Maximum of 64 teams reached.' });
  }

  const nextSeed = state.teams.length + 1;
  const newTeam = {
    id: createId('team'),
    name: name.trim().slice(0, 40),
    tag: typeof tag === 'string' && tag.trim()
      ? tag.trim().toUpperCase().slice(0, 5)
      : name.trim().replace(/[^a-zA-Z0-9]/g, '').toUpperCase().slice(0, 4) || 'TEAM',
    color: typeof color === 'string' && /^#[0-9a-fA-F]{6}$/.test(color)
      ? color
      : TEAM_PALETTE[state.teams.length % TEAM_PALETTE.length],
    seed: nextSeed,
    respinCount: 0,
    respinSpent: 0,
    purchasedLabel: typeof purchasedLabel === 'string' ? purchasedLabel.trim().slice(0, 40) : '',
    locked: false
  };

  state.teams.push(newTeam);
  if (seed !== undefined && Number(seed) >= 1 && Number(seed) < nextSeed) {
    moveTeamToSeed(state, newTeam.id, Number(seed), { mode: 'shift', clearWinners: true });
  } else {
    normalizeSeeds(state.teams);
    state.matchWinners = {};
  }

  // Auto-expand bracketSize to match team count if exceeded
  if (state.teams.length > state.settings.bracketSize) {
    state.settings.bracketSize = clampBracketSize(state.teams.length);
  }

  saveState(state);
  const snapshot = broadcastState();
  res.status(201).json(snapshot);
});

app.patch('/api/teams/:id', requirePin, (req, res) => {
  const team = state.teams.find((t) => t.id === req.params.id);
  if (!team) {
    return res.status(404).json({ error: 'Team not found.' });
  }
  const body = req.body || {};

  if (typeof body.name === 'string' && body.name.trim()) {
    team.name = body.name.trim().slice(0, 40);
  }
  if (typeof body.tag === 'string') {
    team.tag = body.tag.trim().toUpperCase().slice(0, 5);
  }
  if (typeof body.color === 'string' && /^#[0-9a-fA-F]{6}$/.test(body.color)) {
    team.color = body.color;
  }
  if (typeof body.purchasedLabel === 'string') {
    team.purchasedLabel = body.purchasedLabel.trim().slice(0, 40);
  }
  if (typeof body.locked === 'boolean') {
    team.locked = body.locked;
  }
  if (body.respinCount !== undefined) {
    team.respinCount = Math.max(0, Math.floor(Number(body.respinCount) || 0));
  }
  if (body.respinSpent !== undefined) {
    team.respinSpent = Math.max(0, Number(body.respinSpent) || 0);
  }
  if (body.seed !== undefined && Number(body.seed) !== team.seed) {
    try {
      moveTeamToSeed(state, team.id, Number(body.seed), {
        mode: body.mode === 'shift' ? 'shift' : 'swap',
        clearWinners: true
      });
    } catch (err) {
      return res.status(400).json({ error: err.message });
    }
  }

  saveState(state);
  const snapshot = broadcastState();
  res.json(snapshot);
});

app.delete('/api/teams/:id', requirePin, (req, res) => {
  const exists = state.teams.some((t) => t.id === req.params.id);
  if (!exists) {
    return res.status(404).json({ error: 'Team not found.' });
  }
  state.teams = state.teams.filter((t) => t.id !== req.params.id);
  normalizeSeeds(state.teams);
  state.matchWinners = {};

  saveState(state);
  const snapshot = broadcastState();
  res.json(snapshot);
});

app.put('/api/rankings', requirePin, (req, res) => {
  const { orderedTeamIds } = req.body || {};
  if (!Array.isArray(orderedTeamIds)) {
    return res.status(400).json({ error: 'orderedTeamIds array is required.' });
  }
  const byId = new Map(state.teams.map((t) => [t.id, t]));
  const reordered = [];
  for (const id of orderedTeamIds) {
    const t = byId.get(id);
    if (t && !reordered.includes(t)) {
      reordered.push(t);
    }
  }
  for (const t of state.teams) {
    if (!reordered.includes(t)) {
      reordered.push(t);
    }
  }
  reordered.forEach((t, idx) => {
    t.seed = idx + 1;
  });
  state.teams = reordered;
  state.matchWinners = {};

  saveState(state);
  const snapshot = broadcastState();
  res.json(snapshot);
});

app.post('/api/respin', requirePin, (req, res) => {
  const { teamId, price, respectLocks } = req.body || {};
  if (!teamId) {
    return res.status(400).json({ error: 'teamId is required.' });
  }

  try {
    const { event } = performRandomRespin(state, teamId, {
      price,
      mode: 'swap',
      respectLocks: Boolean(respectLocks)
    });
    saveState(state);
    const snapshot = buildPublicSnapshot(state);
    broadcast({ type: 'respin_event', event, state: snapshot });
    res.json({ event, state: snapshot });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.post('/api/purchase-move', requirePin, (req, res) => {
  const { teamId, targetSeed, mode, price, purchasedLabel, animate } = req.body || {};
  if (!teamId || targetSeed === undefined) {
    return res.status(400).json({ error: 'teamId and targetSeed are required.' });
  }

  const beforeTeams = state.teams.map((t) => ({
    id: t.id,
    name: t.name,
    tag: t.tag,
    seed: t.seed,
    color: t.color
  }));

  try {
    const result = moveTeamToSeed(state, teamId, Number(targetSeed), {
      mode: mode === 'shift' ? 'shift' : 'swap',
      clearWinners: true
    });
    const updatedTeam = state.teams.find((t) => t.id === teamId);
    const amount = Math.max(0, Number(price) || 0);
    if (amount > 0) {
      updatedTeam.respinCount = (Number(updatedTeam.respinCount) || 0) + 1;
      updatedTeam.respinSpent = (Number(updatedTeam.respinSpent) || 0) + amount;
    }
    if (typeof purchasedLabel === 'string') {
      updatedTeam.purchasedLabel = purchasedLabel.trim().slice(0, 40);
    }

    const eventRecord = {
      id: createId('move'),
      type: 'custom_purchase',
      teamId: updatedTeam.id,
      teamName: updatedTeam.name,
      teamTag: updatedTeam.tag,
      teamColor: updatedTeam.color,
      oldSeed: result.oldSeed,
      newSeed: result.newSeed,
      swappedWithTeamId: result.swappedWith ? result.swappedWith.id : null,
      swappedWithTeamName: result.swappedWith ? result.swappedWith.name : null,
      swappedWithTeamColor: result.swappedWith ? result.swappedWith.color : null,
      amount,
      mode: mode === 'shift' ? 'shift' : 'swap',
      createdAt: new Date().toISOString()
    };

    state.respinHistory = [eventRecord, ...(state.respinHistory || [])].slice(0, 100);
    saveState(state);

    const snapshot = buildPublicSnapshot(state);
    if (animate !== false) {
      broadcast({
        type: 'respin_event',
        event: {
          ...eventRecord,
          candidates: beforeTeams,
          durationMs: 3600
        },
        state: snapshot
      });
    } else {
      broadcast({ type: 'state', state: snapshot });
    }
    res.json({ event: eventRecord, state: snapshot });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.post('/api/shuffle-all', requirePin, (req, res) => {
  const { respectLocks } = req.body || {};
  const teams = normalizeSeeds(state.teams);
  const movable = teams.filter((t) => !(respectLocks && t.locked));
  if (movable.length < 2) {
    return res.status(400).json({ error: 'Need at least 2 unlocked teams to shuffle.' });
  }
  const availableSeeds = movable.map((t) => t.seed);
  for (let i = availableSeeds.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [availableSeeds[i], availableSeeds[j]] = [availableSeeds[j], availableSeeds[i]];
  }
  movable.forEach((t, idx) => {
    t.seed = availableSeeds[idx];
  });
  normalizeSeeds(state.teams);
  state.matchWinners = {};

  saveState(state);
  const snapshot = broadcastState();
  res.json(snapshot);
});

app.post('/api/bracket/winner', requirePin, (req, res) => {
  const { matchId, winnerSide } = req.body || {};
  if (!matchId || typeof matchId !== 'string') {
    return res.status(400).json({ error: 'matchId is required.' });
  }
  if (winnerSide !== 'A' && winnerSide !== 'B' && winnerSide !== null) {
    return res.status(400).json({ error: 'winnerSide must be A, B, or null.' });
  }
  if (winnerSide === null) {
    delete state.matchWinners[matchId];
  } else {
    state.matchWinners[matchId] = winnerSide;
  }
  saveState(state);
  const snapshot = broadcastState();
  res.json(snapshot);
});

app.post('/api/bracket/reset-winners', requirePin, (_req, res) => {
  state.matchWinners = {};
  saveState(state);
  const snapshot = broadcastState();
  res.json(snapshot);
});

app.post('/api/chip-ins', requirePin, (req, res) => {
  const { contributor, amount, note, animate } = req.body || {};
  const numAmount = Number(amount);
  if (!Number.isFinite(numAmount) || numAmount <= 0) {
    return res.status(400).json({ error: 'Amount must be greater than 0.' });
  }
  const entry = {
    id: createId('chip'),
    contributor:
      typeof contributor === 'string' && contributor.trim()
        ? contributor.trim().slice(0, 48)
        : 'Anonymous Supporter',
    amount: Math.round(numAmount * 100) / 100,
    note: typeof note === 'string' ? note.trim().slice(0, 80) : '',
    createdAt: new Date().toISOString()
  };

  state.chipIns = [entry, ...(state.chipIns || [])].slice(0, 200);
  saveState(state);
  const snapshot = buildPublicSnapshot(state);
  if (animate !== false) {
    broadcast({ type: 'chip_in_event', chipIn: entry, state: snapshot });
  } else {
    broadcast({ type: 'state', state: snapshot });
  }
  res.status(201).json(snapshot);
});

app.delete('/api/chip-ins/:id', requirePin, (req, res) => {
  state.chipIns = (state.chipIns || []).filter((c) => c.id !== req.params.id);
  saveState(state);
  const snapshot = broadcastState();
  res.json(snapshot);
});

app.post('/api/demo-teams', requirePin, (req, res) => {
  const count = clampBracketSize(req.body?.count ?? state.settings.bracketSize);
  state.teams = createDefaultTeams(count);
  state.settings.bracketSize = count;
  state.matchWinners = {};
  saveState(state);
  const snapshot = broadcastState();
  res.json(snapshot);
});

app.post('/api/reset-money', requirePin, (_req, res) => {
  state.chipIns = [];
  state.respinHistory = [];
  state.settings.basePrizePool = 0;
  state.settings.respinAdjustment = 0;
  state.teams.forEach((t) => {
    t.respinCount = 0;
    t.respinSpent = 0;
    t.purchasedLabel = '';
  });
  saveState(state);
  const snapshot = broadcastState();
  res.json(snapshot);
});

app.post('/api/reset-respin-log', requirePin, (_req, res) => {
  state.respinHistory = [];
  saveState(state);
  const snapshot = broadcastState();
  res.json(snapshot);
});

app.post('/api/timer', requirePin, (req, res) => {
  const { action, seconds, deltaSeconds, label, visible } = req.body || {};
  if (!state.timer) {
    state.timer = {
      label: 'Re-Spin Window',
      visible: true,
      running: false,
      remainingSeconds: 600,
      targetEndTime: null
    };
  }
  const t = state.timer;

  const getCurrentRemaining = () => {
    if (t.running && t.targetEndTime) {
      return Math.max(0, Math.ceil((Date.parse(t.targetEndTime) - Date.now()) / 1000));
    }
    return Math.max(0, Number(t.remainingSeconds) || 0);
  };

  if (typeof label === 'string') {
    t.label = label.trim().slice(0, 40) || 'Countdown';
  }
  if (typeof visible === 'boolean') {
    t.visible = visible;
  }

  if (action === 'set') {
    const secs = Math.max(0, Math.floor(Number(seconds) || 0));
    t.running = false;
    t.remainingSeconds = secs;
    t.targetEndTime = null;
  } else if (action === 'start') {
    const secs = seconds !== undefined ? Math.max(0, Math.floor(Number(seconds) || 0)) : getCurrentRemaining();
    if (secs > 0) {
      t.remainingSeconds = secs;
      t.running = true;
      t.targetEndTime = new Date(Date.now() + secs * 1000).toISOString();
    } else {
      t.running = false;
      t.remainingSeconds = 0;
      t.targetEndTime = null;
    }
  } else if (action === 'pause') {
    t.remainingSeconds = getCurrentRemaining();
    t.running = false;
    t.targetEndTime = null;
  } else if (action === 'add') {
    const nextSecs = Math.max(0, getCurrentRemaining() + Math.floor(Number(deltaSeconds) || 0));
    t.remainingSeconds = nextSecs;
    if (t.running) {
      if (nextSecs > 0) {
        t.targetEndTime = new Date(Date.now() + nextSecs * 1000).toISOString();
      } else {
        t.running = false;
        t.targetEndTime = null;
      }
    }
  }

  saveState(state);
  const snapshot = broadcastState();
  res.json(snapshot);
});

if (require.main === module) {
  server.listen(PORT, HOST, () => {
    console.log(`USI Memorial Madness Bracket running at http://localhost:${PORT}`);
    console.log(`OBS Overlay URL: http://localhost:${PORT}/overlay`);
    console.log(`Public Viewer URL: http://localhost:${PORT}/view`);
  });
}

module.exports = { app, server };
