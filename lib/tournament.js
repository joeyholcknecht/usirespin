const crypto = require('crypto');

const MIN_BRACKET_SIZE = 2;
const MAX_BRACKET_SIZE = 64;

function clampBracketSize(val) {
  const n = Math.floor(Number(val));
  if (!Number.isFinite(n)) return 8;
  return Math.max(MIN_BRACKET_SIZE, Math.min(MAX_BRACKET_SIZE, n));
}

const TEAM_PALETTE = [
  '#C8102E', '#1D4ED8', '#047857', '#B45309',
  '#7C3AED', '#0E7490', '#BE123C', '#15803D',
  '#0369A1', '#A21CAF', '#DC2626', '#2563EB',
  '#059669', '#D97706', '#6D28D9', '#0891B2'
];

function createId(prefix = 'id') {
  return `${prefix}_${crypto.randomBytes(4).toString('hex')}`;
}

/**
 * Generates standard tournament seeding slot order for a power-of-2 bracket size.
 * For 8: [1, 8, 4, 5, 2, 7, 3, 6] -> R1 matches: (1v8), (4v5), (2v7), (3v6).
 */
function getBracketSeedOrder(size) {
  let order = [1, 2];
  while (order.length < size) {
    const nextSum = order.length * 2 + 1;
    const nextOrder = [];
    for (const seed of order) {
      nextOrder.push(seed, nextSum - seed);
    }
    order = nextOrder;
  }
  return order;
}

function createDefaultTeams(count = 8) {
  const sampleNames = [
    { name: 'USI Screaming Eagles', tag: 'USI' },
    { name: 'Frostbite Five', tag: 'FRST' },
    { name: 'North Pole Knights', tag: 'NPK' },
    { name: 'Crimson Blizzards', tag: 'BLZ' },
    { name: 'Glacier Guardians', tag: 'GLC' },
    { name: 'Candy Cane Crushers', tag: 'CCC' },
    { name: 'Avalanche Apex', tag: 'AVA' },
    { name: 'Snowfall Syndicate', tag: 'SNW' },
    { name: 'Icebreaker Esports', tag: 'ICE' },
    { name: 'Evergreen Elites', tag: 'EVG' },
    { name: 'Polar Vortex', tag: 'PLR' },
    { name: 'Tundra Titans', tag: 'TND' },
    { name: 'Winter Wolves', tag: 'WLF' },
    { name: 'Holiday Havoc', tag: 'HLD' },
    { name: 'Subzero Strikers', tag: 'SUB' },
    { name: 'Solstice Squad', tag: 'SOL' }
  ];

  return Array.from({ length: count }, (_, idx) => {
    const sample = sampleNames[idx % sampleNames.length];
    return {
      id: createId('team'),
      name: sample.name,
      tag: sample.tag,
      color: TEAM_PALETTE[idx % TEAM_PALETTE.length],
      seed: idx + 1,
      respinCount: 0,
      respinSpent: 0,
      purchasedLabel: '',
      locked: false
    };
  });
}

function createInitialState() {
  return {
    version: 1,
    updatedAt: new Date().toISOString(),
    settings: {
      tournamentName: 'USI Memorial Madness Bracket',
      subtitle: 'Winter Ranking & Live $5 Re-Spin Preshow',
      bracketSize: 8,
      respinPrice: 5,
      basePrizePool: 0,
      respinPoolPercent: 50,
      respinAdjustment: 0,
      preshowMode: true,
      paymentMethods: {
        venmo: '',
        cashapp: '',
        paypal: '',
        otherLabel: '',
        otherValue: ''
      },
      paymentInfo: '',
      paymentLabel: 'Chip In / $5 Re-Spin',
      includeRespinsInTotalPot: true,
      overlayShowSnow: true,
      overlayShowLights: true,
      overlayShowTicker: true,
      overlayShowTeamRespins: true,
      adminPin: ''
    },
    teams: createDefaultTeams(8),
    matchWinners: {},
    chipIns: [],
    respinHistory: [],
    timer: {
      label: 'Re-Spin Window',
      visible: true,
      running: false,
      remainingSeconds: 600,
      targetEndTime: null
    }
  };
}

/**
 * Ensures seeds are contiguous 1..N without gaps or duplicates.
 */
function normalizeSeeds(teams) {
  const sorted = [...teams].sort((a, b) => (a.seed ?? 999) - (b.seed ?? 999));
  sorted.forEach((team, idx) => {
    team.seed = idx + 1;
  });
  return sorted;
}

/**
 * Builds all rounds of the single-elimination bracket from current teams and custom bracketSize.
 * Automatically avoids cluttering Round 1 with empty BYE-only matches when bracketSize is not a power of 2.
 */
function buildBracket(state) {
  const size = clampBracketSize(state.settings.bracketSize);
  const treeSize = Math.pow(2, Math.ceil(Math.log2(size)));
  const teams = normalizeSeeds(state.teams || []);
  const teamBySeed = new Map(teams.map((t) => [t.seed, t]));
  const seedOrder = getBracketSeedOrder(treeSize);
  const totalRounds = Math.log2(treeSize);
  const winners = state.matchWinners || {};

  const roundNames = (roundIdx) => {
    const remaining = totalRounds - roundIdx;
    if (remaining === 1) return 'Grand Finals';
    if (remaining === 2) return 'Semifinals';
    if (remaining === 3) return 'Quarterfinals';
    return `Round ${roundIdx + 1}`;
  };

  const rounds = [];

  // Round 0 from seed order of next power of 2
  const r0Matches = [];
  for (let i = 0; i < seedOrder.length; i += 2) {
    const seedA = seedOrder[i];
    const seedB = seedOrder[i + 1];
    const slotAValid = seedA <= size;
    const slotBValid = seedB <= size;
    const teamA = slotAValid ? (teamBySeed.get(seedA) || null) : null;
    const teamB = slotBValid ? (teamBySeed.get(seedB) || null) : null;
    const matchId = `r0-m${i / 2}`;

    const isEmptyPair = !slotAValid && !slotBValid;
    const isAutoBye = (slotAValid && !slotBValid) || (!slotAValid && slotBValid);
    const isRealMatch = slotAValid && slotBValid;

    let winnerSide = winners[matchId] || null;
    if (!winnerSide && isAutoBye) {
      winnerSide = slotAValid ? 'A' : 'B';
    }
    const winnerTeam =
      winnerSide === 'A' ? teamA : winnerSide === 'B' ? teamB : null;

    r0Matches.push({
      id: matchId,
      round: 0,
      index: i / 2,
      slotASeed: seedA,
      slotBSeed: seedB,
      slotAValid,
      slotBValid,
      teamA,
      teamB,
      isRealMatch,
      isByeMatch: isAutoBye,
      isEmptyPair,
      winnerSide,
      winnerTeam
    });
  }
  rounds.push({
    round: 0,
    name: roundNames(0),
    matches: r0Matches
  });

  // Subsequent rounds
  for (let r = 1; r < totalRounds; r++) {
    const prevMatches = rounds[r - 1].matches;
    const rMatches = [];
    for (let i = 0; i < prevMatches.length; i += 2) {
      const m1 = prevMatches[i];
      const m2 = prevMatches[i + 1];
      const teamA = m1 ? m1.winnerTeam : null;
      const teamB = m2 ? m2.winnerTeam : null;
      const matchId = `r${r}-m${i / 2}`;
      const rawWinner = winners[matchId] || null;
      let winnerSide = rawWinner;
      if (winnerSide === 'A' && !teamA) winnerSide = null;
      if (winnerSide === 'B' && !teamB) winnerSide = null;
      const winnerTeam =
        winnerSide === 'A' ? teamA : winnerSide === 'B' ? teamB : null;

      rMatches.push({
        id: matchId,
        round: r,
        index: i / 2,
        teamA,
        teamB,
        isRealMatch: true,
        isByeMatch: false,
        winnerSide,
        winnerTeam
      });
    }
    rounds.push({
      round: r,
      name: roundNames(r),
      matches: rMatches
    });
  }

  // Collect Round 1 bye teams & their Round 2 opponent description for clean preshow rendering
  const r0Byes = [];
  const r1Matches = rounds[1] ? rounds[1].matches : [];
  r0Matches.forEach((m, idx) => {
    if (!m.isByeMatch) return;
    const byeSeed = m.slotAValid ? m.slotASeed : m.slotBSeed;
    const byeTeam = m.slotAValid ? m.teamA : m.teamB;
    const side = idx < r0Matches.length / 2 ? 'left' : 'right';

    const parentMatch = r1Matches[Math.floor(idx / 2)];
    const siblingR0 = idx % 2 === 0 ? r0Matches[idx + 1] : r0Matches[idx - 1];
    let nextOpponent = 'Awaiting R1 Winner';
    if (siblingR0) {
      if (siblingR0.isByeMatch) {
        const oppSeed = siblingR0.slotAValid ? siblingR0.slotASeed : siblingR0.slotBSeed;
        const oppTeam = siblingR0.slotAValid ? siblingR0.teamA : siblingR0.teamB;
        nextOpponent = oppTeam ? `R2 vs #${oppSeed} ${oppTeam.name}` : `R2 vs #${oppSeed}`;
      } else if (siblingR0.isRealMatch) {
        nextOpponent = `R2 vs #${siblingR0.slotASeed}/#${siblingR0.slotBSeed} Winner`;
      }
    } else if (parentMatch) {
      nextOpponent = 'Advances to R2';
    }

    r0Byes.push({
      seed: byeSeed,
      team: byeTeam,
      side,
      nextOpponent
    });
  });

  const finals = rounds[rounds.length - 1];
  const champion = finals && finals.matches[0] ? finals.matches[0].winnerTeam : null;

  return {
    bracketSize: size,
    treeSize,
    totalRounds,
    rounds,
    r0Byes,
    champion
  };
}

function computeTotals(state) {
  const teams = state.teams || [];
  const basePrizePool = Number(state.settings.basePrizePool) || 0;
  const respinAdjustment = Number(state.settings.respinAdjustment) || 0;
  const chipInsTotal = (state.chipIns || []).reduce(
    (sum, item) => sum + (Number(item.amount) || 0),
    0
  );
  const teamRespinMoney = teams.reduce(
    (sum, t) => sum + (Number(t.respinSpent) || 0),
    0
  );
  const totalRespinCount = teams.reduce(
    (sum, t) => sum + (Number(t.respinCount) || 0),
    0
  );
  const totalRespinned = Math.max(0, teamRespinMoney + respinAdjustment);
  const respinPoolPercent =
    state.settings.respinPoolPercent !== undefined
      ? Math.max(0, Math.min(100, Number(state.settings.respinPoolPercent)))
      : 50;
  const respinToPrizePool = Math.round(totalRespinned * (respinPoolPercent / 100) * 100) / 100;
  const respinToOrg = Math.round((totalRespinned - respinToPrizePool) * 100) / 100;
  const totalChippedIn = Math.max(0, basePrizePool + chipInsTotal);
  const totalPot = state.settings.includeRespinsInTotalPot
    ? Math.round((totalChippedIn + respinToPrizePool) * 100) / 100
    : totalChippedIn;

  return {
    basePrizePool,
    chipInsTotal,
    totalChippedIn,
    totalRespinned,
    respinPoolPercent,
    respinToPrizePool,
    respinToOrg,
    totalRespinCount,
    totalPot
  };
}

function buildPublicSnapshot(state) {
  const normalizedTeams = normalizeSeeds(state.teams || []);
  const cleanState = {
    ...state,
    teams: normalizedTeams
  };
  const safeSettings = { ...cleanState.settings };
  const hasPin = Boolean(safeSettings.adminPin && safeSettings.adminPin.trim());
  delete safeSettings.adminPin;

  return {
    version: cleanState.version,
    updatedAt: cleanState.updatedAt,
    settings: {
      ...safeSettings,
      hasAdminPin: hasPin
    },
    teams: normalizedTeams,
    chipIns: cleanState.chipIns || [],
    respinHistory: (cleanState.respinHistory || []).slice(0, 30),
    timer: cleanState.timer || {
      label: 'Re-Spin Window',
      visible: true,
      running: false,
      remainingSeconds: 600,
      targetEndTime: null
    },
    bracket: buildBracket(cleanState),
    totals: computeTotals(cleanState)
  };
}

/**
 * Performs a 1-for-1 seed swap between two seeds (or shifts if mode === 'shift').
 */
function moveTeamToSeed(state, teamId, targetSeed, options = {}) {
  const teams = normalizeSeeds(state.teams);
  const team = teams.find((t) => t.id === teamId);
  if (!team) throw new Error('Team not found.');

  const clampedTarget = Math.max(1, Math.min(teams.length, Number(targetSeed)));
  if (!Number.isFinite(clampedTarget)) throw new Error('Invalid target seed.');

  const oldSeed = team.seed;
  if (oldSeed === clampedTarget) {
    throw new Error('Target seed is the same as the current seed.');
  }

  const mode = options.mode === 'shift' ? 'shift' : 'swap';
  let swappedWith = null;

  if (mode === 'swap') {
    swappedWith = teams.find((t) => t.seed === clampedTarget);
    if (swappedWith) {
      swappedWith.seed = oldSeed;
    }
    team.seed = clampedTarget;
  } else {
    // Shift / insert mode
    swappedWith = teams.find((t) => t.seed === clampedTarget);
    if (clampedTarget < oldSeed) {
      for (const t of teams) {
        if (t.id !== team.id && t.seed >= clampedTarget && t.seed < oldSeed) {
          t.seed += 1;
        }
      }
    } else {
      for (const t of teams) {
        if (t.id !== team.id && t.seed <= clampedTarget && t.seed > oldSeed) {
          t.seed -= 1;
        }
      }
    }
    team.seed = clampedTarget;
  }

  normalizeSeeds(teams);
  state.teams = teams;
  // Clear bracket winners when seeding changes so matchups stay accurate
  if (options.clearWinners !== false) {
    state.matchWinners = {};
  }

  return {
    team,
    oldSeed,
    newSeed: team.seed,
    swappedWith
  };
}

/**
 * Executes a live $5 (or custom price) random seed re-spin (1-for-1 swap).
 */
function performRandomRespin(state, teamId, options = {}) {
  const teams = normalizeSeeds(state.teams);
  if (teams.length < 2) {
    throw new Error('Add at least 2 teams before running a re-spin.');
  }
  const team = teams.find((t) => t.id === teamId);
  if (!team) throw new Error('Selected team not found.');

  const candidateTeams = teams.filter((t) => {
    if (t.id === team.id) return false;
    if (options.respectLocks && t.locked) return false;
    return true;
  });

  if (candidateTeams.length === 0) {
    throw new Error('No unlocked target seeds available to swap with.');
  }

  const beforeTeams = teams.map((t) => ({
    id: t.id,
    name: t.name,
    tag: t.tag,
    seed: t.seed,
    color: t.color
  }));

  const pickIndex = crypto.randomInt(0, candidateTeams.length);
  const chosenTarget = candidateTeams[pickIndex];
  const price =
    options.price !== undefined && options.price !== null
      ? Math.max(0, Number(options.price))
      : Math.max(0, Number(state.settings.respinPrice) || 5);

  const result = moveTeamToSeed(state, team.id, chosenTarget.seed, {
    mode: options.mode || 'swap',
    clearWinners: true
  });

  const updatedTeam = state.teams.find((t) => t.id === team.id);
  updatedTeam.respinCount = (Number(updatedTeam.respinCount) || 0) + 1;
  updatedTeam.respinSpent = (Number(updatedTeam.respinSpent) || 0) + price;

  const eventRecord = {
    id: createId('spin'),
    type: 'respin',
    teamId: updatedTeam.id,
    teamName: updatedTeam.name,
    teamTag: updatedTeam.tag,
    teamColor: updatedTeam.color,
    oldSeed: result.oldSeed,
    newSeed: result.newSeed,
    swappedWithTeamId: result.swappedWith ? result.swappedWith.id : null,
    swappedWithTeamName: result.swappedWith ? result.swappedWith.name : null,
    swappedWithTeamColor: result.swappedWith ? result.swappedWith.color : null,
    amount: price,
    mode: options.mode || 'swap',
    createdAt: new Date().toISOString()
  };

  state.respinHistory = [eventRecord, ...(state.respinHistory || [])].slice(0, 100);
  state.updatedAt = new Date().toISOString();

  return {
    event: {
      ...eventRecord,
      candidates: beforeTeams,
      durationMs: 4200
    }
  };
}

module.exports = {
  MIN_BRACKET_SIZE,
  MAX_BRACKET_SIZE,
  clampBracketSize,
  TEAM_PALETTE,
  createId,
  getBracketSeedOrder,
  createDefaultTeams,
  createInitialState,
  normalizeSeeds,
  buildBracket,
  computeTotals,
  buildPublicSnapshot,
  moveTeamToSeed,
  performRandomRespin
};
