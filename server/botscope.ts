// GET /api/bots ?all=1 (routes/bots.ts): an admin's own click lists every person's Bots, the same rule as the auth
// events (#6864). An agent or a proxied request asking for it is refused, so it never sees another person's Bots,
// their goals, budgets or spend (#7270).
import { byAgent, type Ctx } from './ctx.ts';

export function everyoneQuery(ctx: Ctx, all: string | null, admin: boolean): 'all' | 'own' | 'refuse' {
  if (all !== '1') return 'own';
  if (byAgent(ctx)) return 'refuse';
  return admin ? 'all' : 'own';
}
