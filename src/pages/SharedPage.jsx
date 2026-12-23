import { useEffect, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import Footer from '../components/Footer.jsx'
import ResultsView from '../components/ResultsView.jsx'
import { decodeShare } from '../utils/shareLink.js'

/** Opens a set of profiles carried entirely by the link itself. */
export default function SharedPage() {
  const { data } = useParams()
  const [state, setState] = useState({})
  useEffect(() => {
    let current = true
    setState({})
    decodeShare(data).then(
      shared => {
        if (!current) return
        document.documentElement.dataset.route = shared.kind
        setState({ shared })
      },
      error => { if (current) setState({ error }) },
    )
    return () => { current = false }
  }, [data])
  const { shared, error } = state

  return (
    <div id="app" className={`page-${shared?.kind || 'main'}`}>
      <main id="main-content">
        {shared && (
          <ResultsView
            key={data}
            {...shared}
            title="Shared profiles"
            note="Someone shared these fictional profiles with you. Everything here came from the link, and whoever sent it may have changed the text."
            actions={<Link className="reset-btn" to={shared.kind === 'main' ? '/' : `/${shared.kind}`}>Make your own</Link>}
          />
        )}
        {error && (
          <div className="about-section">
            <h1 className="doc-title">This link can’t be opened</h1>
            <p className="doc-lead">It may have been cut off when it was copied. Ask for it again, or <Link to="/">make your own profiles</Link>.</p>
          </div>
        )}
      </main>
      <Footer />
    </div>
  )
}
