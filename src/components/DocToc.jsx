import { useEffect, useRef, useState } from 'react'
import './DocToc.css'

/**
 * In-page contents list. The app uses HashRouter, so following "#how" would be
 * read as a route and land on the 404 page: scroll there and leave the URL alone.
 */
export default function DocToc({ items }) {
  const [current, setCurrent] = useState(items[0][0])
  // A clicked entry stays current until the reader moves again: the last
  // sections may be unable to reach the top of the screen.
  const pinned = useRef(false)

  useEffect(() => {
    const sections = items.map(([id]) => document.getElementById(id)).filter(Boolean)
    if (!sections.length || !window.IntersectionObserver) return

    const inBand = new Set()
    const last = sections[sections.length - 1]
    let lastInView = false
    const update = () => {
      if (pinned.current) return
      const next = lastInView && window.scrollY > 0 ? last : sections.find(section => inBand.has(section))
      if (next) setCurrent(next.id)
    }
    // The upper part of the screen decides which section is being read.
    const band = new IntersectionObserver(entries => {
      for (const entry of entries) inBand[entry.isIntersecting ? 'add' : 'delete'](entry.target)
      update()
    }, { rootMargin: '-15% 0px -60% 0px' })
    // The last section is often too short to reach that part.
    const end = new IntersectionObserver(([entry]) => {
      lastInView = entry.intersectionRatio >= 0.99
      update()
    }, { threshold: [0, 0.99] })
    sections.forEach(section => band.observe(section))
    end.observe(last)

    const release = () => { pinned.current = false }
    const moves = ['wheel', 'touchstart', 'keydown', 'pointerdown']
    moves.forEach(type => window.addEventListener(type, release, { passive: true }))
    return () => {
      band.disconnect()
      end.disconnect()
      moves.forEach(type => window.removeEventListener(type, release))
    }
  }, [items])

  const go = (event, id) => {
    event.preventDefault()
    const section = document.getElementById(id)
    if (!section) return
    pinned.current = true
    setCurrent(id)
    const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    section.tabIndex = -1
    section.focus({ preventScroll: true })
    section.scrollIntoView({ behavior: still ? 'instant' : 'smooth', block: 'start' })
  }

  return (
    <nav className="doc-toc" aria-label="On this page">
      {items.map(([id, label]) => (
        <a key={id} href={`#${id}`} aria-current={current === id ? 'location' : undefined} onClick={event => go(event, id)}>
          {label}
        </a>
      ))}
    </nav>
  )
}
