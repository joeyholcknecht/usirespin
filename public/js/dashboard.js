(function () {
  const snow = window.WinterSnow.initSnow('snow-canvas', { count: 70, enabled: true, maxDrift: 20 });

  let miniWheelAngle = 0;
  function drawMiniWheel(teamsCount = 8, angle = 0) {
    const c = document.getElementById('mini-wheel-canvas');
    if (!c) return;
    const ctx = c.getContext('2d');
    const cx = c.width / 2;
    const cy = c.height / 2;
    const r = 40;
    const slices = Math.max(4, Math.min(16, teamsCount || 8));
    const colors = ['#c8102e', '#0b1d3a', '#0c4a6e', '#16386b'];
    ctx.clearRect(0, 0, c.width, c.height);

    for (let i = 0; i < slices; i++) {
      const a0 = angle + (i * Math.PI * 2) / slices;
      const a1 = angle + ((i + 1) * Math.PI * 2) / slices;
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.arc(cx, cy, r, a0, a1);
      ctx.closePath();
      ctx.fillStyle = colors[i % colors.length];
      ctx.fill();
      ctx.strokeStyle = 'rgba(248, 250, 252, 0.25)';
      ctx.lineWidth = 1;
      ctx.stroke();
    }
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.strokeStyle = '#fcd34d';
    ctx.lineWidth = 2.5;
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(cx, cy, 9, 0, Math.PI * 2);
    ctx.fillStyle = '#fcd34d';
    ctx.fill();
  }

  function spinMiniWheel(teamsCount) {
    const start = miniWheelAngle;
    const delta = Math.PI * 6 + Math.random() * Math.PI * 2;
    const t0 = performance.now();
    const dur = 1800;
    function step(now) {
      const p = Math.min(1, (now - t0) / dur);
      const ease = 1 - Math.pow(1 - p, 3);
      miniWheelAngle = start + delta * ease;
      drawMiniWheel(teamsCount, miniWheelAngle);
      if (p < 1) requestAnimationFrame(step);
    }
    requestAnimationFrame(step);
  }

  let currentState = null;
  let adminPin = localStorage.getItem('usi_admin_pin') || '';
  let draggedTeamId = null;
  let highlightIds = new Set();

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

  function getTimerSeconds(timer) {
    if (!timer) return 0;
    if (timer.running && timer.targetEndTime) {
      return Math.max(0, Math.ceil((Date.parse(timer.targetEndTime) - Date.now()) / 1000));
    }
    return Math.max(0, Number(timer.remainingSeconds) || 0);
  }

  function showToast(msg, isError = false) {
    const stack = document.getElementById('toast-stack');
    if (!stack) return;
    const div = document.createElement('div');
    div.className = `toast ${isError ? 'error' : ''}`;
    div.textContent = msg;
    stack.appendChild(div);
    setTimeout(() => div.remove(), 3600);
  }

  async function api(path, method = 'GET', body = null) {
    const headers = { 'Content-Type': 'application/json' };
    if (adminPin) headers['x-admin-pin'] = adminPin;

    const res = await fetch(path, {
      method,
      headers,
      body: body ? JSON.stringify(body) : undefined
    });

    if (res.status === 401) {
      const errData = await res.json().catch(() => ({}));
      if (errData.code === 'SITE_AUTH_REQUIRED') {
        const nextUrl = encodeURIComponent(window.location.pathname + window.location.search);
        window.location.href = `/login?next=${nextUrl}`;
        throw new Error('Site password required.');
      }
      document.getElementById('pin-modal').classList.add('open');
      throw new Error('Co-host PIN required.');
    }

    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data.error || `Request failed (${res.status})`);
    }
    return data;
  }

  function getRound1OpponentText(state, targetSeed) {
    const byeEntry = (state.bracket?.r0Byes || []).find((b) => b.seed === targetSeed);
    if (byeEntry) {
      return `BYE (${byeEntry.nextOpponent})`;
    }
    const r0 = state.bracket?.rounds?.[0];
    if (!r0) return '';
    for (const m of r0.matches) {
      if (!m.isRealMatch) continue;
      if (m.slotASeed === targetSeed) {
        return m.teamB ? `vs #${m.teamB.seed} ${m.teamB.name}` : `vs #${m.slotBSeed} (Open)`;
      }
      if (m.slotBSeed === targetSeed) {
        return m.teamA ? `vs #${m.teamA.seed} ${m.teamA.name}` : `vs #${m.slotASeed} (Open)`;
      }
    }
    return '';
  }

  function renderSelects(state) {
    const respinSel = document.getElementById('respin-team-select');
    const purchaseTeamSel = document.getElementById('purchase-team-select');
    const purchaseTargetSel = document.getElementById('purchase-target-seed');

    const prevRespin = respinSel.value;
    const prevPurchaseTeam = purchaseTeamSel.value;
    const prevTargetSeed = purchaseTargetSel.value;

    const teamOpts = state.teams
      .map(
        (t) =>
          `<option value="${esc(t.id)}">#${t.seed} — ${esc(t.name)} (${t.respinCount} spins · ${formatMoney(t.respinSpent)})</option>`
      )
      .join('');

    respinSel.innerHTML = teamOpts || '<option value="">No teams yet</option>';
    purchaseTeamSel.innerHTML = teamOpts || '<option value="">No teams yet</option>';

    if (prevRespin && state.teams.some((t) => t.id === prevRespin)) {
      respinSel.value = prevRespin;
    }
    if (prevPurchaseTeam && state.teams.some((t) => t.id === prevPurchaseTeam)) {
      purchaseTeamSel.value = prevPurchaseTeam;
    }

    const targetOpts = state.teams
      .map((t) => {
        const opp = getRound1OpponentText(state, t.seed);
        return `<option value="${t.seed}">Seed #${t.seed} (${esc(t.name)} · R1 ${esc(opp)})</option>`;
      })
      .join('');

    purchaseTargetSel.innerHTML = targetOpts || '<option value="">—</option>';
    if (prevTargetSeed && Number(prevTargetSeed) <= state.teams.length) {
      purchaseTargetSel.value = prevTargetSeed;
    } else if (state.teams.length > 1) {
      purchaseTargetSel.value = String(state.teams[0].seed);
    }
  }

  function renderTeams(state) {
    const list = document.getElementById('team-list');
    if (!state.teams.length) {
      list.innerHTML = '<div style="text-align:center;color:#94a3b8;padding:24px;">No teams yet. Add teams above!</div>';
      return;
    }

    list.innerHTML = state.teams
      .map((t, idx) => {
        const oppText = getRound1OpponentText(state, t.seed);
        const lockLabel = t.locked ? 'LOCKED' : 'LOCK';
        const lockStyle = t.locked ? 'background:var(--gold-bright);color:#050d1b;' : '';
        const customBadge = t.purchasedLabel
          ? `<span style="color:#fcd34d;font-weight:700;">[${esc(t.purchasedLabel)}]</span>`
          : '';

        return `
          <div class="team-row" draggable="true" data-team-id="${esc(t.id)}" style="border-left-color:${esc(t.color)}">
            <div class="team-row-left">
              <span class="drag-handle" title="Drag to reorder">::</span>
              <span class="seed-badge">#${t.seed}</span>
              <div class="team-meta">
                <div class="team-title-line">
                  <span>${esc(t.name)}</span>
                  ${t.tag ? `<span style="font-size:0.7rem;color:#93c5fd;font-weight:700;">[${esc(t.tag)}]</span>` : ''}
                  ${t.respinCount > 0 ? `<span class="respin-mini-badge">${t.respinCount}x · ${formatMoney(t.respinSpent)}</span>` : ''}
                </div>
                <div class="team-sub-line">
                  <span>R1 ${esc(oppText)}</span>
                  ${customBadge}
                </div>
              </div>
            </div>
            <div class="team-actions">
              <button class="btn btn-ghost btn-xs act-up" data-id="${esc(t.id)}" ${idx === 0 ? 'disabled' : ''} title="Move up">▲</button>
              <button class="btn btn-ghost btn-xs act-down" data-id="${esc(t.id)}" ${idx === state.teams.length - 1 ? 'disabled' : ''} title="Move down">▼</button>
              <button class="btn btn-ghost btn-xs act-lock" data-id="${esc(t.id)}" data-locked="${t.locked}" style="${lockStyle}" title="${t.locked ? 'Unlock seed' : 'Lock seed from random respins'}">${lockLabel}</button>
              <button class="btn btn-ghost btn-xs act-edit" data-id="${esc(t.id)}" title="Edit team">EDIT</button>
              <button class="btn btn-ghost btn-xs act-del" data-id="${esc(t.id)}" title="Remove team" style="color:#fca5a5;">✕</button>
            </div>
          </div>
        `;
      })
      .join('');

    // Drag-and-drop ranking
    list.querySelectorAll('.team-row').forEach((row) => {
      row.addEventListener('dragstart', () => {
        draggedTeamId = row.dataset.teamId;
        row.classList.add('dragging');
      });
      row.addEventListener('dragend', () => {
        draggedTeamId = null;
        row.classList.remove('dragging');
      });
      row.addEventListener('dragover', (e) => {
        e.preventDefault();
      });
      row.addEventListener('drop', async (e) => {
        e.preventDefault();
        const targetId = row.dataset.teamId;
        if (!draggedTeamId || draggedTeamId === targetId || !currentState) return;
        const ids = currentState.teams.map((t) => t.id);
        const fromIdx = ids.indexOf(draggedTeamId);
        const toIdx = ids.indexOf(targetId);
        if (fromIdx < 0 || toIdx < 0) return;
        ids.splice(fromIdx, 1);
        ids.splice(toIdx, 0, draggedTeamId);
        try {
          await api('/api/rankings', 'PUT', { orderedTeamIds: ids });
          showToast('Updated live team rankings!');
        } catch (err) {
          showToast(err.message, true);
        }
      });
    });

    // Up / Down / Lock / Edit / Delete buttons
    list.querySelectorAll('.act-up').forEach((btn) => {
      btn.addEventListener('click', () => moveOrder(btn.dataset.id, -1));
    });
    list.querySelectorAll('.act-down').forEach((btn) => {
      btn.addEventListener('click', () => moveOrder(btn.dataset.id, 1));
    });
    list.querySelectorAll('.act-lock').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const currentlyLocked = btn.dataset.locked === 'true';
        try {
          await api(`/api/teams/${btn.dataset.id}`, 'PATCH', { locked: !currentlyLocked });
        } catch (err) {
          showToast(err.message, true);
        }
      });
    });
    list.querySelectorAll('.act-edit').forEach((btn) => {
      btn.addEventListener('click', () => openEditTeamModal(btn.dataset.id));
    });
    list.querySelectorAll('.act-del').forEach((btn) => {
      btn.addEventListener('click', async () => {
        try {
          await api(`/api/teams/${btn.dataset.id}`, 'DELETE');
          showToast('Team removed.');
        } catch (err) {
          showToast(err.message, true);
        }
      });
    });
  }

  async function moveOrder(teamId, delta) {
    if (!currentState) return;
    const ids = currentState.teams.map((t) => t.id);
    const idx = ids.indexOf(teamId);
    const nextIdx = idx + delta;
    if (idx < 0 || nextIdx < 0 || nextIdx >= ids.length) return;
    [ids[idx], ids[nextIdx]] = [ids[nextIdx], ids[idx]];
    try {
      await api('/api/rankings', 'PUT', { orderedTeamIds: ids });
    } catch (err) {
      showToast(err.message, true);
    }
  }

  function renderFeeds(state) {
    const chipList = document.getElementById('chip-in-list');
    if (!state.chipIns.length) {
      chipList.innerHTML = '<div style="font-size:0.8rem;color:#64748b;">No chip-ins yet.</div>';
    } else {
      chipList.innerHTML = state.chipIns
        .map(
          (c) => `
          <div class="feed-item">
            <div style="min-width:0;">
              <div style="font-weight:700;color:#4ade80;">${formatMoney(c.amount)} · ${esc(c.contributor)}</div>
              ${c.note ? `<div style="font-size:0.73rem;color:var(--muted);">${esc(c.note)}</div>` : ''}
            </div>
            <button class="btn btn-ghost btn-xs del-chip" data-id="${esc(c.id)}" style="color:#fca5a5;">✕</button>
          </div>
        `
        )
        .join('');

      chipList.querySelectorAll('.del-chip').forEach((btn) => {
        btn.addEventListener('click', async () => {
          try {
            await api(`/api/chip-ins/${btn.dataset.id}`, 'DELETE');
          } catch (err) {
            showToast(err.message, true);
          }
        });
      });
    }

    const spinList = document.getElementById('respin-history-list');
    if (!state.respinHistory.length) {
      spinList.innerHTML = '<div style="font-size:0.8rem;color:#64748b;">No re-spins or custom moves yet.</div>';
    } else {
      spinList.innerHTML = state.respinHistory
        .slice(0, 15)
        .map((ev) => {
          const tag = ev.type === 'custom_purchase' ? '[SET]' : '[SPIN]';
          const swapInfo = ev.swappedWithTeamName
            ? ` (<-> ${esc(ev.swappedWithTeamName)})`
            : '';
          return `
            <div class="feed-item">
              <div>
                <div style="font-weight:700;"><span style="color:#fb7185;font-family:'Space Mono',monospace;font-size:0.72rem;">${tag}</span> ${esc(ev.teamName)}: #${ev.oldSeed} -> #${ev.newSeed}${swapInfo}</div>
                <div style="font-size:0.72rem;color:var(--muted);">${ev.amount > 0 ? `+${formatMoney(ev.amount)}` : 'Free move'} · ${new Date(ev.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</div>
              </div>
            </div>
          `;
        })
        .join('');
    }
  }

  function renderState(state) {
    currentState = state;
    const s = state.settings;
    const totals = state.totals;

    document.getElementById('header-title').textContent = s.tournamentName;
    document.getElementById('header-subtitle').textContent = s.subtitle || '';
    document.getElementById('kpi-chipped').textContent = formatMoney(totals.totalChippedIn);
    document.getElementById('kpi-chipped-sub').textContent = `${state.chipIns.length} chip-in(s) + ${formatMoney(totals.basePrizePool)} set pool`;
    document.getElementById('kpi-respinned').textContent = formatMoney(totals.totalRespinned);
    document.getElementById('kpi-respinned-sub').textContent = `${totals.totalRespinCount} spin(s) · ${formatMoney(totals.respinToPrizePool)} pool / ${formatMoney(totals.respinToOrg)} org`;
    document.getElementById('kpi-total-pot').textContent = formatMoney(totals.totalPot);

    const quickBase = document.getElementById('quick-base-prize');
    if (quickBase && document.activeElement !== quickBase) quickBase.value = totals.basePrizePool;
    const quickPct = document.getElementById('quick-respin-pct');
    if (quickPct && document.activeElement !== quickPct) quickPct.value = totals.respinPoolPercent;
    const splitNote = document.getElementById('admin-split-note');
    if (splitNote) {
      const orgPct = Math.max(0, 100 - (totals.respinPoolPercent ?? 50));
      splitNote.textContent = `Admin Math (${totals.respinPoolPercent}%/${orgPct}%): ${formatMoney(totals.respinToPrizePool)} to Pool · ${formatMoney(totals.respinToOrg)} to Org`;
    }
    const pm = s.paymentMethods || {};
    const pmSummary = [
      pm.venmo ? `Venmo: ${pm.venmo}` : '',
      pm.cashapp ? `Cash App: ${pm.cashapp}` : '',
      pm.paypal ? `PayPal: ${pm.paypal}` : '',
      pm.otherValue ? `${pm.otherLabel || 'Pay'}: ${pm.otherValue}` : ''
    ].filter(Boolean).join(' · ');
    document.getElementById('kpi-payment-sub').textContent = pmSummary || s.paymentInfo || 'Add Payment Methods below';
    document.getElementById('kpi-bracket').textContent = `${s.bracketSize} Teams`;
    document.getElementById('kpi-teams-sub').textContent = `${state.teams.length} / ${s.bracketSize} slots filled`;

    const pmIds = [
      ['pm-venmo', pm.venmo || ''],
      ['pm-cashapp', pm.cashapp || ''],
      ['pm-paypal', pm.paypal || ''],
      ['pm-other-label', pm.otherLabel || ''],
      ['pm-other-value', pm.otherValue || '']
    ];
    for (const [id, val] of pmIds) {
      const el = document.getElementById(id);
      if (el && document.activeElement !== el) el.value = val;
    }

    const sizeInput = document.getElementById('bracket-size-input');
    if (sizeInput && document.activeElement !== sizeInput) {
      sizeInput.value = String(s.bracketSize);
    }
    document.getElementById('btn-pin-modal').style.display = s.hasAdminPin ? 'inline-flex' : 'none';

    const priceInput = document.getElementById('respin-price-input');
    if (document.activeElement !== priceInput && priceInput.dataset.touched !== '1') {
      priceInput.value = s.respinPrice;
    }

    renderSelects(state);
    renderTeams(state);
    renderFeeds(state);
    drawMiniWheel(state.teams.length, miniWheelAngle);
    renderTimerControls(state.timer);

    window.BracketRenderer.renderBracket(
      document.getElementById('dashboard-bracket'),
      state.bracket,
      {
        interactive: true,
        preshowMode: s.preshowMode !== false,
        settings: s,
        totals: state.totals,
        showTeamRespins: s.overlayShowTeamRespins,
        highlightTeamIds: highlightIds,
        onSelectWinner: async (matchId, side) => {
          const allMatches = state.bracket.rounds.flatMap((r) => r.matches);
          const match = allMatches.find((m) => m.id === matchId);
          const nextWinner = match && match.winnerSide === side ? null : side;
          try {
            await api('/api/bracket/winner', 'POST', { matchId, winnerSide: nextWinner });
          } catch (err) {
            showToast(err.message, true);
          }
        }
      }
    );
  }

  function renderTimerControls(timer) {
    if (!timer) return;
    const secs = getTimerSeconds(timer);
    const readout = document.getElementById('dash-timer-readout');
    const toggleBtn = document.getElementById('btn-timer-toggle');
    const labelInput = document.getElementById('timer-label-input');
    const visCheck = document.getElementById('timer-visible-check');

    if (readout) {
      readout.textContent = formatCountdown(secs);
      readout.style.color = secs <= 60 && timer.running ? '#fb7185' : 'var(--gold-bright)';
    }
    if (toggleBtn) {
      toggleBtn.textContent = timer.running ? 'Pause Timer' : 'Start Timer';
      toggleBtn.className = timer.running ? 'btn btn-crimson' : 'btn btn-pine';
    }
    if (labelInput && document.activeElement !== labelInput) {
      labelInput.value = timer.label || 'Re-Spin Window';
    }
    if (visCheck) {
      visCheck.checked = timer.visible !== false;
    }
  }

  setInterval(() => {
    if (currentState && currentState.timer) {
      renderTimerControls(currentState.timer);
    }
  }, 250);

  // Modal helpers
  function openEditTeamModal(teamId) {
    const team = currentState?.teams.find((t) => t.id === teamId);
    if (!team) return;
    document.getElementById('edit-team-id').value = team.id;
    document.getElementById('edit-team-name').value = team.name;
    document.getElementById('edit-team-tag').value = team.tag || '';
    document.getElementById('edit-team-color').value = team.color || '#c8102e';
    document.getElementById('edit-team-respin-count').value = team.respinCount || 0;
    document.getElementById('edit-team-respin-spent').value = team.respinSpent || 0;
    document.getElementById('edit-team-purchased-label').value = team.purchasedLabel || '';
    document.getElementById('edit-team-modal').classList.add('open');
  }

  function openSettingsModal() {
    if (!currentState) return;
    const s = currentState.settings;
    document.getElementById('set-tournament-name').value = s.tournamentName || '';
    document.getElementById('set-subtitle').value = s.subtitle || '';
    document.getElementById('set-respin-price').value = s.respinPrice ?? 5;
    document.getElementById('set-base-prize').value = s.basePrizePool ?? 0;
    document.getElementById('set-respin-pct').value = s.respinPoolPercent ?? 50;
    document.getElementById('set-payment-label').value = s.paymentLabel || '';
    document.getElementById('set-payment-info').value = s.paymentInfo || '';
    document.getElementById('set-respin-adj').value = s.respinAdjustment ?? 0;
    document.getElementById('set-admin-pin').value = '';
    document.getElementById('set-preshow-mode').checked = s.preshowMode !== false;
    document.getElementById('set-include-respins').checked = Boolean(s.includeRespinsInTotalPot);
    document.getElementById('set-overlay-snow').checked = Boolean(s.overlayShowSnow);
    document.getElementById('set-overlay-ticker').checked = Boolean(s.overlayShowTicker);
    document.getElementById('set-overlay-team-respins').checked = Boolean(s.overlayShowTeamRespins);
    document.getElementById('settings-modal').classList.add('open');
  }

  // Event listeners
  document.getElementById('respin-price-input').addEventListener('input', (e) => {
    e.target.dataset.touched = '1';
  });

  document.getElementById('btn-copy-overlay').addEventListener('click', async () => {
    const overlayUrl = `${window.location.origin}/overlay`;
    try {
      await navigator.clipboard.writeText(overlayUrl);
      showToast(`Copied OBS Browser Source URL: ${overlayUrl}`);
    } catch (_) {
      showToast(`OBS URL: ${overlayUrl}`);
    }
  });

  document.getElementById('btn-trigger-respin').addEventListener('click', async () => {
    const teamId = document.getElementById('respin-team-select').value;
    const price = Number(document.getElementById('respin-price-input').value);
    const respectLocks = document.getElementById('respin-respect-locks').checked;
    if (!teamId) return showToast('Select a team first.', true);

    const btn = document.getElementById('btn-trigger-respin');
    btn.disabled = true;
    try {
      const res = await api('/api/respin', 'POST', { teamId, price, respectLocks });
      const ev = res.event;
      spinMiniWheel(currentState?.teams?.length || 8);
      snow.burst(window.innerWidth * 0.35, window.innerHeight * 0.3, 45);
      document.getElementById('last-respin-banner').textContent =
        `${ev.teamName} spun #${ev.oldSeed} <-> #${ev.newSeed} (${ev.swappedWithTeamName}) · +${formatMoney(ev.amount)}`;
      showToast(`Live Re-Spin triggered! ${ev.teamName} → #${ev.newSeed}`);
    } catch (err) {
      showToast(err.message, true);
    } finally {
      btn.disabled = false;
    }
  });

  document.getElementById('btn-purchase-move').addEventListener('click', async () => {
    const teamId = document.getElementById('purchase-team-select').value;
    const targetSeed = Number(document.getElementById('purchase-target-seed').value);
    const mode = document.getElementById('purchase-mode').value;
    const price = Number(document.getElementById('purchase-price').value) || 0;
    const purchasedLabel = document.getElementById('purchase-label').value;
    const animate = document.getElementById('purchase-animate').checked;

    if (!teamId || !targetSeed) return showToast('Select a team and target seed.', true);
    try {
      const res = await api('/api/purchase-move', 'POST', {
        teamId,
        targetSeed,
        mode,
        price,
        purchasedLabel,
        animate
      });
      showToast(`Moved ${res.event.teamName} to Seed #${res.event.newSeed}!`);
    } catch (err) {
      showToast(err.message, true);
    }
  });

  document.getElementById('add-team-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const name = document.getElementById('new-team-name').value.trim();
    const tag = document.getElementById('new-team-tag').value.trim();
    const color = document.getElementById('new-team-color').value;
    if (!name) return;
    try {
      await api('/api/teams', 'POST', { name, tag, color });
      document.getElementById('new-team-name').value = '';
      document.getElementById('new-team-tag').value = '';
      showToast(`Added ${name}!`);
    } catch (err) {
      showToast(err.message, true);
    }
  });

  async function applyBracketSize() {
    const raw = Number(document.getElementById('bracket-size-input').value);
    const size = Math.max(2, Math.min(64, Math.floor(raw || 8)));
    document.getElementById('bracket-size-input').value = size;
    try {
      await api('/api/settings', 'PATCH', { bracketSize: size });
      showToast(`Bracket updated to ${size} teams.`);
    } catch (err) {
      showToast(err.message, true);
    }
  }

  document.getElementById('btn-set-bracket-size').addEventListener('click', applyBracketSize);
  document.getElementById('bracket-size-input').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      applyBracketSize();
    }
  });

  document.getElementById('btn-shuffle-all').addEventListener('click', async () => {
    try {
      await api('/api/shuffle-all', 'POST', { respectLocks: true });
      showToast('Shuffled all unlocked seeds!');
    } catch (err) {
      showToast(err.message, true);
    }
  });

  document.getElementById('btn-load-demo').addEventListener('click', async () => {
    const count = Math.max(2, Math.min(64, Math.floor(Number(document.getElementById('bracket-size-input').value) || 8)));
    try {
      await api('/api/demo-teams', 'POST', { count });
      showToast(`Loaded ${count} sample teams!`);
    } catch (err) {
      showToast(err.message, true);
    }
  });

  document.querySelectorAll('.quick-chip-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.getElementById('chip-amount').value = btn.dataset.amt;
    });
  });

  document.getElementById('prize-pool-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const basePrizePool = Math.max(0, Number(document.getElementById('quick-base-prize').value) || 0);
    const respinPoolPercent = Math.max(0, Math.min(100, Number(document.getElementById('quick-respin-pct').value) || 0));
    try {
      await api('/api/settings', 'PATCH', { basePrizePool, respinPoolPercent });
      showToast(`Prize pool updated (${formatMoney(basePrizePool)} base, ${respinPoolPercent}% respin split)!`);
    } catch (err) {
      showToast(err.message, true);
    }
  });

  document.getElementById('chip-in-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const contributor = document.getElementById('chip-contributor').value.trim();
    const amount = Number(document.getElementById('chip-amount').value);
    const note = document.getElementById('chip-note').value.trim();
    try {
      await api('/api/chip-ins', 'POST', { contributor, amount, note, animate: true });
      document.getElementById('chip-contributor').value = '';
      document.getElementById('chip-note').value = '';
      snow.burst(window.innerWidth * 0.78, window.innerHeight * 0.35, 35);
      showToast(`Chipped in ${formatMoney(amount)}!`);
    } catch (err) {
      showToast(err.message, true);
    }
  });

  document.getElementById('payment-methods-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      await api('/api/settings', 'PATCH', {
        paymentMethods: {
          venmo: document.getElementById('pm-venmo').value.trim(),
          cashapp: document.getElementById('pm-cashapp').value.trim(),
          paypal: document.getElementById('pm-paypal').value.trim(),
          otherLabel: document.getElementById('pm-other-label').value.trim(),
          otherValue: document.getElementById('pm-other-value').value.trim()
        }
      });
      showToast('Payment methods updated live on overlay!');
    } catch (err) {
      showToast(err.message, true);
    }
  });

  document.getElementById('btn-reset-winners').addEventListener('click', async () => {
    try {
      await api('/api/bracket/reset-winners', 'POST');
      showToast('Cleared bracket match winners.');
    } catch (err) {
      showToast(err.message, true);
    }
  });

  document.getElementById('btn-cancel-edit-team').addEventListener('click', () => {
    document.getElementById('edit-team-modal').classList.remove('open');
  });

  document.getElementById('btn-save-edit-team').addEventListener('click', async () => {
    const id = document.getElementById('edit-team-id').value;
    try {
      await api(`/api/teams/${id}`, 'PATCH', {
        name: document.getElementById('edit-team-name').value.trim(),
        tag: document.getElementById('edit-team-tag').value.trim(),
        color: document.getElementById('edit-team-color').value,
        respinCount: Number(document.getElementById('edit-team-respin-count').value),
        respinSpent: Number(document.getElementById('edit-team-respin-spent').value),
        purchasedLabel: document.getElementById('edit-team-purchased-label').value.trim()
      });
      document.getElementById('edit-team-modal').classList.remove('open');
      showToast('Saved team changes.');
    } catch (err) {
      showToast(err.message, true);
    }
  });

  document.getElementById('btn-open-settings').addEventListener('click', openSettingsModal);
  document.getElementById('btn-close-settings').addEventListener('click', () => {
    document.getElementById('settings-modal').classList.remove('open');
  });

  document.getElementById('btn-save-settings').addEventListener('click', async () => {
    const payload = {
      tournamentName: document.getElementById('set-tournament-name').value.trim(),
      subtitle: document.getElementById('set-subtitle').value.trim(),
      respinPrice: Number(document.getElementById('set-respin-price').value),
      basePrizePool: Number(document.getElementById('set-base-prize').value),
      respinPoolPercent: Number(document.getElementById('set-respin-pct').value),
      paymentLabel: document.getElementById('set-payment-label').value.trim(),
      paymentInfo: document.getElementById('set-payment-info').value.trim(),
      respinAdjustment: Number(document.getElementById('set-respin-adj').value),
      preshowMode: document.getElementById('set-preshow-mode').checked,
      includeRespinsInTotalPot: document.getElementById('set-include-respins').checked,
      overlayShowSnow: document.getElementById('set-overlay-snow').checked,
      overlayShowTicker: document.getElementById('set-overlay-ticker').checked,
      overlayShowTeamRespins: document.getElementById('set-overlay-team-respins').checked
    };
    const pinVal = document.getElementById('set-admin-pin').value;
    if (pinVal) {
      payload.adminPin = pinVal;
      adminPin = pinVal;
      localStorage.setItem('usi_admin_pin', pinVal);
    }

    try {
      await api('/api/settings', 'PATCH', payload);
      document.getElementById('settings-modal').classList.remove('open');
      showToast('Settings saved & synced!');
    } catch (err) {
      showToast(err.message, true);
    }
  });

  document.getElementById('btn-reset-money').addEventListener('click', async () => {
    if (!confirm('Reset all chipped-in money, respin totals, and history logs?')) return;
    try {
      await api('/api/reset-money', 'POST');
      document.getElementById('settings-modal').classList.remove('open');
      showToast('Money totals & logs reset.');
    } catch (err) {
      showToast(err.message, true);
    }
  });

  const resetRespinLogBtn = document.getElementById('btn-reset-respin-log');
  if (resetRespinLogBtn) {
    resetRespinLogBtn.addEventListener('click', async () => {
      if (!confirm('Clear the Re-Spin & Placement Log? Teams, seeds, and money totals will not be changed.')) return;
      try {
        const snapshot = await api('/api/reset-respin-log', 'POST');
        if (snapshot && Array.isArray(snapshot.respinHistory)) {
          renderState(snapshot);
        }
        showToast('Re-Spin & Placement Log cleared.');
      } catch (err) {
        showToast(err.message, true);
      }
    });
  }

  document.getElementById('btn-pin-modal').addEventListener('click', () => {
    document.getElementById('pin-modal').classList.add('open');
  });

  const lockSiteBtn = document.getElementById('btn-site-logout');
  if (lockSiteBtn) {
    lockSiteBtn.addEventListener('click', async () => {
      try {
        await fetch('/api/site-logout', { method: 'POST', credentials: 'same-origin' });
      } catch (_) {}
      window.location.href = '/login';
    });
  }

  // Countdown Timer controls
  async function sendTimer(payload) {
    try {
      await api('/api/timer', 'POST', payload);
    } catch (err) {
      showToast(err.message, true);
    }
  }

  document.getElementById('btn-timer-set').addEventListener('click', () => {
    const mins = Math.max(0, Number(document.getElementById('timer-mins-input').value) || 0);
    const secs = Math.max(0, Math.min(59, Number(document.getElementById('timer-secs-input').value) || 0));
    sendTimer({
      action: 'set',
      seconds: mins * 60 + secs,
      label: document.getElementById('timer-label-input').value.trim(),
      visible: document.getElementById('timer-visible-check').checked
    });
  });

  document.querySelectorAll('.timer-preset-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const mins = Number(btn.dataset.mins) || 10;
      document.getElementById('timer-mins-input').value = mins;
      document.getElementById('timer-secs-input').value = 0;
      sendTimer({
        action: 'set',
        seconds: mins * 60,
        label: document.getElementById('timer-label-input').value.trim(),
        visible: document.getElementById('timer-visible-check').checked
      });
    });
  });

  document.getElementById('btn-timer-toggle').addEventListener('click', () => {
    const isRunning = currentState?.timer?.running;
    sendTimer({
      action: isRunning ? 'pause' : 'start',
      label: document.getElementById('timer-label-input').value.trim(),
      visible: document.getElementById('timer-visible-check').checked
    });
  });

  document.getElementById('btn-timer-reset').addEventListener('click', () => {
    const mins = Math.max(0, Number(document.getElementById('timer-mins-input').value) || 10);
    const secs = Math.max(0, Math.min(59, Number(document.getElementById('timer-secs-input').value) || 0));
    sendTimer({ action: 'set', seconds: mins * 60 + secs });
  });

  document.getElementById('btn-timer-plus1m').addEventListener('click', () => {
    sendTimer({ action: 'add', deltaSeconds: 60 });
  });

  document.getElementById('btn-timer-minus1m').addEventListener('click', () => {
    sendTimer({ action: 'add', deltaSeconds: -60 });
  });

  document.getElementById('timer-visible-check').addEventListener('change', (e) => {
    sendTimer({ action: 'update', visible: e.target.checked });
  });

  document.getElementById('timer-label-input').addEventListener('change', (e) => {
    sendTimer({ action: 'update', label: e.target.value.trim() });
  });
  document.getElementById('btn-close-pin').addEventListener('click', () => {
    document.getElementById('pin-modal').classList.remove('open');
  });
  document.getElementById('btn-submit-pin').addEventListener('click', async () => {
    const pin = document.getElementById('pin-input').value.trim();
    const res = await fetch('/api/auth/check', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pin })
    });
    if (res.ok) {
      adminPin = pin;
      localStorage.setItem('usi_admin_pin', pin);
      document.getElementById('pin-modal').classList.remove('open');
      showToast('Co-host controls unlocked!');
    } else {
      showToast('Incorrect PIN.', true);
    }
  });

  // Live WebSocket connection
  window.LiveStateClient.connectLiveState({
    onStatus(connected) {
      const pill = document.getElementById('live-status-pill');
      if (connected) {
        pill.className = 'pill pill-live';
        pill.innerHTML = '<span class="dot-pulse"></span> Live Synced';
      } else {
        pill.className = 'pill pill-offline';
        pill.innerHTML = '<span class="dot-pulse"></span> Reconnecting...';
      }
    },
    onState(state) {
      renderState(state);
    },
    onRespinEvent(event, state) {
      highlightIds = new Set([event.teamId, event.swappedWithTeamId].filter(Boolean));
      renderState(state);
      setTimeout(() => {
        highlightIds = new Set();
        if (currentState) renderState(currentState);
      }, 3500);
    },
    onChipInEvent(_chipIn, state) {
      renderState(state);
    }
  });
})();
