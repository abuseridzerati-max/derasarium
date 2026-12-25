# Checkers

## Official game

Every tournament uses 180 seconds per side and one second per completed move. The same preset applies to public matchmaking. Private friends can agree on different clocks. Practice settings stay on the device.

Red moves first on the 32 dark squares. Men move and jump forward, and short kings can also move and jump backward. A capture is compulsory. Any legal capture route is valid. Continue with the same piece until no further jump is available or promotion ends the turn. Capturing the final piece or blocking the opponent wins. Three occurrences of the same position with the same player to move, or 80 consecutive half-moves without a capture or a man moving, draw the game.

## Server and recovery

- The shared engine in `games/checkers/engine.ts` records a whole path for each turn. The server validates one hop at a time. The socket revision advances independently of the move count. This prevents a stale action from being applied after a jump or draw action.
- The mover's clock continues through a chain. The server awards the increment once at the end. A reconnecting client receives the current board, unfinished path, active side, clocks and draw status.
- Clients must speak `checkers-rv002-v2`. Versioned Coins catalog IDs keep old immutable templates separate. Joining a retired Checkers template is rejected. No schema migration is required.
- After a bracket draw the replay alternates colors. Bracket slots remain fixed. Outcome attribution follows user IDs.

## Practice and review

Practice uses an interruptible browser worker, five levels, training puzzles and a UTC daily challenge. Progress, streaks and badges are local to the browser and player profile. Live play runs without computer analysis. Finished games can be replayed and exported. In English PDN the first side is Black, represented on screen by Red. A multiple jump exports as one move with its intermediate landing squares.

## Verification

Run `scripts/checkers-check.ts` and `scripts/checkers-training-check.ts` with Node and the tsx loader. The full regression run also covers friend matches, settlement recovery and Coins bracket replays. Use only a disposable local test database for those checks.
