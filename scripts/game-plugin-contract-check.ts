import { gameRegistryWarning } from "../packages/client/src/lib/localGameRegistry";
import { readFileSync } from "node:fs";
import { getHealthPayload } from "../packages/server/src/config/health";
import { MemoryHeistPvpRuntime } from "../packages/server/src/matchmaking/memoryHeistPvp";
import {
  AUTHORITY_CAP_TICKS,
  FIXED_TIMESTEP_SEC,
  GAME_COMPETITION_CERTIFICATIONS,
  GAME_MANIFESTS,
  GAME_REGISTRY,
  getAvailableGenres,
  getCertifiedGameIds,
  type AuthorityControls,
  type AuthoritySnapshot,
} from "@derasarium/shared";
import { gameRegistry } from "@derasarium/games";
import {
  CLIENT_GAME_PLUGINS,
  assertClientGamePluginsValid,
} from "../packages/client/src/games/registry";
import {
  SERVER_GAME_PLUGINS,
  assertServerGamePluginsValid,
  getServerGamePlugin,
} from "../packages/server/src/games/registry";

let passed = 0;
let failed = 0;

function check(label: string, ok: boolean) {
  console.log(`${ok ? "PASS" : "FAIL"} ${label}`);
  if (ok) passed++;
  else failed++;
}

async function main() {
  console.log("\n--- Game Plugin Contract & Registry Verification ---\n");

  const expectedIds = [
    "prism-drop",
    "penalty-clash",
    "stack-tower",
    "2048-blitz",
    "neon-snake",
    "memory-heist",
    "brick-breaker",
    "blitz-chess",
    "connect-4",
    "checkers",
    "lexiduel",
    "spot-the-difference",
  ];

  const clientSource = (path: string) => readFileSync("packages/client/src/" + path, "utf8");
  const publicCopy = [
    "legal/policyData.ts", "legal/faqData.ts", "locales/en.json", "lib/seo.ts", "admin/CompetitionAdminViews.tsx",
  ].map(clientSource).join("\n");
  check("Public guidance and competition summaries exclude retired titles",
    !/space[ -]blaster|cyber[ -]hopper|minesweeper[ -]sprint|pixel[ -]ninja[ -]dash|neon[ -]runner/i.test(publicCopy));
  const hub = clientSource("pages/CompetitionsPage.tsx");
  check("Free matchmaking is exposed inside supported game hubs only",
    hub.includes("manifest?.modes.includes('casual')") && hub.includes("game-hub-find-match-cta") &&
    hub.includes("onFindOpponent(gameId, gameTitle)") &&
    !/onFindOpponent|game-hub-find-match-cta|LiveQueueList/.test(clientSource("pages/HomePage.tsx")));
  const loadedIds = Object.keys(CLIENT_GAME_PLUGINS);
  const staleIds = loadedIds.filter(id => id !== "memory-heist").concat("minesweeper-sprint");
  const warning = gameRegistryWarning(loadedIds, staleIds);
  check("Local registry check identifies missing and retired games and pre-check APIs",
    !!warning?.includes("memory-heist") && warning.includes("minesweeper-sprint") &&
    !!gameRegistryWarning(loadedIds, undefined) && gameRegistryWarning(loadedIds, [...loadedIds].reverse()) === null);
  const dev = getHealthPayload({ APP_ENV: "development" });
  check("Development health reflects the loaded game registry",
    JSON.stringify(dev.gameIds) === JSON.stringify(Object.keys(SERVER_GAME_PLUGINS).sort()));
  check("Hosted health omits development diagnostics", !("gameIds" in getHealthPayload({ APP_ENV: "staging" })));

  for (const file of ["matchmaking/matches", "competitions/authorityRuntime"]) {
    const source = readFileSync("packages/server/src/" + file + ".ts", "utf8");
    const call = source.split("memoryHeistPvpRuntime.startSession({")[1]?.split("p1:")[0];
    check(file + " keeps the public match seed out of the private question generator", Boolean(call && !/\bseed\b/.test(call)));
  }
  const runtime = new MemoryHeistPvpRuntime();
  async function observe(id: string) {
    const scenes: string[] = [];
    function player(userId: string) {
      return { userId, username: userId, socket: {
        connected: true, emit(event: string, payload: { observationImage?: string }) {
          if (event === "memory_heist:state" && payload.observationImage) scenes.push(payload.observationImage);
        },
      } as unknown as NonNullable<Parameters<typeof runtime.startSession>[0]["p1"]["socket"]> };
    }
    runtime.startSession({ matchId: id, startGraceMs:0, p1: player("a"), p2: player("b"), onComplete: () => {} });
    await runtime.whenPrepared(id);
    runtime.cleanupSession(id);
    return scenes;
  }
  const scenes: string[][] = [];
  for (let i = 0; i < 12; i++) scenes.push(await observe("private-" + i));
  check("Players share a scene but fresh private sessions do not replay a constant layout",
    scenes.every(pair => pair.length === 2 && pair[0] === pair[1]) && new Set(scenes.map(pair => pair[0])).size > 1);

  check(
    "GAME_MANIFESTS contains all 12 registered games",
    expectedIds.every((id) => GAME_MANIFESTS.some((m) => m.id === id)) &&
      GAME_MANIFESTS.length === expectedIds.length,
  );

  check(
    "GAME_REGISTRY and @derasarium/games gameRegistry stay in sync with GAME_MANIFESTS",
    GAME_REGISTRY.map((g) => g.id).join(",") === GAME_MANIFESTS.map((m) => m.id).join(",") &&
      gameRegistry.map((g) => g.id).join(",") === GAME_MANIFESTS.map((m) => m.id).join(","),
  );

  check(
    "All 12 registered games (including lexiduel, spot, penalty-clash, and memory-heist) are Tournament Certified",
    getCertifiedGameIds().sort().join(",") === "2048-blitz,blitz-chess,brick-breaker,checkers,connect-4,lexiduel,memory-heist,neon-snake,penalty-clash,prism-drop,spot-the-difference,stack-tower",
  );

  check(
    "getAvailableGenres derives non-empty unique genre list from manifests",
    getAvailableGenres().length === 7 &&
      getAvailableGenres().includes("puzzle") &&
      getAvailableGenres().includes("arena-shooter") &&
      getAvailableGenres().includes("falling-block") &&
      getAvailableGenres().includes("reflex-timing") &&
      getAvailableGenres().includes("runner") &&
      getAvailableGenres().includes("turn-based-board") &&
      getAvailableGenres().includes("word-trivia"),
  );

  let clientValid = true;
  try {
    assertClientGamePluginsValid();
  } catch {
    clientValid = false;
  }
  check("assertClientGamePluginsValid passes for all GAME_MANIFESTS entries", clientValid);

  let serverValid = true;
  try {
    assertServerGamePluginsValid();
  } catch {
    serverValid = false;
  }
  check("assertServerGamePluginsValid passes for all certified games", serverValid);

  for (const manifest of GAME_MANIFESTS) {
    const clientPlugin = CLIENT_GAME_PLUGINS[manifest.id];
    check(
      `ClientGamePlugin registered for '${manifest.id}' with loadComponent and loadModule`,
      Boolean(clientPlugin && typeof clientPlugin.loadComponent === "function" && typeof clientPlugin.loadModule === "function"),
    );

    if (manifest.certified) {
      const serverPlugin = getServerGamePlugin(manifest.id);
      const cert = GAME_COMPETITION_CERTIFICATIONS[manifest.id];
      check(
        `Certified game '${manifest.id}' has matching ServerGamePlugin and LEVEL_3_CERTIFIED record`,
        Boolean(
          serverPlugin &&
            manifest.authorityVersion &&
            serverPlugin.authorityVersion === manifest.authorityVersion &&
            cert?.testGelCompetition === "LEVEL_3_CERTIFIED" &&
            cert.authorityVersion === manifest.authorityVersion,
        ),
      );
    }
  }

  // Exercise ServerGamePlugin lifecycle hooks deterministically for Space Blaster and Cyber Hopper
  for (const gameId of getCertifiedGameIds()) {
    const plugin = SERVER_GAME_PLUGINS[gameId];
    const stateA = plugin.createState(123456);
    const stateB = plugin.createState(123456);
    const snapshotTimes = new Map<number, number>([[1, 1000]]);

    const controls: AuthorityControls =
      gameId === "lexiduel" || gameId === "spot-the-difference" || gameId === "penalty-clash" || gameId === "memory-heist"
        ? {
            sessionId: "s1",
            instanceId: "i1",
            matchId: "m1",
            gameId,
            version: plugin.authorityVersion,
            nonce: "n1",
            epoch: 1,
            seq: 1,
            snapshot: 1,
            resign: false,
          }
        : gameId === "checkers"
        ? {
            sessionId: "s1",
            instanceId: "i1",
            matchId: "m1",
            gameId,
            version: plugin.authorityVersion,
            nonce: "n1",
            epoch: 1,
            seq: 1,
            snapshot: 1,
            chkFrom: 40,
            chkTo: 33,
          }
        : gameId === "connect-4"
        ? {
            sessionId: "s1",
            instanceId: "i1",
            matchId: "m1",
            gameId,
            version: plugin.authorityVersion,
            nonce: "n1",
            epoch: 1,
            seq: 1,
            snapshot: 1,
            dropCol: 3,
          }
        : gameId === "blitz-chess"
        ? {
            sessionId: "s1",
            instanceId: "i1",
            matchId: "m1",
            gameId,
            version: plugin.authorityVersion,
            nonce: "n1",
            epoch: 1,
            seq: 1,
            snapshot: 1,
            moveFrom: "e2",
            moveTo: "e4",
          }
        : gameId === "brick-breaker"
        ? {
            sessionId: "s1",
            instanceId: "i1",
            matchId: "m1",
            gameId,
            version: plugin.authorityVersion,
            nonce: "n1",
            epoch: 1,
            seq: 1,
            snapshot: 1,
            left: false,
            right: true,
          }
        : gameId === "neon-snake"
        ? {
            sessionId: "s1",
            instanceId: "i1",
            matchId: "m1",
            gameId,
            version: plugin.authorityVersion,
            nonce: "n1",
            epoch: 1,
            seq: 1,
            snapshot: 1,
            moveUp: true,
          }
        : gameId === "2048-blitz"
        ? {
            sessionId: "s1",
            instanceId: "i1",
            matchId: "m1",
            gameId,
            version: plugin.authorityVersion,
            nonce: "n1",
            epoch: 1,
            seq: 1,
            snapshot: 1,
            moveLeft: true,
          }
        : gameId === "stack-tower"
        ? {
            sessionId: "s1",
            instanceId: "i1",
            matchId: "m1",
            gameId,
            version: plugin.authorityVersion,
            nonce: "n1",
            epoch: 1,
            seq: 1,
            snapshot: 1,
            drop: false,
          }
          : {
              sessionId: "s1",
              instanceId: "i1",
              matchId: "m1",
              gameId,
              version: plugin.authorityVersion,
              nonce: "n1",
              epoch: 1,
              seq: 1,
              snapshot: 1,
              moveLeft: false,
              moveRight: true,
              softDrop: false,
              hardDrop: false,
              rotateCw: true,
              rotateCcw: false,
              holdPiece: false,
            };

    plugin.applyInput(stateA, controls, 1050, snapshotTimes);
    plugin.applyInput(stateB, controls, 1050, snapshotTimes);

    for (let i = 0; i < 10; i++) {
      plugin.tick(stateA, FIXED_TIMESTEP_SEC, 1050 + i * 16);
      plugin.tick(stateB, FIXED_TIMESTEP_SEC, 1050 + i * 16);
    }

    check(
      `ServerGamePlugin '${gameId}' ticks deterministically with identical seed and input`,
      plugin.getTickCount(stateA) === 10 &&
        plugin.getTickCount(stateB) === 10 &&
        plugin.getScore(stateA) === plugin.getScore(stateB) &&
        !plugin.isFinished(stateA, AUTHORITY_CAP_TICKS),
    );

    const baseSnapshot: AuthoritySnapshot = {
      sessionId: "s1",
      epoch: 1,
      createdAt: 1000,
      emittedAt: 1000,
      seq: 1,
      serverTime: 1000,
      startAt: 900,
      deadline: 180900,
      state: "ACTIVE",
      tickCount: 0,
      score: 0,
      gameOver: false,
    };
    const snap = plugin.serializeSnapshot(stateA, baseSnapshot);
    check(
      `ServerGamePlugin '${gameId}' serializeSnapshot populates game-specific fields`,
      gameId === "lexiduel" || gameId === "spot-the-difference" || gameId === "penalty-clash" || gameId === "memory-heist"
        ? typeof snap.ticksRemaining === "number" &&
            !("targetWord" in snap) &&
            !("solutionWord" in snap) &&
            !("answer" in snap) &&
            !("prompts" in snap)
        : gameId === "checkers"
        ? Array.isArray(snap.chkBoard) && snap.chkBoard.length === 64 && typeof snap.p1ClockTicks === "number" && typeof snap.p2ClockTicks === "number"
        : gameId === "connect-4"
        ? Array.isArray(snap.c4Board) && snap.c4Board.length === 42 && typeof snap.p1ClockTicks === "number" && typeof snap.p2ClockTicks === "number"
        : gameId === "blitz-chess"
        ? typeof snap.chessFen === "string" && typeof snap.whiteClockTicks === "number" && typeof snap.blackClockTicks === "number"
        : gameId === "brick-breaker"
        ? typeof snap.paddleX === "number" && typeof snap.ballX === "number" && Array.isArray(snap.bricks)
        : gameId === "neon-snake"
        ? Array.isArray(snap.snake) && snap.snake.length >= 4 && Boolean(snap.food) && typeof snap.ticksRemaining === "number"
        : gameId === "2048-blitz"
        ? Array.isArray(snap.board) && snap.board.length === 16 && typeof snap.ticksRemaining === "number"
        : gameId === "stack-tower"
        ? Array.isArray(snap.tower) && Boolean(snap.activeBlock) && typeof snap.cameraY === "number"
        : Array.isArray(snap.pdBoard) && snap.pdBoard.length === 200 && Boolean(snap.pdActive) && typeof snap.ticksRemaining === "number",
    );

    check(
      `ServerGamePlugin '${gameId}' resolveTie preserves draw semantics on equal scores`,
      plugin.resolveTie({ userId: "u1", score: 100, ticks: 500 }, { userId: "u2", score: 100, ticks: 500 }) === null,
    );
  }

  console.log(`\nGame plugin contract check: ${passed} PASS, ${failed} FAIL`);
  if (failed > 0) process.exitCode = 1;
}

main().catch((err) => {
  console.error("FAIL game-plugin-contract-check:", err);
  process.exitCode = 1;
});
