import { GAME_MANIFESTS, GAME_MANIFEST_MAP, type GameModuleFactory } from "@derasarium/shared";
import type { ClientGamePlugin } from "./contract";
import { createModulePluginComponent } from "./GameModuleHost";

function defineModulePlugin(
  gameId: string,
  loadModule: () => Promise<{ default: GameModuleFactory }>,
  options?: { competitionControlsKey?: string },
): ClientGamePlugin {
  const manifest = GAME_MANIFEST_MAP[gameId];
  if (!manifest) {
    throw new Error(`Client game plugin '${gameId}' has no matching entry in GAME_MANIFESTS.`);
  }
  return {
    manifest,
    loadModule,
    loadComponent: createModulePluginComponent(loadModule),
    competitionControlsKey: options?.competitionControlsKey,
  };
}

/**
 * Single client-side registry mapping every game slug to its ClientGamePlugin.
 * Add one entry here when registering a new game in GAME_MANIFESTS.
 */
export const CLIENT_GAME_PLUGINS: Readonly<Record<string, ClientGamePlugin>> = {
  "prism-drop": defineModulePlugin("prism-drop", () => import("@derasarium/games/prism-drop"), {
    competitionControlsKey: "competition.prismDropControls",
  }),
  "penalty-clash": defineModulePlugin("penalty-clash", () => import("@derasarium/games/penalty-clash"), {
    competitionControlsKey: "competition.penaltyClashControls",
  }),
  "stack-tower": defineModulePlugin("stack-tower", () => import("@derasarium/games/stack-tower"), {
    competitionControlsKey: "competition.stackTowerControls",
  }),
  "competitive-sudoku": defineModulePlugin("competitive-sudoku", () => import("@derasarium/games/competitive-sudoku")),
  "2048-blitz": defineModulePlugin("2048-blitz", () => import("@derasarium/games/2048-blitz"), {
    competitionControlsKey: "competition.blitz2048Controls",
  }),
  "neon-snake": defineModulePlugin("neon-snake", () => import("@derasarium/games/neon-snake"), {
    competitionControlsKey: "competition.neonSnakeControls",
  }),
  "memory-heist": defineModulePlugin("memory-heist", () => import("@derasarium/games/memory-heist"), {
    competitionControlsKey: "competition.memoryHeistControls",
  }),
  "brick-breaker": defineModulePlugin("brick-breaker", () => import("@derasarium/games/brick-breaker"), {
    competitionControlsKey: "competition.brickBreakerControls",
  }),
  "blitz-chess": defineModulePlugin("blitz-chess", () => import("@derasarium/games/blitz-chess"), {
    competitionControlsKey: "competition.blitzChessControls",
  }),
  "connect-4": defineModulePlugin("connect-4", () => import("@derasarium/games/connect-4"), {
    competitionControlsKey: "competition.connect4Controls",
  }),
  "checkers": defineModulePlugin("checkers", () => import("@derasarium/games/checkers"), {
    competitionControlsKey: "competition.checkersControls",
  }),
  "lexiduel": defineModulePlugin("lexiduel", () => import("@derasarium/games/lexiduel"), {
    competitionControlsKey: "competition.lexiduelControls",
  }),
  "spot-the-difference": defineModulePlugin("spot-the-difference", () => import("@derasarium/games/spot-the-difference"), {
    competitionControlsKey: "competition.spotControls",
  }),
};

export const CLIENT_GAME_PLUGIN_LIST: readonly ClientGamePlugin[] = GAME_MANIFESTS.map((manifest) => {
  const plugin = CLIENT_GAME_PLUGINS[manifest.id];
  if (!plugin) {
    throw new Error(`Missing ClientGamePlugin for manifest '${manifest.id}'.`);
  }
  return plugin;
});

export function getClientGamePlugin(gameId: string): ClientGamePlugin | undefined {
  return Object.hasOwn(CLIENT_GAME_PLUGINS, gameId) ? CLIENT_GAME_PLUGINS[gameId] : undefined;
}

export function assertClientGamePluginsValid(): void {
  const missing: string[] = [];
  for (const manifest of GAME_MANIFESTS) {
    const plugin = CLIENT_GAME_PLUGINS[manifest.id];
    if (!plugin) {
      missing.push(manifest.id);
    } else if (plugin.manifest.id !== manifest.id) {
      throw new Error(`ClientGamePlugin manifest mismatch for '${manifest.id}'.`);
    }
  }
  if (missing.length > 0) {
    throw new Error(`Missing CLIENT_GAME_PLUGINS entries for: ${missing.join(", ")}`);
  }
}
