import ProfileCard from './ProfileCard.jsx'

const TONES = { styleArchetype: 'tone-violet', monthlyBudget: 'tone-green' }

export default function FashionPersonaCard({ persona }) {
  return <ProfileCard persona={persona} kind="fashion" tones={TONES} />
}
