import fs from 'node:fs';
import path from 'node:path';
import { chromium } from '@playwright/test';

const apiOrigin = process.env.TEST_API_URL || 'http://localhost:5001';
const frontendOrigin = process.env.TEST_FRONTEND_URL || 'http://localhost:3001';
const chromeExecutable = process.env.CHROME_EXECUTABLE ||
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const runId = Date.now();
const evidencePath = path.resolve(
  '../evidence/playback-sync',
  `independent-browser-playback-${runId}.json`
);

async function apiRequest(url, { token, method = 'GET', body } = {}) {
  const response = await fetch(url, {
    method,
    headers: {
      ...(body ? { 'Content-Type': 'application/json' } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {})
    },
    body: body ? JSON.stringify(body) : undefined
  });
  const data = await response.json();
  if (!response.ok || data.success === false) {
    throw new Error(data.message || `HTTP ${response.status}`);
  }
  return data;
}

async function register(role) {
  const email = `playback-${role}-${runId}@example.com`;
  const data = await apiRequest(`${apiOrigin}/api/auth/register`, {
    method: 'POST',
    body: {
      name: `Playback ${role}`,
      email,
      password: `Playback-${runId}-Safe`
    }
  });
  return { token: data.accessToken, user: data.user };
}

async function setAuthAndEnter(page, auth) {
  await page.goto(frontendOrigin, { waitUntil: 'domcontentloaded' });
  await page.evaluate(({ auth }) => {
    localStorage.setItem('token', auth.token);
    localStorage.setItem('refreshToken', auth.refreshToken || '');
    localStorage.setItem('user', JSON.stringify(auth.user));
  }, { auth });
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.locator('.app-shell').waitFor({ timeout: 10000 });
}

async function joinRoom(page, roomCode) {
  await page.getByRole('button', { name: 'Join room' }).click();
  await page.getByLabel('Room code').fill(roomCode);
  await page.getByRole('button', { name: /Join Watch Space/i }).click();
  await page.locator('.room-topline').waitFor({ timeout: 10000 });
}

function percentile(values, fraction) {
  if (!values.length) return null;
  const ordered = [...values].sort((a, b) => a - b);
  return ordered[Math.max(0, Math.ceil(fraction * ordered.length) - 1)];
}

const evidence = {
  requirement: 'Playback synchronization',
  testDate: new Date().toISOString(),
  environment: 'isolated local acceptance frontend/backend',
  browser: null,
  independentClientCount: 2,
  networkConditions: 'loopback',
  roomCode: null,
  videoAsset: '/acceptance-media/acceptance-orbit.webm',
  operations: {},
  measurements: {
    sampleCount: 0,
    p50Ms: null,
    p95Ms: null,
    p99Ms: null,
    maxMs: null,
    below250MsPercent: null,
    below100MsPercent: null
  },
  pageErrors: [],
  failedOperations: [],
  limitations: []
};

let browser;
let hostContext;
let viewerContext;

try {
  const hostAuth = await register('Host');
  const viewerAuth = await register('Viewer');
  const room = await apiRequest(`${apiOrigin}/api/spaces/create`, {
    token: hostAuth.token,
    method: 'POST',
    body: {
      title: `Playback benchmark ${runId}`,
      movieSlug: 'acceptance-orbit-signal',
      visibility: 'Private',
      aiCoPilotLevel: 'Normal',
      sceneVotingEnabled: true,
      maxParticipants: 50
    }
  });
  evidence.roomCode = room.space.code;

  browser = await chromium.launch({
    headless: true,
    executablePath: chromeExecutable,
    args: ['--no-sandbox', '--autoplay-policy=user-gesture-required']
  });
  evidence.browser = await browser.version();

  hostContext = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  viewerContext = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  const hostPage = await hostContext.newPage();
  const viewerPage = await viewerContext.newPage();

  hostPage.on('pageerror', error => evidence.pageErrors.push(`host: ${error.message}`));
  viewerPage.on('pageerror', error => evidence.pageErrors.push(`viewer: ${error.message}`));

  await setAuthAndEnter(hostPage, hostAuth);
  await joinRoom(hostPage, evidence.roomCode);

  await hostPage.waitForFunction(() => {
    const video = document.querySelector('video');
    return video && video.readyState >= 2;
  }, undefined, { timeout: 10000 });

  await hostPage.locator('.video-center button').click();
  await hostPage.waitForFunction(() => {
    const video = document.querySelector('video');
    return video && !video.paused && video.currentTime > 0;
  }, undefined, { timeout: 5000 });
  evidence.operations.initialPlay = true;

  await setAuthAndEnter(viewerPage, viewerAuth);
  const joinStartedAt = Date.now();
  await joinRoom(viewerPage, evidence.roomCode);
  evidence.operations.lateJoinMs = Date.now() - joinStartedAt;

  await viewerPage.waitForFunction(() => {
    const video = document.querySelector('video');
    return video && video.readyState >= 2;
  }, undefined, { timeout: 10000 });
  await viewerPage.locator('video').evaluate(video => {
    video.muted = true;
  });
  await viewerPage.waitForTimeout(500);

  const lateJoinPositions = await Promise.all([
    hostPage.locator('video').evaluate(video => video.currentTime),
    viewerPage.locator('video').evaluate(video => video.currentTime)
  ]);
  evidence.operations.lateJoinInitialDriftMs =
    Math.round(Math.abs(lateJoinPositions[0] - lateJoinPositions[1]) * 1000);

  const samples = [];
  for (let index = 0; index < 120; index += 1) {
    const positions = await Promise.all([
      hostPage.locator('video').evaluate(video => video.currentTime),
      viewerPage.locator('video').evaluate(video => video.currentTime)
    ]);
    if (positions.every(Number.isFinite)) {
      samples.push(Math.round(Math.abs(positions[0] - positions[1]) * 1000));
    }
    await viewerPage.waitForTimeout(100);
  }

  evidence.measurements.sampleCount = samples.length;
  evidence.measurements.p50Ms = percentile(samples, 0.50);
  evidence.measurements.p95Ms = percentile(samples, 0.95);
  evidence.measurements.p99Ms = percentile(samples, 0.99);
  evidence.measurements.maxMs = samples.length ? Math.max(...samples) : null;
  evidence.measurements.below250MsPercent = samples.length
    ? Number(((samples.filter(value => value < 250).length / samples.length) * 100).toFixed(2))
    : null;
  evidence.measurements.below100MsPercent = samples.length
    ? Number(((samples.filter(value => value < 100).length / samples.length) * 100).toFixed(2))
    : null;

  const pauseStartedAt = Date.now();
  await hostPage.locator('.video-center button').click();
  await viewerPage.waitForFunction(() => {
    const video = document.querySelector('video');
    return video && video.paused;
  }, undefined, { timeout: 1500 });
  evidence.operations.pauseReflectionMs = Date.now() - pauseStartedAt;

  const seekStartedAt = Date.now();
  await hostPage.locator('input[aria-label="Seek video"]').fill('10');
  await viewerPage.waitForFunction(() => {
    const video = document.querySelector('video');
    return video && Math.abs(video.currentTime - 10) < 1;
  }, undefined, { timeout: 1500 });
  evidence.operations.seekReflectionMs = Date.now() - seekStartedAt;

  evidence.status = evidence.measurements.p95Ms !== null &&
    evidence.measurements.p95Ms < 250
    ? 'PASS'
    : 'FAIL';
} catch (error) {
  evidence.status = 'FAILED';
  evidence.failedOperations.push(error.message);
  evidence.pageErrors.push(error.stack || error.message);
} finally {
  if (hostContext) await hostContext.close().catch(() => {});
  if (viewerContext) await viewerContext.close().catch(() => {});
  if (browser) await browser.close().catch(() => {});
  fs.mkdirSync(path.dirname(evidencePath), { recursive: true });
  fs.writeFileSync(evidencePath, `${JSON.stringify(evidence, null, 2)}\n`);
  console.log(JSON.stringify(evidence, null, 2));
  if (evidence.status !== 'PASS') process.exitCode = 1;
}
