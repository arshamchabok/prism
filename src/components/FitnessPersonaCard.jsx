import ProfileCard from './ProfileCard.jsx'

const TONES = { 'The Beginner': 'tone-blue', 'The Committed Regular': 'tone-green', 'The Comeback': 'tone-orange', experienceLevel: 'tone-violet' }

export default function FitnessPersonaCard(props) {
  return <ProfileCard {...props} kind="fitness" tones={TONES} />
}
