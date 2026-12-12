/** Badge colour for an RFQ status: sent = waiting (amber), accepted = green. */
export function rfqTone(status: string) {
  return status === "SENT" ? "amber" : status === "ACCEPTED" ? "green" : "slate";
}
