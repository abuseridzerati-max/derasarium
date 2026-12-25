# Connect 4

## Double Duel

Every public and private tournament bracket uses one format. The server starts two 7×6 games per pair with a fresh 60 seconds per player per game, no increment. The first game has a three-second start grace that ends on the first legal move. The second game and replay pairs have a five-second break with input locked and clocks stopped. The player using Gold in the first game takes Red and opens the second.

A line of four or an opponent flag wins a game. A win earns one point and a full-board draw earns half. A winning final drop takes precedence over a full board. A resignation or disconnect forfeit ends the entire matchup. If both games produce equal totals, the server resolves the pair as a draw. The bracket schedules a fresh pair with a new match ID, no new entry, and no advancement until there is a winner. Each pair has a bounded clock budget. There is no fixed cap on the number of tied pairs. The existing tournament system records draw decisions per pair, including rating history.

## Authority and recovery

The protocol is `connect-4-double-duel-v2`. Versioned Coins templates avoid changing immutable legacy products. A frozen v1 bracket cannot start a Double Duel. Recovery waits for active legacy games and their decisions, preserves finalizing outcomes, and returns unresolved legacy entries through the existing Coins refund process. The Socket.IO client advertises the version before matchmaking. Only friend matches without an authority instance can supply custom clocks. Public matchmaking and friend matches outside tournaments play one game.

Seat IDs stay fixed across a pair. Only the starting seat changes. The server records zero-based columns, thinking times, clocks, and completed game records in the active session. A legal move requires the current match ID, controller, seat, and revision. The revision advances on valid drops and when switching boards. Disconnect recovery within the active session restores the game and remaining break. On server loss the existing authority lease and recovery process handles the interrupted run. No new database migration is required.

## Review and training

Review uses the recorded sequence and shows one-based column numbers. Tactical notes count playable threats. Search runs on demand after the matchup or during practice. No advice is available between games or before a tied pair has been decided. Keep the results screen open to review or export games. Reopening a settled invite shows its result and bracket without opening a new session. Replays are held in page memory. Practice preferences, daily activity and achievements are browser-local.

Targeted verification lives in `scripts/connect-duel-check.ts`, `scripts/connect-training-check.ts`, and `scripts/competition-socket-session-check.ts`. The database-backed tournament controller and settlement retry checks require a disposable local database.
