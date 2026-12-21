/* Photo processing only. No network requests, dependencies or stored images. */
(function (root) {
  'use strict';
  const MAX_BYTES = 2000000;
  const TARGET_BYTES = 1900000;
  const MAX_FILE_BYTES = 20000000;
  const MAX_PIXELS = 24000000;
  const MAX_EDGE = 16384;
  const QUALITIES = [0.92, 0.88, 0.84, 0.80, 0.76, 0.72, 0.70];

  function checkDimensions(width, height) {
    if (!width || !height || width > MAX_EDGE || height > MAX_EDGE || width * height > MAX_PIXELS) {
      throw new Error('This image is too large to process safely here. Please use a photo up to 24 megapixels, with neither side above 16,384 pixels.');
    }
  }

  // Read common format dimensions before decode when the header makes them available.
  function headerDimensions(bytes, kind) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    if (kind === 'png' && bytes.length >= 24) return [view.getUint32(16), view.getUint32(20)];
    if (kind === 'webp' && bytes.length >= 30 && String.fromCharCode(...bytes.slice(12, 16)) === 'VP8X') {
      return [1 + bytes[24] + (bytes[25] << 8) + (bytes[26] << 16), 1 + bytes[27] + (bytes[28] << 8) + (bytes[29] << 16)];
    }
    if (kind === 'jpeg') {
      let i = 2;
      while (i + 8 < bytes.length) {
        if (bytes[i] !== 255) break;
        while (bytes[i] === 255) i++;
        const marker = bytes[i++];
        if (marker === 217 || marker === 218) break;
        if (marker === 1 || (marker >= 208 && marker <= 215)) continue;
        if (i + 2 > bytes.length) break;
        const length = view.getUint16(i);
        if (length < 2 || i + length > bytes.length) break;
        if ([192,193,194,195,197,198,199,201,202,203,205,206,207].includes(marker)) {
          return [view.getUint16(i + 5), view.getUint16(i + 3)];
        }
        i += length;
      }
    }
    return null;
  }

  async function inspect(file) {
    if (!file || file.size === 0) throw new Error('That file is empty. Please choose a photo.');
    if (file.size > MAX_FILE_BYTES) throw new Error('Please choose a photo smaller than 20 MB.');
    const b = new Uint8Array(await file.slice(0, 262144).arrayBuffer());
    const text = (a, z) => String.fromCharCode(...b.slice(a, z));
    let kind = '';
    if (b[0] === 255 && b[1] === 216 && b[2] === 255) kind = 'jpeg';
    else if ([137,80,78,71,13,10,26,10].every((v, i) => b[i] === v)) kind = 'png';
    else if (text(0, 4) === 'RIFF' && text(8, 12) === 'WEBP') kind = 'webp';
    else if (text(4, 8) === 'ftyp' && /heic|heix|hevc|hevx|heim|heis|mif1|msf1/.test(text(8, 64)) && !/avif|avis/.test(text(8, 64))) kind = 'heic';
    if (!kind) throw new Error('Please choose a valid JPG, PNG or WebP photo. HEIC works only when this browser can decode it.');
    const dimensions = headerDimensions(b, kind);
    if (dimensions) checkDimensions(...dimensions);
    return kind;
  }

  async function decode(file, kind) {
    // The browser applies EXIF orientation. Do not apply a second manual rotation.
    try {
      if (typeof createImageBitmap === 'function') {
        const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
        try { checkDimensions(bitmap.width, bitmap.height); }
        catch (error) { bitmap.close(); throw error; }
        return { image: bitmap, width: bitmap.width, height: bitmap.height, close: () => bitmap.close() };
      }
    } catch (error) {
      if (/too large/.test(error.message)) throw error;
      // Safari may support HEIC through HTMLImageElement even when bitmap decoding fails.
    }
    const url = URL.createObjectURL(file);
    try {
      const img = new Image();
      img.src = url;
      await new Promise((resolve, reject) => { img.onload = resolve; img.onerror = reject; });
      checkDimensions(img.naturalWidth, img.naturalHeight);
      return { image: img, width: img.naturalWidth, height: img.naturalHeight, close: () => { img.src = ''; URL.revokeObjectURL(url); } };
    } catch (error) {
      URL.revokeObjectURL(url);
      if (/too large/.test(error.message || '')) throw error;
      if (kind === 'heic') throw new Error('This browser could not decode that HEIC photo. Convert it to JPG or try a browser with HEIC support. See the HEIC note below.');
      throw new Error('We could not read that photo. It may be damaged or unsupported. Please try another JPG, PNG or WebP file.');
    }
  }

  function cropRect(width, height, x = 0.5, y = 0.5) {
    const w = Math.min(width, height * 2 / 3);
    const h = w * 3 / 2;
    return { x: (width - w) * Math.max(0, Math.min(1, x)), y: (height - h) * Math.max(0, Math.min(1, y)), width: w, height: h };
  }

  function outputUnits(width, height, mode) {
    // Every JPEG is exactly 2k × 3k pixels. Never upscale the source.
    if (mode === 'fit') return Math.max(1, Math.floor(Math.max(width / 2, height / 3)));
    return Math.max(1, Math.floor(Math.min(width / 2, height / 3)));
  }

  function paint(canvas, source, mode, x, y, units) {
    canvas.width = units * 2;
    canvas.height = units * 3;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Your browser could not create an image canvas. Please try another browser.');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    if (mode === 'fit') {
      const scale = Math.min(canvas.width / source.width, canvas.height / source.height);
      const w = source.width * scale, h = source.height * scale;
      ctx.drawImage(source.image, (canvas.width - w) / 2, (canvas.height - h) / 2, w, h);
    } else {
      const r = cropRect(source.width, source.height, x, y);
      ctx.drawImage(source.image, r.x, r.y, r.width, r.height, 0, 0, canvas.width, canvas.height);
    }
  }

  function encode(canvas, quality) {
    return new Promise((resolve, reject) => {
      canvas.toBlob(blob => {
        if (blob && blob.type === 'image/jpeg') resolve(blob);
        else reject(new Error('JPEG encoding failed. Try a smaller image or another browser.'));
      }, 'image/jpeg', quality);
    });
  }

  // Accept an injected encoder for deterministic tests of both compression stages.
  async function compress(source, options = {}) {
    const { mode = 'fill', x = 0.5, y = 0.5, isCancelled = () => false, onProgress = () => {}, encoder = encode } = options;
    let units = outputUnits(source.width, source.height, mode);
    const initialUnits = units;
    // Fit can add padding: bound the new output allocation as well as the input.
    units = Math.min(units, Math.floor(Math.sqrt(MAX_PIXELS / 6)), Math.floor(MAX_EDGE / 3));
    const canvas = document.createElement('canvas');
    let attempts = 0;
    function checkCancelled() { if (isCancelled()) throw new DOMException('Superseded', 'AbortError'); }
    async function attempt(quality) {
      checkCancelled();
      onProgress('Compressing photo…');
      const blob = await encoder(canvas, quality);
      checkCancelled();
      attempts++;
      return blob;
    }
    try {
      paint(canvas, source, mode, x, y, units);
      let blob;
      for (const quality of QUALITIES) {
        blob = await attempt(quality);
        if (blob.size <= TARGET_BYTES && blob.size < MAX_BYTES) {
          return { blob, width: units * 2, height: units * 3, quality, attempts, resized: units < initialUnits };
        }
      }
      while (units > 1) {
        // Size is roughly proportional to pixel count. A safety factor avoids tiny reductions.
        const scale = Math.min(0.85, Math.sqrt(TARGET_BYTES / blob.size) * 0.95);
        units = Math.max(1, Math.min(units - 1, Math.floor(units * scale)));
        paint(canvas, source, mode, x, y, units);
        blob = await attempt(0.70);
        if (blob.size <= TARGET_BYTES && blob.size < MAX_BYTES) return { blob, width: units * 2, height: units * 3, quality: 0.70, attempts, resized: true };
      }
      throw new Error('We could not create a JPEG under 2 MB. Please try a different photo.');
    } finally {
      canvas.width = 1;
      canvas.height = 1;
    }
  }

  function filename(name) {
    const stem = name.replace(/\.[^.]+$/, '').replace(/[<>:"/\\|?*\u0000-\u001f]/g, '-').slice(0, 100).trim() || 'photo';
    return stem + '-4x6.jpg';
  }

  root.PhotoCore = Object.freeze({ MAX_BYTES, TARGET_BYTES, MAX_PIXELS, QUALITIES, inspect, decode, cropRect, outputUnits, paint, encode, compress, filename, checkDimensions });
})(globalThis);
