import ProfileCard from './ProfileCard.jsx'

const TONES = { 'The Regular': 'tone-green', 'The Occasion Diner': 'tone-rose', 'The Discoverer': 'tone-amber' }

export default function PlatePersonaCard(props) {
  return <ProfileCard {...props} kind="plate" tones={TONES} />
}
