import ProfileCard from './ProfileCard.jsx'

const TONES = { styleArchetype: 'tone-violet', monthlyBudget: 'tone-green' }

export default function FashionPersonaCard(props) {
  return <ProfileCard {...props} kind="fashion" tones={TONES} />
}
