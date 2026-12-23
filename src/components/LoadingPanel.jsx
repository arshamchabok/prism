import { useEffect, useState } from 'react'

function buildGradient(hex) {
  const r = parseInt(hex.slice(1, 3), 16)
  const g = parseInt(hex.slice(3, 5), 16)
  const b = parseInt(hex.slice(5, 7), 16)
  const lr = Math.min(255, Math.round(r + (255 - r) * 0.45))
  const lg = Math.min(255, Math.round(g + (255 - g) * 0.45))
  const lb = Math.min(255, Math.round(b + (255 - b) * 0.45))
  const dr = Math.round(r * 0.6)
  const dg = Math.round(g * 0.6)
  const db = Math.round(b * 0.6)
  const lighter = `rgb(${lr},${lg},${lb})`
  const darker = `rgb(${dr},${dg},${db})`
  return `conic-gradient(${darker}, ${hex}, ${lighter}, ${hex}, ${darker})`
}

const READING = { page: 'Reading the page you linked…', image: 'Looking at your image…' }
const STAGES = [
  [0, 'Refracting your audience…'],
  [7, 'Separating three different buyers…'],
  [15, 'Giving each one a voice…'],
  [26, 'Finding where they would hear about you…'],
  [40, 'Still writing. Detailed profiles take longer…'],
]

export default function LoadingPanel({ accentColor = '#dc2626', reading }) {
  const [elapsed, setElapsed] = useState(0)

  useEffect(() => {
    const started = performance.now()
    const timer = setInterval(() => setElapsed((performance.now() - started) / 1000), 500)
    return () => clearInterval(timer)
  }, [])

  // The real duration is unknown, so the bar slows as it goes instead of
  // racing to the end and stalling there.
  const progress = 0.96 * (1 - Math.exp(-elapsed / 16))
  const message = reading && elapsed < STAGES[1][0] ? READING[reading] : STAGES.findLast(([from]) => elapsed >= from)[1]
  const gradient = buildGradient(accentColor)
  const sideStyle = { background: gradient }
  const shadowStyle = { background: accentColor }

  return (
    <section className="loading-section">
      <div className="pyramid-loader" aria-hidden="true">
        <div className="wrapper">
          <span className="side side1" style={sideStyle}></span>
          <span className="side side2" style={sideStyle}></span>
          <span className="side side3" style={sideStyle}></span>
          <span className="side side4" style={sideStyle}></span>
          <span className="shadow" style={shadowStyle}></span>
        </div>
      </div>

      <div className="loading-text" role="status">{message}</div>

      <div className="loading-progress-wrap">
        <div className="loading-progress-label">Usually around thirty seconds, up to ninety. <span aria-hidden="true">{Math.floor(elapsed)}s</span></div>
        <div className="loading-progress-track" aria-hidden="true">
          <div
            className="loading-progress-bar"
            style={{ transform: `scaleX(${progress})`, background: accentColor }}
          />
        </div>
      </div>
    </section>
  )
}
