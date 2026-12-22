// A small prism drawn from a person's name: same name, same drawing. It gives
// each fictional profile a face of its own without inventing a human one.
function numbers(seed) {
  let state = 2166136261
  for (const char of seed) state = Math.imul(state ^ char.codePointAt(0), 16777619)
  return () => {
    state = Math.imul(state ^ (state >>> 15), 2246822507)
    state = Math.imul(state ^ (state >>> 13), 3266489909)
    return ((state ^= state >>> 16) >>> 0) / 4294967296
  }
}
const point = (from, to, t) => [from[0] + (to[0] - from[0]) * t, from[1] + (to[1] - from[1]) * t]
const APEX = [24, 11], LEFT = [11.5, 33], RIGHT = [36.5, 33]

export default function Sigil({ name }) {
  const next = numbers(name)
  const turn = Math.floor(next() * 24) * 15
  const enter = point(APEX, LEFT, 0.35 + next() * 0.4)
  const exit = point(APEX, RIGHT, 0.3 + next() * 0.45)
  const rays = 3 + Math.floor(next() * 3)
  const spread = 0.22 + next() * 0.2
  const aim = -0.25 + next() * 0.7
  return (
    <svg className="sigil" viewBox="0 0 48 48" aria-hidden="true" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round">
      <g transform={`rotate(${turn} 24 24)`}>
        <path d={`M-4 ${enter[1] + 5}L${enter}L${exit}`} strokeWidth="1.1" opacity="0.75" />
        {Array.from({ length: rays }, (_, i) => {
          const angle = aim + (i - (rays - 1) / 2) * spread
          return <path key={i} d={`M${exit}l${Math.cos(angle) * 34} ${Math.sin(angle) * 34}`} strokeWidth="1.3" opacity={0.35 + (0.6 * (i + 1)) / rays} />
        })}
        <path d={`M${APEX}L${LEFT}L${RIGHT}Z`} strokeWidth="1.8" fill="currentColor" fillOpacity="0.14" />
      </g>
    </svg>
  )
}
