import { displayGameScore, penaltyTournamentScore } from "../packages/server/src/games/playerScores";
import { encodeMemoryHeistMatchScore } from "../games/memory-heist/constants";
import { encodeLexiDuelMatchScore } from "../packages/server/src/lexiduel/engine";
import { spotRank } from "../packages/server/src/spot/scoring";

let passed = 0;
let failed = 0;

function check(description: string, actual: number | string | null, expected: number | string | null) {
  if (Object.is(actual, expected)) {
    passed++;
    console.log(`PASS ${description}`);
  } else {
    failed++;
    console.error(`FAIL ${description}: expected ${expected}, received ${actual}`);
  }
}

const heist = "memory-heist";
const heistZero = encodeMemoryHeistMatchScore({ correctCount: 0, correctAnswerMs: 0, totalAnswerMs: 0, forfeited: false });
const heistFast = encodeMemoryHeistMatchScore({ correctCount: 7, correctAnswerMs: 19_000, totalAnswerMs: 19_000, forfeited: false });
const heistSlow = encodeMemoryHeistMatchScore({ correctCount: 7, correctAnswerMs: 45_000, totalAnswerMs: 45_000, forfeited: false });
check("Memory Heist shows zero correct instead of its positive rank", displayGameScore(heist, heistZero, "receipt"), "0 correct");
check("Memory Heist history shows correct answers", displayGameScore(heist, heistFast), "7 correct");
check("Memory Heist speed ordering remains internal", displayGameScore(heist, heistSlow), displayGameScore(heist, heistFast));
check("Memory Heist forfeit marker is absent", displayGameScore(heist, 0, "receipt"), null);

const lexi = "lexiduel";
const solve = { solved: true, guessesUsed: 2, solveTimeMs: 30_000, letterScore: 10 };
const officialSolve = encodeLexiDuelMatchScore(solve);
const customSolve = encodeLexiDuelMatchScore(solve, 8, 240_000);
const unsolved = encodeLexiDuelMatchScore({ solved: false, guessesUsed: 6, solveTimeMs: null, letterScore: 7 });
check("LexiDuel tournament receipts show guesses and time", displayGameScore(lexi, officialSolve, "receipt"), "Solved in 2 guesses · 30s");
check("LexiDuel archived tournament score uses its official settings", displayGameScore(lexi, officialSolve, "tournament-history"), "Solved in 2 guesses · 30s");
check("LexiDuel custom history can confirm a solve without its original settings", displayGameScore(lexi, customSolve), "Solved");
check("LexiDuel unsolved shows letter points", displayGameScore(lexi, unsolved), "7 letter points");
check("LexiDuel zero letter points remain visible", displayGameScore(lexi, 0), "0 letter points");

check("Penalty Clash historical rank does not masquerade as goals", displayGameScore("penalty-clash", 312), null);
check("Penalty Clash adjusted forfeit rank remains unavailable", displayGameScore("penalty-clash", 1, "receipt"), null);
check("Legacy tournament saves are not decoded as goals", displayGameScore("penalty-clash", 312, "tournament-history"), null);
check("New tournament receipts preserve a shutout", displayGameScore("penalty-clash", penaltyTournamentScore(0), "receipt"), 0);
check("New tournament history preserves sudden death goals", displayGameScore("penalty-clash", penaltyTournamentScore(12), "tournament-history"), 12);
check("Casual scores are not tournament goal receipts", displayGameScore("penalty-clash", penaltyTournamentScore(4)), null);

const spot = "spot-the-difference";
const spotReceipt = spotRank({ username: "Test player", totalScore: -25, totalResponseMs: 1_000, found: 0, misses: 1 });
check("Spot receipt is projected into signed points", displayGameScore(spot, spotReceipt, "receipt"), -25);
check("Spot stored signed points are not decoded again", displayGameScore(spot, -25, "tournament-history"), -25);
check("Arcade score remains numeric", displayGameScore("2048-blitz", 2048, "receipt"), 2048);
check("Missing scores remain missing", displayGameScore("lexiduel", null), null);

console.log(`Tournament scores: ${passed} passed, ${failed} failed`);
process.exitCode = failed ? 1 : 0;
