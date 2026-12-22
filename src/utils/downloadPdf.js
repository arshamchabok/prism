import { jsPDF } from 'jspdf'

let fontPromise
async function loadFont() {
  if (!fontPromise) fontPromise = fetch(`${import.meta.env.BASE_URL}fonts/NotoSans-Regular.ttf`)
    .then(async response => {
      if (!response.ok) throw new Error('Could not load the report font.')
      const bytes = new Uint8Array(await response.arrayBuffer())
      let binary = ''
      for (let i = 0; i < bytes.length; i += 8192) binary += String.fromCharCode(...bytes.subarray(i, i + 8192))
      return btoa(binary)
    }).catch(error => { fontPromise = null; throw error })
  return fontPromise
}

// The site accents are tuned for a near-black page. These are the same hues
// taken dark enough to read as small text on white paper.
const TOOLS = {
  main: { title: 'Prism', accent: [190, 24, 70], tint: [253, 241, 244] },
  fashion: { title: 'Prism Fashion', accent: [29, 78, 216], tint: [239, 245, 254] },
  deploy: { title: 'Prism Deploy', accent: [100, 60, 200], tint: [245, 242, 254] },
  plate: { title: 'Prism Plate', accent: [160, 75, 8], tint: [254, 247, 232] },
  fitness: { title: 'Prism Fitness', accent: [4, 110, 80], tint: [236, 250, 244] },
}

const INK = [30, 28, 40]
const MUTED = [92, 90, 106]
const RULE = [221, 219, 229]

// Short fields share a two-column grid; lists get the same treatment below it.
const FACTS = {
  styleArchetype: 'Style archetype', monthlyBudget: 'Monthly budget',
  buyingRole: 'Buying role', technicalLevel: 'Technical level', companySize: 'Company', roleInBuyingDecision: 'Role in the decision',
  diningPersona: 'Dining persona', averageSpend: 'Average spend', diningFrequency: 'How often', occasionType: 'Occasion', discoveryChannel: 'How they found you', loyaltyDriver: 'What brings them back',
  fitnessPersona: 'Fitness persona', experienceLevel: 'Experience', fitnessGoal: 'Goal', motivationStyle: 'What gets them in', biggestObstacle: 'Biggest obstacle', commitmentDriver: 'What keeps them',
}
const LISTS = {
  goals: 'Goals', painPoints: 'Pain points', shoppingBehavior: 'How they shop', adoptionBlockers: 'Adoption blockers', churnRisks: 'Churn risks', discoveryChannels: 'Where they would hear of you',
}
const REACTIONS = { imageReaction: 'Reaction to your image', urlReaction: 'Reading your page' }

export function reportFileName(kind, description, date = new Date()) {
  const slug = String(description ?? '').normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '-').split('-').filter(Boolean).slice(0, 5).join('-').slice(0, 40).replace(/-$/, '')
  const day = [date.getFullYear(), date.getMonth() + 1, date.getDate()].map(part => String(part).padStart(2, '0')).join('-')
  return [kind === 'main' ? 'prism' : `prism-${kind}`, slug, day].filter(Boolean).join('-') + '.pdf'
}

export async function createPersonasPdf(personas, description, kind = 'main') {
  const { title, accent, tint } = TOOLS[kind] ?? TOOLS.main
  const font = await loadFont()
  const doc = new jsPDF({ unit: 'mm', format: 'a4' })
  doc.addFileToVFS('NotoSans-Regular.ttf', font)
  doc.addFont('NotoSans-Regular.ttf', 'NotoSans', 'normal')
  doc.setFont('NotoSans', 'normal')
  doc.setProperties({ title: `${title}: customer profiles`, subject: 'AI-generated fictional customer profiles', creator: 'Prism' })
  doc.setLanguage('en-US')

  const margin = 18
  const gutter = 10
  const top = 24
  const pageWidth = doc.internal.pageSize.getWidth()
  const width = pageWidth - margin * 2
  const bottom = doc.internal.pageSize.getHeight() - 20
  const half = (width - gutter) / 2
  let y = top

  const leading = size => size * 0.3528 * 1.42
  const wrap = (value, size, maxWidth) => {
    doc.setFontSize(size)
    return doc.splitTextToSize(String(value), maxWidth)
  }
  // Text sits on its baseline, so each line is placed one ascent below the top
  // edge of the space it occupies. Only one weight is embedded: `strong`
  // thickens the outlines instead of shipping a second 550 KB font.
  const put = (line, x, lineTop, size, color, strong = false) => {
    doc.setFontSize(size)
    doc.setTextColor(...color)
    if (strong) { doc.setDrawColor(...color); doc.setLineWidth(size * 0.0095) }
    doc.text(line, x, lineTop + size * 0.3528 * 1.05, strong ? { renderingMode: 'fillThenStroke' } : { renderingMode: 'fill' })
  }
  const newPage = () => { doc.addPage(); y = top }
  const ensure = height => { if (y + height > bottom) newPage() }
  const flow = (value, { size = 10, color = INK, x = margin, maxWidth = width, strong = false } = {}) => {
    for (const line of wrap(value, size, maxWidth)) {
      ensure(leading(size))
      put(line, x, y, size, color, strong)
      y += leading(size)
    }
  }

  // A cell is a label over one or more entries, measured before it is drawn so
  // that two of them can share a row and break across pages together.
  const cell = (label, value, maxWidth) => {
    const bulleted = Array.isArray(value)
    const entries = (bulleted ? value : [value]).map(item => wrap(item, 10, maxWidth - (bulleted ? 4 : 0)))
    const height = 5 + entries.reduce((sum, lines) => sum + lines.length * leading(10) + (bulleted ? 1 : 0), 0)
    return {
      label, value, height,
      draw(x, cellTop) {
        put(label, x, cellTop, 8.5, accent, true)
        let lineTop = cellTop + 5
        for (const lines of entries) {
          if (bulleted) { doc.setFillColor(...accent); doc.circle(x + 0.8, lineTop + 2.4, 0.55, 'F') }
          for (const line of lines) { put(line, x + (bulleted ? 4 : 0), lineTop, 10, INK); lineTop += leading(10) }
          if (bulleted) lineTop += 1
        }
      },
    }
  }
  const stacked = (label, value) => {
    ensure(12)
    put(label, margin, y, 8.5, accent, true)
    y += 5
    for (const item of Array.isArray(value) ? value : [value]) flow(Array.isArray(value) ? `• ${item}` : item)
    y += 5
  }
  const grid = (persona, labels) => {
    const cells = Object.entries(labels).filter(([key]) => persona[key]?.length).map(([key, label]) => cell(label, persona[key], half))
    for (let i = 0; i < cells.length; i += 2) {
      const row = cells.slice(i, i + 2)
      const height = Math.max(...row.map(item => item.height))
      // Longer than a whole page in half the width: let it run full width.
      if (height > bottom - top) { row.forEach(item => stacked(item.label, item.value)); continue }
      ensure(height)
      row.forEach((item, column) => item.draw(margin + column * (half + gutter), y))
      y += height + 5
    }
  }
  const panel = (label, value) => {
    const pad = 5
    const lines = wrap(value, 11.5, width - pad * 2)
    const height = pad * 2 + 5.5 + lines.length * leading(11.5)
    if (height > bottom - top) return stacked(label, value)
    ensure(height)
    doc.setFillColor(...tint)
    doc.roundedRect(margin, y, width, height, 2, 2, 'F')
    put(label, margin + pad, y + pad, 8.5, accent, true)
    lines.forEach((line, i) => put(line, margin + pad, y + pad + 5.5 + i * leading(11.5), 11.5, INK))
    y += height + 6
  }

  // Overview
  flow(title, { size: 28, color: accent, strong: true })
  flow('Three customer profiles to test in interviews', { size: 13, color: MUTED })
  y += 6
  if (String(description ?? '').trim()) {
    flow('Written for', { size: 8.5, color: accent, strong: true })
    y += 1
    flow(description.trim(), { size: 11 })
    y += 8
  }
  personas.forEach((persona, index) => {
    const textLeft = margin + 12
    const textWidth = width - 12
    const role = persona.buyingRole || persona.diningPersona || persona.fitnessPersona || persona.styleArchetype
    const name = wrap(persona.name, 14, textWidth)
    const meta = wrap([role, persona.age, persona.jobTitle, persona.location].filter(Boolean).join('  ·  '), 9.5, textWidth)
    const gist = wrap(persona.summary || persona.goals[0], 10, textWidth)
    const height = 5 + name.length * leading(14) + meta.length * leading(9.5) + 1.5 + gist.length * leading(10) + 5
    if (height <= bottom - top) ensure(height)
    doc.setDrawColor(...RULE)
    doc.setLineWidth(0.25)
    doc.line(margin, y, margin + width, y)
    y += 5
    put(String(index + 1), margin, y, 14, accent, true)
    for (const [lines, size, color, strong] of [[name, 14, INK, true], [meta, 9.5, MUTED, false], [gist, 10, INK, false]]) {
      if (lines === gist) y += 1.5
      for (const line of lines) { ensure(leading(size)); put(line, textLeft, y, size, color, strong); y += leading(size) }
    }
    y += 5
  })
  y += 2
  flow('These people are fictional and AI-generated. Treat every line as a hypothesis, and check it with real customers before you build or spend against it.', { size: 9, color: MUTED })

  // One profile per page, running over only when the text demands it.
  personas.forEach((persona, index) => {
    newPage()
    put(`Profile ${index + 1} of ${personas.length}`, margin, y, 8.5, accent, true)
    y += 6
    flow(persona.name, { size: 24, strong: true })
    y += 1
    flow(`${persona.age}  ·  ${persona.jobTitle}  ·  ${persona.location}`, { size: 10.5, color: MUTED })
    if (persona.summary) { y += 2; flow(persona.summary, { size: 11 }) }
    y += 5
    flow(`“${persona.quote.replace(/^["“”]+|["“”]+$/g, '')}”`, { size: 13, color: accent })
    y += 7
    grid(persona, FACTS)
    grid(persona, LISTS)
    grid(persona, REACTIONS)
    y += 1
    panel('A message that could land', persona.messagingHook)

    const questions = persona.interviewQuestions
    if (questions?.length) {
      const blocks = questions.map(question => wrap(question, 10.5, width - 8))
      const noteGap = 7
      const height = 7 + blocks.reduce((sum, lines) => sum + lines.length * leading(10.5) + noteGap + 4, 0)
      if (height <= bottom - top) ensure(height)
      put('Ask someone like this', margin, y, 8.5, accent, true)
      y += 7
      blocks.forEach((lines, i) => {
        ensure(lines.length === 1 ? leading(10.5) + noteGap : leading(10.5) * 2)
        put(`${i + 1}`, margin, y, 10.5, accent, true)
        for (const line of lines) { ensure(leading(10.5)); put(line, margin + 8, y, 10.5, INK); y += leading(10.5) }
        // Room to write the answer down in the interview itself.
        ensure(noteGap)
        y += noteGap
        doc.setDrawColor(...RULE)
        doc.setLineWidth(0.25)
        doc.line(margin + 8, y, margin + width, y)
        y += 4
      })
    }
  })

  const total = doc.getNumberOfPages()
  for (let page = 1; page <= total; page++) {
    doc.setPage(page)
    doc.setFillColor(...accent)
    doc.rect(0, 0, pageWidth, 3, 'F')
    put(`${title}  ·  Fictional customer profiles`, margin, bottom + 7, 8, MUTED)
    doc.setTextColor(...MUTED)
    doc.text(`${page} / ${total}`, margin + width, bottom + 7 + 8 * 0.3528 * 1.05, { align: 'right' })
  }
  return doc
}

export async function downloadPersonasPdf(personas, description, kind = 'main') {
  const doc = await createPersonasPdf(personas, description, kind)
  doc.save(reportFileName(kind, description))
}
