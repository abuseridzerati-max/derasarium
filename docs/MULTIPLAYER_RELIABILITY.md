# Multiplayer recovery and local capacity

## Connection behavior

- Casual play has a 10-second server grace period after the server observes a disconnect. The browser cannot see that instant. It reports retry, restoration and confirmation without guessing how many seconds remain. The local start countdown and the post-score forfeit timer are separate.
- The browser keeps the current game mounted during transport retries. Reconnection by match ID restores server state where available. A fresh page cannot reconstruct an unsaved local arcade board. A submitted score remains on the server. A fresh page restores the player's own accepted score directly into the waiting screen.
- A lobby observer never auto-resumes a board. A fresh match controller replaces the prior one. An automatic retry from the old controller cannot take the seat back. The old socket cannot send gameplay actions for the seat. A visibility change alone is evidence only. Mobile suspension and switching networks may still interrupt the transport.
- A missing live match is terminal for that connection. Check History for the authoritative result. For a casual restart, orphan recovery interrupts the match and returns reserved stakes. No-show cancellation and abandonment after both players join follow different settlement rules. For ready casual players without submissions, the first disconnect grace period to expire forfeits the match, including when both are offline. The other seat gets the pot once.
- Tournament resume selects the live round. Inputs must match the exact session, socket, epoch and match. Recovery preserves completed rounds and fences retries of interrupted rounds.

## Local sizing

The guarded multiplayer-capacity-check.ts workload uses real loopback WebSocket clients and the application queue, PostgreSQL match creation, concurrent participant joins and score settlement. It accepts no external target. The following sample uses one process for both server and clients.

| Active pairs | Sockets | Batch connect ms | Batch pair ms | Rejoin p95 ms | RSS growth MiB |
| ---: | ---: | ---: | ---: | ---: | ---: |
| 16 | 32 | 253 | 459 | 11 | 7 |
| 32 | 64 | 129 | 592 | 16 | 19 |
| 64 | 128 | 191 | 1499 | 43 | 24 |

The last burst took 332 ms to return 128 draw receipts. No active matches remained. Connection and pairing times cover only newly added players. Rejoin samples cover every active socket at that step. RSS includes clients, and garbage collection makes per-player heap estimates unreliable.

Use 32 simultaneous casual matches per process as a conservative planning budget pending deployment-specific measurements. The highest tested point was 64. Neither value is an enforced cap. Retest with realistic network latency, authentication, sustained traffic and the intended tournament mix before raising that budget. Monitor rejoin latency, RSS, database waits and authority tick and lease timings separately.

Queue buckets, presence, controllers, active matches and grace timers live in process memory. PostgreSQL stores durable match and settlement records. Keep matchmaking on one owner until there is shared ownership and routing for these structures. Adding replicas alone can split queues and misclassify another process's active matches as orphans.
