(function () {
  const params = new URLSearchParams(window.location.search);
  if (params.get('bg') === 'winter') {
    document.body.classList.add('winter-bg');
  }

  // Strictly cap snowbank height on the overlay so it never blocks the ticker or bracket
  const snow = window.WinterSnow.initSnow('snow-canvas', { count: 55, enabled: true, maxDrift: 11 });

  const lightsEl = document.getElementById('ov-lights');
  if (lightsEl) {
    const colors = ['red', 'warm', 'pine', 'frost'];
    lightsEl.innerHTML = Array.from({ length: 30 }, (_, i) => {
      return `<span class="bulb ${colors[i % colors.length]}"></span>`;
    }).join('');
  }

  let latestState = null;
  let highlightTeamIds = new Set();
  let animationQueue = [];
  let isAnimating = false;
  let chipToastTimer = null;

  function esc(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function formatMoney(val) {
    const num = Number(val) || 0;
    return Number.isInteger(num) ? `$${num.toLocaleString()}` : `$${num.toFixed(2)}`;
  }

  function formatCountdown(totalSecs) {
    const s = Math.max(0, Math.floor(totalSecs || 0));
    const hrs = Math.floor(s / 3600);
    const mins = Math.floor((s % 3600) / 60);
    const secs = s % 60;
    const mm = String(mins).padStart(2, '0');
    const ss = String(secs).padStart(2, '0');
    return hrs > 0 ? `${hrs}:${mm}:${ss}` : `${mm}:${ss}`;
  }

  function renderOverlayTimer(timer) {
    const box = document.getElementById('ov-timer-box');
    if (!box || !timer) return;
    if (timer.visible === false) {
      box.style.display = 'none';
      return;
    }
    box.style.display = 'flex';
    let secs = Math.max(0, Number(timer.remainingSeconds) || 0);
    if (timer.running && timer.targetEndTime) {
      secs = Math.max(0, Math.ceil((Date.parse(timer.targetEndTime) - Date.now()) / 1000));
    }
    document.getElementById('ov-timer-label').textContent = timer.label || 'Countdown';
    document.getElementById('ov-timer-val').textContent = formatCountdown(secs);
    document.getElementById('ov-timer-sub').textContent = timer.running
      ? secs === 0
        ? 'Time Up'
        : 'Counting Down'
      : 'Paused';
    box.classList.toggle('urgent', timer.running && secs <= 60);
  }

  setInterval(() => {
    if (latestState && latestState.timer) {
      renderOverlayTimer(latestState.timer);
    }
  }, 250);

  function renderTicker(state) {
    const tickerWrap = document.getElementById('ov-ticker');
    const track = document.getElementById('ov-ticker-track');
    if (!state.settings.overlayShowTicker) {
      tickerWrap.style.display = 'none';
      return;
    }
    tickerWrap.style.display = 'flex';

    const items = [];
    for (const ev of (state.respinHistory || []).slice(0, 8)) {
      if (ev.type === 'custom_purchase') {
        items.push(`CUSTOM SEED: ${ev.teamName} moved #${ev.oldSeed} -> #${ev.newSeed}${ev.amount > 0 ? ` (+${formatMoney(ev.amount)})` : ''}`);
      } else {
        items.push(`RESPIN: ${ev.teamName} spun #${ev.oldSeed} <-> #${ev.newSeed} (${ev.swappedWithTeamName || ''}) +${formatMoney(ev.amount)}`);
      }
    }
    for (const c of (state.chipIns || []).slice(0, 8)) {
      items.push(`CHIP-IN: ${c.contributor} added ${formatMoney(c.amount)}${c.note ? ` — "${c.note}"` : ''}`);
    }

    if (!items.length) {
      items.push(`$${state.settings.respinPrice} LIVE RE-SPIN: Randomize your team's bracket seed live on stream!`);
      items.push(`${state.settings.tournamentName} — Chip in to boost the tournament prize pool!`);
    }

    const rowHtml = items.map((txt) => `<span>${esc(txt)}</span>`).join('');
    track.innerHTML = rowHtml + rowHtml;
  }

  function renderRankings(state) {
    const panel = document.getElementById('ov-rankings-panel');
    const list = document.getElementById('ov-rank-list');
    const forceHide = params.get('rankings') === '0';

    if (forceHide || state.settings.bracketSize > 20) {
      panel.style.display = 'none';
      return;
    }
    panel.style.display = 'flex';

    document.getElementById('ov-team-count').textContent = `${state.teams.length} Teams`;
    const compact = state.teams.length > 10;

    list.innerHTML = state.teams
      .map((t) => {
        const hl = highlightTeamIds.has(t.id) ? 'highlight-swap' : '';
        const padStyle = compact ? 'padding:4px 8px; font-size:0.74rem;' : '';
        const spinTag =
          state.settings.overlayShowTeamRespins && t.respinCount > 0
            ? `<span class="respin-mini-badge">${t.respinCount}x · ${formatMoney(t.respinSpent)}</span>`
            : '';
        const lockTag = t.locked ? '<span style="font-size:0.65rem;font-family:\'Space Mono\',monospace;color:#fcd34d;font-weight:700;" title="Seed locked">LOCKED</span>' : '';

        return `
          <div class="ov-rank-item ${hl}" style="border-left-color:${esc(t.color)}; ${padStyle}">
            <div class="slot-left">
              <span class="seed-badge">${t.seed < 10 ? `0${t.seed}` : t.seed}</span>
              <span class="team-name-txt">${esc(t.name)}</span>
            </div>
            <div style="display:flex;align-items:center;gap:4px;flex-shrink:0;">
              ${spinTag}
              ${lockTag}
            </div>
          </div>
        `;
      })
      .join('');
  }

  function renderOverlay(state) {
    latestState = state;
    const s = state.settings;
    const totals = state.totals;

    snow.setEnabled(Boolean(s.overlayShowSnow));
    if (lightsEl) lightsEl.style.display = s.overlayShowLights ? 'flex' : 'none';

    document.getElementById('ov-title').textContent = s.tournamentName;
    document.getElementById('ov-subtitle').textContent = s.subtitle || '';
    document.getElementById('ov-chip-label').textContent = s.paymentLabel || 'Chipped In';
    document.getElementById('ov-chipped-val').textContent = formatMoney(totals.totalChippedIn);
    const pm = s.paymentMethods || {};
    const pmFirst = [
      pm.venmo ? `Venmo: ${pm.venmo}` : '',
      pm.cashapp ? `Cash App: ${pm.cashapp}` : '',
      pm.paypal ? `PayPal: ${pm.paypal}` : '',
      pm.otherValue ? `${pm.otherLabel || 'Pay'}: ${pm.otherValue}` : ''
    ].filter(Boolean)[0];
    document.getElementById('ov-payment-info').textContent = pmFirst || s.paymentInfo || `${state.chipIns.length} chip-in(s)`;
    document.getElementById('ov-respinned-val').textContent = formatMoney(totals.totalRespinned);
    document.getElementById('ov-respins-sub').textContent = `${totals.totalRespinCount} spin(s) @ $${s.respinPrice}`;

    const totalBox = document.getElementById('ov-total-box');
    if (s.includeRespinsInTotalPot) {
      totalBox.style.display = 'flex';
      document.getElementById('ov-total-val').textContent = formatMoney(totals.totalPot);
      document.getElementById('ov-bracket-sub').textContent = `${s.bracketSize}-Team Bracket`;
    } else {
      totalBox.style.display = 'none';
    }

    renderRankings(state);
    renderTicker(state);
    renderOverlayTimer(state.timer);

    window.BracketRenderer.renderBracket(
      document.getElementById('ov-bracket'),
      state.bracket,
      {
        interactive: false,
        preshowMode: s.preshowMode !== false,
        settings: s,
        totals: state.totals,
        showTeamRespins: s.overlayShowTeamRespins,
        highlightTeamIds
      }
    );
  }

  function showChipInToast(chipIn) {
    const toast = document.getElementById('ov-chip-toast');
    document.getElementById('ov-chip-toast-title').textContent = `+${formatMoney(chipIn.amount)} CHIPPED IN!`;
    document.getElementById('ov-chip-toast-sub').textContent = `${chipIn.contributor}${chipIn.note ? ` · ${chipIn.note}` : ''}`;
    toast.classList.add('show');
    snow.burst(window.innerWidth * 0.82, 130, 45);

    if (chipToastTimer) clearTimeout(chipToastTimer);
    chipToastTimer = setTimeout(() => {
      toast.classList.remove('show');
    }, 4200);
  }

  function drawSeedWheel(canvas, slices, rotationAngle, winnerIndex = -1) {
    const ctx = canvas.getContext('2d');
    const w = canvas.width;
    const h = canvas.height;
    const cx = w / 2;
    const cy = h / 2;
    const outerR = 166;
    const innerR = 34;
    const n = slices.length;
    const sliceAngle = (Math.PI * 2) / n;
    const palette = ['#c8102e', '#0b1d3a', '#164e34', '#16386b'];

    ctx.clearRect(0, 0, w, h);

    // Outer brass rim
    ctx.beginPath();
    ctx.arc(cx, cy, outerR + 7, 0, Math.PI * 2);
    ctx.fillStyle = '#050d1b';
    ctx.fill();
    ctx.lineWidth = 4;
    ctx.strokeStyle = '#f59e0b';
    ctx.stroke();

    for (let i = 0; i < n; i++) {
      const a0 = rotationAngle + i * sliceAngle;
      const a1 = a0 + sliceAngle;
      const mid = (a0 + a1) / 2;
      const slice = slices[i];
      const isWinner = i === winnerIndex;

      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.arc(cx, cy, outerR, a0, a1);
      ctx.closePath();
      ctx.fillStyle = isWinner ? '#fcd34d' : palette[i % palette.length];
      ctx.fill();
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = 'rgba(248, 250, 252, 0.25)';
      ctx.stroke();

      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(mid);
      ctx.textAlign = 'right';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = isWinner ? '#050d1b' : '#f8fafc';
      ctx.font = n > 14 ? '700 12px "Space Mono", monospace' : '700 15px "Space Mono", monospace';
      const labelTxt = `#${slice.seed} ${(slice.tag || slice.name).slice(0, 5).toUpperCase()}`;
      ctx.fillText(labelTxt, outerR - 14, 0);
      ctx.restore();
    }

    // Brass pegs on rim
    for (let i = 0; i < n; i++) {
      const a = rotationAngle + i * sliceAngle;
      const px = cx + Math.cos(a) * (outerR + 1);
      const py = cy + Math.sin(a) * (outerR + 1);
      ctx.beginPath();
      ctx.arc(px, py, 3.2, 0, Math.PI * 2);
      ctx.fillStyle = '#fcd34d';
      ctx.fill();
    }

    // Center hub medallion
    ctx.beginPath();
    ctx.arc(cx, cy, innerR, 0, Math.PI * 2);
    ctx.fillStyle = '#050d1b';
    ctx.fill();
    ctx.lineWidth = 3;
    ctx.strokeStyle = '#fcd34d';
    ctx.stroke();

    ctx.fillStyle = '#fcd34d';
    ctx.font = '800 20px "Big Shoulders Display", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('USI', cx, cy + 1);
  }

  function playRespinAnimation(event, nextState) {
    return new Promise((resolve) => {
      const modal = document.getElementById('respin-modal');
      const kicker = document.getElementById('rm-kicker');
      const teamNameEl = document.getElementById('rm-team-name');
      const currentSubEl = document.getElementById('rm-current-sub');
      const canvas = document.getElementById('respin-wheel-canvas');
      const clacker = document.getElementById('wheel-clacker');
      const resultBanner = document.getElementById('rm-result-banner');
      const resultMain = document.getElementById('rm-result-main');
      const resultSub = document.getElementById('rm-result-sub');

      const isCustom = event.type === 'custom_purchase';
      kicker.textContent = isCustom
        ? `CUSTOM SEED PLACEMENT ${event.amount > 0 ? `(${formatMoney(event.amount)})` : ''}`
        : `${formatMoney(event.amount)} LIVE SEED RE-SPIN`;
      teamNameEl.textContent = event.teamName;
      currentSubEl.textContent = `Current Seed #${event.oldSeed} — Spinning the Winter Wheel...`;

      resultBanner.classList.remove('revealed');
      resultMain.textContent = '';
      resultSub.textContent = '';

      let slices = (event.candidates || []).filter((c) => c.id !== event.teamId);
      if (!slices.length) {
        slices = [{ seed: event.newSeed, name: event.swappedWithTeamName || `Seed #${event.newSeed}`, tag: `S${event.newSeed}` }];
      }

      let winnerIdx = slices.findIndex((s) => s.seed === event.newSeed);
      if (winnerIdx < 0) {
        slices.push({ seed: event.newSeed, name: event.swappedWithTeamName || `Seed #${event.newSeed}`, tag: `S${event.newSeed}` });
        winnerIdx = slices.length - 1;
      }

      const sliceAngle = (Math.PI * 2) / slices.length;
      const startAngle = 0;
      const targetAngle = -Math.PI / 2 - (winnerIdx + 0.5) * sliceAngle + Math.PI * 2 * 6;
      const duration = 3100;
      const t0 = performance.now();
      let lastPegIdx = -1;
      let clackerTimeout = null;

      modal.classList.add('active');

      function animateWheel(now) {
        const p = Math.min(1, (now - t0) / duration);
        const ease = 1 - Math.pow(1 - p, 4);
        const angle = startAngle + (targetAngle - startAngle) * ease;

        const pegIdx = Math.floor((angle + Math.PI / 2) / sliceAngle);
        if (pegIdx !== lastPegIdx && p < 0.99) {
          lastPegIdx = pegIdx;
          clacker.style.transform = 'translateX(-50%) rotate(-20deg)';
          if (clackerTimeout) clearTimeout(clackerTimeout);
          clackerTimeout = setTimeout(() => {
            clacker.style.transform = 'translateX(-50%) rotate(0deg)';
          }, 65);
        }

        drawSeedWheel(canvas, slices, angle, p >= 1 ? winnerIdx : -1);

        if (p < 1) {
          requestAnimationFrame(animateWheel);
        } else {
          clacker.style.transform = 'translateX(-50%) rotate(0deg)';
          snow.burst(window.innerWidth * 0.35, window.innerHeight * 0.5, 80);

          if (event.swappedWithTeamName && event.mode !== 'shift') {
            resultMain.textContent = `#${event.oldSeed} ${event.teamName}  <->  #${event.newSeed} ${event.swappedWithTeamName}`;
          } else {
            resultMain.textContent = `${event.teamName} MOVED TO SEED #${event.newSeed}!`;
          }
          resultSub.textContent =
            event.amount > 0
              ? `+${formatMoney(event.amount)} ADDED TO RESPINNED POT`
              : 'BRACKET UPDATED LIVE';
          resultBanner.classList.add('revealed');

          highlightTeamIds = new Set(
            [event.teamId, event.swappedWithTeamId].filter(Boolean)
          );
          if (nextState) renderOverlay(nextState);

          setTimeout(() => {
            modal.classList.remove('active');
            setTimeout(() => {
              highlightTeamIds = new Set();
              if (latestState) renderOverlay(latestState);
            }, 3200);
            resolve();
          }, 2100);
        }
      }

      requestAnimationFrame(animateWheel);
    });
  }

  async function processQueue() {
    if (isAnimating) return;
    isAnimating = true;
    while (animationQueue.length > 0) {
      const { event, state } = animationQueue.shift();
      await playRespinAnimation(event, state);
    }
    isAnimating = false;
  }

  window.LiveStateClient.connectLiveState({
    onState(state) {
      renderOverlay(state);
    },
    onRespinEvent(event, state) {
      animationQueue.push({ event, state });
      processQueue();
    },
    onChipInEvent(chipIn, state) {
      renderOverlay(state);
      showChipInToast(chipIn);
    }
  });
})();
