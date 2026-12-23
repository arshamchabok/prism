// The Worker's entry point. It exists apart from worker.js because this import
// resolves only on Cloudflare, and worker.js is also loaded by the Node tests.
import { DurableObject } from 'cloudflare:workers'
import { reserve, settle } from './shared/budget.js'

export { default } from './worker.js'

// One instance worldwide holds the day's total: a date and an amount.
export class SpendLedger extends DurableObject {
  reserve(amount) { return reserve(this.ctx.storage.kv, amount, this.env.DAILY_BUDGET_USD) }
  settle(day, difference) { settle(this.ctx.storage.kv, day, difference) }
}
