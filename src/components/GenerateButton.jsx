const mac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform)

export default function GenerateButton({ disabled, onClick, children = 'Generate Personas' }) {
  return (
    <button type={onClick ? 'button' : 'submit'} className="generate-btn" disabled={disabled} onClick={onClick} title={`${mac ? '⌘' : 'Ctrl'} + Enter`}>
      <svg width="15" height="15" viewBox="0 0 15 15" fill="none" aria-hidden="true">
        <path d="M7.5 1L13 7.5L7.5 14M1 7.5H13" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
      {children}
    </button>
  )
}
