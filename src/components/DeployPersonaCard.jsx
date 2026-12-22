import ProfileCard from './ProfileCard.jsx'

const TONES = { 'Economic Buyer': 'tone-green', Champion: 'tone-amber', 'End User': 'tone-cyan', technicalLevel: 'tone-violet' }

export default function DeployPersonaCard({ persona }) {
  return <ProfileCard persona={persona} kind="deploy" tones={TONES} />
}
