(() => {
  const $ = (id) => document.getElementById(id);
  const modeTabs = Array.from(document.querySelectorAll('.mode-tab'));
  const refPhotoPanel = $('refPhotoPanel');
  const refVideoPanel = $('refVideoPanel');
  const promptEl = $('prompt');
  const qualityEl = $('quality');
  const orientationSeg = $('orientationSeg');
  const resHint = $('resHint');
  const modelSelect = $('modelSelect');
  const durationEl = $('duration');
  const durationVal = $('durationVal');
  const generateBtn = $('generateBtn');
  const outputEmpty = $('outputEmpty');
  const previewBox = $('previewBox');
  const previewVideo = $('previewVideo');
  const resultDownload = $('resultDownload');
  const resultMeta = $('resultMeta');
  const previewNote = $('previewNote');
  const historyCard = $('historyCard');
  const historyList = $('historyList');
  const progressPanel = $('progressPanel');
  const progressStage = $('progressStage');
  const progressPercent = $('progressPercent');
  const progressFill = $('progressFill');
  const progressQuote = $('progressQuote');

  const generatingQuotes = [
    'Good things render to those who wait.',
    'Every frame is a tiny plot twist.',
    'Your idea is getting its glow-up.',
    'Creativity is patience with a render button.',
    'One prompt. Infinite possibilities.',
    'Konting hintay, epic na output.',
    'The model is daydreaming in high resolution.',
    'Unli takes, one legendary output.'
  ];

  let mode = 't2v';
  let generating = false;
  let orientation = 'landscape';
  let lastAssistantPrompt = '';
  let refPhotoDataUrl = null;
  let refVideoFrameDataUrl = null;

  // --- mode ---
  function setMode(m) {
    mode = m;
    modeTabs.forEach(t => t.classList.toggle('active', t.dataset.mode === m));
    refPhotoPanel.classList.toggle('show', m === 'i2v');
    refVideoPanel.classList.toggle('show', m === 'v2v');
  }
  modeTabs.forEach(t => t.addEventListener('click', () => setMode(t.dataset.mode)));

  // --- orientation / resolution ---
  function getResolution() {
    const q = parseInt(qualityEl.value, 10);
    const map = {
      470:  { landscape: [384, 224],  portrait: [224, 384],  square: [384, 384] },
      720:  { landscape: [1280, 704], portrait: [704, 1280], square: [960, 960] },
      1080: { landscape: [1280, 704], portrait: [704, 1280], square: [960, 960] }
    };
    const pair = (map[q] || map[720])[orientation] || map[720].landscape;
    return { w: pair[0], h: pair[1], q };
  }
  function updateResHint() {
    const r = getResolution();
    const note = r.q === 1080 ? ' (native 720p generation, upscale-ready)' : (r.q === 470 ? ' - low-VRAM fast preview' : '');
    resHint.textContent = 'Output: ' + r.w + ' x ' + r.h + ' (' + orientation + ')' + note;
  }
  orientationSeg.addEventListener('click', (e) => {
    const btn = e.target.closest('.seg');
    if (!btn) return;
    orientation = btn.dataset.value;
    orientationSeg.querySelectorAll('.seg').forEach(s => s.classList.toggle('active', s === btn));
    updateResHint();
  });
  qualityEl.addEventListener('change', updateResHint);
  updateResHint();

  // --- duration (seconds) ---
  function getDuration() {
    return parseFloat(durationEl.value) || 1.0;
  }
  function syncDuration() {
    durationVal.textContent = getDuration().toFixed(1) + 's';
  }
  durationEl.addEventListener('input', syncDuration);
  syncDuration();

  // --- model selection / history ---
  async function loadModels() {
    try {
      const res = await fetch('/api/models');
      const data = await res.json();
      modelSelect.innerHTML = '<option value=""></option>';
      (data.models || []).forEach(m => {
        const opt = document.createElement('option');
        opt.value = m;
        opt.textContent = m;
        modelSelect.appendChild(opt);
      });
      if (modelSelect.options.length > 1 && !modelSelect.value) {
        modelSelect.value = modelSelect.options[1].value;
      }
    } catch (_) { /* models load later */ }
  }

  async function loadHistory() {
    try {
      const res = await fetch('/api/history');
      const data = await res.json();
      if (!data.history || data.history.length === 0) {
        historyCard.hidden = true;
        historyList.innerHTML = '';
        return;
      }
      historyCard.hidden = false;
      historyList.innerHTML = '';
      data.history.forEach(h => {
        const li = document.createElement('li');
        const link = document.createElement('a');
        link.href = h.url;
        link.textContent = h.id;
        const meta = document.createElement('span');
        meta.textContent = h.duration + 's | ' + h.width + 'x' + h.height + ' | ' + new Date(h.createdAt).toLocaleString();
        li.appendChild(link);
        li.appendChild(meta);
        historyList.appendChild(li);
      });
    } catch (_) { /* history is optional */ }
  }

  // --- progress UI ---
  let progressTimer = null;
  let quoteTimer = null;
  function rotateQuote() {
    if (!progressQuote) return;
    const next = generatingQuotes[Math.floor(Math.random() * generatingQuotes.length)];
    progressQuote.textContent = next;
  }
  function applyProgress(p) {
    if (!progressPanel || !p || p.active === false) return;
    const pct = Math.max(0, Math.min(100, Number(p.percent) || 0));
    progressPercent.textContent = pct + '%';
    progressFill.style.width = pct + '%';
    progressStage.textContent = p.stage || 'Working...';
  }
  async function pollProgress() {
    try {
      const p = await fetch('/api/progress').then(r => r.json());
      applyProgress(p);
    } catch (_) { /* progress is cosmetic */ }
  }
  function startProgressUI() {
    if (!progressPanel) return;
    progressPanel.classList.remove('hidden');
    progressPercent.textContent = '2%';
    progressFill.style.width = '2%';
    progressStage.textContent = 'Starting local generation...';
    rotateQuote();
    pollProgress();
    progressTimer = setInterval(pollProgress, 1200);
    quoteTimer = setInterval(rotateQuote, 8000);
  }
  function stopProgressUI() {
    if (progressTimer) clearInterval(progressTimer);
    if (quoteTimer) clearInterval(quoteTimer);
    progressTimer = null;
    quoteTimer = null;
  }

  // --- result / preview / output messaging ---
  function showResult({ videoUrl, meta }) {
    outputEmpty.classList.add('hidden');
    previewBox.classList.remove('hidden');
    if (resultDownload) resultDownload.classList.add('hidden');
    if (videoUrl) {
      previewVideo.src = videoUrl;
      // Blur animation of the realtime rendering video on the preview screen.
      previewVideo.classList.add('realtime-blur');
      previewVideo.classList.add('video-pop');
      previewVideo.load();
      if (resultDownload) {
        resultDownload.href = videoUrl;
        resultDownload.classList.remove('hidden');
      }
    }
    if (resultMeta) {
      resultMeta.textContent = meta || '';
    }
    if (previewNote) {
      previewNote.classList.add('hidden');
    }
  }
  function showOutputMessage(text) {
    outputEmpty.classList.remove('hidden');
    outputEmpty.textContent = text;
    if (previewNote) {
      previewNote.classList.add('hidden');
    }
  }

  // --- chat ---
  const chatMessages = $('chatMessages');
  const chatInput = $('chatInput');
  const chatSend = $('chatSend');
  const usePromptBtn = $('usePromptBtn');
  const photoPreview = $('photoPreview');
  const videoPreview = $('videoPreview');
  const refPhoto = $('refPhoto');
  const refVideo = $('refVideo');

  function esc(s) {
    return String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }
  function addMsg(role, html) {
    const msg = document.createElement('div');
    msg.className = 'msg ' + (role === 'user' ? 'user' : 'bot');
    const avatar = document.createElement('div');
    avatar.className = 'msg-avatar';
    avatar.textContent = role === 'bot' ? 'AI' : 'U';
    const bubble = document.createElement('div');
    bubble.className = 'msg-bubble';
    bubble.innerHTML = html;
    msg.appendChild(avatar);
    msg.appendChild(bubble);
    chatMessages.appendChild(msg);
    chatMessages.scrollTop = chatMessages.scrollHeight;
  }
  function assistPrompt(idea) {
    const text = String(idea || '').toLowerCase();
    let style = 'cinematic, dramatic lighting, smooth motion, high detail';
    let camera = 'slow cinematic camera movement';
    let mood = 'dramatic';
    if (/neon|city|cyber|future/.test(text)) { style = 'neon cyberpunk, vibrant colors, sharp details'; camera = 'slow dolly forward'; mood = 'electric'; }
    else if (/forest|mountain|nature|dramatic light/.test(text)) { style = 'cinematic nature, golden hour lighting'; camera = 'slow sweeping camera'; mood = 'serene'; }
    else if (/cat|animal|cute/.test(text)) { style = 'cute anime style, vibrant colors'; camera = 'slow close-up'; mood = 'whimsical'; }
    else if (/ad|commercial|product/.test(text)) { style = 'cinematic commercial, product focus'; camera = 'slow push in'; mood = 'polished'; }
    else { style = 'cinematic, dramatic lighting, smooth motion, high detail'; camera = 'slow cinematic camera movement'; mood = 'dramatic'; }
    const cooked = idea + ', ' + style + ', ' + camera + ', ' + mood + ', smooth motion, high quality video';
    return cooked;
  }

  async function handleChatSend() {
    const text = chatInput.value.trim();
    if (!text) return;
    addMsg('user', esc(text));
    chatInput.value = '';
    addMsg('bot', 'Sige! Here is a prompt I put together:<br><br><strong style="color:#7a3f06">' + esc(assistPrompt(text)) + '</strong><br><br><span style="color:#6b6257;font-size:0.82rem">Tap <b>Use last prompt</b> below to drop it into the generator.</span>');
    lastAssistantPrompt = assistPrompt(text);
  }
  chatSend.addEventListener('click', handleChatSend);
  chatInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') handleChatSend(); });
  usePromptBtn.addEventListener('click', () => {
    if (!lastAssistantPrompt) { addMsg('bot', 'Ask me for a prompt first - tell me what video you want. :)'); return; }
    promptEl.value = lastAssistantPrompt;
    promptEl.focus();
    promptEl.style.boxShadow = '0 0 0 4px rgba(230,126,34,0.18)';
    setTimeout(() => { promptEl.style.boxShadow = ''; }, 800);
  });
  refPhoto.addEventListener('change', () => {
    const f = refPhoto.files && refPhoto.files[0];
    if (!f) { photoPreview.innerHTML = '<span>No photo selected</span>'; return; }
    const reader = new FileReader();
    reader.onload = (e) => {
      refPhotoDataUrl = e.target.result;
      photoPreview.innerHTML = '<img src="' + e.target.result + '" alt="Reference photo" />';
    };
    reader.readAsDataURL(f);
  });
  refVideo.addEventListener('change', () => {
    const f = refVideo.files && refVideo.files[0];
    if (!f) { videoPreview.innerHTML = '<span>No video selected</span>'; return; }
    const url = URL.createObjectURL(f);
    const v = document.createElement('video');
    v.src = url;
    v.muted = true;
    v.playsInline = true;
    v.onloadedmetadata = () => {
      const canvas = document.createElement('canvas');
      canvas.width = v.videoWidth || 640;
      canvas.height = v.videoHeight || 360;
      const ctx = canvas.getContext('2d');
      ctx.drawImage(v, 0, 0);
      refVideoFrameDataUrl = canvas.toDataURL('image/png');
      videoPreview.innerHTML = '<video src="' + url + '" muted playsinline></video>';
    };
  });

  // --- generation ---
  async function checkReady() {
    try {
      const res = await fetch('/api/status');
      const data = await res.json();
      if (!data.ok) return false;
      if (!data.vae || !data.vae.complete || !data.t5xxl || !data.t5xxl.complete) return false;
      return true;
    } catch (_) { return false; }
  }
  async function generate() {
    if (generating) return;
    const prompt = promptEl.value.trim();
    if (!prompt) { alert('Please enter a prompt first.'); promptEl.focus(); return; }
    if (mode === 'i2v' && !refPhotoDataUrl) { alert('Please choose a reference photo for Photo-to-Video mode.'); return; }
    if (mode === 'v2v' && !refVideoFrameDataUrl) { alert('Please choose a reference video (a frame will be extracted).'); return; }
    if (!(await checkReady())) {
      showOutputMessage('Still preparing model components (VAE / text encoder). Wait for them to finish, then try again.');
      return;
    }

    const r = getResolution();
    const duration = getDuration();
    const payload = {
      mode: mode,
      prompt: prompt,
      negative_prompt: 'blurry, low quality, distorted, ugly, watermark, static, deformed',
      width: r.w,
      height: r.h,
      quality: r.q,
      orientation: orientation,
      duration: duration,
      model: modelSelect.value
    };
    if (mode === 'i2v') payload.refImage = refPhotoDataUrl;
    if (mode === 'v2v') payload.refImage = refVideoFrameDataUrl;

    generating = true;
    generateBtn.disabled = true;
    generateBtn.textContent = 'Cooking your video...';
    outputEmpty.classList.add('hidden');
    if (resultDownload) resultDownload.classList.add('hidden');
    startProgressUI();

    try {
      const res = await fetch('/api/generate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      const data = await res.json();
      if (!res.ok || data.error) {
        showOutputMessage('Generation failed.\n' + (data.error || res.statusText));
        if (data.details) showOutputMessage((data.details || '').slice(0, 400));
        if (data.fallbackUsed) showOutputMessage('CPU VAE fallback was attempted after the GPU VAE ran out of memory.');
        return;
      }
      stopProgressUI();
      progressPanel.classList.add('hidden');
      if (data.outputUrl) {
        showResult({
          videoUrl: data.outputUrl,
          meta: 'Generated locally with Wan2.2 TI2V 5B | ' + r.w + 'x' + r.h + ' | ' + duration + 's | ' + mode.toUpperCase()
        });
        loadHistory();
      } else {
        showOutputMessage('No output file was produced.');
      }
    } catch (err) {
      showOutputMessage('[Could not reach local backend] ' + err.message);
    } finally {
      generating = false;
      stopProgressUI();
      progressPanel.classList.add('hidden');
      generateBtn.disabled = false;
      generateBtn.textContent = 'Generate Video (Free)';
    }
  }

  generateBtn.addEventListener('click', generate);

  modelSelect.addEventListener('change', () => { /* selection handled in generate */ });
  loadModels();
  loadHistory();
})();
