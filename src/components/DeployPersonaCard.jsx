import ProfileCard from './ProfileCard.jsx'

const TONES = { 'Economic Buyer': 'tone-green', Champion: 'tone-amber', 'End User': 'tone-cyan', technicalLevel: 'tone-violet' }

export default function DeployPersonaCard(props) {
  return <ProfileCard {...props} kind="deploy" tones={TONES} />
}
