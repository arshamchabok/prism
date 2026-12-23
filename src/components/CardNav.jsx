import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Link, NavLink, useLocation } from 'react-router-dom'
import { ALL_VERTICALS } from '../data/verticals.js'
import './CardNav.css'

const TOOLS = [{ label: 'Any product', route: '/', accent: '#fb7185', tag: 'The general tool' }, ...ALL_VERTICALS]
const REPO = 'https://github.com/arshamchabok/prism'
// Matches the width in CardNav.css where the tools move into the menu.
const WIDE = '(min-width: 900px)'

const Mark = () => (
  <svg className="nav-mark" viewBox="0 0 28 28" fill="none" aria-hidden="true">
    <path d="M14 3 26 24H2Z" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" />
    <path d="M14 3 19.5 24" stroke="currentColor" strokeWidth="1" opacity="0.5" />
  </svg>
)

const GitHub = () => (
  <a className="nav-github" href={REPO} rel="noreferrer">
    <svg viewBox="0 0 16 16" width="15" height="15" fill="currentColor" aria-hidden="true">
      <path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27s1.36.09 2 .27c1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.01 8.01 0 0 0 16 8c0-4.42-3.58-8-8-8" />
    </svg>
    GitHub
  </a>
)

/** The bar at the top of every page. It stays mounted between pages, so the
    beam can travel from one tool to the next. */
export default function CardNav() {
  const { pathname } = useLocation()
  const [open, setOpen] = useState(false)
  const [near, setNear] = useState(null)
  const list = useRef(null)
  const beam = useRef(null)
  const toggle = useRef(null)
  const active = TOOLS.findIndex(tool => tool.route === pathname)
  const lit = near ?? active

  useEffect(() => { setOpen(false); setNear(null) }, [pathname])

  // The beam rests under the current tool and leans to the one being pointed at.
  useLayoutEffect(() => {
    const place = () => {
      const link = list.current.children[lit]
      if (!link?.offsetWidth) { beam.current.style.opacity = 0; return }
      Object.assign(beam.current.style, { opacity: 1, width: `${link.offsetWidth}px`, transform: `translateX(${link.offsetLeft}px)` })
      beam.current.style.setProperty('--tool', TOOLS[lit].accent)
    }
    place()
    // Late fonts and window changes move the links.
    const watch = new ResizeObserver(place)
    watch.observe(list.current)
    return () => watch.disconnect()
  }, [lit])

  // An open menu covers the page, so the page behind it is out of reach too.
  useEffect(() => {
    if (!open) return
    const page = document.getElementById('app')
    const wide = window.matchMedia(WIDE)
    const close = () => setOpen(false)
    const onKey = event => { if (event.key === 'Escape') { close(); toggle.current?.focus() } }
    if (page) page.inert = true
    document.documentElement.classList.add('menu-open')
    document.addEventListener('keydown', onKey)
    wide.addEventListener('change', close)
    return () => {
      if (page) page.inert = false
      document.documentElement.classList.remove('menu-open')
      document.removeEventListener('keydown', onKey)
      wide.removeEventListener('change', close)
    }
  }, [open])

  return (
    <header className={`nav${open ? ' is-open' : ''}`}>
      <a
        className="skip-link"
        href="#main-content"
        onClick={event => {
          event.preventDefault()
          const main = document.getElementById('main-content')
          if (main) { main.tabIndex = -1; main.focus(); main.scrollIntoView() }
        }}
      >Skip to content</a>

      <nav className="nav-bar" aria-label="Main navigation">
        <Link to="/" className="nav-logo" aria-label="Prism home" onClick={() => setOpen(false)}><Mark />Prism</Link>

        <div className="nav-tools" onPointerLeave={() => setNear(null)}>
          <ul ref={list}>
            {TOOLS.map((tool, i) => (
              <li key={tool.route} onPointerEnter={event => { if (event.pointerType === 'mouse') setNear(i) }}>
                <NavLink to={tool.route} end title={tool.tag} style={{ '--tool': tool.accent }}>{tool.label}</NavLink>
              </li>
            ))}
          </ul>
          <span className="nav-beam" ref={beam} aria-hidden="true" />
        </div>

        <div className="nav-side">
          <NavLink to="/about">About</NavLink>
          <NavLink to="/privacy">Privacy</NavLink>
          <GitHub />
        </div>

        {active > 0 && <span className="nav-here" aria-hidden="true">{TOOLS[active].label}</span>}
        <button
          ref={toggle}
          type="button"
          className="nav-toggle"
          aria-label={open ? 'Close menu' : 'Open menu'}
          aria-expanded={open}
          aria-controls="nav-sheet"
          onClick={() => setOpen(value => !value)}
        ><i /><i /></button>
      </nav>

      <nav className="nav-sheet" id="nav-sheet" aria-label="Menu" hidden={!open}>
        {open && <>
          <ul className="nav-sheet-tools">
            {TOOLS.map(tool => (
              <li key={tool.route}>
                <NavLink to={tool.route} end style={{ '--tool': tool.accent }} onClick={() => setOpen(false)}>
                  <span className="nav-thumb">{tool.imageUrl ? <img src={tool.imageUrl} alt="" width="72" height="48" /> : <Mark />}</span>
                  <span><b>{tool.label}</b><small>{tool.tag}</small></span>
                </NavLink>
              </li>
            ))}
          </ul>
          <div className="nav-sheet-foot">
            <NavLink to="/about">About</NavLink>
            <NavLink to="/privacy">Privacy</NavLink>
            <GitHub />
          </div>
        </>}
      </nav>
    </header>
  )
}
