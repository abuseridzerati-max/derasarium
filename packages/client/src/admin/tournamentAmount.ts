export function tournamentAmount(amount: number | null, currency: string): string {
  if (amount == null) return '—'
  if (currency === 'COINS') return amount.toLocaleString('en') + ' Coins'
  if (currency === 'GEL') return 'TEST ₾' + (amount / 100).toFixed(2)
  return 'Unknown currency'
}
