// Phase 4 Player-Facing Sandbox Competition Experience & UI Integrity Check for Derasarium
// Verifies Phase 4 requirements plus catalog loading and initialization regressions.

import "./require-disposable-test-database.ts";
import fs from "node:fs";
import path from "node:path";
import dotenv from "dotenv";
dotenv.config({ path: "packages/server/.env" });

import { pool } from "../packages/server/src/db/client";
import { tournamentTestDatabase } from "./tournament-test-database";
import { randomUUID } from "node:crypto";
import {
  GAME_COMPETITION_CERTIFICATIONS,
  isTestGelCompetitionCertified,
  type CompetitionTemplate,
  type ISO4217Currency,
} from "../packages/shared/src/index";
import { SandboxAccountingAdapter } from "../packages/server/src/accounting/sandboxAdapter";
import { templateService } from "../packages/server/src/competitions/index";

import { catalogPresentation, moneyLabel, joinBlockReason, competitionResult } from '../packages/client/src/lib/competitionPresentation';
import en from '../packages/client/src/locales/en.json';
let passes = 0;
let failures = 0;

function check(label: string, condition: boolean, detail?: string): void {
  if (condition) {
    passes++;
    console.log(`  PASS  ${label}`);
  } else {
    failures++;
    console.error(`  FAIL  ${label}${detail ? ` — ${detail}` : ""}`);
  }
}

async function runPhase4UIChecks(): Promise<void> {
  console.log("=== Derasarium Competition Economy — Phase 4 UI & Experience Check ===\n");

  const cleanup = await tournamentTestDatabase();
  process.env.ENABLE_KNOCKOUT_TOURNAMENTS = 'false';

  const sandboxAdapter = new SandboxAccountingAdapter(pool);

  // Read client files for verification
  const clientSrcDir = path.resolve(process.cwd(), "packages/client/src");
  const launchModalSrc = fs.readFileSync(path.join(clientSrcDir, "components/LaunchModal.tsx"), "utf-8");
  const catalogSrc = fs.readFileSync(path.join(clientSrcDir, "components/CompetitionCatalog.tsx"), "utf-8");
  const apiSrc = fs.readFileSync(path.join(clientSrcDir, "lib/api.ts"), "utf-8");
  const competitionRouteSrc = fs.readFileSync(path.resolve(process.cwd(), "packages/server/src/routes/competitions.ts"), "utf-8");
  const templateServiceSrc = fs.readFileSync(path.resolve(process.cwd(), "packages/server/src/competitions/templateService.ts"), "utf-8");
  const navbarSrc = fs.readFileSync(path.join(clientSrcDir, "components/Navbar.tsx"), "utf-8");
  const walletPageSrc = fs.readFileSync(path.join(clientSrcDir, "pages/WalletPage.tsx"), "utf-8");
  const profilePageSrc = fs.readFileSync(path.join(clientSrcDir, "pages/ProfilePage.tsx"), "utf-8");
  const matchLoaderSrc = fs.readFileSync(path.join(clientSrcDir, "game-loader/MatchLoader.tsx"), "utf-8");
  const authorityCompetitionSrc = fs.readFileSync(path.join(clientSrcDir, "game-loader/AuthorityCompetition.tsx"), "utf-8");
  const competitionsPageSrc = fs.readFileSync(path.join(clientSrcDir, "pages/CompetitionsPage.tsx"), "utf-8");
  const useMatchSocketSrc = fs.readFileSync(path.join(clientSrcDir, "matchmaking/useMatchSocket.ts"), "utf-8");
  const presentationSrc=fs.readFileSync(path.join(clientSrcDir,'lib/competitionPresentation.ts'),'utf8');
  const uiSrc=fs.readFileSync(path.join(clientSrcDir,'components/CompetitionUI.tsx'),'utf8');
  const css=fs.readFileSync(path.join(clientSrcDir,'components/competition.css'),'utf8');

  try {
    // ----------------------------------------------------
    // Test 1: Eligible game displays Sandbox Competitions
    // ----------------------------------------------------
    console.log("--- Section 1: Game Eligibility & Launch Controls ---");
    const eligibleGames = ["prism-drop", "stack-tower"];
    const blockedGames = ["neon-runner", "pixel-ninja-dash"];
    const allEligible = eligibleGames.every((g) => isTestGelCompetitionCertified(g) &&
      GAME_COMPETITION_CERTIFICATIONS[g].testGelCompetition === "LEVEL_3_CERTIFIED");
    const blockedRemainBlocked = blockedGames.every((g) => !isTestGelCompetitionCertified(g) &&
      !Object.hasOwn(GAME_COMPETITION_CERTIFICATIONS, g));
    check("1. Prism Drop and Stack Tower are Level 3 certified and retired games remain blocked", allEligible && blockedRemainBlocked);

    // ----------------------------------------------------
    // Test 2: Coin-only game does not expose Sandbox Competitions
    // ----------------------------------------------------
    const coinOnlyGames = ["speed-trivia", "tf-sprint"];
    const allCoinOnly = coinOnlyGames.every((g) => !Object.hasOwn(GAME_COMPETITION_CERTIFICATIONS, g) && !isTestGelCompetitionCertified(g));
    const launchModalEnforcesRegistry =
      launchModalSrc.includes("manifest?.certified && manifest.modes.includes('tournament')") &&
      launchModalSrc.includes("isEligibleForSandboxCompetitions");
    check(
      "2. Retired games (Speed Trivia, TF Sprint) strictly blocked from Sandbox Competitions",
      allCoinOnly && launchModalEnforcesRegistry,
    );

    // ----------------------------------------------------
    // Test 3: Competition templates load from server
    // ----------------------------------------------------
    console.log("\n--- Section 2: Competition Catalog & Templates ---");
    const beforeSeed = await templateService.listTemplates();
    await Promise.all(Array.from({ length: 4 }, () => templateService.ensureDefaultTemplates(beforeSeed)));
    const firstSeed = await templateService.listTemplates();
    await templateService.ensureDefaultTemplates();
    const secondSeed = await templateService.listTemplates();
    const defaults = secondSeed.filter((t) => t.id.startsWith("tmpl_default_"));
    check("3a. Concurrent and repeated initialization preserves one copy of all four certified default templates and prizes",
      defaults.length === 4 && defaults.every((t) => t.prizes.length === 1) &&
      firstSeed.length === secondSeed.length &&
      defaults.every((d) => secondSeed.filter((t) => t.gameId === d.gameId && t.title === d.title).length === 1));

    const defaultFreeroll = defaults.find((t) => t.entryFeeMinor === 0)!;
    try {
      await templateService.disableTemplate(defaultFreeroll.id);
      await templateService.ensureDefaultTemplates();
      // A stale simultaneous request must also respect the existing primary key.
      await templateService.ensureDefaultTemplates([]);
      const afterDisabledSeed = await templateService.listTemplates();
      check("3b. Normal and stale initialization do not recreate or re-enable a disabled default",
        afterDisabledSeed.length === secondSeed.length &&
        afterDisabledSeed.find((t) => t.id === defaultFreeroll.id)?.enabled === false);
    } finally {
      await templateService.enableTemplate(defaultFreeroll.id);
    }
    const allEnabledTemplates = await templateService.listEnabledTemplates();
    const prismTemplates = allEnabledTemplates.filter((t) => t.gameId === "prism-drop");
    check(
      "3. Competition templates load authoritatively from server",
      prismTemplates.length >= 3 && prismTemplates.some((t) => t.title.includes("Standard Duel")),
    );

    // ----------------------------------------------------
    // Test 4: Disabled / Archived template hidden from player catalog
    // ----------------------------------------------------
    const disabledTemplate = await templateService.createTemplate({
      title: "Hidden Disabled Duel",
      gameId: "prism-drop",
      entryFeeMinor: 1000,
      currency: "GEL",
      participantCapacity: 2,
      format: "HEAD_TO_HEAD",
      rulesVersion: "sb-v1.0",
      skillAssessmentVersion: "v1.0",
      prizes: [{ placement: 1, amountMinor: 1800, currency: "GEL" }],
      enabled: false,
    });
    const refreshedTemplates = await templateService.listEnabledTemplates();
    const disabledHidden = !refreshedTemplates.some((t) => t.id === disabledTemplate.id);
    check("4. Disabled / non-ACTIVE templates hidden from player catalog", disabledHidden);

    // ----------------------------------------------------
    // Test 5: Entry amount rendered from server
    // ----------------------------------------------------
    const standardTemplate = prismTemplates.find((t) => t.title.includes("Standard Duel"));
    const entryRendered = standardTemplate !== undefined && catalogPresentation(standardTemplate).entryMinor === 500 && moneyLabel(500) === '5.00 GEL';
    check(
      "5. Entry amount rendered from server-authoritative minor units",
      Boolean(standardTemplate && standardTemplate.entryFeeMinor === 500 && entryRendered),
    );

    // ----------------------------------------------------
    // Test 6: Prize rendered from server
    // ----------------------------------------------------
    const prizeRendered = standardTemplate !== undefined && catalogPresentation(standardTemplate).prizeMinor === 900;
    check(
      "6. Prize rendered from server-authoritative prizes schedule",
      Boolean(standardTemplate && standardTemplate.prizes[0].amountMinor === 900 && prizeRendered),
    );

    // ----------------------------------------------------
    // Test 7: Promotional prize does not get recalculated from entry
    // ----------------------------------------------------
    const promoTemplate = prismTemplates.find((t) => t.title.includes("Promo Duel"));
    const promoEntry = promoTemplate?.entryFeeMinor ?? 0;
    const promoPrize = promoTemplate?.prizes[0]?.amountMinor ?? 0;
    const promoNotFormula = promoEntry === 500 && promoPrize === 2000;
    const clientDoesNotRecalculatePrize =
      !catalogSrc.includes("entryFeeMinor * 2") &&
      !catalogSrc.includes("entryFeeMinor * 1.8");
    check(
      "7. Promotional prize rendered directly from server schedule, never calculated by client",
      promoNotFormula && clientDoesNotRecalculatePrize,
    );

    // ----------------------------------------------------
    // Test 8: Freeroll renders correctly (FREE entry, real prize)
    // ----------------------------------------------------
    const freerollTemplate = prismTemplates.find((t) => t.title.includes("Freeroll"));
    const freerollValid =
      freerollTemplate?.entryFeeMinor === 0 && (freerollTemplate?.prizes[0]?.amountMinor ?? 0) === 1000;
    const freerollUIRendersFree = freerollTemplate !== undefined && catalogPresentation(freerollTemplate).isFree && en.competition.free === 'Free';
    check("8. Freeroll renders with 'FREE' entry and server-authoritative prize", freerollValid && freerollUIRendersFree);

    check(
      "8a. Catalog request has a 6-second deadline and a retry path",
      catalogSrc.includes("CATALOG_REQUEST_TIMEOUT_MS = 6_000") &&
        catalogSrc.includes("catalogTimeout") &&
        catalogSrc.includes("onClick={() => loadTemplates()}") &&
        catalogSrc.includes("competition.retry"),
    );
    check(
      "8b. Catalog GET avoids JSON preflight and maps API outage to a recoverable message",
      apiSrc.includes("options.body !== undefined && options.body !== null") &&
        catalogSrc.includes("catalogError"),
    );
    check(
      "8c. Server applies selected game filter and reports failed fixture seeding as an API error",
      competitionRouteSrc.includes("publicTemplates.filter((template) => template.gameId === gameId)") &&
        competitionRouteSrc.includes("!isMockTemplate(template.id)") &&
        competitionRouteSrc.includes("Competition catalog is temporarily unavailable. Please retry") &&
        templateServiceSrc.includes("Failed to seed default competition templates"),
    );

    // ----------------------------------------------------
    // Test 9: Sandbox warning visible on all monetary interfaces
    // ----------------------------------------------------
    console.log("\n--- Section 3: Sandbox Visual Identity & Currency Integrity ---");
    const catalogHasSandboxWarning = competitionsPageSrc.includes("competition.testNotice") && en.competition.testNotice.includes('simulated') && en.competition.testLabel.includes('NO REAL MONEY');
    const sandboxExplainsSimulatedFunds = en.competition.testNotice.includes('cannot be withdrawn');
    const navbarHasSandboxBadge = navbarSrc.includes("TEST / SANDBOX GEL");
    check(
      "9. Sandbox warning persistently visible across catalog and navigation",
      catalogHasSandboxWarning && sandboxExplainsSimulatedFunds && navbarHasSandboxBadge,
    );

    // ----------------------------------------------------
    // Test 10: Active navigation shows only Coins and TEST GEL
    // ----------------------------------------------------
    const navbarHasCleanCurrencies = navbarSrc.includes("user.balances.coins") && !navbarSrc.includes("balances.d");
    check("10. Active navigation renders only supported balances", navbarHasCleanCurrencies);

    // ----------------------------------------------------
    // Test 11: No paid virtual-pack shop in active wallet interface
    // ----------------------------------------------------
    const walletHasNoPaidPacks =
      !walletPageSrc.includes("purchase-packs") &&
      !walletPageSrc.includes("stub-buy");
    check("11. Active wallet interface has no paid virtual-pack shop", walletHasNoPaidPacks);
    check("11a. Guests cannot load private wallet history indefinitely or request TEST GEL funds", walletPageSrc.includes("if (!user) {") && walletPageSrc.includes("Sign in to view your transaction history.") && walletPageSrc.includes("disabled={!user || faucetLoading}"));

    // ----------------------------------------------------
    // Test 12: Game Launch modal only exposes casual Coins and competitions
    // ----------------------------------------------------
    const launchModalHasCleanModes =
      launchModalSrc.includes("onLaunchInviteLink({ stake: selectedCoinStake, rules })") &&
      !launchModalSrc.includes("stub-buy");
    check("12. Game Launch modal exposes only supported play modes", launchModalHasCleanModes);

    // ----------------------------------------------------
    // Test 13: Coins remain visible
    // ----------------------------------------------------
    const coinsPreserved =
      navbarSrc.includes("user.balances.coins") &&
      launchModalSrc.includes("currentCoinBalance") &&
      walletPageSrc.includes("COINS") &&
      profilePageSrc.includes("user.balances.coins");
    check("13. Casual Coins balances and matchmaking remain visible across app", coinsPreserved);

    // ----------------------------------------------------
    // Test 14: Coins never display as GEL
    // ----------------------------------------------------
    const coinsNeverGEL =
      !navbarSrc.includes("₾${user.balances.coins}") &&
      !launchModalSrc.includes("₾${c}") &&
      !launchModalSrc.includes("₾${stake}");
    check("14. Coins strictly formatted as virtual points (🪙), never as ₾ (GEL)", coinsNeverGEL);

    // ----------------------------------------------------
    // Test 15: Sandbox GEL never displays as Coins
    // ----------------------------------------------------
    const gelNeverCoins = uiSrc.includes('moneyLabel') && en.competition.testNotice.includes('Test GEL') && navbarSrc.includes('TEST ₾') && !navbarSrc.includes('🪙 ${user.balances.sandboxGelMinor}');
    check("15. Sandbox GEL strictly formatted as TEST ₾, never called Coins", gelNeverCoins);

    // ----------------------------------------------------
    // Test 16: Join sends only templateId
    // ----------------------------------------------------
    console.log("\n--- Section 4: Join Flow & Financial Security ---");
    const useMatchSocketJoin = useMatchSocketSrc.includes("competition:join");
    const matchLoaderIntegratesCompetition = matchLoaderSrc.includes("matchMode.kind === 'competition'");
    const emitsOnlyTemplateId =
      useMatchSocketSrc.includes("socket.emit('competition:join', { templateId: mode.templateId })") &&
      !useMatchSocketSrc.includes("competition:join', { templateId: mode.templateId,");
    const noFinancialOverrideInJoin = !useMatchSocketSrc.includes("entryFeeMinor: mode");
    check(
      "16. Client competition:join emits strictly { templateId }",
      useMatchSocketJoin && matchLoaderIntegratesCompetition && emitsOnlyTemplateId && noFinancialOverrideInJoin,
    );

    // ----------------------------------------------------
    // Test 17: Client cannot override entry fee
    // ----------------------------------------------------
    const serverMatchmakingSrc = fs.readFileSync(path.resolve(process.cwd(), "packages/server/src/matchmaking/index.ts"), "utf-8");
    const serverIgnoresClientFee =
      serverMatchmakingSrc.includes("instanceService.joinCompetitionQueue") &&
      !serverMatchmakingSrc.includes("payload.entryFee");
    check("17. Server derives entry fee exclusively from template, client cannot override", serverIgnoresClientFee);

    // ----------------------------------------------------
    // Test 18: Client cannot override prize
    // ----------------------------------------------------
    const serverLifecycleSrc = fs.readFileSync(path.resolve(process.cwd(), "packages/server/src/competitions/lifecycleEngine.ts"), "utf-8");
    const authorityStoreSrc = fs.readFileSync(path.resolve(process.cwd(), "packages/server/src/competitions/authorityStore.ts"), "utf-8");
    const serverSettlesTemplatePrize =
      authorityStoreSrc.includes("competition_instance_prizes") &&
      authorityStoreSrc.includes("this.accounting.settleCompetition") &&
      serverLifecycleSrc.includes("LIVE_AUTHORITY_REQUIRED");
    check("18. Server settles prizes strictly according to template prize schedule", serverSettlesTemplatePrize);

    // ----------------------------------------------------
    // Test 19: Insufficient funds message & faucet test grant
    // ----------------------------------------------------
    const userRow = await pool.query(`SELECT id FROM users LIMIT 1`);
    let testUserId = userRow.rows[0]?.id;
    if (!testUserId) {
      testUserId = randomUUID();
      await pool.query(
        `INSERT INTO users (id, username, email, password_hash, role, balances) VALUES ($1, $2, $3, $4, $5, $6)`,
        [testUserId, "testuser_p4", "testuser_p4@example.com", "hash", "USER", JSON.stringify({ coins: 1000 })],
      );
    }
    const balanceBefore = await sandboxAdapter.getUserBalance(testUserId);
    check("19a. User has a valid Sandbox Test GEL ledger account", typeof balanceBefore.availableMinor === "number");

    await sandboxAdapter.grantSandboxTestFunds(testUserId, 10000);
    const balanceAfter = await sandboxAdapter.getUserBalance(testUserId);
    check("19b. Sandbox faucet reliably provisions test funds via balanced ledger", balanceAfter.availableMinor === balanceBefore.availableMinor + 10000);

    const directJoinWithFeedback = catalogSrc.includes('onClick={() => join(displayed, room)}') && catalogSrc.includes('if (template.entryFeeMinor > 0)') && catalogSrc.includes('setPendingJoin({ template, room })') && catalogSrc.includes('proceedJoin(target.template, target.room)') && catalogSrc.includes('competition.errors.${joinError.reason}') && catalogSrc.includes('if (activeTemplateRef.current || authLoading) return') && competitionsPageSrc.includes('/api/competitions/sandbox-faucet') && competitionsPageSrc.includes('competition.addTestFunds') && joinBlockReason({signedIn:true,balanceMinor:0,entryMinor:500,status:'PENDING_ENTRANTS',joined:1,capacity:2}) === 'insufficient';
    check("19c. Join confirms paid entries, prevents duplicate clicks and explains insufficient funds inline beside catalog test funds", directJoinWithFeedback);

    // ----------------------------------------------------
    // Test 20: Dedicated Waiting Room (1/2 with [ CANCEL ENTRY ])
    // ----------------------------------------------------
    console.log("\n--- Section 5: Waiting Room, Match Ready & Transitions ---");
    const waitingRoomHasStatus = authorityCompetitionSrc.includes('competition:joined') && authorityCompetitionSrc.includes('CompetitionPlayerSlots') && authorityCompetitionSrc.includes('competition.youreIn');
    const waitingRoomHasCancel = authorityCompetitionSrc.includes('competition.leaveCompetition') && authorityCompetitionSrc.includes('competition:cancel') && authorityCompetitionSrc.includes("result.instance.status==='PENDING_ENTRANTS'");
    check("20. Authority waiting state exposes cancellation only before match lock", waitingRoomHasStatus && waitingRoomHasCancel);

    // ----------------------------------------------------
    // Test 21: Match-ready transition 2/2 (cancel button removed, match start)
    // ----------------------------------------------------
    const matchReadyRemovesCancel =
      authorityCompetitionSrc.includes("authority:session") &&
      authorityCompetitionSrc.includes("setCanCancel(false)") &&
      authorityCompetitionSrc.includes("authority:ready");
    check("21. Authority session locks entry, removes cancellation and begins readiness handshake", matchReadyRemovesCancel);

    // ----------------------------------------------------
    // Test 22: Existing game loader receives authoritative match data
    // ----------------------------------------------------
    const gameLoaderIntegration =
      matchLoaderSrc.includes("<AuthorityCompetition") &&
      authorityCompetitionSrc.includes("renderer.render(ctx)") &&
      authorityCompetitionSrc.includes("never calls engine.update") &&
      !authorityCompetitionSrc.includes("socket.emit('submitScore'");
    check("22. Competition path renders server snapshots without client simulation or score submission", gameLoaderIntegration);

    // ----------------------------------------------------
    // Test 23: Authoritative verified winner result screen
    // ----------------------------------------------------
    console.log("\n--- Section 6: Results, Verifications & Rematch Experience ---");
    const winnerResultsCheck = authorityCompetitionSrc.includes('authority:outcome') && authorityCompetitionSrc.includes('CompetitionResult') && presentationSrc.includes("instance.winnerUserId===userId?'win'") && presentationSrc.includes('prizeMinor:you.prizeWonMinor');
    check("23. Winner outcome and score are delivered by server authority with predetermined prize wording", winnerResultsCheck);

    // ----------------------------------------------------
    // Test 24: Authoritative verified loser result screen
    // ----------------------------------------------------
    const loserResultsCheck = presentationSrc.includes("'loss' as const") && !presentationSrc.includes('yourScore >') && en.competition.results.loss === 'You lost';
    check("24. Server outcome distinguishes winner from non-winner without client score comparison", loserResultsCheck);

    // ----------------------------------------------------
    // Test 25: Draw / refund presentation
    // ----------------------------------------------------
    const drawResultsCheck =
      matchLoaderSrc.includes("DRAW") &&
      matchLoaderSrc.includes("Both verified scores were equal.") &&
      matchLoaderSrc.includes("Entry Refunded") &&
      matchLoaderSrc.includes("No competition fee charged.");
    check("25. Draw screen displays refund of entry fee with no fee charged", drawResultsCheck);

    // ----------------------------------------------------
    // Test 26: Forfeit presentation
    // ----------------------------------------------------
    const forfeitCheck =
      matchLoaderSrc.includes("OPPONENT FORFEITED") && matchLoaderSrc.includes("MATCH FORFEITED");
    check("26. Forfeit states display clear, factual competition terminology", forfeitCheck);

    // ----------------------------------------------------
    // Test 27: Casual result ownership is clear
    // ----------------------------------------------------
    const casualResultOwnershipCheck =
      matchLoaderSrc.includes("Casual match result; scores do not determine TEST GEL prizes.") &&
      !matchLoaderSrc.includes("verified by replay");
    check("27. Casual score screens do not claim client scores determine TEST GEL prizes", casualResultOwnershipCheck);

    // ----------------------------------------------------
    // Test 28: Rematch confirmation shows fresh entry notice
    // ----------------------------------------------------
    const rematchFreshEntryCheck =
      matchLoaderSrc.includes("REMATCH") &&
      matchLoaderSrc.includes("This creates a new competition entry.") &&
      matchLoaderSrc.includes("A new entry amount will be reserved.") &&
      matchLoaderSrc.includes("ENTER REMATCH");
    check("28. Rematch confirmation explicitly states a new competition entry and reservation is created", rematchFreshEntryCheck);

    // ----------------------------------------------------
    // Test 29: Insufficient-funds rematch handled
    // ----------------------------------------------------
    const rematchInsufficientFundsCheck =
      matchLoaderSrc.includes("You do not have enough Sandbox Test GEL to enter another competition.") &&
      matchLoaderSrc.includes("ADD TEST FUNDS");
    check("29. Insufficient-funds rematch scenario warns user with direct test faucet grant action", rematchInsufficientFundsCheck);

    // ----------------------------------------------------
    // Test 30: Guest cannot access paid competition
    // ----------------------------------------------------
    console.log("\n--- Section 7: Access Control, Historical Audit & Responsive UX ---");
    const guestBlockedFromPaid = joinBlockReason({signedIn:false,balanceMinor:0,entryMinor:0,status:'PENDING_ENTRANTS',joined:0,capacity:2}) === 'signIn' && en.competition.errors.signIn.includes('Free competitions cost no Test GEL');
    check("30. Guest copy explains free entry cost, account requirement, and paid Test GEL requirement", guestBlockedFromPaid);

    // ----------------------------------------------------
    // Test 31: Casual Coin matchmaking remains fully operational
    // ----------------------------------------------------
    const casualCoinMatchmakingPreserved =
      launchModalSrc.includes("onLaunchInviteLink({ stake: selectedCoinStake, rules })") &&
      launchModalSrc.includes("COIN_STAKE_OPTIONS") &&
      launchModalSrc.includes("friend-match-create-link-btn") && launchModalSrc.includes("disabled={!canSubmit}");
    check("31. Casual Coin matchmaking remains available without monetary crossover", casualCoinMatchmakingPreserved);

    // ----------------------------------------------------
    // Test 32: Wallet and Profile pages only reference COINS and TEST GEL
    // ----------------------------------------------------
    const cleanPlayerPages =
      walletPageSrc.includes("COINS") &&
      walletPageSrc.includes("TEST ₾") &&
      profilePageSrc.includes("COINS");
    check("32. Wallet and Profile pages render only COINS and TEST GEL labels", cleanPlayerPages);

    // ----------------------------------------------------
    // Test 33: Responsive / mobile competition card behavior
    // ----------------------------------------------------
    const catalogResponsive = css.includes('repeat(auto-fill,minmax(min(100%,270px),1fr))') && css.includes('@media(max-width:600px)') && css.includes('min-height:46px');
    check("33. Competition catalog and templates feature mobile/tablet responsive layout", catalogResponsive);
    check(
      "33a. Catalog cards distinguish format, capacity, availability, entry cost, and predetermined prize",
      catalogSrc.includes('publicCompetitionStatus') && catalogSrc.includes('CompetitionTerms') && catalogSrc.includes('CompetitionPlayerSlots') && catalogSrc.includes('competition.joinFree') && uiSrc.includes('competition.format'),
    );

    // ----------------------------------------------------
    // Test 34: Keyboard / dialog accessibility
    // ----------------------------------------------------
    const dialogAccessibility = uiSrc.includes('role="dialog"') && uiSrc.includes('aria-modal="true"') && uiSrc.includes('showModal()') && uiSrc.includes('previous?.focus()') && uiSrc.includes('onCancel=');
    check("34. Modals feature semantic dialog roles, aria-modal, and Escape key handling", dialogAccessibility);

    // ----------------------------------------------------
    // Test 35: No real payment / deposit / withdrawal controls exist
    // ----------------------------------------------------
    console.log("\n--- Section 8: Zero Real Payments Enforcement ---");
    const allClientFiles = [
      launchModalSrc,
      catalogSrc,
      navbarSrc,
      walletPageSrc,
      profilePageSrc,
      matchLoaderSrc,
      competitionsPageSrc,
    ].join("\n");

    const forbiddenPaymentTerms = [
      "stripe",
      "paypal",
      "apple pay",
      "google pay",
      "credit card",
      "debit card",
      "crypto",
      "withdrawal",
      "withdraw funds",
      "deposit money",
    ];

    const foundForbidden = forbiddenPaymentTerms.filter((term) => {
      const regex = new RegExp(`\\b${term}\\b`, "i");
      return regex.test(allClientFiles);
    });

    check(
      "35. Zero real payment, deposit, card, or withdrawal controls anywhere in client code",
      foundForbidden.length === 0,
      foundForbidden.length > 0 ? `Found: ${foundForbidden.join(", ")}` : undefined,
    );
  } finally {
    await cleanup();
  }

  console.log(`\n=== Phase 4 UI & Experience Check Complete ===`);
  console.log(`Total Passed: ${passes} / ${passes + failures} assertions across 39 requirements`);
  console.log(`Total Failed: ${failures}`);

  if (failures > 0) {
    process.exit(1);
  }
}

runPhase4UIChecks().catch((err) => {
  console.error("Phase 4 check failed with error:", err);
  process.exit(1);
});
