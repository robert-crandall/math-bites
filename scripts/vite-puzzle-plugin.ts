import { resolve } from "node:path";
import type { Plugin } from "vite";
import { isGameType, type GameType } from "../src/puzzles/types.ts";
import { loadCatalogIndex, loadGameFile, resolvePuzzlesDir } from "./puzzle-corpus.ts";

const INDEX_VIRTUAL_ID = "virtual:puzzle-index";
const RESOLVED_INDEX_ID = "\0virtual:puzzle-index";
const GAME_PREFIX = "virtual:puzzles/";
const RESOLVED_GAME_PREFIX = "\0virtual:puzzles/";

export function puzzleCorpusPlugin(puzzlesDir: string = resolvePuzzlesDir()): Plugin {
  const normalizedDir = resolve(puzzlesDir);

  return {
    name: "math-bites-puzzle-corpus",
    resolveId(id) {
      if (id === INDEX_VIRTUAL_ID) return RESOLVED_INDEX_ID;
      if (id.startsWith(GAME_PREFIX)) {
        const stem = id.slice(GAME_PREFIX.length);
        if (isGameType(stem)) {
          return `${RESOLVED_GAME_PREFIX}${stem}`;
        }
      }
      return null;
    },
    load(id) {
      if (id === RESOLVED_INDEX_ID) {
        const catalog = loadCatalogIndex(normalizedDir);
        return `export const PUZZLE_INDEX = ${JSON.stringify(catalog)};\n`;
      }
      if (id.startsWith(RESOLVED_GAME_PREFIX)) {
        const gameType = id.slice(RESOLVED_GAME_PREFIX.length) as GameType;
        const puzzles = loadGameFile(normalizedDir, gameType);
        return `export const PUZZLES = ${JSON.stringify(puzzles)};\n`;
      }
      return null;
    },
    configureServer(server) {
      server.watcher.add(normalizedDir);
      server.watcher.on("change", (changedPath) => {
        const abs = resolve(changedPath);
        const name = abs.slice(normalizedDir.length + 1);
        if (
          resolve(normalizedDir, name) !== abs ||
          !name.endsWith(".json") ||
          !isGameType(name.slice(0, -5))
        ) {
          return;
        }
        const idxMod = server.moduleGraph.getModuleById(RESOLVED_INDEX_ID);
        if (idxMod) server.moduleGraph.invalidateModule(idxMod);
        for (const mod of server.moduleGraph.idToModuleMap.values()) {
          if (mod.id?.startsWith(RESOLVED_GAME_PREFIX)) {
            server.moduleGraph.invalidateModule(mod);
          }
        }
        server.ws.send({ type: "full-reload" });
      });
    },
  };
}
