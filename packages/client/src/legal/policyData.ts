import { CURRENT_POLICY_VERSIONS, type PolicyType } from '@derasarium/shared'

export type PolicySection = {
  id: string
  heading: string
  content: string[]
  note?: string
}

export type PolicyDocument = {
  type?: PolicyType
  slug: string
  title: string
  subtitle: string
  version?: string
  status: 'INFORMATIONAL' | 'DRAFT_LEGAL_REVIEW' | 'DRAFT_IMPLEMENTATION_REVIEW' | 'PRODUCT_ALIGNED_DRAFT'
  statusText: string
  summary: string
  sections: PolicySection[]
  relatedSlugs: string[]
}

const section = (id: string, heading: string, ...content: string[]): PolicySection => ({ id, heading, content })

export const POLICIES: Record<string, PolicyDocument> = {
  about: {
    slug: 'about', title: 'About Derasarium', subtitle: 'An online arcade for solo practice, friendly challenges and knockout tournaments.',
    status: 'INFORMATIONAL', statusText: 'Start here',
    summary: 'Play a quick puzzle on your own, invite someone you know or test your timing against another player. Choose a game to see the ways you can play it.',
    sections: [
      section('games', 'Find your kind of challenge', 'Drop pieces into place in Prism Drop, line up four discs in Connect 4 or work out a word in LexiDuel. Each game has its own controls, pace and way to win.'),
      section('progress', 'Pick up where you left off', 'You can practise as a guest. Favorites, daily challenges, weekly goals and play streaks stay in this browser, even when you sign in. Clearing site data can erase them. Sign in to use account features such as Friends and match history.'),
      section('cost', 'What does it cost?', 'You can play for free. Some tournaments use Coins, free game points that have no cash value. There are no real-money deposits, withdrawals or cash prizes.'),
    ], relatedSlugs: ['how-it-works', 'games-and-skill', 'coins', 'contact'],
  },
  'how-it-works': {
    slug: 'how-it-works', title: 'How it works', subtitle: 'From your first practice round to your first tournament.',
    status: 'INFORMATIONAL', statusText: 'Getting started',
    summary: 'Start in the game library. Select a game to see its controls and available modes. You can try solo practice before deciding whether to play someone else.',
    sections: [
      section('practice', 'Learn the controls', '1. Select a game and choose practice.', '2. Read the objective and try a round at your own pace.', '3. Check the result and try again. Practice does not change your competitive rating.'),
      section('play', 'Play another person', 'Open the game first. Where available, choose a free match to find an opponent or send a private challenge to a friend. Share invite links only with the intended player. Keep the game open while you wait.'),
      section('tournaments', 'Join a knockout', 'Sign in and open the tournaments for your game. Check how many players are needed, the entry amount and the prize before joining. Stay on the tournament screen and confirm when asked to get ready.'),
      section('help', 'If something goes wrong', 'Reconnect to the same game or tournament before starting another match. Check Help for connection and account recovery steps.'),
    ], relatedSlugs: ['games-and-skill', 'competition-model', 'help'],
  },
  'games-and-skill': {
    slug: 'games-and-skill', title: 'Games and skill', subtitle: 'Choose a game by the decisions you enjoy making.',
    status: 'INFORMATIONAL', statusText: 'Game guide',
    summary: 'There is no single way to win across the arcade. Check the objective in each game before you start.',
    sections: [
      section('planning', 'Think ahead', 'In Connect 4, watch for a line your opponent could complete next turn. In 2048 Blitz, leave room for the next tile as you combine matching values.'),
      section('timing', 'Work on your timing', 'In Stack Tower, time your drop to keep as much of the platform as possible. In Neon Snake, plan your turns before the available space narrows.'),
      section('variation', 'Expect different rounds', 'A game may vary its starting position, tiles or questions. Practice helps you recognise patterns and adapt to the next round.'),
      section('results', 'How results are decided', 'For tournament play, Derasarium checks moves against the game rules and records the result. A practice score cannot be submitted as a tournament result. Look inside the game for available competitions.'),
    ], relatedSlugs: ['how-it-works', 'competition-model', 'fair-play'],
  },
  'competition-model': {
    slug: 'competition-model', title: 'How tournaments work', subtitle: 'Win your match to advance. Win the final to take the prize.',
    status: 'INFORMATIONAL', statusText: 'Competition guide',
    summary: 'A knockout tournament pairs players in rounds. A four-player bracket has two semi-finals and one final. If you lose, your run ends.',
    sections: [
      section('entry', 'Before you enter', 'Choose a game and check the tournament listing. Look for the player count, entry cost, prize and any time limits. Private tournaments require an invitation.'),
      section('bracket', 'When the bracket fills', 'Stay available. Check your pairing and respond to the ready prompt before its timer runs out. Missing a deadline can cost you the match.'),
      section('advance', 'After each match', 'A winner moves to the next round. A draw sends the same pair back for a replay. If you advance, watch for your next opponent. The tournament ends when a champion wins the final.'),
      section('results', 'Check the outcome', 'Use the tournament screen to see the result. If your balance looks wrong, refresh it before contacting support. Include the game, approximate time and tournament reference if shown.'),
    ], relatedSlugs: ['entry-fees-prizes', 'rules', 'fair-play', 'help'],
  },
  'entry-fees-prizes': {
    slug: 'entry-fees-prizes', title: 'Entry fees and prizes', subtitle: 'Check what you need to enter and what the winner receives.',
    status: 'INFORMATIONAL', statusText: 'Competition guide',
    summary: 'The entry fee is the amount each player needs to join. The predetermined prize is the amount shown for winning the tournament. Always check the unit beside each number.',
    sections: [
      section('coins', 'A Coins example', 'If four players enter for 10 Coins each, the winner receives 40 Coins in total. That total includes the winner’s own entry. Coins cannot be exchanged for money.'),
      section('free', 'Free entry', 'An event marked “Entry Fee: FREE” costs nothing to join. Check the prize separately. Free entry does not promise a prize.'),
      section('examples', 'Reading test amounts', 'In a sandbox you might see “Entry Fee: TEST ₾5 each” and “Predetermined Prize: TEST ₾20”. These are illustrative amounts, not a live offer. TEST GEL has no real-world value.'),
    ], relatedSlugs: ['coins', 'competition-model', 'test-gel', 'rules'],
  },
  coins: {
    slug: 'coins', title: 'Coins', subtitle: 'Free points for play on Derasarium.',
    status: 'INFORMATIONAL', statusText: 'Balances',
    summary: 'Coins have no cash value. You cannot redeem them, withdraw them or convert them to GEL.',
    sections: [
      section('use', 'Entering a tournament', 'Check the Coin amount on the listing. When you join, that amount may be held for your entry and unavailable for another tournament. The winner receives the full Coin prize.'),
      section('balance', 'Checking your balance', 'Open your wallet to check your balance after a result. If an event is cancelled, the held entry is released. If an event is voided after entry is collected, check for a refund in the same unit.'),
      section('separate', 'Why two balances may appear', 'Some accounts can see a separate test balance. Changes to TEST GEL never add to or subtract from your Coins.'),
    ], relatedSlugs: ['wallet', 'entry-fees-prizes', 'rules', 'help'],
  },
  'test-gel': {
    slug: 'test-gel', title: 'What is TEST GEL?', subtitle: 'A separate simulated balance that some accounts can see.',
    status: 'INFORMATIONAL', statusText: 'Balances',
    summary: 'TEST / SANDBOX GEL has zero real-world value. The ₾ symbol on a test amount does not represent money you own or can collect.',
    sections: [
      section('purpose', 'What the test balance shows', 'A test competition can demonstrate how an entry is held, how a winner receives a prize or how a cancellation returns an entry. All amounts remain simulated.'),
      section('limits', 'What you cannot do', 'You cannot deposit, withdraw, redeem or transfer test amounts into real money or Coins. Never send payment to unlock a test prize.'),
    ], relatedSlugs: ['sandbox-notice', 'coins', 'entry-fees-prizes'],
  },
  'sandbox-notice': {
    type: 'SANDBOX_NOTICE', slug: 'sandbox-notice', title: 'Sandbox notice', subtitle: 'What a test amount means on Derasarium.',
    version: CURRENT_POLICY_VERSIONS.SANDBOX_NOTICE, status: 'PRODUCT_ALIGNED_DRAFT', statusText: 'Test balances',
    summary: 'No real-money deposits, withdrawals or cash prizes are available. TEST GEL is simulated and has zero real-world value.',
    sections: [
      section('scope', 'Where this applies', 'This applies to every TEST GEL amount, including entry fees, held balances, prizes, refunds and transaction history. A test record creates no claim to payment.'),
      section('limits', 'Keep balances separate', 'Coins are free virtual points. Neither balance can be cashed out or exchanged for the other. If someone requests money to release a prize, stop and contact support.'),
    ], relatedSlugs: ['test-gel', 'coins', 'terms', 'contact'],
  },
  terms: {
    type: 'TERMS', slug: 'terms', title: 'Terms of Service', subtitle: 'Account responsibilities, game rules and limits on use.',
    version: CURRENT_POLICY_VERSIONS.TERMS, status: 'DRAFT_LEGAL_REVIEW', statusText: 'Account policies',
    summary: 'These draft terms describe how you may use the Derasarium website, account features, games and competitions. Registration asks you to accept the displayed Terms and Privacy Policy.',
    sections: [
      section('accounts', 'Your account', 'Provide accurate account details, use only accounts you are authorised to use and keep your sign-in details private. Tell support if you suspect unauthorised access. Never share your password or verification codes.'),
      section('eligibility', 'Access and eligibility', 'Follow the rules that apply where you live and any restrictions shown for the event. Availability of a game does not establish eligibility to enter a competition. Final age and location requirements have not been published.'),
      section('entry', 'Entering a competition', 'Check the game, player count, entry amount, prize and deadlines before joining. The terms shown for that event apply to your entry. An entry may be held when you join and collected when play begins. See Competition Rules for replays, forfeits, cancellations and refunds.'),
      section('balances', 'Virtual balances only', 'Coins are free game points. TEST GEL is a separate simulated balance. Neither can be redeemed for money. No real-money deposits, withdrawals or cash prizes are available.'),
      section('conduct', 'Fair play and communication', 'Play your own matches. Do not use bots, alter results, interfere with the service, share accounts or coordinate outcomes. Do not use multiple accounts to evade restrictions. Do not send abusive, unlawful or infringing messages or content.'),
      section('availability', 'Interruptions and access restrictions', 'Network delays, outages and device problems can interrupt play. Derasarium may pause or void a competition if a reliable result is unavailable. Access may be restricted or ended for abuse, security risks, rule violations or legal requirements.'),
      section('intellectual-property', 'Content and ownership', 'You may use the games and site to play under these terms. Rights in the software, artwork, branding and other content remain with their respective owners.'),
      section('privacy', 'Privacy and changes', 'The Privacy Policy explains how information is used. The version shown above identifies this draft. We record which version you accept. Terms and features may change.'),
      section('disputes', 'Questions and disputes', 'Report a disputed result through support chat with the game and event details. Verified operator details, formal dispute procedures, governing law and jurisdiction are not yet published.'),
    ], relatedSlugs: ['privacy', 'rules', 'fair-play', 'sandbox-notice', 'contact'],
  },
  privacy: {
    type: 'PRIVACY', slug: 'privacy', title: 'Privacy Policy', subtitle: 'What we use to run accounts, games, tournaments and support.',
    version: CURRENT_POLICY_VERSIONS.PRIVACY, status: 'DRAFT_IMPLEMENTATION_REVIEW', statusText: 'Account policies',
    summary: 'Some information stays in your browser. Other records are stored by Derasarium to sign you in, run matches, protect accounts and respond to questions.',
    sections: [
      section('provided-information', 'Account and support information', 'We use your email, username, protected password record and verification details to create and secure your account. We record policy acceptances. Profile details, friend activity, messages and support conversations help provide those features. Never include a password or sign-in code in a message.'),
      section('competition-information', 'Play and results', 'We process game actions, scores, opponents and timing to run matches, verify results and investigate disputes. Records can include ratings, match history, tournament entries, prizes, balances and refunds. Other players can see information such as your display name and results in matches, brackets and winner lists.'),
      section('cookies-sessions', 'Cookies and browser storage', 'Cookies help keep you signed in. This browser also saves preferences, Favorites and progress such as streaks and challenges. Other people using the same browser may see that progress. Clearing site data can sign you out and remove local progress. It does not erase account records.'),
      section('activity', 'Activity counts', 'We count game selections, visits, practice starts, finishes and exits, invitation and matchmaking activity, and loading failures. The optional counters use only a game and action. They reset when the server restarts and respect Global Privacy Control and Do Not Track. Separate account activity records help measure repeat play. Where enabled, Cloudflare Web Analytics measures page visits and performance without analytics cookies.'),
      section('technical-information', 'Security and reliability', 'We use technical information such as IP addresses, browser details, request times, connection measurements and errors for security, abuse prevention and troubleshooting. Staff actions may be recorded for accountability.'),
      section('providers', 'Who processes information', 'Authorised staff handle support and security issues. Service providers help with hosting, data storage, email delivery and automated abuse checks. A full provider list and details of international transfers are not yet published.'),
      section('retention', 'Retention and requests', 'Retention periods, the formal privacy request process and verified privacy contact details are not yet published. Signed-in players can ask a question through support chat. Avoid sending identity documents or sensitive information in chat.'),
      section('policy-changes', 'Updates', 'The version above identifies this draft. Check it when reviewing changes to the policy.'),
    ], relatedSlugs: ['terms', 'contact', 'legal'],
  },
  rules: {
    type: 'RULES', slug: 'rules', title: 'Competition rules', subtitle: 'What happens from entry to final result.',
    version: CURRENT_POLICY_VERSIONS.RULES, status: 'PRODUCT_ALIGNED_DRAFT', statusText: 'Competition policies',
    summary: 'Check the listing for the game, format, player count, entry amount, prize and deadlines. These rules explain common outcomes. Practice and free matches do not enter you into a tournament.',
    sections: [
      section('entry', 'Joining and leaving', 'Join with your own account. An entry may be held while players join. Use the leave or cancellation option while available. Closing the tab does not cancel your entry. Once play starts, leaving can mean a loss.'),
      section('bracket', 'Ready checks and results', 'Respond to the ready prompt in time. Play according to the game instructions. Derasarium checks moves and records the result. In a knockout, the winner advances and the loser is eliminated. The final winner receives the listed prize.'),
      section('ties', 'Draws', 'A drawn knockout match goes to a replay between the same players. Watch for the next ready prompt. A separate head-to-head test event that ends in an exact tie is voided and the entry refunded.'),
      section('disconnects', 'If your connection drops', 'Return to the same match immediately using the same account. A countdown may continue while you reconnect. Missing a ready or reconnect deadline can result in a forfeit. Your opponent may advance and you may lose your entry.'),
      section('cancellation', 'Cancellations and refunds', 'If a tournament is cancelled before play, held entries are released. A technical problem may lead to a retry. If the competition is voided after entries were collected, those entries are refunded in the original unit. Losing a match or forfeiting does not by itself qualify for a refund.'),
      section('prizes', 'Prizes and disputes', 'Coins and TEST GEL have no cash value. Check the tournament result and wallet before reporting an issue. If the result seems wrong, send support the game, time and event reference. Do not post private invite links.'),
    ], relatedSlugs: ['competition-model', 'entry-fees-prizes', 'fair-play', 'sandbox-notice', 'contact'],
  },
  'fair-play': {
    type: 'FAIR_PLAY', slug: 'fair-play', title: 'Fair play', subtitle: 'Play your own match and give others a fair chance.',
    version: CURRENT_POLICY_VERSIONS.FAIR_PLAY, status: 'PRODUCT_ALIGNED_DRAFT', statusText: 'Competition policies',
    summary: 'Derasarium checks competitive actions and results against the game rules. These checks help protect matches, but they cannot prevent every mistake or interruption.',
    sections: [
      section('conduct', 'What to avoid', '• Do not use bots, scripts or tools that play for you.', '• Do not arrange results or use extra accounts to influence a match.', '• Do not exploit a bug, disrupt another player’s connection or falsify a score.'),
      section('session', 'Keep one game open', 'Playing from several tabs or devices can interrupt control of a live match. Return to the same match promptly if you disconnect.'),
      section('report', 'Report a concern', 'Send support the game, approximate time and what you saw. Include a match reference if available. Keep personal information and private links out of the report.'),
    ], relatedSlugs: ['rules', 'terms', 'contact'],
  },
  contact: {
    type: 'CONTACT', slug: 'contact', title: 'Contact support', subtitle: 'Get help with an account, a match or a tournament entry.',
    version: CURRENT_POLICY_VERSIONS.CONTACT, status: 'DRAFT_IMPLEMENTATION_REVIEW', statusText: 'Player support',
    summary: 'Sign in to use support chat. If you cannot sign in, use password recovery or the Help Center first.',
    sections: [
      section('message', 'What to send', 'Tell us what you expected and what happened instead. For a game issue, include the game name, approximate time, time zone and match or tournament reference if shown.'),
      section('safe', 'Keep private details safe', 'Never send passwords, email codes, reset links, private invitations or payment details. Check screenshots for personal information before sharing.'),
      section('operator', 'Operator and formal contacts', 'Verified operator details and separate public email, legal and privacy contacts are not yet published. Support chat requires access to your account.'),
    ], relatedSlugs: ['help', 'faq', 'privacy', 'rules'],
  },
  legal: {
    slug: 'legal', title: 'Policies and guides', subtitle: 'Find the document that answers your question.',
    status: 'INFORMATIONAL', statusText: 'Information directory',
    summary: 'Account and competition policies are drafts. No effective date has been assigned. The guides explain how the current site works.',
    sections: [
      section('accounts', 'Accounts and privacy', 'Read what registration asks you to accept, how information is used and how to contact support.'),
      section('play', 'Playing and competing', 'Check entry conditions, results, refunds and the rules for fair play.'),
      section('balances', 'Coins and test balances', 'Learn what each balance can be used for and why neither has a cash value.'),
    ], relatedSlugs: ['about', 'how-it-works', 'games-and-skill', 'help', 'faq'],
  },
}
