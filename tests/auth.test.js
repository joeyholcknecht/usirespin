const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const { WebSocket } = require('ws');
const { server } = require('../server');
const {
  SITE_AUTH_COOKIE,
  verifySitePassword,
  createAuthToken,
  verifyAuthToken,
  sanitizeNextPath
} = require('../lib/auth');

function startTestServer() {
  return new Promise((resolve, reject) => {
    const listener = server.listen(0, '127.0.0.1', () => {
      const addr = listener.address();
      resolve({
        baseUrl: `http://127.0.0.1:${addr.port}`,
        wsUrl: `ws://127.0.0.1:${addr.port}`
      });
    });
    listener.on('error', reject);
  });
}

function stopTestServer() {
  return new Promise((resolve) => {
    server.close(() => resolve());
  });
}

function rawHttpGet(urlStr, headers = {}) {
  return new Promise((resolve, reject) => {
    const req = http.get(urlStr, { headers }, (res) => {
      let body = '';
      res.on('data', (chunk) => { body += chunk; });
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body }));
    });
    req.on('error', reject);
  });
}

test('auth helpers validate password, persistent HMAC tokens, and safe redirects', () => {
  assert.equal(verifySitePassword('IanLovesMen'), true);
  assert.equal(verifySitePassword('ianlovesmen'), false);
  assert.equal(verifySitePassword('wrong'), false);
  assert.equal(verifySitePassword(''), false);

  const token = createAuthToken();
  assert.equal(verifyAuthToken(token), true);
  assert.equal(verifyAuthToken(`${token}tampered`), false);

  const expiredMs = Date.now() - 31 * 24 * 60 * 60 * 1000;
  assert.equal(verifyAuthToken(createAuthToken(expiredMs)), false);

  assert.equal(sanitizeNextPath('/overlay?bg=winter'), '/overlay?bg=winter');
  assert.equal(sanitizeNextPath('https://evil.com'), '/');
  assert.equal(sanitizeNextPath('//evil.com'), '/');
  assert.equal(sanitizeNextPath('/login'), '/');
});

test('dashboard & mutating APIs require password cookie while /overlay, /view, and WS remain public', async (t) => {
  const { baseUrl, wsUrl } = await startTestServer();
  t.after(async () => {
    await stopTestServer();
  });

  // 1. Dashboard routes redirect to /login without auth
  const homeRes = await rawHttpGet(`${baseUrl}/`);
  assert.equal(homeRes.status, 302);
  assert.equal(homeRes.headers.location, '/login');

  const indexRes = await rawHttpGet(`${baseUrl}/index.html`);
  assert.equal(indexRes.status, 302);
  assert.equal(indexRes.headers.location, '/login?next=%2Findex.html');

  // 2. Dashboard JS and mutating admin APIs return 401 without auth
  const dashJsRes = await fetch(`${baseUrl}/js/dashboard.js`);
  assert.equal(dashJsRes.status, 401);

  const settingsRes = await fetch(`${baseUrl}/api/settings`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ tournamentName: 'Hacked' })
  });
  assert.equal(settingsRes.status, 401);
  const settingsErr = await settingsRes.json();
  assert.equal(settingsErr.code, 'SITE_AUTH_REQUIRED');

  const teamPostRes = await fetch(`${baseUrl}/api/teams`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: 'Unauthorized Team' })
  });
  assert.equal(teamPostRes.status, 401);

  // 3. /overlay, /view, /api/state, overlay scripts, and WebSocket load publicly without password
  const overlayRes = await rawHttpGet(`${baseUrl}/overlay?bg=winter`);
  assert.equal(overlayRes.status, 200);
  assert.match(overlayRes.body, /Stream Overlay/);

  const viewRes = await rawHttpGet(`${baseUrl}/view`);
  assert.equal(viewRes.status, 200);
  assert.match(viewRes.body, /Live Winter Bracket/);

  const stateRes = await fetch(`${baseUrl}/api/state`);
  assert.equal(stateRes.status, 200);
  const publicState = await stateRes.json();
  assert.ok(Array.isArray(publicState.teams));

  const overlayJsRes = await fetch(`${baseUrl}/js/overlay.js`);
  assert.equal(overlayJsRes.status, 200);

  const publicWsMsg = await new Promise((resolve, reject) => {
    const ws = new WebSocket(wsUrl);
    ws.on('message', (data) => {
      const parsed = JSON.parse(data.toString());
      ws.close();
      resolve(parsed);
    });
    ws.on('error', reject);
  });
  assert.equal(publicWsMsg.type, 'state');
  assert.ok(publicWsMsg.state);

  // 4. Login page loads cleanly
  const loginPageRes = await fetch(`${baseUrl}/login`);
  assert.equal(loginPageRes.status, 200);
  assert.match(await loginPageRes.text(), /USI Memorial Madness/);

  // 5. Wrong password returns 401 and sets no auth cookie
  const badLogin = await fetch(`${baseUrl}/api/site-login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ password: 'wrong-password' })
  });
  assert.equal(badLogin.status, 401);
  assert.equal(badLogin.headers.get('set-cookie'), null);

  // 6. Correct password returns 200 with persistent HttpOnly cookie
  const goodLogin = await fetch(`${baseUrl}/api/site-login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ password: 'IanLovesMen' })
  });
  assert.equal(goodLogin.status, 200);
  const setCookie = goodLogin.headers.get('set-cookie') || '';
  assert.match(setCookie, new RegExp(`^${SITE_AUTH_COOKIE}=`));
  assert.match(setCookie, /Max-Age=2592000/i);
  assert.match(setCookie, /HttpOnly/i);
  assert.match(setCookie, /Path=\//i);

  const cookiePair = setCookie.split(';')[0];

  // 7. Cookie unlocks dashboard page, dashboard.js, and admin APIs
  const authedHome = await rawHttpGet(`${baseUrl}/`, { Cookie: cookiePair });
  assert.equal(authedHome.status, 200);
  assert.match(authedHome.body, /USI Memorial Madness/);

  const authedDashJs = await fetch(`${baseUrl}/js/dashboard.js`, {
    headers: { Cookie: cookiePair }
  });
  assert.equal(authedDashJs.status, 200);

  const authedAuthCheck = await fetch(`${baseUrl}/api/auth/check`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: cookiePair },
    body: JSON.stringify({ pin: '' })
  });
  assert.equal(authedAuthCheck.status, 200);

  // 8. Logout clears the cookie and locks dashboard again
  const logoutRes = await fetch(`${baseUrl}/api/site-logout`, {
    method: 'POST',
    headers: { Cookie: cookiePair }
  });
  assert.equal(logoutRes.status, 200);
  const clearedCookie = logoutRes.headers.get('set-cookie') || '';
  assert.match(clearedCookie, /Max-Age=0/i);
});
