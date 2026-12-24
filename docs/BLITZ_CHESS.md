# Blitz Chess

## Official play

The only tournament format is 3+0. The server assigns White and Black, enforces 180 seconds per player with no increment and ignores custom time controls outside friend matches. The initial three-second grace ends when the first legal move is played. The clock continues during draw offers and connection loss. An expired clock takes precedence over a later resignation, move or disconnect. The server settles once and ignores reported scores.

A move includes the current half-move number (ply) and must come from the socket bound to that seat. Reconnecting restores the position, clocks, draw offer and SAN history. One premove can be queued locally. It is checked against the next position before submission. After a move, its sender may offer a draw once while the opponent is thinking. The opponent may accept, decline or play on.

Checkmate, stalemate and the automatic chess.js draw conditions end play. Timeout uses a material test for the potential winner, including opposing blockers and bishop square colors. It does not solve unusual dead positions that require exhaustive legal reachability. Tournament progression after tied games follows the existing bracket rules.

## Practice and review

Bot levels are training presets without an Elo guarantee. Early levels sometimes select a random legal move. Practice records and appearance preferences are browser-local. The UTC daily challenge rotates through the training set. Practice accepts hints, takebacks and pausing. Pause to resign and review.

The browser launches an isolated Stockfish worker only for bot searches, practice hints or analysis of a finished game. A basic legal-move fallback handles unavailable WebAssembly or a search timeout. See [distribution and source details](../packages/client/public/stockfish/NOTICE.txt). The live board has no engine controls. Completed games can be stepped through and downloaded as PGN while the result is open.

## Verification

Run `node --import tsx scripts/chess-check.ts`, `node --import tsx scripts/chess-training-check.ts` and `node --import tsx scripts/friend-match-rules-check.ts`. The guarded full regression runner covers escrow, rejected legacy clients, forged scores, checkmate, draw refunds and disconnects with disposable local accounts.
