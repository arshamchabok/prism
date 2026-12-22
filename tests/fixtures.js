export function personas(kind) {
  return [0, 1, 2].map(index => ({
    name: ['Alex Rivera', 'Samira Haddad', 'Renée Müller'][index], age: 28 + index * 12,
    jobTitle: 'Operations director at a regional business', location: 'Austin, Texas',
    summary: 'A practical buyer looking for dependable services.',
    quote: 'I want a reliable service that fits my schedule and helps me spend more time on the work I enjoy.',
    goals: ['Save time during busy weeks', 'Make informed decisions', 'Find a dependable solution'],
    painPoints: ['Unclear pricing', 'Too many manual steps', 'Limited time to compare options'],
    discoveryChannels: ['Recommendations from colleagues', 'Industry newsletters', 'Local search results'],
    messagingHook: 'A dependable service that makes your busiest days easier, with clear pricing and a simple start.',
    interviewQuestions: ['Walk me through the last time you looked for a service like this. What set it off?', 'What did you last pay for something similar, and who had to agree to it?', 'How did you find the one you use now, and what did you rule out?'],
    styleArchetype: 'Minimalist', monthlyBudget: '$200–$400/month', shoppingBehavior: ['Shops online', 'Plans purchases', 'Chooses durable premium basics'],
    buyingRole: ['Economic Buyer', 'Champion', 'End User'][index], companySize: '160–600 employees, Series C software business', technicalLevel: 'Business-savvy', roleInBuyingDecision: 'Approves vendor spend after finance and security reviews.',
    adoptionBlockers: ['Security review', 'Integration gap', 'Budget cycle'], churnRisks: ['Low adoption', 'Rising prices', 'Changing needs'],
    diningPersona: ['The Regular', 'The Occasion Diner', 'The Discoverer'][index], averageSpend: '$24–$31/visit', diningFrequency: 'Visits every Tuesday for lunch with colleagues.', occasionType: 'A quiet weekday lunch between meetings.', discoveryChannel: 'A colleague recommended the restaurant.', loyaltyDriver: 'Staff remember their usual order.',
    fitnessPersona: ['The Beginner', 'The Committed Regular', 'The Comeback'][index], fitnessGoal: 'Build strength and a consistent weekly routine.', experienceLevel: 'Beginner', motivationStyle: 'Values encouragement and accountability.', biggestObstacle: 'Finding time between work and family.', commitmentDriver: 'A coach who notices their progress.',
  }))
}

export const apiResponse = kind => ({ content: [{ type: 'text', text: JSON.stringify(personas(kind)) }], stop_reason: 'end_turn' })

// Anthropic's stream for a given reply text, cut into pieces of `size`
// characters so that keys, escapes and numbers get split.
export function upstreamEvents(text, { size = 7, stopReason = 'end_turn', end = true } = {}) {
  const events = [{ type: 'message_start', message: { role: 'assistant', content: [] } }, { type: 'ping' }]
  for (let i = 0; i < text.length; i += size) events.push({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: text.slice(i, i + size) } })
  if (end) events.push({ type: 'message_delta', delta: { stop_reason: stopReason } }, { type: 'message_stop' })
  return events
}

// Bytes are cut at an odd length on purpose: it lands inside characters.
export function eventResponse(events, { chunk = 11, onCancel, hang = false } = {}) {
  const bytes = new TextEncoder().encode(events.map(event => `event: ${event.type}\r\ndata: ${JSON.stringify(event)}\r\n\r\n`).join(''))
  let offset = 0
  return new Response(new ReadableStream({
    pull(controller) {
      if (offset < bytes.length) { controller.enqueue(bytes.slice(offset, offset + chunk)); offset += chunk }
      else if (!hang) controller.close()
      else return new Promise(() => {})
    },
    cancel() { onCancel?.() },
  }), { headers: { 'Content-Type': 'text/event-stream; charset=utf-8' } })
}
