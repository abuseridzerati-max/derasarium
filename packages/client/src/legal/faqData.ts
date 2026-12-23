export type FAQCategory = { id: string; title: string }
export type FAQItem = {
  id: string
  categoryId: string
  question: string
  answer: string
  tags: string[]
  action?: { href: string; label: string }
  relatedPolicySlug?: string
  relatedPolicyLabel?: string
}

export const FAQ_CATEGORIES: FAQCategory[] = [
  { id: 'account-and-privacy', title: 'Account and privacy' },
  { id: 'getting-started', title: 'Getting started' },
  { id: 'competitions-and-prizes', title: 'Competitions and prizes' },
  { id: 'games-and-authority', title: 'Games and results' },
  { id: 'coins-and-sandbox', title: 'Coins and TEST GEL' },
  { id: 'fair-play', title: 'Fair play and connection issues' },
  { id: 'support-and-help', title: 'Troubleshooting and support' },
]

export const FAQ_ITEMS: FAQItem[] = [
  {
    id: 'reset-password', categoryId: 'account-and-privacy', question: 'How do I reset my password?',
    answer: 'Request a reset link using the email or username for your account. Open the latest link sent to your registered email, choose a new password, then log in again. Keep the reset link private.',
    tags: ['forgot password', 'forgot username', 'account recovery', 'login', 'log in', 'sign in'],
    action: { href: '/reset-password', label: 'Request a reset link' },
  },
  {
    id: 'missing-reset-email', categoryId: 'account-and-privacy', question: 'I cannot find my reset email. What can I try?',
    answer: 'Check the inbox and spam folder for the email address you used to register. If you entered a username, try the registered email address instead. If a link expired or you already used it, request a new one and open the latest email.',
    tags: ['missing reset link', 'forgot password', 'account recovery', 'no email'],
    action: { href: '/reset-password', label: 'Request a new reset link' },
  },
  {
    id: 'privacy-data', categoryId: 'account-and-privacy', question: 'What information does Derasarium collect?',
    answer: 'Derasarium handles account details, match and competition activity, and information used to keep the service secure. The Privacy Policy describes the information handled when you use the service.',
    tags: ['privacy', 'data', 'cookies'], relatedPolicySlug: 'privacy', relatedPolicyLabel: 'Privacy Policy',
  },
  {
    id: 'close-account', categoryId: 'account-and-privacy', question: 'Where can I ask about closing my account or getting a copy of my data?',
    answer: 'See the Privacy Policy for information about personal data. If you can log in, use Support chat to ask about account closure or your data. Include what you want to request and keep sensitive information out of the message.',
    tags: ['delete account', 'data export', 'personal information'], relatedPolicySlug: 'privacy', relatedPolicyLabel: 'Privacy Policy',
  },
  {
    id: 'what-is-derasarium', categoryId: 'getting-started', question: 'How do I start playing?',
    answer: 'Pick a game from the library and open its game page. Choose Practice to play solo or pick one of the other modes listed for that game.',
    tags: ['game library', 'solo', 'guest', 'practice'], relatedPolicySlug: 'how-it-works', relatedPolicyLabel: 'How it works',
  },
  {
    id: 'challenge-friend', categoryId: 'getting-started', question: 'How do I play with a friend?',
    answer: 'Open the game page and choose Challenge a friend. Follow the invite steps to start a private match with your friend.',
    tags: ['invite', 'friend', 'guest link', 'multiplayer', 'private challenge'], relatedPolicySlug: 'how-it-works', relatedPolicyLabel: 'How it works',
  },
  {
    id: 'eligible-games', categoryId: 'games-and-authority', question: 'How can I tell which game modes are available?',
    answer: 'Open a game’s page to see its play options. If it shows Free public 1v1, select Find opponent to look for a free match. Check the Tournaments section for available brackets.',
    tags: ['modes', 'practice', '1v1', 'free match', 'tournament', 'matchmaking'], relatedPolicySlug: 'games-and-skill', relatedPolicyLabel: 'Games and skill',
  },
  {
    id: 'winner', categoryId: 'games-and-authority', question: 'How are tournament results decided?',
    answer: 'The game server applies the rules to the players’ moves and records the result. In a knockout tournament, the winner advances and the loser is eliminated. Open the bracket to see the result and the next round.',
    tags: ['winner', 'final score', 'server'], relatedPolicySlug: 'fair-play', relatedPolicyLabel: 'Fair play',
  },
  {
    id: 'rematch', categoryId: 'games-and-authority', question: 'What happens when I accept a rematch?',
    answer: 'If you see a rematch offer after a casual match, you can accept it to play a new match against the same opponent.',
    tags: ['replay', 'play again', 'new match'], relatedPolicySlug: 'rules', relatedPolicyLabel: 'Competition rules',
  },
  {
    id: 'who-sets-entry', categoryId: 'competitions-and-prizes', question: 'How do I enter a tournament?',
    answer: 'Log in, open your game’s Tournaments section, and choose an open bracket. Check the number of players, any entry fee, the balance it uses and the listed prize before you join. Stay on the tournament page to respond to the ready prompt.',
    tags: ['entry fee', 'entry cost', 'predetermined prize', 'tournament', 'stake'], relatedPolicySlug: 'entry-fees-prizes', relatedPolicyLabel: 'Entry fees and prizes',
  },
  {
    id: 'guest-testgel', categoryId: 'competitions-and-prizes', question: 'Can I enter a tournament as a guest?',
    answer: 'Log in to your own account to enter a Coins tournament or a TEST GEL competition. Open the game page to see the modes available to you.',
    tags: ['guest', 'sign in', 'login', 'eligibility'], relatedPolicySlug: 'rules', relatedPolicyLabel: 'Competition rules',
  },
  {
    id: 'entry-hold', categoryId: 'competitions-and-prizes', question: 'Why is part of my balance on hold after I enter?',
    answer: 'An entry fee in Coins or TEST GEL can be held while the competition waits to start. If the competition is cancelled before the fee is collected, the held amount becomes available again in the same balance.',
    tags: ['pending', 'waiting', 'hold', 'reservation', 'balance'], relatedPolicySlug: 'rules', relatedPolicyLabel: 'Competition rules',
  },
  {
    id: 'coins', categoryId: 'coins-and-sandbox', question: 'What are Coins?',
    answer: 'Coins are an in-game balance used in modes that display Coins. They have no cash value, and you cannot withdraw them or exchange them for TEST GEL or real money.',
    tags: ['coins wallet', 'coins balance', 'convert', 'withdraw'], relatedPolicySlug: 'coins', relatedPolicyLabel: 'Coins',
  },
  {
    id: 'test-gel', categoryId: 'coins-and-sandbox', question: 'What is TEST GEL?',
    answer: 'TEST GEL is a separate, simulated balance for testing competition entries, prizes and refunds. It has no real-world value and cannot be bought, withdrawn, redeemed or converted into Coins.',
    tags: ['sandbox', 'test balance', 'test lari', 'simulated currency', 'convert'], relatedPolicySlug: 'test-gel', relatedPolicyLabel: 'TEST GEL',
  },
  {
    id: 'real-money', categoryId: 'coins-and-sandbox', question: 'Can I deposit or withdraw real money?',
    answer: 'Real-money deposits and withdrawals are unavailable. The balances shown as Coins and TEST GEL are for play or testing.',
    tags: ['cash', 'deposit', 'cash out', 'withdrawal', 'money', 'lari'], relatedPolicySlug: 'sandbox-notice', relatedPolicyLabel: 'Test balance notice',
  },
  {
    id: 'disconnect', categoryId: 'fair-play', question: 'What should I do if I lose my connection mid-match?',
    answer: 'Return to the match as soon as your connection comes back. If the match allows time to reconnect, you may still be able to continue. If you run out of time, you can lose by forfeit. If a connection problem prevents the game from recording a fair result, it may be called off.',
    tags: ['disconnect', 'reconnect', 'internet', 'connection lost', 'forfeit', 'network'], relatedPolicySlug: 'rules', relatedPolicyLabel: 'Competition rules',
  },
  {
    id: 'cancel', categoryId: 'fair-play', question: 'What happens when a competition is cancelled or voided?',
    answer: 'If a competition is cancelled before it starts, held entry fees are released. If a competition is voided after its fees are collected, the fees are refunded to the balance used to enter. Coins return to your Coins balance and TEST GEL returns to your TEST GEL balance.',
    tags: ['cancellation', 'cancelled', 'canceled', 'void', 'refund', 'outcome', 'technical failure'], relatedPolicySlug: 'rules', relatedPolicyLabel: 'Competition rules',
  },
  {
    id: 'tie', categoryId: 'fair-play', question: 'What happens if a head-to-head TEST GEL competition ends in a tie?',
    answer: 'In a standalone head-to-head TEST GEL competition, an exact tie ends without a winner and any TEST GEL entry fee that was collected is refunded.',
    tags: ['draw', 'tie', 'refund'], relatedPolicySlug: 'rules', relatedPolicyLabel: 'Competition rules',
  },
  {
    id: 'knockout-draw', categoryId: 'fair-play', question: 'What happens if a knockout match ends in a draw?',
    answer: 'The same two players replay the match. Stay on the tournament page and watch for the next ready prompt.',
    tags: ['draw', 'tie', 'replay', 'knockout', 'bracket', 'coins tournament'], relatedPolicySlug: 'rules', relatedPolicyLabel: 'Competition rules',
  },
  {
    id: 'report-cheating', categoryId: 'fair-play', question: 'How can I report suspected cheating?',
    answer: 'Log in and open Support chat. Include the game, the match or competition ID if shown, the approximate time, and what you observed.',
    tags: ['report player', 'cheating', 'fair play'], relatedPolicySlug: 'contact', relatedPolicyLabel: 'Contact options',
  },
  {
    id: 'game-will-not-load', categoryId: 'support-and-help', question: 'A game will not load. What can I try?',
    answer: 'Check your connection. Outside a live match, reload the game page and try again in an up-to-date browser. If it still fails, send support the game and mode, your device and browser, and the error you saw.',
    tags: ['loading', 'blank screen', 'stuck', 'crash', 'browser', 'mobile', 'troubleshoot'], relatedPolicySlug: 'contact', relatedPolicyLabel: 'Contact options',
  },
  {
    id: 'report-technical', categoryId: 'support-and-help', question: 'What should I include in a bug report?',
    answer: 'Tell support what you were doing, what happened, and the approximate time. Include the game, your device and browser, and any match ID or error shown. Keep passwords, reset links and private account details out of the message.',
    tags: ['technical problem', 'report issue', 'error', 'bug'], relatedPolicySlug: 'contact', relatedPolicyLabel: 'Contact options',
  },
  {
    id: 'contact-support', categoryId: 'support-and-help', question: 'How can I contact support?',
    answer: 'Log in and open Support chat to send a message. Reopen the chat to read replies. If you cannot log in, start by requesting a password reset link.',
    tags: ['contact', 'support ticket', 'chat', 'locked out', 'help'], relatedPolicySlug: 'contact', relatedPolicyLabel: 'Contact options',
  },
]
