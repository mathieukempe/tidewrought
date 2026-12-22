import { createRequire } from 'node:module';
import { createServer, preview } from 'vite';
const { chromium } = createRequire(import.meta.url)('playwright');
// Headless WebGPU on a software adapter only keeps its device when Chromium itself runs on Vulkan.
const FLAGS = {
  webgl: ['--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
  webgpu: ['--enable-unsafe-webgpu', '--enable-features=Vulkan', '--use-vulkan=swiftshader', '--use-angle=swiftshader', '--disable-vulkan-surface', '--disable-gpu-watchdog'],
};

// DIST=dist or DIST=dist-single tests built files, under a policy that forbids any third-party request.
const DIST = process.env.DIST;
const CSP = "default-src 'self' data: blob:; script-src 'self' 'unsafe-eval' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'";
async function serve() {
  if (DIST) return preview({ build: { outDir: DIST }, preview: { port: 0, headers: { 'Content-Security-Policy': CSP } }, logLevel: 'error' });
  const server = await createServer({ server: { port: 0 }, logLevel: 'error' });
  return server.listen();
}

/** Serves the game and opens it in a browser on the given backend. `query` is appended to the URL. */
export async function open(engine, query, viewport) {
  const server = await serve();
  const browser = await chromium.launch({ args: FLAGS[engine] });
  const page = await browser.newPage({ viewport });
  const problems = [];
  page.on('console', (m) => {
    const t = m.text();
    if (m.type() === 'error' || (m.type() === 'warning' && !/GPU stall|empty array|Automatic fallback/.test(t))) problems.push(t.slice(0, 1200));
  });
  page.on('pageerror', (e) => problems.push(e.message));
  await page.goto(`${server.resolvedUrls.local[0]}?engine=${engine}&still${/mode=/.test(query) ? '' : '&mode=free'}&${query}`);
  await page.waitForFunction(() => window.tidewrought?.frames > 2 || document.querySelector('#veil.failed'), null, { timeout: 90_000 });
  const frames = async (n) => {
    const f = await page.evaluate(() => window.tidewrought.frames);
    await page.waitForFunction((k) => window.tidewrought.frames >= k, f + n, { timeout: 60_000 });
  };
  /** Compositor screenshots starve behind software WebGPU frames, so read the canvas (no HUD). */
  const canvasPng = async () => {
    const url = await page.evaluate(() => new Promise((r) => { const e = window.tidewrought.engine; e.onEndFrameObservable.addOnce(() => r(e.getRenderingCanvas().toDataURL('image/png'))); }));
    return Buffer.from(url.split(',')[1], 'base64');
  };
  const close = async () => { await browser.close(); await server.close(); };
  return { page, problems, frames, canvasPng, close };
}
