// Brick Breaker retains the client score submission and watchdog contract exercised here.
// A bounded loopback workload. Never accept a remote Socket.IO target.
import "./require-disposable-test-database.ts";
import { createServer } from "node:http";
import { performance } from "node:perf_hooks";
import { io, type Socket } from "socket.io-client";
import { pool } from "../packages/server/src/db/client.ts";
import { attachMatchmaking, waitForMatchmakingStartup } from "../packages/server/src/matchmaking/index.ts";
import { getActiveMatchesSummary } from "../packages/server/src/matchmaking/matches.ts";
import { signGuestTicket } from "../packages/server/src/auth/jwt.ts";

function assertCheck(label: string, value: boolean) {
  if (!value) throw Error(label);
  console.log("  PASS  " + label);
}

function receive(socket: Socket, event: string) {
  return new Promise<{ matchId: string; outcome?: string }>((resolve, reject) => {
    const timer = setTimeout(() => reject(Error("Timeout waiting for " + event)), 20_000);
    socket.once(event, payload => {
      clearTimeout(timer);
      resolve(payload);
    });
  });
}

async function run() {
  const server = createServer();
  const hub = attachMatchmaking(server);
  const clients: Socket[] = [];
  try {
    await waitForMatchmakingStartup();
    await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
    const address = server.address();
    if (!address || typeof address === "string") throw Error("Missing local endpoint");
    const endpoint = "http://127.0.0.1:" + address.port;
    const before = process.memoryUsage();
    const matches: string[] = [];
    const ms = (start: number) => Math.round(performance.now() - start);
    for (const count of [16, 32, 64]) {
      const started = performance.now();
      const batch = Array.from({ length: count * 2 - clients.length }, () => io(endpoint, {
        transports: ["websocket"], reconnection: false, autoConnect: false,
        auth: { guestTicket: signGuestTicket(), readyAck: true },
        extraHeaders: { origin: "http://127.0.0.1:5173" },
      }));
      clients.push(...batch);
      await Promise.all(batch.map(socket => {
        const connected = receive(socket, "connect");
        socket.connect();
        return connected;
      }));
      const connectMs = ms(started);
      const pairing = performance.now();
      const paired = await Promise.all(batch.map(async socket => {
        const result = receive(socket, "matched");
        socket.emit("joinQueue", { gameId: "brick-breaker", currency: "COINS", stake: 0 });
        const { matchId } = await result;
        socket.emit("match:ready", { matchId });
        return matchId;
      }));
      matches.push(...paired);
      const pairMs = ms(pairing);
      const ids = new Set(matches);
      assertCheck(count + " concurrent pairs, two seats each", ids.size === count &&
        [...ids].every(id => matches.filter(x => x === id).length === 2) &&
        getActiveMatchesSummary().length === count);
      // A participant join exercises the full application round trip without
      // mutating scores. Time every concurrent request through its own socket.
      const samples = await Promise.all(clients.map(async (socket, i) => {
        const result = receive(socket, "matched");
        const start = performance.now();
        socket.emit("match:join", { matchId: matches[i] });
        if ((await result).matchId !== matches[i]) throw Error("Wrong match restored");
        return ms(start);
      }));
      samples.sort((a, b) => a - b);
      const memory = process.memoryUsage();
      console.log("CAPACITY", JSON.stringify({ count, sockets: clients.length, connectMs, pairMs,
        rejoinP95Ms: samples[Math.ceil(samples.length * .95) - 1], maxMs: samples.at(-1),
        rssDeltaMiB: Math.round((memory.rss - before.rss) / 1048576),
        heapDeltaMiB: Math.round((memory.heapUsed - before.heapUsed) / 1048576) }));
    }
    const start = performance.now();
    const settled = await Promise.all(clients.map(async (socket, i) => {
      const result = receive(socket, "matchResolved");
      socket.emit("submitScore", { matchId: matches[i], score: 10, reason: "collision" });
      return result;
    }));
    console.log("CAPACITY settlement burst ms", ms(start));
    assertCheck("Every player receives the correct draw", settled.every((result, i) =>
      result.matchId === matches[i] && result.outcome === "draw"));
    assertCheck("No live matches stranded", getActiveMatchesSummary().length === 0);
  } finally {
    for (const client of clients) client.disconnect();
    await new Promise<void>(resolve => hub.close(() => resolve()));
    await pool.end();
  }
}

run().catch(error => {
  console.error("  FAIL  Local capacity workload", error);
  process.exitCode = 1;
});
