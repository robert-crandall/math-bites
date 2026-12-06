declare module "virtual:puzzle-index" {
  export const PUZZLE_INDEX: import("./puzzles").CatalogEntry[];
}

declare module "virtual:puzzles/*" {
  export const PUZZLES: import("./puzzles").LoadedPuzzle[];
}
