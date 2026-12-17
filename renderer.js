// Canvas Subtitle & Card Renderer
// Supports:
// 1. Standard video subtitles (custom offset X/Y)
// 2. Spotify Lyric Cards (5-line checklist, hidden lines '???', song & artist guessing modes)

function wrapTextLines(ctx, text, maxWidth) {
  if (!text) return [];
  const lines = [];
  let line = '';
  for (const ch of text) {
    if (ctx.measureText(line + ch).width > maxWidth && line) {
      lines.push(line);
      line = '';
    }
    line += ch;
  }
  if (line) lines.push(line);
  return lines;
}

function renderSubtitleOnImage(cleanBase64, text, offsetX = 0, offsetY = 0, spotifyOptions = null) {
  return new Promise((resolve) => {
    if (!cleanBase64) return resolve(null);
    const img = new Image();
    img.onload = () => {
      const w = img.naturalWidth || img.width;
      const h = img.naturalHeight || img.height;
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d');
      ctx.drawImage(img, 0, 0, w, h);

      // Mode A: Spotify Lyric Card rendering
      if (spotifyOptions && spotifyOptions.isSpotify) {
        renderSpotifyCard(ctx, w, h, text, offsetX, offsetY, spotifyOptions);
        return resolve(canvas.toDataURL('image/png'));
      }

      // Mode B: Standard video subtitle rendering
      if (!text || !text.trim()) {
        return resolve(canvas.toDataURL('image/png'));
      }

      const size = Math.round(h * 0.055);
      ctx.font = `700 ${size}px "Noto Sans TC", "Microsoft JhengHei", "PingFang TC", sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'bottom';
      ctx.lineJoin = 'round';

      const maxW = w * 0.86;
      const lines = wrapTextLines(ctx, text, maxW);

      const centerX = (w / 2) + Number(offsetX || 0);
      let y = (h - h * 0.07) + Number(offsetY || 0);

      for (const l of lines.reverse()) {
        ctx.lineWidth = size * 0.18;
        ctx.strokeStyle = 'rgba(0, 0, 0, 0.9)';
        ctx.strokeText(l, centerX, y);
        ctx.fillStyle = '#ffffff';
        ctx.fillText(l, centerX, y);
        y -= size * 1.25;
      }

      resolve(canvas.toDataURL('image/png'));
    };
    img.onerror = () => resolve(null);
    img.src = cleanBase64;
  });
}

function renderSpotifyCard(ctx, w, h, currentText, offsetX, offsetY, opts) {
  ctx.save();

  // 1. Bottom Metadata & Guessing Mode Bar
  const bottomY = h - 50;
  const thumbSize = 80;
  const thumbX = 40;
  const thumbY = h - 40 - thumbSize;
  const infoStartX = 140; // right of the 80x80 album art thumbnail

  // 1-1. Cover Art Masking (when hideCover is true)
  if (opts.hideCover) {
    ctx.save();
    ctx.beginPath();
    if (ctx.roundRect) {
      ctx.roundRect(thumbX - 2, thumbY - 2, thumbSize + 4, thumbSize + 4, 12);
    } else {
      ctx.rect(thumbX - 2, thumbY - 2, thumbSize + 4, thumbSize + 4);
    }
    const bgGrad = ctx.createLinearGradient(thumbX, thumbY, thumbX + thumbSize, thumbY + thumbSize);
    bgGrad.addColorStop(0, '#1c1d29');
    bgGrad.addColorStop(1, '#0e0f17');
    ctx.fillStyle = bgGrad;
    ctx.fill();

    ctx.strokeStyle = 'rgba(255, 255, 255, 0.16)';
    ctx.lineWidth = 1.5;
    ctx.stroke();

    ctx.font = '36px "Segoe UI Emoji", "Apple Color Emoji", "Noto Color Emoji", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.shadowColor = 'rgba(0, 0, 0, 0.8)';
    ctx.shadowBlur = 10;
    ctx.fillText('❓', thumbX + thumbSize / 2, thumbY + thumbSize / 2);
    ctx.restore();
  }

  // 1-2. Title text & style based on guessing mode
  let displayTitle = opts.trackTitle || '';
  let titleColor = '#ffffff';
  if (opts.hideTitle) {
    displayTitle = '❓ ？？？？？？';
    titleColor = '#fde68a';
  }

  // 1-3. Artist & Album text & style based on guessing mode
  let artistPart = '';
  let artistColor = '#94a3b8';
  if (opts.hideArtist) {
    artistPart = '🙈 ？？？？';
    artistColor = '#f87171';
  } else {
    artistPart = opts.artist || 'Unknown Artist';
    artistColor = '#94a3b8';
  }

  let albumPart = '';
  if (!opts.hideAlbum && opts.album && opts.album !== opts.trackTitle) {
    albumPart = ` • ${opts.album}`;
  }
  const displayArtist = `${artistPart}${albumPart}`;

  // Draw Title
  const titleSize = Math.max(18, Math.round(h * 0.034));
  ctx.font = `700 ${titleSize}px "Noto Sans TC", "Segoe UI", sans-serif`;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.shadowColor = 'rgba(0, 0, 0, 0.8)';
  ctx.shadowBlur = 8;
  ctx.fillStyle = titleColor;
  ctx.fillText(displayTitle, infoStartX, bottomY - 14);

  // Draw Artist & Album
  const artistSize = Math.max(14, Math.round(h * 0.025));
  ctx.font = `500 ${artistSize}px "Noto Sans TC", "Segoe UI", sans-serif`;
  ctx.fillStyle = artistColor;
  ctx.fillText(displayArtist, infoStartX, bottomY + 12);

  // 2. 5-Line Lyrics Checklist Rendering
  const rawBefore = Array.isArray(opts.beforeLyrics) ? opts.beforeLyrics : [];
  const rawAfter = Array.isArray(opts.afterLyrics) ? opts.afterLyrics : [];
  const candidateText = (currentText && currentText.trim()) ? currentText.trim() : (opts.currentLyric || '').trim();
  const mainText = candidateText;

  // Unified 5 lines in order:
  // 0: 前2句
  // 1: 前1句
  // 2: 當前句 (唱到★)
  // 3: 後1句
  // 4: 後2句
  const all5 = [
    rawBefore.length >= 2 ? rawBefore[rawBefore.length - 2] : '',
    rawBefore.length >= 1 ? rawBefore[rawBefore.length - 1] : '',
    mainText,
    rawAfter.length >= 1 ? rawAfter[0] : '',
    rawAfter.length >= 2 ? rawAfter[1] : ''
  ];

  let selected = Array.isArray(opts.selectedLyrics) && opts.selectedLyrics.length === 5
    ? opts.selectedLyrics.slice()
    : [false, false, true, false, false];

  // Rule: "五句中有勾選的才會顯示 都沒有勾選時 強制勾選第三句(當前句)"
  if (!selected.some(Boolean)) {
    selected[2] = true;
  }

  // Active indices span:
  // Rule: "當前句隱藏時 必定用???來表示"
  // Rule: "在勾選句之間如果有隱藏句 隱藏句也要用???來表示"
  const checkedIndices = [];
  for (let i = 0; i < 5; i++) {
    if (selected[i]) checkedIndices.push(i);
  }

  const activeIndices = checkedIndices.slice();
  if (!selected[2] && checkedIndices.length > 0) {
    activeIndices.push(2);
  }

  const minIdx = Math.min(...activeIndices);
  const maxIdx = Math.max(...activeIndices);

  const mainSize = Math.max(26, Math.round(h * 0.054));
  const subSize = Math.max(20, Math.round(h * 0.038));
  const maxW = w * 0.82;

  const blocks = [];

  for (let i = minIdx; i <= maxIdx; i++) {
    const isCurrent = (i === 2);
    const isChecked = selected[i] === true;
    const content = all5[i];

    let textToRender = '';
    let isMain = false;
    let isMasked = false;

    if (isCurrent) {
      isMain = true;
      if (isChecked) {
        textToRender = content || (typeof t === 'function' ? t('lyrics_none') : '(No lyrics)');
      } else {
        textToRender = '❓ ？？？？？？';
        isMasked = true;
      }
    } else {
      isMain = false;
      if (isChecked) {
        if (content) {
          textToRender = content;
        }
      } else {
        // Hidden intermediate line
        textToRender = '？？？';
        isMasked = true;
      }
    }

    if (!textToRender) continue;

    const fontSize = isMain ? mainSize : subSize;
    const weight = isMain ? '700' : '500';
    let color = '#ffffff';
    if (isMasked) {
      color = isMain ? '#fde68a' : 'rgba(253, 230, 138, 0.6)';
    } else if (!isMain) {
      color = 'rgba(255, 255, 255, 0.45)';
    }

    ctx.font = `${weight} ${fontSize}px "Noto Sans TC", "Segoe UI", sans-serif`;
    const wrapped = wrapTextLines(ctx, textToRender, maxW);
    for (const l of wrapped) {
      blocks.push({
        text: l,
        size: fontSize,
        weight,
        color,
        isMain,
        isMasked
      });
    }
  }

  // Compute total height to center vertically
  let totalHeight = 0;
  for (const b of blocks) {
    totalHeight += b.size * (b.isMain ? 1.4 : 1.3);
  }

  const centerX = (w / 2) + Number(offsetX || 0);
  let curY = ((h * 0.42) - (totalHeight / 2)) + Number(offsetY || 0);

  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';

  for (const b of blocks) {
    ctx.font = `${b.weight} ${b.size}px "Noto Sans TC", "Microsoft JhengHei", sans-serif`;
    ctx.shadowColor = b.isMain ? 'rgba(0, 0, 0, 0.95)' : 'rgba(0, 0, 0, 0.7)';
    ctx.shadowBlur = b.isMain ? 14 : 6;
    if (b.isMain) {
      ctx.lineWidth = b.size * 0.16;
      ctx.strokeStyle = 'rgba(0, 0, 0, 0.85)';
      ctx.strokeText(b.text, centerX, curY);
    }
    ctx.fillStyle = b.color;
    ctx.fillText(b.text, centerX, curY);

    curY += b.size * (b.isMain ? 1.4 : 1.3);
  }

  ctx.restore();
}
