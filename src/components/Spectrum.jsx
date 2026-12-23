/** One beam in, three people out. Each ray lights when its profile arrives, so
    during a live generation this is the progress display, not an ornament. */
const RAYS = ['M584 64 L192 118', 'M600 64 V118', 'M616 64 L1008 118']

export default function Spectrum({ arrived }) {
  // A count lights them in order; a list lights exactly those.
  const lit = i => Array.isArray(arrived) ? arrived.includes(i) : i < arrived
  return (
    <svg className="spectrum" viewBox="0 0 1200 120" preserveAspectRatio="none" aria-hidden="true" fill="none">
      <path className="spectrum-beam" d="M600 0 V14" />
      {RAYS.map((d, i) => <path key={i} pathLength="1" className={`spectrum-ray ray-${i + 1}${lit(i) ? ' is-lit' : ''}`} d={d} />)}
      <path className="spectrum-prism" d="M600 12 L631 64 H569 Z" />
    </svg>
  )
}
