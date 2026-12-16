(function () {
  function initSnow(canvasId, options = {}) {
    const canvas = document.getElementById(canvasId);
    if (!canvas) return { setEnabled: () => {}, burst: () => {} };
    const ctx = canvas.getContext('2d');
    let enabled = options.enabled !== false;
    let width = 0;
    let height = 0;
    const count = options.count || 75;
    const maxDrift = options.maxDrift ?? 18; // bottom screen snowbank cap
    const maxCardDrift = options.maxCardDrift ?? 24; // ~1 inch max snow cap on Re-Spin Here card
    const binWidth = 10;
    const cardBinWidth = 7;
    let bins = [];
    let cardBins = [];
    const flakes = [];
    const burstParticles = [];
    let windAngle = 0;

    function resize() {
      width = canvas.width = window.innerWidth;
      height = canvas.height = window.innerHeight;
      const numBins = Math.max(10, Math.ceil(width / binWidth) + 1);
      const nextBins = new Array(numBins).fill(0);
      for (let i = 0; i < Math.min(bins.length, nextBins.length); i++) {
        nextBins[i] = bins[i];
      }
      bins = nextBins;
    }

    function makeFlake(randomY = true) {
      const depth = Math.random();
      return {
        x: Math.random() * (width || window.innerWidth),
        y: randomY ? Math.random() * (height || window.innerHeight) : -12,
        r: 1 + depth * 2.6,
        depth,
        vy: 0.38 + depth * 1.15,
        alpha: 0.18 + depth * 0.55,
        wobble: Math.random() * Math.PI * 2,
        isCrystal: depth > 0.84 && Math.random() > 0.5,
        rot: Math.random() * Math.PI
      };
    }

    resize();
    window.addEventListener('resize', resize);
    for (let i = 0; i < count; i++) flakes.push(makeFlake(true));

    function syncCardBins(cardWidth) {
      const needed = Math.max(6, Math.ceil(cardWidth / cardBinWidth) + 1);
      if (cardBins.length !== needed) {
        const next = new Array(needed).fill(0);
        for (let i = 0; i < Math.min(cardBins.length, next.length); i++) {
          next[i] = cardBins[i];
        }
        cardBins = next;
      }
    }

    function getCardCap(idx, total) {
      // Taper gently at the very edges so drifts sit cleanly inside the top edge
      const edgeDist = Math.min(idx, total - 1 - idx);
      const edgeFactor = Math.min(1, edgeDist / 2.5);
      return maxCardDrift * (0.2 + 0.8 * edgeFactor);
    }

    function depositToArray(arr, idx, amount, capFn) {
      const spread = [
        [idx - 1, amount * 0.28],
        [idx, amount],
        [idx + 1, amount * 0.28]
      ];
      for (const [bIdx, add] of spread) {
        if (bIdx >= 0 && bIdx < arr.length) {
          const cap = capFn(bIdx, arr.length);
          arr[bIdx] = Math.min(cap, arr[bIdx] + add);
        }
      }

      // Angle-of-repose relaxation only near impact so localized piles stay uneven
      const maxSlope = 3.8;
      const start = Math.max(0, idx - 4);
      const end = Math.min(arr.length - 2, idx + 4);
      for (let i = start; i <= end; i++) {
        const diff = arr[i] - arr[i + 1];
        if (diff > maxSlope) {
          const shift = (diff - maxSlope) * 0.35;
          arr[i] -= shift;
          arr[i + 1] = Math.min(capFn(i + 1, arr.length), arr[i + 1] + shift);
        } else if (-diff > maxSlope) {
          const shift = (-diff - maxSlope) * 0.35;
          arr[i + 1] -= shift;
          arr[i] = Math.min(capFn(i, arr.length), arr[i] + shift);
        }
      }
    }

    function drawSnowCurve(arr, startX, stepW, baseY, maxH) {
      if (arr.length < 2) return;
      let hasSnow = false;
      for (let i = 0; i < arr.length; i++) {
        if (arr[i] > 0.3) {
          hasSnow = true;
          break;
        }
      }
      if (!hasSnow) return;

      ctx.save();
      ctx.beginPath();
      ctx.moveTo(startX, baseY);
      ctx.lineTo(startX, baseY - arr[0]);

      for (let i = 0; i < arr.length - 1; i++) {
        const x0 = startX + i * stepW;
        const y0 = baseY - arr[i];
        const x1 = startX + (i + 1) * stepW;
        const y1 = baseY - arr[i + 1];
        const cx = (x0 + x1) / 2;
        const cy = (y0 + y1) / 2;
        ctx.quadraticCurveTo(x0, y0, cx, cy);
      }

      const endX = startX + (arr.length - 1) * stepW;
      ctx.lineTo(endX, baseY - arr[arr.length - 1]);
      ctx.lineTo(endX, baseY);
      ctx.closePath();

      const grad = ctx.createLinearGradient(0, baseY - maxH, 0, baseY);
      grad.addColorStop(0, 'rgba(240, 249, 255, 0.95)');
      grad.addColorStop(0.55, 'rgba(224, 242, 254, 0.86)');
      grad.addColorStop(1, 'rgba(203, 213, 225, 0.82)');
      ctx.fillStyle = grad;
      ctx.fill();

      ctx.strokeStyle = 'rgba(255, 255, 255, 0.7)';
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.restore();
    }

    function drawCrystal(x, y, radius, rot, alpha) {
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(rot);
      ctx.strokeStyle = `rgba(224, 242, 254, ${alpha})`;
      ctx.lineWidth = 1;
      for (let i = 0; i < 3; i++) {
        ctx.rotate(Math.PI / 3);
        ctx.beginPath();
        ctx.moveTo(-radius, 0);
        ctx.lineTo(radius, 0);
        ctx.stroke();
      }
      ctx.restore();
    }

    function burst(cx = width / 2, cy = height / 2, total = 65) {
      const colors = ['#f7f4ec', '#fcd34d', '#ef233c', '#67b7e8', '#34d399'];
      for (let i = 0; i < total; i++) {
        const angle = Math.random() * Math.PI * 2;
        const speed = 2.8 + Math.random() * 8.2;
        burstParticles.push({
          x: cx,
          y: cy,
          vx: Math.cos(angle) * speed,
          vy: Math.sin(angle) * speed - 1.8,
          w: 3 + Math.random() * 4,
          h: 2 + Math.random() * 3,
          rot: Math.random() * Math.PI,
          vrot: (Math.random() - 0.5) * 0.25,
          life: 1,
          decay: 0.012 + Math.random() * 0.014,
          color: colors[i % colors.length]
        });
      }
    }

    function getActiveRespinCardTarget() {
      const modalOpen = Boolean(document.querySelector('.respin-modal.active'));
      if (modalOpen) return null;
      const cardEl = document.querySelector('.respin-hub-card');
      if (!cardEl || cardEl.offsetParent === null) return null;
      const rect = cardEl.getBoundingClientRect();
      if (rect.width < 40 || rect.top < 0 || rect.top > height) return null;
      const left = rect.left + 16;
      const cardW = Math.max(20, rect.right - left);
      syncCardBins(cardW);
      return { left, right: rect.right, top: rect.top + 1, width: cardW };
    }

    function frame() {
      ctx.clearRect(0, 0, width, height);
      windAngle += 0.005;
      const wind = Math.sin(windAngle) * 0.38;
      const cardTarget = enabled ? getActiveRespinCardTarget() : null;

      if (enabled) {
        for (const f of flakes) {
          f.wobble += 0.016 + f.depth * 0.01;
          f.rot += 0.008;
          const prevY = f.y;
          f.x += wind * (0.4 + f.depth) + Math.sin(f.wobble) * (0.25 + f.depth * 0.35);
          f.y += f.vy;

          // Check landing on Re-Spin Here card top edge
          if (cardTarget && f.x >= cardTarget.left && f.x <= cardTarget.right) {
            const cIdx = Math.max(0, Math.min(cardBins.length - 1, Math.floor((f.x - cardTarget.left) / cardBinWidth)));
            const cardSurfaceY = cardTarget.top - (cardBins[cIdx] || 0);
            if (prevY <= cardSurfaceY + 2 && f.y >= cardSurfaceY) {
              depositToArray(cardBins, cIdx, 0.85 + f.r * 0.35, getCardCap);
              f.y = -12;
              f.x = Math.random() * width;
              continue;
            }
          }

          const binIdx = Math.max(0, Math.min(bins.length - 1, Math.floor(f.x / binWidth)));
          const groundY = height - (bins[binIdx] || 0);

          if (f.y >= groundY) {
            if (maxDrift > 0) {
              depositToArray(bins, binIdx, 0.4 + f.r * 0.16, () => maxDrift);
            }
            f.y = -12;
            f.x = Math.random() * width;
          }
          if (f.x > width + 12) f.x = -12;
          if (f.x < -12) f.x = width + 12;

          if (f.isCrystal) {
            drawCrystal(f.x, f.y, f.r + 1.8, f.rot, f.alpha);
          } else {
            ctx.beginPath();
            ctx.arc(f.x, f.y, f.r, 0, Math.PI * 2);
            ctx.fillStyle = `rgba(247, 244, 236, ${f.alpha})`;
            ctx.fill();
          }
        }

        if (maxDrift > 0) {
          drawSnowCurve(bins, 0, binWidth, height, maxDrift);
        }
        if (cardTarget && maxCardDrift > 0) {
          drawSnowCurve(cardBins, cardTarget.left, cardBinWidth, cardTarget.top, maxCardDrift);
        }
      }

      for (let i = burstParticles.length - 1; i >= 0; i--) {
        const b = burstParticles[i];
        b.x += b.vx;
        b.y += b.vy;
        b.vy += 0.11;
        b.vx *= 0.985;
        b.rot += b.vrot;
        b.life -= b.decay;
        if (b.life <= 0) {
          burstParticles.splice(i, 1);
          continue;
        }
        ctx.save();
        ctx.globalAlpha = Math.max(0, b.life);
        ctx.translate(b.x, b.y);
        ctx.rotate(b.rot);
        ctx.fillStyle = b.color;
        ctx.fillRect(-b.w / 2, -b.h / 2, b.w, b.h);
        ctx.restore();
      }

      requestAnimationFrame(frame);
    }

    requestAnimationFrame(frame);

    return {
      setEnabled(val) {
        enabled = Boolean(val);
        canvas.style.display = enabled ? 'block' : 'none';
      },
      burst
    };
  }

  window.WinterSnow = { initSnow };
})();
