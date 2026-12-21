const PARTNER_STATUS_LABELS: Record<string, string> = {
  ACCRUING: 'Accruing',
  PENDING_AUDIT: 'In Audit Hold',
  READY_FOR_PAYOUT: 'Ready for Payout',
  PAID: 'Paid',
  VOIDED: 'Voided',
}

export function formatPartnerStatusLabel(status: string): string {
  return PARTNER_STATUS_LABELS[status] ?? status
}
