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
 * Returns bracket-ordered positions for `count` items (1..count) split cleanly
 * into Left and Right wings (1 on Left, 2 on Right, 3 & 4 split, etc.).
 */
function getDistributedBracketSlots(count) {
  if (count <= 0) return [];
  if (count === 1) return [1];
  const tree = Math.pow(2, Math.ceil(Math.log2(count)));
  return getBracketSeedOrder(tree).filter((n) => n <= count);
}

/**
 * Builds all rounds of a single-elimination bracket from current teams and bracketSize.
 * - Even team counts: ZERO Round 1 byes; all teams play high-vs-low (1vN, 2vN-1, ...).
 * - Odd team counts: Only ONE Round 1 bye goes to Seed #1; seeds 2..N pair into (N-1)/2 matches.
 * - Keeps Left and Right wings balanced and advances winners cleanly all the way to Finals.
 */
function buildBracket(state) {
  const size = clampBracketSize(state.settings.bracketSize);
  const teams = normalizeSeeds(state.teams || []);
  const teamBySeed = new Map(teams.map((t) => [t.seed, t]));
  const winners = state.matchWinners || {};

  const isOdd = size % 2 === 1;
  const r0MatchCount = isOdd ? (size - 1) / 2 : size / 2;
  const r0ContenderSlots = isOdd ? r0MatchCount + 1 : r0MatchCount;
  const treeSize = Math.pow(2, Math.ceil(Math.log2(size)));

  const slotPositions = getDistributedBracketSlots(r0ContenderSlots);
  const halfPosCount = Math.ceil(slotPositions.length / 2);

  const leftR0Entries = [];
  const rightR0Entries = [];
  const r0Matches = [];
  const r0Byes = [];

  slotPositions.forEach((slotNum, idx) => {
    const side = idx < halfPosCount ? 'left' : 'right';

    if (isOdd && slotNum === 1) {
      const byeTeam = teamBySeed.get(1) || null;
      const entry = {
        type: 'bye',
        seed: 1,
        team: byeTeam,
        side,
        nextOpponent: 'Advances to Round 2'
      };
      r0Byes.push(entry);
      if (side === 'left') leftR0Entries.push(entry);
      else rightR0Entries.push(entry);
      return;
    }

    const matchRank = isOdd ? slotNum - 1 : slotNum; // 1..r0MatchCount
    const seedA = isOdd ? matchRank + 1 : matchRank;
    const seedB = size + 1 - matchRank;
    const teamA = teamBySeed.get(seedA) || null;
    const teamB = teamBySeed.get(seedB) || null;
    const matchIndex = r0Matches.length;
    const matchId = `r0-m${matchIndex}`;
    const winnerSide = winners[matchId] || null;
    const winnerTeam =
      winnerSide === 'A' ? teamA : winnerSide === 'B' ? teamB : null;

    const matchObj = {
      id: matchId,
      round: 0,
      index: matchIndex,
      side,
      slotASeed: seedA,
      slotBSeed: seedB,
      slotAValid: true,
      slotBValid: true,
      teamA,
      teamB,
      isRealMatch: true,
      isByeMatch: false,
      isEmptyPair: false,
      winnerSide,
      winnerTeam
    };
    r0Matches.push(matchObj);

    const entry = {
      type: 'match',
      match: matchObj,
      side
    };
    if (side === 'left') leftR0Entries.push(entry);
    else rightR0Entries.push(entry);
  });

  const rounds = [
    {
      round: 0,
      name: size === 2 ? 'Grand Finals' : 'Round 1',
      matches: r0Matches
    }
  ];

  const getContenderFromEntry = (entry) => {
    if (!entry) return null;
    if (entry.type === 'bye') return entry.team || null;
    return entry.match ? entry.match.winnerTeam : null;
  };

  let curLeft = leftR0Entries;
  let curRight = rightR0Entries;
  let roundIdx = 1;

  while (curLeft.length + curRight.length > 1 && roundIdx < 12) {
    const totalRemaining = curLeft.length + curRight.length;

    if (totalRemaining === 2 && curLeft.length === 1 && curRight.length === 1) {
      const teamA = getContenderFromEntry(curLeft[0]);
      const teamB = getContenderFromEntry(curRight[0]);
      const matchId = `r${roundIdx}-m0`;
      let winnerSide = winners[matchId] || null;
      if (winnerSide === 'A' && !teamA) winnerSide = null;
      if (winnerSide === 'B' && !teamB) winnerSide = null;
      const winnerTeam =
        winnerSide === 'A' ? teamA : winnerSide === 'B' ? teamB : null;

      const finalsMatch = {
        id: matchId,
        round: roundIdx,
        index: 0,
        side: 'center',
        teamA,
        teamB,
        isRealMatch: true,
        isByeMatch: false,
        winnerSide,
        winnerTeam
      };
      rounds.push({
        round: roundIdx,
        name: 'Grand Finals',
        matches: [finalsMatch]
      });
      break;
    }

    const roundMatches = [];
    const buildWingRound = (wingEntries, sideName) => {
      const nextEntries = [];
      let startIdx = 0;
      if (wingEntries.length % 2 === 1) {
        // Odd wing contender receives a wing bye straight to the next round
        nextEntries.push({
          type: 'bye',
          team: getContenderFromEntry(wingEntries[0]),
          side: sideName
        });
        startIdx = 1;
      }
      for (let i = startIdx; i < wingEntries.length; i += 2) {
        const teamA = getContenderFromEntry(wingEntries[i]);
        const teamB = getContenderFromEntry(wingEntries[i + 1]);
        const matchIndex = roundMatches.length;
        const matchId = `r${roundIdx}-m${matchIndex}`;
        let winnerSide = winners[matchId] || null;
        if (winnerSide === 'A' && !teamA) winnerSide = null;
        if (winnerSide === 'B' && !teamB) winnerSide = null;
        const winnerTeam =
          winnerSide === 'A' ? teamA : winnerSide === 'B' ? teamB : null;

        const mObj = {
          id: matchId,
          round: roundIdx,
          index: matchIndex,
          side: sideName,
          teamA,
          teamB,
          isRealMatch: true,
          isByeMatch: false,
          winnerSide,
          winnerTeam
        };
        roundMatches.push(mObj);
        nextEntries.push({ type: 'match', match: mObj, side: sideName });
      }
      return nextEntries;
    };

    const nextLeft = buildWingRound(curLeft, 'left');
    const nextRight = buildWingRound(curRight, 'right');

    const totalNext = nextLeft.length + nextRight.length;
    let roundLabel = `Round ${roundIdx + 1}`;
    if (totalNext === 2) roundLabel = 'Semifinals';
    else if (totalNext === 4) roundLabel = 'Quarterfinals';

    rounds.push({
      round: roundIdx,
      name: roundLabel,
      matches: roundMatches
    });

    curLeft = nextLeft;
    curRight = nextRight;
    roundIdx += 1;
  }

  const finals = rounds[rounds.length - 1];
  const champion = finals && finals.matches[0] ? finals.matches[0].winnerTeam : null;

  return {
    bracketSize: size,
    treeSize,
    totalRounds: rounds.length,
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
