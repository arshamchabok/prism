import { useEffect, useState } from 'react'

/** Counts down to when the rate limit clears. Silent to screen readers: the
    alert beside it already says to wait. */
export default function RetryCountdown({ until }) {
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 500)
    return () => clearInterval(timer)
  }, [until])
  const seconds = Math.ceil((until - now) / 1000)
  return <span className="retry-countdown" aria-hidden="true">{seconds > 0 ? `Ready in ${seconds}s` : 'Ready to try again'}</span>
}
