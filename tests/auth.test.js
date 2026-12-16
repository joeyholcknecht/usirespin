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

test('site password gate blocks unauthenticated routes, issues persistent cookie, and unlocks site + WS', async (t) => {
  const { baseUrl, wsUrl } = await startTestServer();
  t.after(async () => {
    await stopTestServer();
  });

  // 1. Unauthenticated page routes redirect to /login
  const homeRes = await rawHttpGet(`${baseUrl}/`);
  assert.equal(homeRes.status, 302);
  assert.equal(homeRes.headers.location, '/login');

  const overlayRes = await rawHttpGet(`${baseUrl}/overlay?bg=winter`);
  assert.equal(overlayRes.status, 302);
  assert.equal(overlayRes.headers.location, '/login?next=%2Foverlay%3Fbg%3Dwinter');

  const viewRes = await rawHttpGet(`${baseUrl}/view`);
  assert.equal(viewRes.status, 302);
  assert.equal(viewRes.headers.location, '/login?next=%2Fview');

  // 2. Unauthenticated API and gated JS assets return 401
  const apiRes = await fetch(`${baseUrl}/api/state`);
  assert.equal(apiRes.status, 401);
  const apiErr = await apiRes.json();
  assert.equal(apiErr.code, 'SITE_AUTH_REQUIRED');

  const jsRes = await fetch(`${baseUrl}/js/dashboard.js`);
  assert.equal(jsRes.status, 401);

  // 3. Login page & login-screen theme assets load cleanly without auth
  const loginPageRes = await fetch(`${baseUrl}/login`);
  assert.equal(loginPageRes.status, 200);
  const loginHtml = await loginPageRes.text();
  assert.match(loginHtml, /USI Memorial Madness/);

  const cssRes = await fetch(`${baseUrl}/css/winter.css`);
  assert.equal(cssRes.status, 200);

  // 4. Unauthenticated WebSocket connection is rejected
  await assert.rejects(
    () =>
      new Promise((resolve, reject) => {
        const ws = new WebSocket(wsUrl);
        ws.on('open', () => {
          ws.close();
          resolve('opened');
        });
        ws.on('error', (err) => reject(err));
        ws.on('unexpected-response', (_req, res) => {
          reject(new Error(`WS_HTTP_${res.statusCode}`));
        });
      }),
    /WS_HTTP_401|401/
  );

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

  // 7. Cookie grants access to pages, API, JS, and WebSocket
  const authedHome = await rawHttpGet(`${baseUrl}/`, { Cookie: cookiePair });
  assert.equal(authedHome.status, 200);
  assert.match(authedHome.body, /USI Memorial Madness/);

  const authedOverlay = await rawHttpGet(`${baseUrl}/overlay`, { Cookie: cookiePair });
  assert.equal(authedOverlay.status, 200);

  const authedApi = await fetch(`${baseUrl}/api/state`, {
    headers: { Cookie: cookiePair }
  });
  assert.equal(authedApi.status, 200);
  const snapshot = await authedApi.json();
  assert.ok(Array.isArray(snapshot.teams));

  const wsMsg = await new Promise((resolve, reject) => {
    const ws = new WebSocket(wsUrl, { headers: { Cookie: cookiePair } });
    ws.on('message', (data) => {
      const parsed = JSON.parse(data.toString());
      ws.close();
      resolve(parsed);
    });
    ws.on('error', reject);
  });
  assert.equal(wsMsg.type, 'state');
  assert.ok(wsMsg.state);

  // 8. Logout clears the cookie
  const logoutRes = await fetch(`${baseUrl}/api/site-logout`, {
    method: 'POST',
    headers: { Cookie: cookiePair }
  });
  assert.equal(logoutRes.status, 200);
  const clearedCookie = logoutRes.headers.get('set-cookie') || '';
  assert.match(clearedCookie, /Max-Age=0/i);
});
