import { lazy, Suspense, useEffect } from 'react'
import { HashRouter, Routes, Route, Link, useLocation } from 'react-router-dom'
import MainPage from './pages/MainPage.jsx'
import FashionPage from './pages/FashionPage.jsx'
import DeployPage from './pages/DeployPage.jsx'
import PlatePage from './pages/PlatePage.jsx'
import FitnessPage from './pages/FitnessPage.jsx'
import CardNav from './components/CardNav.jsx'

// Decoration, so it waits until the page itself is on screen.
const idle = () => new Promise(resolve => window.requestIdleCallback ? window.requestIdleCallback(resolve, { timeout: 1500 }) : setTimeout(resolve, 300))
const Prism = lazy(() => idle().then(() => import('./components/Prism.jsx')))
const AboutPage = lazy(() => import('./pages/AboutPage.jsx'))
const PrivacyPage = lazy(() => import('./pages/PrivacyPage.jsx'))
const SharedPage = lazy(() => import('./pages/SharedPage.jsx'))

const TITLES = {
  '/': 'Prism — AI customer persona generator',
  '/fashion': 'Prism Fashion — shopper personas for clothing brands',
  '/deploy': 'Prism Deploy — B2B buying committee profiles',
  '/plate': 'Prism Plate — diner personas for restaurants',
  '/fitness': 'Prism Fitness — member personas for gyms',
  '/about': 'About Prism',
  '/privacy': 'Privacy at Prism',
}

function RouteEffects() {
  const { pathname } = useLocation()
  useEffect(() => {
    window.scrollTo({ top: 0, behavior: 'instant' })
    const shared = pathname.startsWith('/s/')
    document.title = shared ? 'Shared profiles — Prism' : TITLES[pathname] || 'Prism — page not found'
    // Tints the background beam to match the tool you are in.
    document.documentElement.dataset.route = shared || pathname === '/' ? 'main' : pathname.slice(1)
  }, [pathname])
  return null
}

export default function App() {
  return (
    <HashRouter>
      <RouteEffects />
      <div className="prism-background" aria-hidden="true">
        <Suspense fallback={null}>
          <Prism
            animationType="3drotate"
            timeScale={0.5}
            scale={2}
            height={4.4}
            baseWidth={5.5}
            noise={0}
            glow={0.7}
            hueShift={0}
            colorFrequency={1}
          />
        </Suspense>
      </div>
      <Suspense fallback={<div id="app"><CardNav /></div>}>
      <Routes>
        <Route path="/" element={<MainPage />} />
        <Route path="/fashion" element={<FashionPage />} />
        <Route path="/deploy" element={<DeployPage />} />
        <Route path="/plate" element={<PlatePage />} />
        <Route path="/fitness" element={<FitnessPage />} />
        <Route path="/about" element={<AboutPage />} />
        <Route path="/privacy" element={<PrivacyPage />} />
        <Route path="/s/:data" element={<SharedPage />} />
        <Route path="*" element={
          <div id="app">
            <CardNav />
            <main id="main-content" className="about-section">
              <h1 className="doc-title">Page not found</h1>
              <p className="doc-lead">That route does not exist. <Link to="/">Return to Prism</Link> and start from the beginning.</p>
            </main>
          </div>
        } />
      </Routes>
      </Suspense>
    </HashRouter>
  )
}
