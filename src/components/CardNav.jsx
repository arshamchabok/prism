import { lazy, Suspense, useEffect, useRef, useState } from 'react'
import { Link, NavLink, useLocation } from 'react-router-dom'
import { ALL_VERTICALS } from '../data/verticals.js'
import './CardNav.css'

// The menu brings its animation libraries and photos with it, so none of that
// is fetched until someone reaches for the button.
const loadMenu = () => import('./ToolMenu.jsx')
const ToolMenu = lazy(loadMenu)

export default function CardNav() {
  const [open, setOpen] = useState(false)
  const toggle = useRef(null)
  const nav = useRef(null)
  const location = useLocation()

  // The current tool is never offered as a destination.
  const tools = ALL_VERTICALS.filter(tool => tool.route !== location.pathname)

  useEffect(() => { setOpen(false) }, [location.pathname])

  useEffect(() => {
    if (!open) return
    const close = event => {
      if (event.type === 'keydown') {
        if (event.key !== 'Escape') return
        toggle.current?.focus()
      } else if (nav.current?.contains(event.target)) return
      setOpen(false)
    }
    document.addEventListener('keydown', close)
    document.addEventListener('pointerdown', close)
    return () => { document.removeEventListener('keydown', close); document.removeEventListener('pointerdown', close) }
  }, [open])

  return (
    <nav
      ref={nav}
      className={'cardnav' + (open ? ' cardnav--open' : '')}
      aria-label="Main navigation"
      onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false) }}
    >
      <a
        className="skip-link"
        href="#main-content"
        onClick={event => {
          event.preventDefault()
          const main = document.getElementById('main-content')
          if (main) { main.tabIndex = -1; main.focus(); main.scrollIntoView() }
        }}
      >Skip to content</a>

      <div className="cardnav-bar">
        <button
          ref={toggle}
          className="cardnav-toggle"
          onPointerEnter={() => { loadMenu().catch(() => {}) }}
          onFocus={() => { loadMenu().catch(() => {}) }}
          onClick={() => setOpen(value => !value)}
          aria-label={open ? 'Close menu' : 'Open menu'}
          aria-expanded={open}
          aria-controls="cardnav-panel"
        >
          <span className="cardnav-lines" aria-hidden="true">
            <span className="cardnav-line" />
            <span className="cardnav-line" />
            <span className="cardnav-line" />
          </span>
          <span className="cardnav-toggle-text">{open ? 'Close' : 'Tools'}</span>
        </button>

        <Link to="/" className="cardnav-logo" aria-label="Prism home">
          <svg className="cardnav-prism-icon" viewBox="0 0 28 28" fill="none" aria-hidden="true">
            <polygon points="14,2 26,24 2,24" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" />
            <path d="M14 2 L20 24" stroke="currentColor" strokeWidth="0.8" opacity="0.45" />
          </svg>
          <span>Prism</span>
        </Link>

        <div className="cardnav-right">
          <NavLink to="/about" className="cardnav-nav-link">About</NavLink>
          <NavLink to="/privacy" className="cardnav-nav-link">Privacy</NavLink>
        </div>
      </div>

      <div className="cardnav-panel" id="cardnav-panel" hidden={!open}>
        {open && (
          <Suspense fallback={<div className="cardnav-panel-inner" />}>
            <ToolMenu tools={tools} />
          </Suspense>
        )}
        <div className="cardnav-mobile-links">
          <Link to="/">Home</Link>
          <NavLink to="/about">About</NavLink>
          <NavLink to="/privacy">Privacy</NavLink>
        </div>
      </div>
    </nav>
  )
}
