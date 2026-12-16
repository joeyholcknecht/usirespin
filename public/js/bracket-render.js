(function () {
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

  function renderSlot(match, side, team, slotSeed, opts) {
    const isWinner = match.winnerSide === side;
    const hasWinner = Boolean(match.winnerSide);
    const isLoser = hasWinner && !isWinner;
    const isClickable = opts.interactive && Boolean(team) && !match.isByeMatch;
    const seedDisplay = team ? team.seed : slotSeed || '--';
    const paddedSeed = typeof seedDisplay === 'number' && seedDisplay < 10 ? `0${seedDisplay}` : seedDisplay;

    const classes = ['match-slot'];
    if (!team) classes.push('tbd');
    if (isWinner) classes.push('winner');
    if (isLoser) classes.push('loser');
    if (isClickable) classes.push('clickable');

    const borderStyle = team ? `style="border-left-color: ${esc(team.color)}"` : '';
    const dataAttrs = isClickable
      ? `data-match-id="${esc(match.id)}" data-side="${side}" title="Click to advance ${esc(team.name)}"`
      : '';

    const label = team
      ? esc(team.name)
      : match.round === 0
      ? 'BYE'
      : 'TBD';

    const respinBadge =
      opts.showTeamRespins && team && team.respinCount > 0
        ? `<span class="respin-mini-badge" title="${team.respinCount} respin(s) · $${team.respinSpent}">${team.respinCount}x</span>`
        : '';

    const winMark = isWinner ? '<span class="win-check">ADV</span>' : '';

    return `
      <div class="${classes.join(' ')}" ${borderStyle} ${dataAttrs}>
        <div class="slot-left">
          <span class="seed-badge">${esc(paddedSeed)}</span>
          <span class="team-name-txt">${label}</span>
        </div>
        ${respinBadge}
        ${winMark}
      </div>
    `;
  }

  function renderMatchCard(match, opts) {
    const hl = opts.highlightTeamIds || new Set();
    const isHighlighted =
      (match.teamA && hl.has(match.teamA.id)) ||
      (match.teamB && hl.has(match.teamB.id));

    return `
      <div class="match-card ${isHighlighted ? 'highlight-swap' : ''}">
        ${renderSlot(match, 'A', match.teamA, match.slotASeed, opts)}
        ${renderSlot(match, 'B', match.teamB, match.slotBSeed, opts)}
      </div>
    `;
  }

  function buildPaymentPills(settings) {
    const pm = (settings && settings.paymentMethods) || {};
    const items = [];
    if (pm.venmo) items.push({ cls: 'venmo', label: 'Venmo', value: pm.venmo });
    if (pm.cashapp) items.push({ cls: 'cashapp', label: 'Cash App', value: pm.cashapp });
    if (pm.paypal) items.push({ cls: 'paypal', label: 'PayPal', value: pm.paypal });
    if (pm.otherValue) {
      items.push({ cls: 'other', label: pm.otherLabel || 'Pay', value: pm.otherValue });
    }
    if (!items.length && settings && settings.paymentInfo) {
      items.push({ cls: 'other', label: 'Pay', value: settings.paymentInfo });
    }
    if (!items.length) {
      return `
        <div class="pm-pill other" style="justify-content:center; border-left-width:1px;">
          <span class="pm-val" style="color:#94a3b8; font-family:inherit;">Add payment methods in Admin</span>
        </div>
      `;
    }
    return items
      .map(
        (it) => `
        <div class="pm-pill ${it.cls}">
          <span class="pm-name">${esc(it.label)}</span>
          <span class="pm-val">${esc(it.value)}</span>
        </div>
      `
      )
      .join('');
  }

  function getDensityClass(size) {
    if (size > 18) return 'bracket-dense';
    if (size > 8) return 'bracket-compact';
    return 'bracket-standard';
  }

  function renderByeCards(byes, highlightTeamIds) {
    if (!byes || !byes.length) return '';
    return `
      <div class="bye-section-label">R1 Bye — Advances to Round 2</div>
      <div class="bye-list">
        ${byes
          .map((b) => {
            const hl = b.team && highlightTeamIds && highlightTeamIds.has(b.team.id) ? 'highlight-swap' : '';
            const seedPad = b.seed < 10 ? `0${b.seed}` : b.seed;
            const colorStyle = b.team ? `style="border-left-color:${esc(b.team.color)}"` : '';
            const nameTxt = b.team ? esc(b.team.name) : `Seed #${b.seed} (Open)`;
            return `
              <div class="bye-card ${hl}" ${colorStyle}>
                <div class="slot-left">
                  <span class="seed-badge">${esc(seedPad)}</span>
                  <span class="team-name-txt">${nameTxt}</span>
                </div>
                <span class="bye-next-tag">${esc(b.nextOpponent)}</span>
              </div>
            `;
          })
          .join('')}
      </div>
    `;
  }

  function renderPreshowBracket(container, bracket, opts) {
    const r0 = bracket.rounds[0];
    const allR0 = r0 ? r0.matches : [];
    const halfAll = Math.ceil(allR0.length / 2);

    // Filter out BYE-only / empty pairs so NO "vs BYE" dummy cards clutter the bracket
    const leftMatches = allR0.slice(0, halfAll).filter((m) => m.isRealMatch);
    const rightMatches = allR0.slice(halfAll).filter((m) => m.isRealMatch);

    const allByes = bracket.r0Byes || [];
    const leftByes = allByes.filter((b) => b.side === 'left');
    const rightByes = allByes.filter((b) => b.side === 'right');

    const s = opts.settings || {};
    const totals = opts.totals || {};
    const price = s.respinPrice ?? 5;
    const densityCls = getDensityClass(bracket.bracketSize);

    container.innerHTML = `
      <div class="bracket-shell ${densityCls} bracket-size-${bracket.bracketSize}">
        <div class="preshow-bracket-grid">
          <div class="preshow-wing">
            <div class="bracket-round-header">Left Side Matchups</div>
            <div class="preshow-matches">
              ${leftMatches.map((m) => renderMatchCard(m, opts)).join('')}
              ${!leftMatches.length && !leftByes.length ? '<div style="color:#64748b;font-size:0.82rem;text-align:center;padding:18px;">No matchups yet</div>' : ''}
            </div>
            ${renderByeCards(leftByes, opts.highlightTeamIds)}
          </div>

          <div class="respin-hub-col">
            <div class="respin-hub-card">
              <div class="respin-hub-wheel">
                <svg width="38" height="38" viewBox="0 0 24 24" fill="none" stroke="#fcd34d" stroke-width="2">
                  <circle cx="12" cy="12" r="9"/>
                  <path d="M12 3v18M3 12h18M5.6 5.6l12.8 12.8M18.4 5.6L5.6 18.4"/>
                  <circle cx="12" cy="12" r="2.6" fill="#c8102e" stroke="#fcd34d"/>
                </svg>
              </div>
              <h3 class="respin-hub-title">Re-Spin Here</h3>
              <span class="respin-hub-price">${formatMoney(price)} Per Spin · Live Seed Swap</span>
              <div class="respin-hub-desc">
                Want a new Round 1 matchup? Send ${formatMoney(price)} below to spin the wheel live on stream!
              </div>
              <div class="pm-list">
                ${buildPaymentPills(s)}
              </div>
              <div class="respin-hub-stat">
                ${totals.totalRespinCount || 0} Spins · ${formatMoney(totals.totalRespinned || 0)} Respinned
              </div>
            </div>
          </div>

          <div class="preshow-wing">
            <div class="bracket-round-header">Right Side Matchups</div>
            <div class="preshow-matches">
              ${rightMatches.map((m) => renderMatchCard(m, opts)).join('')}
              ${!rightMatches.length && !rightByes.length ? '<div style="color:#64748b;font-size:0.82rem;text-align:center;padding:18px;">No matchups yet</div>' : ''}
            </div>
            ${renderByeCards(rightByes, opts.highlightTeamIds)}
          </div>
        </div>
      </div>
    `;
  }

  function renderBracket(container, bracket, options = {}) {
    if (!container || !bracket || !Array.isArray(bracket.rounds)) return;
    const opts = {
      interactive: Boolean(options.interactive),
      showTeamRespins: options.showTeamRespins !== false,
      highlightTeamIds: options.highlightTeamIds || new Set(),
      onSelectWinner: options.onSelectWinner || null,
      preshowMode: options.preshowMode !== false,
      settings: options.settings || {},
      totals: options.totals || {}
    };

    if (opts.preshowMode) {
      renderPreshowBracket(container, bracket, opts);
      return;
    }

    const rounds = bracket.rounds;
    const totalRounds = rounds.length;
    const finalsRound = rounds[totalRounds - 1];
    const finalsMatch = finalsRound && finalsRound.matches[0];
    const outerRounds = rounds.slice(0, totalRounds - 1);

    const leftColsHtml = outerRounds
      .map((r, rIdx) => {
        const half = Math.ceil(r.matches.length / 2);
        const matches = r.matches.slice(0, half).filter((m) => (rIdx === 0 ? m.isRealMatch : true));
        return `
          <div class="bracket-round-col">
            <div class="bracket-round-header">${esc(r.name)}</div>
            <div class="bracket-matches-col">
              ${matches.map((m) => renderMatchCard(m, opts)).join('')}
            </div>
          </div>
        `;
      })
      .join('');

    const rightColsHtml = outerRounds
      .map((r, rIdx) => {
        const half = Math.ceil(r.matches.length / 2);
        const matches = r.matches.slice(half).filter((m) => (rIdx === 0 ? m.isRealMatch : true));
        return `
          <div class="bracket-round-col">
            <div class="bracket-round-header">${esc(r.name)}</div>
            <div class="bracket-matches-col">
              ${matches.map((m) => renderMatchCard(m, opts)).join('')}
            </div>
          </div>
        `;
      })
      .join('');

    const championHtml = bracket.champion
      ? `<div class="champion-name">${esc(bracket.champion.name)}</div>`
      : `<div class="champion-name" style="color:#64748b;">AWAITING FINALS</div>`;

    const densityCls = getDensityClass(bracket.bracketSize);

    container.innerHTML = `
      <div class="bracket-shell ${densityCls} bracket-size-${bracket.bracketSize}">
        <div class="bracket-split">
          <div class="bracket-wing left-wing">
            ${leftColsHtml}
          </div>

          <div class="bracket-finals-col">
            <div class="bracket-round-header" style="width:100%;">Championship</div>
            <div style="width:100%;">
              ${finalsMatch ? renderMatchCard(finalsMatch, opts) : ''}
            </div>
            <div class="champion-box">
              <div class="champion-label">Memorial Madness Champion</div>
              ${championHtml}
            </div>
          </div>

          <div class="bracket-wing right-wing">
            ${rightColsHtml}
          </div>
        </div>
      </div>
    `;

    if (opts.interactive && typeof opts.onSelectWinner === 'function') {
      container.querySelectorAll('.match-slot.clickable').forEach((el) => {
        el.addEventListener('click', () => {
          const matchId = el.getAttribute('data-match-id');
          const side = el.getAttribute('data-side');
          opts.onSelectWinner(matchId, side);
        });
      });
    }
  }

  window.BracketRenderer = { renderBracket };
})();
