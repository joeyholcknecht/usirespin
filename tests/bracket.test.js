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

test('buildBracket gives 0 byes for even team counts (12, 18) and only 1 lower-number bye (#1) for odd counts (19)', () => {
  const { createDefaultTeams } = require('../lib/tournament');

  // Even count: 12 teams -> 6 Round 1 matches, 0 byes
  const state12 = createInitialState();
  state12.teams = createDefaultTeams(12);
  state12.settings.bracketSize = 12;
  const bracket12 = buildBracket(state12);
  assert.equal(bracket12.r0Byes.length, 0);
  assert.equal(bracket12.rounds[0].matches.length, 6);
  const left12 = bracket12.rounds[0].matches.filter((m) => m.side === 'left');
  const right12 = bracket12.rounds[0].matches.filter((m) => m.side === 'right');
  assert.equal(left12.length, 3);
  assert.equal(right12.length, 3);

  // Even count: 18 teams -> 9 Round 1 matches, 0 byes
  const state18 = createInitialState();
  state18.teams = createDefaultTeams(18);
  state18.settings.bracketSize = 18;
  const bracket18 = buildBracket(state18);
  assert.equal(bracket18.r0Byes.length, 0);
  assert.equal(bracket18.rounds[0].matches.length, 9);

  // Odd count: 19 teams -> ONLY Seed #1 gets a bye, 9 Round 1 matches (2v19 .. 10v11)
  const state19 = createInitialState();
  state19.teams = createDefaultTeams(19);
  state19.settings.bracketSize = 19;
  const bracket19 = buildBracket(state19);
  assert.equal(bracket19.bracketSize, 19);
  assert.equal(bracket19.r0Byes.length, 1);
  assert.equal(bracket19.r0Byes[0].seed, 1);
  assert.equal(bracket19.r0Byes[0].side, 'left');
  assert.equal(bracket19.rounds[0].matches.length, 9);

  const left19 = bracket19.rounds[0].matches.filter((m) => m.side === 'left');
  const right19 = bracket19.rounds[0].matches.filter((m) => m.side === 'right');
  // Balanced wings: Left has 1 bye + 4 matches = 5 items; Right has 5 matches = 5 items
  assert.equal(left19.length, 4);
  assert.equal(right19.length, 5);
  // Seed #2 plays #19 on the Right wing
  assert.equal(right19[0].slotASeed, 2);
  assert.equal(right19[0].slotBSeed, 19);
});
