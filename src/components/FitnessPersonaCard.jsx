import ProfileCard from './ProfileCard.jsx'

const TONES = { 'The Beginner': 'tone-blue', 'The Committed Regular': 'tone-green', 'The Comeback': 'tone-orange', experienceLevel: 'tone-violet' }

export default function FitnessPersonaCard({ persona }) {
  return <ProfileCard persona={persona} kind="fitness" tones={TONES} />
}
