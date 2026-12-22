import RetryCountdown from './RetryCountdown.jsx'

export default function ErrorNotice({ message, retryAt = 0 }) {
  if (!message) return null
  return (
    <div className="error-box">
      <span role="alert">{message}</span>
      {retryAt > 0 && <RetryCountdown until={retryAt} />}
    </div>
  )
}
