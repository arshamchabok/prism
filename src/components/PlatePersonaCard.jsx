import ProfileCard from './ProfileCard.jsx'

const TONES = { 'The Regular': 'tone-green', 'The Occasion Diner': 'tone-rose', 'The Discoverer': 'tone-amber' }

export default function PlatePersonaCard({ persona }) {
  return <ProfileCard persona={persona} kind="plate" tones={TONES} />
}
