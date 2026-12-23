// The Worker's entry point. It exists apart from worker.js because this import
// resolves only on Cloudflare, and worker.js is also loaded by the Node tests.
import { DurableObject } from 'cloudflare:workers'
import { reserve, settle, visitorId } from './shared/budget.js'

export { default } from './worker.js'

// One instance worldwide holds the totals. Hashing waits, so it comes first: the
// check and the write that follow it have to happen in one step.
export class SpendLedger extends DurableObject {
  async reserve(amount, address) {
    const { DAILY_BUDGET_USD: day, MONTHLY_BUDGET_USD: month, VISITOR_DAILY_USD: visitor } = this.env
    const { kv } = this.ctx.storage
    return reserve(kv, amount, { day, month, visitor }, await visitorId(kv, address))
  }
  settle(charge, difference) { settle(this.ctx.storage.kv, charge, difference) }
}
