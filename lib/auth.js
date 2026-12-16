const crypto = require('crypto');

const SITE_PASSWORD = process.env.SITE_PASSWORD || 'IanLovesMen';
const SITE_AUTH_COOKIE = 'usi_site_auth';
const SITE_AUTH_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days

// Derive a stable signing key from SITE_PASSWORD (unless overridden) so
// persistent cookies stay valid across server restarts.
const SITE_AUTH_SECRET =
  process.env.SITE_AUTH_SECRET ||
  crypto.createHmac('sha256', 'usi-memorial-madness-cookie-key').update(SITE_PASSWORD).digest();

function verifySitePassword(candidate) {
  if (typeof candidate !== 'string') return false;
  const expectedHash = crypto.createHash('sha256').update(SITE_PASSWORD, 'utf8').digest();
  const actualHash = crypto.createHash('sha256').update(candidate, 'utf8').digest();
  return crypto.timingSafeEqual(expectedHash, actualHash);
}

function signTokenPayload(payload) {
  return crypto.createHmac('sha256', SITE_AUTH_SECRET).update(payload).digest('base64url');
}

function createAuthToken(nowMs = Date.now()) {
  const issuedAt = nowMs.toString(36);
  const nonce = crypto.randomBytes(12).toString('hex');
  const payload = `${issuedAt}.${nonce}`;
  const sig = signTokenPayload(payload);
  return `${payload}.${sig}`;
}

function verifyAuthToken(token, nowMs = Date.now()) {
  if (!token || typeof token !== 'string') return false;
  const parts = token.split('.');
  if (parts.length !== 3) return false;
  const [issuedAtRaw, nonce, sig] = parts;
  if (!issuedAtRaw || !nonce || !sig) return false;

  const issuedAt = Number.parseInt(issuedAtRaw, 36);
  if (!Number.isFinite(issuedAt) || issuedAt <= 0) return false;
  if (issuedAt > nowMs + 60_000) return false;
  if (nowMs - issuedAt > SITE_AUTH_TTL_MS) return false;

  const expectedSig = signTokenPayload(`${issuedAtRaw}.${nonce}`);
  const actualBuf = Buffer.from(sig, 'utf8');
  const expectedBuf = Buffer.from(expectedSig, 'utf8');
  if (actualBuf.length !== expectedBuf.length) return false;
  return crypto.timingSafeEqual(actualBuf, expectedBuf);
}

function parseCookies(cookieHeader) {
  const cookies = {};
  if (!cookieHeader || typeof cookieHeader !== 'string') return cookies;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    try {
      cookies[key] = decodeURIComponent(val);
    } catch {
      cookies[key] = val;
    }
  }
  return cookies;
}

function isValidSiteAuthRequest(req) {
  const cookies = parseCookies(req?.headers?.cookie || '');
  return verifyAuthToken(cookies[SITE_AUTH_COOKIE]);
}

function isHttpsRequest(req) {
  return Boolean(req?.secure || req?.headers?.['x-forwarded-proto'] === 'https');
}

function setAuthCookie(req, res, token = createAuthToken()) {
  const maxAgeSec = Math.floor(SITE_AUTH_TTL_MS / 1000);
  const expires = new Date(Date.now() + SITE_AUTH_TTL_MS).toUTCString();
  const attrs = [
    `${SITE_AUTH_COOKIE}=${encodeURIComponent(token)}`,
    `Max-Age=${maxAgeSec}`,
    `Expires=${expires}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax'
  ];
  if (isHttpsRequest(req)) {
    attrs.push('Secure');
  }
  res.setHeader('Set-Cookie', attrs.join('; '));
  return token;
}

function clearAuthCookie(req, res) {
  const attrs = [
    `${SITE_AUTH_COOKIE}=`,
    'Max-Age=0',
    'Expires=Thu, 01 Jan 1970 00:00:00 GMT',
    'Path=/',
    'HttpOnly',
    'SameSite=Lax'
  ];
  if (isHttpsRequest(req)) {
    attrs.push('Secure');
  }
  res.setHeader('Set-Cookie', attrs.join('; '));
}

function sanitizeNextPath(nextRaw) {
  if (typeof nextRaw !== 'string') return '/';
  const trimmed = nextRaw.trim();
  if (!trimmed.startsWith('/') || trimmed.startsWith('//') || trimmed.startsWith('/\\')) {
    return '/';
  }
  if (trimmed === '/login' || trimmed.startsWith('/login?')) {
    return '/';
  }
  return trimmed;
}

module.exports = {
  SITE_PASSWORD,
  SITE_AUTH_COOKIE,
  SITE_AUTH_TTL_MS,
  verifySitePassword,
  createAuthToken,
  verifyAuthToken,
  parseCookies,
  isValidSiteAuthRequest,
  setAuthCookie,
  clearAuthCookie,
  sanitizeNextPath
};
