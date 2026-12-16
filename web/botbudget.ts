/** The Spend editor starts at the Bot's real monthly budget, including $0 (every payment is a card first). */
export const budgetCap = (budget: number) => (Number.isFinite(budget) && budget >= 0 ? budget : 0);

/** The budget slider reaches at least $200, or twice the rounded-up budget in $50 steps. */
export const budgetMax = (budget: number) => {
  const cap = budgetCap(budget);
  return Math.max(200, Math.ceil(cap / 50) * 50 * 2);
};
