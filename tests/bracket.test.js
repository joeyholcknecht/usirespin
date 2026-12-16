const test = require('node:test');
const assert = require('node:assert/strict');
const {
  getBracketSeedOrder,
  createInitialState,
  buildBracket,
  moveTeamToSeed,
  performRandomRespin,
  computeTotals
} = require('../lib/tournament');

test('getBracketSeedOrder produces standard NCAA/esports matchups', () => {
  assert.deepEqual(getBracketSeedOrder(4), [1, 4, 2, 3]);
  assert.deepEqual(getBracketSeedOrder(8), [1, 8, 4, 5, 2, 7, 3, 6]);
  assert.equal(getBracketSeedOrder(16).length, 16);
  assert.equal(getBracketSeedOrder(32).length, 32);
});

test('performRandomRespin swaps seeds 1-for-1 and tracks $5 respin total', () => {
  const state = createInitialState();
  const team = state.teams[0];
  const oldSeed = team.seed;

  const { event } = performRandomRespin(state, team.id, { price: 5 });

  assert.equal(event.oldSeed, oldSeed);
  assert.notEqual(event.newSeed, oldSeed);
  assert.equal(event.amount, 5);

  const updatedTeam = state.teams.find((t) => t.id === team.id);
  const swappedTeam = state.teams.find((t) => t.id === event.swappedWithTeamId);
  assert.equal(updatedTeam.seed, event.newSeed);
  assert.equal(swappedTeam.seed, oldSeed);
  assert.equal(updatedTeam.respinCount, 1);
  assert.equal(updatedTeam.respinSpent, 5);

  const totals = computeTotals(state);
  assert.equal(totals.totalRespinned, 5);
  assert.equal(totals.totalRespinCount, 1);
});

test('moveTeamToSeed supports both swap and shift modes cleanly', () => {
  const state = createInitialState();
  const team6 = state.teams[5]; // seed 6
  const team2 = state.teams[1]; // seed 2

  moveTeamToSeed(state, team6.id, 2, { mode: 'swap' });
  assert.equal(state.teams.find((t) => t.id === team6.id).seed, 2);
  assert.equal(state.teams.find((t) => t.id === team2.id).seed, 6);

  // Shift seed 6 back to 2 (team currently at 2 shifts down to 3)
  moveTeamToSeed(state, team2.id, 2, { mode: 'shift' });
  assert.equal(state.teams.find((t) => t.id === team2.id).seed, 2);
  assert.equal(state.teams.find((t) => t.id === team6.id).seed, 3);
});

test('buildBracket creates accurate rounds and advances winners', () => {
  const state = createInitialState();
  state.settings.bracketSize = 8;
  state.matchWinners['r0-m0'] = 'A'; // Seed 1 wins 1v8
  const bracket = buildBracket(state);

  assert.equal(bracket.totalRounds, 3);
  assert.equal(bracket.rounds[0].matches[0].teamA.seed, 1);
  assert.equal(bracket.rounds[0].matches[0].teamB.seed, 8);
  assert.equal(bracket.rounds[1].matches[0].teamA.seed, 1);
});

test('computeTotals splits respin money 50/50 between prize pool and org by default', () => {
  const state = createInitialState();
  state.settings.basePrizePool = 100;
  performRandomRespin(state, state.teams[0].id, { price: 5 });
  performRandomRespin(state, state.teams[1].id, { price: 5 });

  const totals = computeTotals(state);
  assert.equal(totals.totalRespinned, 10);
  assert.equal(totals.respinToPrizePool, 5);
  assert.equal(totals.respinToOrg, 5);
  assert.equal(totals.totalPot, 105);

  // Custom split e.g. 100% to pool
  state.settings.respinPoolPercent = 100;
  const fullPoolTotals = computeTotals(state);
  assert.equal(fullPoolTotals.totalPot, 110);
  assert.equal(fullPoolTotals.respinToOrg, 0);
});

test('buildBracket supports custom non-power-of-2 team counts with minimal byes', () => {
  const { createDefaultTeams } = require('../lib/tournament');
  const state = createInitialState();
  state.teams = createDefaultTeams(12);
  state.settings.bracketSize = 12;

  const bracket = buildBracket(state);
  assert.equal(bracket.bracketSize, 12);
  assert.equal(bracket.treeSize, 16);

  const realR0Matches = bracket.rounds[0].matches.filter((m) => m.isRealMatch);
  assert.equal(realR0Matches.length, 4); // 5v12, 6v11, 7v10, 8v9
  assert.equal(bracket.r0Byes.length, 4); // Seeds 1-4 advance to Round 2
  assert.deepEqual(
    bracket.r0Byes.map((b) => b.seed).sort((a, b) => a - b),
    [1, 2, 3, 4]
  );
  // Seed #1 should advance straight into R1-m0 slot A
  assert.equal(bracket.rounds[1].matches[0].teamA.seed, 1);
});
