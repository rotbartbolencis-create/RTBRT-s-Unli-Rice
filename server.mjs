import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = process.env.PORT || 8787;
const OUTPUT_DIR = path.join(__dirname, 'output');
const TMP_DIR = path.join(__dirname, 'tmp');
fs.mkdirSync(OUTPUT_DIR, { recursive: true });
fs.mkdirSync(TMP_DIR, { recursive: true });

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.avi': 'video/x-msvideo',
  '.wav': 'audio/wav'
};

function sendJson(res, status, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': Buffer.byteLength(body) });
  res.end(body);
}

function safeName(name) {
  return name.replace(/[^a-zA-Z0-9._-]/g, '_');
}

function fileExists(p) {
  try { return fs.existsSync(p) && fs.statSync(p).isFile(); } catch { return false; }
}

function decodeDataUrl(dataUrl) {
  const m = String(dataUrl || '').match(/^data:([^;]+);base64,(.+)$/);
  if (!m) return null;
  return { mime: m[1], buffer: Buffer.from(m[2], 'base64') };
}

async function readBody(req, limit = 30 * 1024 * 1024) {
  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    chunks.push(chunk);
    total += chunk.length;
    if (total > limit) throw new Error('Request body too large');
  }
  return Buffer.concat(chunks).toString('utf8');
}

function serveStatic(req, res) {
  let urlPath = decodeURIComponent((req.url || '/').split('?')[0]);
  if (urlPath === '/') urlPath = '/index.html';
  const rel = urlPath.replace(/^\/+/, '');
  const filePath = path.join(__dirname, rel);
  const norm = path.normalize(filePath);
  if (!norm.toLowerCase().startsWith(__dirname.toLowerCase())) {
    res.writeHead(403); res.end('Forbidden'); return;
  }
  fs.stat(norm, (err, stat) => {
    if (err || !stat.isFile()) { res.writeHead(404); res.end('Not found'); return; }
    const ext = path.extname(norm).toLowerCase();
    const mime = MIME[ext] || 'application/octet-stream';
    res.writeHead(200, { 'Content-Type': mime, 'Cache-Control': 'no-cache' });
    fs.createReadStream(norm).pipe(res);
  });
}

const DEFAULT_MODEL = 'C:\\Users\\Trabtor\\Apps\\Amuse\\Models\\Diffusion\\Wan2.2-TI2V-5B-Q4_K_M.gguf';
const DEFAULT_SDCLI = 'C:\\Users\\Trabtor\\Apps\\Amuse\\RuntimeStableDiffusionCpp\\vulkan\\sd-cli.exe';
const DEFAULT_VAE = path.join(__dirname, 'models', 'wan2.2_vae.safetensors');
const DEFAULT_T5 = path.join(__dirname, 'models', 'umt5-xxl-encoder-Q4_K_M.gguf');
const MODEL_DIRS = [
  'C:\\Users\\Trabtor\\Apps\\Amuse\\Models\\Diffusion',
  'C:\\Users\\Trabtor\\Apps\\Amuse\\Models',
  path.join(__dirname, '..')
];
// Expected sizes from the Hugging Face repos - used to detect incomplete downloads.
const EXPECTED_SIZES = {
  [DEFAULT_VAE]: 1409400960,
  [DEFAULT_T5]: 3655145312
};

// Recent generations, newest first (max 20).
const history = [];

const DEFAULT_STEPS = 4;
const FPS = 16;

function listModelFiles() {
  const seen = new Set();
  const out = [];
  for (const dir of MODEL_DIRS) {
    if (!dir || !fs.existsSync(dir)) continue;
    let entries = [];
    try { entries = fs.readdirSync(dir); } catch { continue; }
    for (const name of entries) {
      if (!/\.gguf$/i.test(name)) continue;
      const p = path.join(dir, name);
      if (seen.has(p) || !fileExists(p)) continue;
      seen.add(p);
      out.push(p);
    }
  }
  return out.sort((a, b) => a.localeCompare(b));
}

function fileState(p) {
  try {
    if (!fs.existsSync(p)) return { exists: false, complete: false, size: 0, expected: EXPECTED_SIZES[p] || 0, percent: 0 };
    const stat = fs.statSync(p);
    if (!stat.isFile()) return { exists: false, complete: false, size: 0, expected: EXPECTED_SIZES[p] || 0, percent: 0 };
    const expected = EXPECTED_SIZES[p] || stat.size;
    return {
      exists: true,
      complete: stat.size >= expected,
      size: stat.size,
      expected,
      percent: expected ? Math.min(100, Math.round((stat.size / expected) * 100)) : 100
    };
  } catch {
    return { exists: false, complete: false, size: 0, expected: EXPECTED_SIZES[p] || 0, percent: 0 };
  }
}

function bumpProgress(job, percent, stage) {
  if (!job) return;
  if (percent >= job.percent) {
    job.percent = percent;
    job.stage = stage;
  }
  job.updatedAt = Date.now();
}

// Turns sd-cli's console output into a believable progress state.
function parseProgressChunk(text, job) {
  if (!job) return;
  const s = String(text || '');

  if (/loading diffusion model/i.test(s)) { job.phase = 'load'; bumpProgress(job, 5, 'Loading diffusion model...'); }
  if (/loading t5xxl/i.test(s)) { bumpProgress(job, 10, 'Loading text encoder...'); }
  if (/loading vae/i.test(s)) { bumpProgress(job, 15, 'Loading VAE...'); }
  if (/get_learned_condition/i.test(s)) { bumpProgress(job, 24, 'Understanding your prompt...'); }
  if (/generate_video/i.test(s) || /sampling using/i.test(s)) {
    job.phase = 'sample';
    bumpProgress(job, 30, 'Sampling video...');
  }
  if (/sampling completed/i.test(s)) { bumpProgress(job, 65, 'Video sampled - preparing VAE decode...'); }
  if (/wan_vae build|vae decode|decode_first_stage/i.test(s)) {
    job.phase = 'decode';
    bumpProgress(job, 68, 'Decoding video...');
  }
  if (/retrying with CPU VAE/i.test(s)) { bumpProgress(job, 68, 'Retrying decode on CPU (GPU VAE was out of memory)...'); }

  // sd-cli writes \r-based progress lines like "  | 7/8 - 8.53s/it".
  job.tail = (job.tail + s).slice(-800);
  const re = /\|\s*(\d+)\/(\d+)[^\r\n]*?(?:ETA|s\/it|it\/s)/g;
  let m;
  while ((m = re.exec(job.tail))) {
    const cur = Number(m[1]);
    const total = Number(m[2]);
    if (!total || cur > total) continue;
    if (job.phase === 'sample') {
      bumpProgress(job, 30 + Math.round((cur / total) * 35), 'Sampling video...');
    } else if (job.phase === 'decode') {
      bumpProgress(job, 70 + Math.round((cur / total) * 27), 'Decoding video...');
    }
  }
  job.tail = job.tail.slice(-120);
}

function progressSnapshot() {
  if (!activeJob) return { active: false, status: 'idle', percent: 0, stage: 'Ready when you are.' };
  const { tail, phase, ...rest } = activeJob;
  return { active: true, ...rest };
}

function resolvePaths(payload) {
  return {
    sdCli: String(payload.sdCli || DEFAULT_SDCLI).trim(),
    model: String(payload.model || DEFAULT_MODEL).trim(),
    vae: String(payload.vae || DEFAULT_VAE).trim(),
    t5xxl: String(payload.t5xxl || DEFAULT_T5).trim()
  };
}

function buildCommand(payload, refImagePath, outPath, opts = {}) {
  const paths = resolvePaths(payload);
  const args = [
    '-M', 'vid_gen',
    '--diffusion-model', paths.model
  ];
  if (paths.vae) args.push('--vae', paths.vae);
  // Wan2.2 TI2V uses the UMT5-XXL text encoder (GGUF via --t5xxl).
  if (paths.t5xxl) args.push('--t5xxl', paths.t5xxl);
  if (refImagePath) args.push('--init-img', refImagePath);

  args.push('-p', payload.prompt || '');
  if (payload.negative_prompt) args.push('-n', payload.negative_prompt);
  // Duration (seconds) controls the frame count at the configured FPS.
  const frames = payload.frames
    ? Number(payload.frames)
    : Math.max(1, Math.round((Number(payload.duration) || 1.0) * FPS));
  const steps = payload.steps ? Number(payload.steps) : DEFAULT_STEPS;
  args.push('-W', String(payload.width || 384));
  args.push('-H', String(payload.height || 224));
  args.push('--video-frames', String(frames));
  args.push('--steps', String(steps));
  args.push('--fps', String(FPS));
  // Recommended Wan2.2 TI2V settings from stable-diffusion.cpp docs.
  args.push('--sampling-method', 'euler');
  args.push('--flow-shift', '3.0');
  args.push('--cfg-scale', String(payload.cfgScale || 6));
  if (opts.vaeCpu) {
    // Last-resort path for 4GB laptop GPUs: keep diffusion on Vulkan, but run
    // the memory-hungry VAE decoder entirely on CPU/RAM.
    args.push('--backend', 'vae=cpu');
    args.push('--params-backend', 'vae=cpu');
    args.push('--temporal-tiling');
    args.push('--vae-tiling');
    args.push('--vae-tile-size', '64x64');
    args.push('--conv-direct', 'auto,vae=off');
  } else {
    // Fits a laptop GPU (RTX 3050) by streaming weights from RAM and tiling VAE.
    args.push('--offload-to-cpu');
    args.push('--vae-tiling');
    args.push('--vae-tile-size', '256x256');
  }
  // 1080p is a max/upscale label: TI2V 5B's native resolution is 720p.
  args.push('-o', outPath);

  return { sdCli: paths.sdCli, args };
}

function formatCommand(sdCli, args) {
  const q = (s) => {
    const str = String(s);
    return /[\s"]/g.test(str) ? '"' + str.replace(/"/g, '\\"') + '"' : str;
  };
  return [q(sdCli), ...args.map(q)].join(' ');
}

function runSdCli(sdCli, args, job, timeoutMs) {
  return new Promise((resolve) => {
    let log = '';
    let done = false;
    let timedOut = false;
    const finish = (result) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      resolve(result);
    };

    const child = spawn(sdCli, args, { cwd: __dirname, windowsHide: true });
    const append = (d) => {
      const s = d.toString();
      log += s;
      if (log.length > 200000) log = log.slice(-200000);
      parseProgressChunk(s, job);
      if (job) {
        job.updatedAt = Date.now();
      }
      process.stdout.write(s);
    };
    child.stdout.on('data', append);
    child.stderr.on('data', append);

    const timer = setTimeout(() => {
      timedOut = true;
      try { child.kill('SIGKILL'); } catch {}
    }, timeoutMs);

    child.on('error', (err) => finish({ code: -1, log, error: err.message, timedOut }));
    child.on('close', (code) => finish({ code, log, timedOut }));
  });
}

function findOutput(outPath) {
  if (fileExists(outPath)) return outPath;
  const base = outPath.replace(/\.(webm|webp|avi)$/i, '');
  const candidates = [
    base + '.webm', base + '.webp', base + '.avi',
    base + '_000.png', base + '_001.png', base + '_0.png', base + '_1.png',
    base + '.png'
  ];
  return candidates.find(fileExists) || null;
}

let activeJob = null;
const VAE_MEMORY_FAILURE = /failed to allocate|out of memory|cannot make enough memory|device lost|vae decode compute failed|decode_first_stage failed|diffusion model compute failed|sampling failed/i;

async function handleGenerate(req, res) {
  let payload;
  try {
    payload = JSON.parse(await readBody(req));
  } catch (e) {
    sendJson(res, 400, { error: 'Invalid JSON body', details: e.message });
    return;
  }

  const prompt = String(payload.prompt || '').trim();
  if (!prompt) { sendJson(res, 400, { error: 'Prompt is required.' }); return; }

  // One job at a time: simultaneous generations exhaust the laptop GPU/RAM.
  if (activeJob && activeJob.status === 'running') {
    sendJson(res, 409, {
      error: 'A video is already generating. Please wait for the current one to finish.',
      progress: progressSnapshot()
    });
    return;
  }

  const paths = resolvePaths(payload);
  const { model, sdCli, vae, t5xxl } = paths;

  const missing = [];
  if (!model) missing.push('model path');
  if (!sdCli) missing.push('sd-cli.exe path');
  if (!vae) missing.push('VAE path (Wan2.2 VAE)');
  if (!t5xxl) missing.push('text encoder path (UMT5-XXL)');
  if (missing.length) {
    sendJson(res, 400, {
      error: 'Missing required model components for real generation.',
      missing,
      details: 'Wan2.2 TI2V 5B needs the diffusion GGUF + a Wan2.2 VAE + a UMT5-XXL text encoder.',
      command: formatCommand(sdCli || 'sd-cli.exe', buildCommand(payload, '<ref.png>', path.join(OUTPUT_DIR, 'output.webp')).args)
    });
    return;
  }

  const notFound = [];
  if (!fileExists(model)) notFound.push('Model not found: ' + model);
  if (!fileExists(sdCli)) notFound.push('sd-cli not found: ' + sdCli);
  if (!fileExists(vae)) notFound.push('VAE not found: ' + vae);
  if (!fileExists(t5xxl)) notFound.push('Text encoder not found: ' + t5xxl);
  if (fileExists(vae) && !fileState(vae).complete) notFound.push('VAE still downloading (' + fileState(vae).percent + '%) - wait for it to finish: ' + vae);
  if (fileExists(t5xxl) && !fileState(t5xxl).complete) notFound.push('Text encoder still downloading (' + fileState(t5xxl).percent + '%) - wait for it to finish: ' + t5xxl);
  if (notFound.length) {
    sendJson(res, 400, {
      error: 'One or more configured files were not found.',
      details: notFound.join('\n'),
      missing: notFound,
      command: formatCommand(sdCli, buildCommand(payload, '<ref.png>', path.join(OUTPUT_DIR, 'output.webp')).args)
    });
    return;
  }

  // Save reference image if provided
  let refImagePath = null;
  if (payload.refImage) {
    const decoded = decodeDataUrl(payload.refImage);
    if (decoded) {
      const ext = decoded.mime.includes('png') ? '.png' : '.jpg';
      refImagePath = path.join(TMP_DIR, 'ref-' + Date.now() + ext);
      fs.writeFileSync(refImagePath, decoded.buffer);
    }
  }

  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  // sd-cli supports .webm (browser-playable), .avi and animated .webp.
  const outPath = path.join(OUTPUT_DIR, 'unli-rice-' + stamp + '.webm');
  const built = buildCommand(payload, refImagePath, outPath);
  const job = {
    id: stamp,
    status: 'running',
    startedAt: Date.now(),
    updatedAt: Date.now(),
    percent: 2,
    stage: 'Starting local generation...',
    phase: 'load',
    attempt: 1,
    attempts: 1,
    tail: ''
  };
  activeJob = job;

  const primaryArgs = built.args;
  const primaryCmd = formatCommand(sdCli, primaryArgs);
  console.log('\n[generate] ' + primaryCmd + '\n');

  const timeoutMs = 30 * 60 * 1000; // 30 min
  let result = await runSdCli(sdCli, primaryArgs, job, timeoutMs);
  let cmd = primaryCmd;
  let fallbackUsed = false;
  let finalPath = findOutput(outPath);

  // The RTX 3050 laptop GPU can finish sampling but lose its device during VAE
  // decode. If that happens, rerun the same prompt with the VAE on CPU/RAM.
  if ((result.code !== 0 || !finalPath) && VAE_MEMORY_FAILURE.test(result.log)) {
    fallbackUsed = true;
    job.attempt = 2;
    job.attempts = 2;
    job.phase = 'decode';
    bumpProgress(job, 68, 'GPU VAE hit a memory limit - retrying decode on CPU...');
    try { if (finalPath) fs.unlinkSync(finalPath); } catch {}
    const fallbackArgs = buildCommand(payload, refImagePath, outPath, { vaeCpu: true }).args;
    cmd = formatCommand(sdCli, fallbackArgs);
    console.log('\n[generate: CPU VAE fallback] ' + cmd + '\n');
    result = await runSdCli(sdCli, fallbackArgs, job, timeoutMs);
    finalPath = findOutput(outPath);
  }

  const succeeded = result.code === 0 && !!finalPath;
  bumpProgress(job, succeeded ? 100 : job.percent, succeeded ? 'Done - your video is ready.' : 'Generation failed. See the server log for details.');
  job.status = succeeded ? 'success' : 'failed';
  job.endedAt = Date.now();
  setTimeout(() => { if (activeJob === job) activeJob = null; }, 15000);

  if (!succeeded) {
    sendJson(res, 500, {
      error: result.timedOut ? 'Generation timed out.' : (result.error || 'sd-cli exited with code ' + result.code + '.'),
      command: cmd,
      primaryCommand: primaryCmd,
      fallbackUsed,
      attempts: job.attempts,
      details: fallbackUsed
        ? 'Both GPU VAE and CPU VAE fallback failed. Check available RAM/VRAM and the log.'
        : 'Check the log. Common issues: missing VAE/text encoder, wrong model format, or not enough VRAM/RAM.'
    });
    return;
  }

  const rel = '/output/' + path.basename(finalPath);
  const durationSeconds = Number.isFinite(Number(payload.duration))
    ? Number(payload.duration)
    : (payload.frames ? Number(payload.frames) / FPS : 0);
  history.unshift({
    id: path.basename(finalPath),
    url: rel,
    prompt: payload.prompt,
    model: model,
    width: payload.width || 384,
    height: payload.height || 224,
    duration: durationSeconds,
    createdAt: new Date().toISOString()
  });
  if (history.length > 20) history.length = 20;
  sendJson(res, 200, {
    ok: true,
    outputUrl: rel,
    outputPath: finalPath,
    command: cmd,
    primaryCommand: primaryCmd,
    fallbackUsed,
    attempts: job.attempts
  });
}

async function handleStatus(req, res) {
  const u = new URL(req.url, 'http://localhost');
  const defaults = resolvePaths({});
  const model = u.searchParams.get('model') || defaults.model;
  const sdCli = u.searchParams.get('sdCli') || defaults.sdCli;
  const vae = u.searchParams.get('vae') || defaults.vae;
  const t5 = u.searchParams.get('t5xxl') || defaults.t5xxl;
  sendJson(res, 200, {
    ok: true,
    model: { path: model, exists: model ? fileExists(model) : false },
    sdCli: { path: sdCli, exists: sdCli ? fileExists(sdCli) : false },
    vae: vae ? fileState(vae) : { exists: false, complete: false, percent: 0 },
    t5xxl: t5 ? fileState(t5) : { exists: false, complete: false, percent: 0 },
    license: { name: 'Apache 2.0', free: true, url: 'https://github.com/Wan-Video/Wan2.2/blob/main/LICENSE.txt' }
  });
}

async function handleModels(req, res) {
  sendJson(res, 200, { models: listModelFiles() });
}

async function handleHistory(req, res) {
  sendJson(res, 200, { history });
}

const server = http.createServer(async (req, res) => {
  try {
    if (req.method === 'GET' && req.url.startsWith('/api/status')) return await handleStatus(req, res);
    if (req.method === 'GET' && req.url.startsWith('/api/progress')) return sendJson(res, 200, progressSnapshot());
    if (req.method === 'GET' && req.url.startsWith('/api/models')) return await handleModels(req, res);
    if (req.method === 'GET' && req.url.startsWith('/api/history')) return await handleHistory(req, res);
    if (req.method === 'POST' && req.url === '/api/generate') return await handleGenerate(req, res);
    if (req.method === 'GET') return serveStatic(req, res);
    res.writeHead(405); res.end('Method not allowed');
  } catch (e) {
    console.error(e);
    if (!res.headersSent) sendJson(res, 500, { error: 'Server error', details: e.message });
  }
});

server.listen(PORT, () => {
  console.log("RTBRT's Unli Rice is serving at http://localhost:" + PORT);
  console.log('Model (expected): ' + DEFAULT_MODEL);
  console.log('License: Wan2.2 is Apache 2.0 (free for personal & commercial use).');
});
