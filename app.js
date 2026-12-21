(function () {
  'use strict';
  const $ = id => document.getElementById(id);
  const core = PhotoCore;
  const state = { source: null, original: null, file: null, url: '', result: null, mode: 'fill', turns: 0, load: 0, job: 0, timer: null, drag: null, busy: false };
  const bytes = n => n.toLocaleString('en-US') + ' bytes';
  function size(n) { return n >= 1000000 ? (n / 1000000).toFixed(2) + ' MB' : n >= 1000 ? (n / 1000).toFixed(1) + ' KB' : n + ' B'; }
  function message(id, text) { $(id).textContent = text; $(id).hidden = !text; }
  function status(text) { $('status').textContent = text; }
  function values() { return { x: Number($('horizontal').value) / 100, y: Number($('vertical').value) / 100 }; }

  function revokeOutput() {
    if (state.url) URL.revokeObjectURL(state.url);
    state.url = '';
    state.result = null;
    $('result').removeAttribute('src');
    $('result').hidden = true;
    $('download').disabled = true;
  }
  function releaseSource() {
    if (state.source && state.source !== state.original) { state.source.image.width = 1; state.source.image.height = 1; }
    if (state.original) state.original.close();
    state.source = state.original = null;
  }
  function clearOutputMetrics() {
    for (const id of ['output-dimensions', 'output-size', 'output-quality']) $(id).textContent = '—';
  }
  function controls() {
    const ready = !!state.source && !state.busy;
    for (const id of ['fill', 'fit', 'rotate', 'reset']) $(id).disabled = !ready;
    const r = state.source ? core.cropRect(state.source.width, state.source.height) : null;
    $('horizontal').disabled = !ready || state.mode === 'fit' || state.source.width - r.width < 1;
    $('vertical').disabled = !ready || state.mode === 'fit' || state.source.height - r.height < 1;
    $('fill').setAttribute('aria-pressed', String(state.mode === 'fill'));
    $('fit').setAttribute('aria-pressed', String(state.mode === 'fit'));
    $('positions').style.opacity = state.mode === 'fit' ? '0.45' : '1';
    $('preview-hint').textContent = !state.source ? 'An exact portrait ratio. A smaller file.' : state.mode === 'fit' ? 'Whole photo preserved. White padding added where needed.' : 'Drag the photo to reposition, or use the sliders.';
  }
  function drawOriginal() {
    if (!state.source) return;
    const s = state.source, c = $('original-canvas'), ctx = c.getContext('2d');
    const scale = Math.min(1, 900 / s.width, 650 / s.height);
    c.width = Math.max(1, Math.round(s.width * scale));
    c.height = Math.max(1, Math.round(s.height * scale));
    ctx.fillStyle = '#fff';ctx.fillRect(0, 0, c.width, c.height);
    ctx.drawImage(s.image, 0, 0, c.width, c.height);
    if (state.mode === 'fill') {
      const p = values(), r = core.cropRect(s.width, s.height, p.x, p.y);
      const x = r.x * scale, y = r.y * scale, w = r.width * scale, h = r.height * scale;
      ctx.fillStyle = 'rgba(13,38,26,.40)';
      ctx.fillRect(0, 0, c.width, y);ctx.fillRect(0, y + h, c.width, c.height - y - h);
      ctx.fillRect(0, y, x, h);ctx.fillRect(x + w, y, c.width - x - w, h);
      ctx.strokeStyle = '#fff';ctx.lineWidth = 2;ctx.strokeRect(x + 1, y + 1, Math.max(0, w - 2), Math.max(0, h - 2));
    }
  }
  function drawPreview() {
    if (!state.source) return;
    const p = values();
    core.paint($('preview'), state.source, state.mode, p.x, p.y, 240);
    $('preview').hidden = false;
    $('result').hidden = true;
    $('empty-output').hidden = true;
    drawOriginal();
  }
  function schedule(immediate = false) {
    clearTimeout(state.timer);
    const job = ++state.job;
    revokeOutput();
    clearOutputMetrics();
    drawPreview();
    $('badge').textContent = 'Processing';$('badge').className = 'badge';
    status('Preparing your JPEG…');
    state.timer = setTimeout(() => process(job), immediate ? 0 : 180);
  }
  async function process(job) {
    if (!state.source || job !== state.job) return;
    const p = values();
    try {
      const result = await core.compress(state.source, { mode: state.mode, ...p, isCancelled: () => job !== state.job, onProgress: status });
      if (job !== state.job) return;
      // This final assertion is independent of the compression loop.
      if (result.blob.size >= core.MAX_BYTES || result.width * 3 !== result.height * 2) throw new Error('The output did not meet the size or ratio requirement. Please try another photo.');
      state.result = result;
      state.url = URL.createObjectURL(result.blob);
      $('result').src = state.url;
      $('result').draggable = false;
      $('result').hidden = false;
      $('preview').hidden = true;
      $('output-dimensions').textContent = result.width + ' × ' + result.height;
      $('output-dimensions').appendChild(document.createElement('small')).textContent = '4:6 portrait';
      $('output-size').textContent = size(result.blob.size);
      $('output-size').appendChild(document.createElement('small')).textContent = bytes(result.blob.size);
      $('output-quality').textContent = Math.round(result.quality * 100) + '%';
      $('output-quality').appendChild(document.createElement('small')).textContent = result.resized ? 'Resized to meet limits' : state.mode === 'fit' ? 'Whole photo + padding' : 'Original crop resolution';
      $('badge').textContent = 'Ready · under 2 MB';$('badge').className = 'badge ready';
      $('download').disabled = false;
      const reduction = (1 - result.blob.size / state.file.size) * 100;
      status(reduction >= 1 ? Math.round(reduction) + '% smaller · ready to download.' : 'Ready to download · below 2,000,000 bytes.');
      message('error', '');
    } catch (error) {
      if (job !== state.job || error.name === 'AbortError') return;
      message('error', error.message || 'Something went wrong while preparing your photo. Please try again.');
      $('badge').textContent = 'Please try again';
      status('Choose another photo or adjust the frame to retry.');
    }
  }

  async function load(file) {
    if (!file) return;
    state.drag = null;
    const loadId = ++state.load;
    state.job++; clearTimeout(state.timer);
    revokeOutput();releaseSource();clearOutputMetrics();
    state.busy = true;
    $('dropzone').hidden = false;$('original-loaded').hidden = true;
    $('empty-output').hidden = false;$('preview').hidden = true;
    $('change').hidden = true;$('input-label').hidden = false;
    controls();
    message('error', '');message('notice', '');
    $('badge').textContent = 'Reading photo';$('badge').className = 'badge';status('Reading your photo…');
    try {
      const kind = await core.inspect(file);
      if (loadId !== state.load) return;
      const source = await core.decode(file, kind);
      if (loadId !== state.load) { source.close(); return; }
      state.original = state.source = source;
      state.file = file;state.turns = 0;state.mode = 'fill';
      $('horizontal').value = $('vertical').value = '50';
      $('original-name').textContent = file.name;
      $('original-details').textContent = kind.toUpperCase() + ' · oriented for display';
      $('original-dimensions').textContent = source.width + ' × ' + source.height;
      $('original-size').textContent = size(file.size);
      $('original-size').appendChild(document.createElement('small')).textContent = bytes(file.size);
      $('dropzone').hidden = true;$('original-loaded').hidden = false;
      $('change').hidden = false;$('input-label').hidden = true;
      state.busy = false;controls();schedule(true);
    } catch (error) {
      if (loadId !== state.load) return;
      state.busy = false;controls();
      message('error', error.message || 'We could not read this photo. Please try another file.');
      $('badge').textContent = 'Waiting for a photo';
      status('Choose another photo to continue.');
    }
  }

  $('file').addEventListener('change', e => { const file = e.target.files[0]; e.target.value = ''; load(file); });
  $('change').addEventListener('click', () => $('file').click());
  $('dropzone').addEventListener('click', () => $('file').click());
  $('dropzone').addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault();$('file').click(); } });
  // Prevent an accidental drop outside the card from navigating away with a private file.
  document.addEventListener('dragover', e => e.preventDefault());
  document.addEventListener('drop', e => {
    e.preventDefault();$('dropzone').classList.remove('dragover');
    if (!e.dataTransfer.files.length) return;
    load(e.dataTransfer.files[0]);
    if (e.dataTransfer.files.length > 1) message('notice', 'One photo at a time: we opened the first file.');
  });
  $('dropzone').addEventListener('dragover', () => $('dropzone').classList.add('dragover'));
  $('dropzone').addEventListener('dragleave', () => $('dropzone').classList.remove('dragover'));
  for (const id of ['horizontal', 'vertical']) $(id).addEventListener('input', () => schedule());
  for (const mode of ['fill', 'fit']) $(mode).addEventListener('click', () => { state.mode = mode;controls();schedule(); });
  $('reset').addEventListener('click', () => { $('horizontal').value = $('vertical').value = '50';state.mode = 'fill';controls();schedule(); });
  $('rotate').addEventListener('click', () => {
    if (!state.original) return;
    state.drag = null;
    state.job++;
    if (state.source !== state.original) { state.source.image.width = 1;state.source.image.height = 1; }
    state.turns = (state.turns + 1) % 4;
    if (state.turns === 0) state.source = state.original;
    else {
      const c = document.createElement('canvas'), o = state.original;
      c.width = state.turns % 2 ? o.height : o.width;
      c.height = state.turns % 2 ? o.width : o.height;
      const ctx = c.getContext('2d');
      ctx.translate(c.width / 2, c.height / 2);ctx.rotate(state.turns * Math.PI / 2);
      ctx.drawImage(o.image, -o.width / 2, -o.height / 2);
      state.source = { image: c, width: c.width, height: c.height };
    }
    $('horizontal').value = $('vertical').value = '50';controls();schedule();
  });
  $('output-stage').addEventListener('pointerdown', e => {
    if (!state.source || state.mode !== 'fill' || !['preview', 'result'].includes(e.target.id)) return;
    const p = values(), r = core.cropRect(state.source.width, state.source.height);
    state.drag = { clientX: e.clientX, clientY: e.clientY, ...p, rect: e.target.getBoundingClientRect(), crop: r };
    $('output-stage').setPointerCapture(e.pointerId);e.preventDefault();
  });
  $('output-stage').addEventListener('pointermove', e => {
    if (!state.drag) return;
    const d = state.drag, s = state.source;
    const dx = (e.clientX - d.clientX) * d.crop.width / d.rect.width;
    const dy = (e.clientY - d.clientY) * d.crop.height / d.rect.height;
    if (s.width > d.crop.width + 1) $('horizontal').value = String(100 * Math.max(0, Math.min(1, d.x - dx / (s.width - d.crop.width))));
    if (s.height > d.crop.height + 1) $('vertical').value = String(100 * Math.max(0, Math.min(1, d.y - dy / (s.height - d.crop.height))));
    schedule();
  });
  function endDrag() { state.drag = null; }
  $('output-stage').addEventListener('pointerup', endDrag);
  $('output-stage').addEventListener('pointercancel', endDrag);
  $('output-stage').addEventListener('lostpointercapture', endDrag);
  $('download').addEventListener('click', () => {
    if (!state.result || !state.url || state.result.blob.size >= core.MAX_BYTES) return;
    const a = document.createElement('a');a.href = state.url;a.download = core.filename(state.file.name);
    document.body.appendChild(a);a.click();a.remove();
    status('JPEG download requested. Your original photo is unchanged.');
  });
  $('example').addEventListener('click', async () => {
    $('example').disabled = true;
    try {
      // A built-in illustration: no remote stock images or network requests.
      const c = document.createElement('canvas');c.width = 1800;c.height = 1200;
      const ctx = c.getContext('2d');
      const sky = ctx.createLinearGradient(0, 0, 0, 1200);sky.addColorStop(0, '#d2e4df');sky.addColorStop(1, '#f7e2b6');
      ctx.fillStyle = sky;ctx.fillRect(0, 0, 1800, 1200);
      ctx.fillStyle = '#f5cb80';ctx.beginPath();ctx.arc(1190, 330, 145, 0, Math.PI * 2);ctx.fill();
      ctx.fillStyle = '#8aaba0';ctx.beginPath();ctx.moveTo(0, 790);ctx.lineTo(430, 380);ctx.lineTo(950, 920);ctx.lineTo(1480, 470);ctx.lineTo(1800, 800);ctx.lineTo(1800, 1200);ctx.lineTo(0, 1200);ctx.fill();
      ctx.fillStyle = '#527f6d';ctx.beginPath();ctx.moveTo(0, 1030);ctx.quadraticCurveTo(490, 620, 1000, 980);ctx.quadraticCurveTo(1450, 1200, 1800, 810);ctx.lineTo(1800, 1200);ctx.lineTo(0, 1200);ctx.fill();
      ctx.fillStyle = '#254e3e';ctx.beginPath();ctx.moveTo(0, 1150);ctx.quadraticCurveTo(800, 810, 1800, 1160);ctx.lineTo(1800, 1200);ctx.lineTo(0, 1200);ctx.fill();
      const blob = await core.encode(c, .92);c.width = c.height = 1;
      await load(new File([blob], 'example-landscape.jpg', { type: 'image/jpeg' }));
      message('notice', 'Example illustration loaded. Try repositioning the landscape or fitting the whole image.');
    } catch (error) { message('error', error.message || 'The example could not be loaded. Please choose a photo.'); }
    finally { $('example').disabled = false; }
  });
  window.addEventListener('pagehide', event => { if (event.persisted) return;state.load++;state.job++;clearTimeout(state.timer);revokeOutput();releaseSource(); });
  controls();
})();
