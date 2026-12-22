// One description of what each tool's profile contains. The cards, the compare
// table and the copied text all read from here, so they cannot drift apart.
//
// type: list = bullets, tags = short pills, facts = labelled lines,
//       text = a plain paragraph, note = a highlighted paragraph.

const goals = { label: 'Goals & Motivations', key: 'goals', type: 'list' }
const questions = { label: 'Ask Someone Like Them', key: 'interviewQuestions', type: 'questions' }

export const PROFILE_FIELDS = {
  main: {
    intro: 'summary',
    badges: [],
    sections: [
      goals,
      { label: 'Daily Pain Points', key: 'painPoints', type: 'list' },
      { label: 'How They Discover Products', key: 'discoveryChannels', type: 'tags' },
      questions,
    ],
  },
  fashion: {
    badges: ['styleArchetype', 'monthlyBudget'],
    sections: [
      goals,
      { label: 'Shopping Behavior', key: 'shoppingBehavior', type: 'list' },
      { label: 'How They Discover Brands', key: 'discoveryChannels', type: 'tags' },
      { label: 'Their Reaction to Your Image', key: 'imageReaction', type: 'note' },
      questions,
    ],
  },
  deploy: {
    intro: 'roleInBuyingDecision',
    badges: ['buyingRole', 'companySize', 'technicalLevel'],
    sections: [
      goals,
      { label: 'Adoption Blockers', key: 'adoptionBlockers', type: 'list' },
      { label: 'Churn Risks', key: 'churnRisks', type: 'list' },
      { label: 'Reaction to Your URL', key: 'urlReaction', type: 'note' },
      questions,
    ],
  },
  plate: {
    badges: ['diningPersona', 'averageSpend'],
    sections: [
      goals,
      { label: 'Dining Habits', type: 'facts', facts: [['How often', 'diningFrequency'], ['Occasion', 'occasionType']] },
      { label: 'Discovery & Loyalty', type: 'facts', facts: [['Found you through', 'discoveryChannel'], ['Stays for', 'loyaltyDriver']] },
      { label: 'Their Reaction to Your Image', key: 'imageReaction', type: 'note' },
      questions,
    ],
  },
  fitness: {
    badges: ['fitnessPersona', 'experienceLevel'],
    sections: [
      { label: 'Fitness Goal', key: 'fitnessGoal', type: 'text' },
      goals,
      { label: 'Mindset Profile', type: 'facts', facts: [['Motivated by', 'motivationStyle'], ['Held back by', 'biggestObstacle']] },
      { label: 'What Keeps Them Coming Back', key: 'commitmentDriver', type: 'note' },
      questions,
    ],
  },
}

export const BADGE_LABELS = {
  styleArchetype: 'Style archetype', monthlyBudget: 'Monthly budget',
  buyingRole: 'Buying role', companySize: 'Company size', technicalLevel: 'Technical level',
  diningPersona: 'Diner type', averageSpend: 'Average spend',
  fitnessPersona: 'Member type', experienceLevel: 'Experience level',
}
const INTRO_LABELS = { summary: 'Overview', roleInBuyingDecision: 'Role in the decision' }

const filled = value => Array.isArray(value) ? value.length > 0 : Boolean(value)

/** Sections of one profile that have something to show, with values resolved. */
export function profileSections(kind, persona) {
  return PROFILE_FIELDS[kind].sections.map(section => ({
    ...section,
    value: section.facts
      ? section.facts.filter(([, key]) => filled(persona[key])).map(([label, key]) => [label, persona[key]])
      : persona[section.key],
  })).filter(section => filled(section.value))
}

/** Rows for the side-by-side view; a row appears when any profile fills it. */
export function compareRows(kind, personas) {
  const { intro, badges, sections } = PROFILE_FIELDS[kind]
  return [
    ...(intro ? [[INTRO_LABELS[intro], intro]] : []),
    ...badges.map(key => [BADGE_LABELS[key], key]),
    ['In their words', 'quote'],
    ...sections.flatMap(section => section.facts || [[section.label, section.key]]),
    ['Messaging Hook', 'messagingHook'],
  ]
    .map(([label, key]) => ({ label, key, values: personas.map(persona => persona[key]) }))
    .filter(row => row.values.some(filled))
}
