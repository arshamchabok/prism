import { Link } from 'react-router-dom'
import Footer from '../components/Footer.jsx'
import DocToc from '../components/DocToc.jsx'

const GLANCE = [
  ['No account', 'Prism asks for no sign-in, no email, and no payment details.'],
  ['Nothing stored by Prism', 'Inputs and results live in page memory until you reset, navigate away, or reload.'],
  ['No trackers', 'No analytics, no advertising, no third-party scripts. Fonts and images ship with the site.'],
  ['Three processors', 'GitHub Pages serves the page, Cloudflare handles requests, Anthropic writes the profiles, interview answers and reality checks.'],
]

const CONTENTS = [
  ['glance', 'At a glance'],
  ['sent', 'What gets sent'],
  ['images', 'Images and URLs'],
  ['interviews', 'Interviews'],
  ['check', 'Reality check'],
  ['sharing', 'Samples and share links'],
  ['storage', 'Storage and retention'],
  ['providers', 'Who processes it'],
  ['limits', 'Rate limits and abuse'],
  ['advice', 'Use non-sensitive examples'],
]

export default function PrivacyPage() {
  return (
    <div id="app" className="page-fashion">
      <main id="main-content" className="doc">
        <Link to="/" className="doc-back">← Back to Prism</Link>

        <header className="doc-head">
          <p className="doc-eyebrow">Privacy</p>
          <h1 className="doc-title">Privacy at Prism</h1>
          <p className="doc-lead">
            Prism generates fictional customer profiles from the context you give it. This page says exactly what
            leaves your browser, who touches it, and what is kept — in the order you would ask.
          </p>
        </header>

        <div className="doc-layout">
          <DocToc items={CONTENTS} />

          <div className="doc-body">
            <section className="doc-section" id="glance">
              <h2>At a glance</h2>
              <div className="field-table field-table--two">
                {GLANCE.map(([label, note]) => (
                  <div className="field-row" key={label}>
                    <b>{label}</b>
                    <span>{note}</span>
                  </div>
                ))}
              </div>
            </section>

            <section className="doc-section" id="sent">
              <h2>What gets sent</h2>
              <p>
                Your input does not leave your browser until you press Generate or Generate again, ask a question, ask
                profiles to respond to each other, or check a profile against your notes. When you generate, Prism sends your description, the fitness goal if you picked one, and any attached image
                or URL to a Cloudflare Worker, which forwards
                the request to Anthropic’s API. Only submit material you are comfortable sharing with those two
                services.
              </p>
              <p>
                The Worker takes bounded input against prompts and models it chooses itself. The browser cannot send
                it new instructions of its own, and it strips provider response headers and metadata before anything reaches your
                browser.
              </p>
            </section>

            <section className="doc-section" id="images">
              <h2>Images and URLs</h2>
              <p>
                Images you upload, drop or paste are processed on your device before they are sent: Prism resizes them to a maximum edge of 1568
                pixels and re-encodes the pixels, which removes embedded file metadata such as GPS coordinates. File
                names are never sent. Anything visible in the picture is still visible to the model, so crop what you
                would not want read.
              </p>
              <p>
                For a URL, Prism removes the query string and fragment, rejects embedded credentials, and sends
                the bare address to the Worker. The Worker opens that one page and sends its title, description and
                visible text to Anthropic with your description. It follows no other links and keeps no copy. The site
                sees a request from Cloudflare, not from you. Link only to pages that are public.
              </p>
            </section>

            <section className="doc-section" id="interviews">
              <h2>Interviews</h2>
              <p>
                Each time you ask a question, Prism sends the whole profile you are talking to, the business
                description, the goal or what was read from your image or page, your earlier questions and the answers to them in that conversation, and the new question.
                It goes through the same Cloudflare Worker to Anthropic. The uploaded image is not sent again, though
                the profile may describe what was in it. This applies to sample and shared profiles too.
              </p>
              <p>
                A group interview sends all three profiles, the description, every earlier group question with its
                answers and reactions, and the new question. It becomes three separate requests to Anthropic, one for
                each profile.
              </p>
              <p>
                Answers are written by AI, are not checked before you see them, and can be wrong. Conversations stay in
                page memory and are gone when you leave the results or reload. Prism stores and logs none of it.
              </p>
            </section>

            <section className="doc-section" id="check">
              <h2>Reality check</h2>
              <p>
                When you check a profile, the notes you pasted and that profile go through the Cloudflare Worker to
                Anthropic. Your business description is not sent. Notes from a real conversation can identify a real
                person: take out names, employers and contact details first, and only paste what you have permission to
                share.
              </p>
              <p>
                Prism does not store or log the notes or the result; they stay in page memory until you leave the
                results or reload. The AI is told not to repeat names outside direct quotes, but that is not guaranteed.
                A quote is only shown if those words are in your notes, which does not mean the conclusion drawn from
                them is right.
              </p>
            </section>

            <section className="doc-section" id="sharing">
              <h2>Samples and share links</h2>
              <p>
                Sample results are written into the site. Opening one sends nothing to the Worker or to Anthropic;
                asking a sample profile a question does, as described above.
              </p>
              <p>
                A share link carries the whole result inside the link: the tool, your description, what was read from your image or page, and the three
                profiles, compressed but not encrypted. Anyone who has the link can read all of it, so treat it like the
                content itself. Prism keeps no copy on a server, which also means a link cannot be revoked or expired.
                The data sits after the # in the address, which your browser does not send to GitHub Pages. It can still
                be saved in browser history and in whatever app you paste it into.
              </p>
            </section>

            <section className="doc-section" id="storage">
              <h2>Storage and retention</h2>
              <p>
                Prism’s own code puts nothing about you or your input in a database, a cookie, or browser storage, and
                does not log the contents of your input or results. What the Worker stores is for
                its spending limits: the totals for today and this month, and how much each visitor has used today. A
                visitor is recorded as a scrambled code made from the IP address and a random value. The address itself
                is not stored, and the codes and the random value are replaced the next day Prism is used. Your input and results stay in page memory until you reset the tool, leave it, or
                reload. A PDF export is generated on your device and lives wherever you save it. Text is put on your
                clipboard only when you press a copy button, and Prism never reads your clipboard on its own.
              </p>
            </section>

            <section className="doc-section" id="providers">
              <h2>Who processes it</h2>
              <p>
                GitHub Pages hosts the site, Cloudflare handles API requests, and Anthropic processes the generation
                itself. These providers may process network information such as IP addresses and retain service data
                under their own policies; Prism cannot promise zero retention on their behalf. Cloudflare also uses
                your IP address for temporary request limiting, and Prism uses it to work out the daily code described above.
              </p>
              <p>
                Their policies: <a href="https://docs.github.com/en/site-policy/privacy-policies/github-general-privacy-statement" rel="noreferrer">GitHub</a>,{' '}
                <a href="https://www.cloudflare.com/privacypolicy/" rel="noreferrer">Cloudflare</a>, and{' '}
                <a href="https://www.anthropic.com/legal/privacy" rel="noreferrer">Anthropic</a>.
              </p>
            </section>

            <section className="doc-section" id="limits">
              <h2>Rate limits and abuse</h2>
              <p>
                Prism is a public, anonymous service, so requests are limited. Generation allows five per IP address
                per minute and thirty per minute per Cloudflare location; interview questions allow ten and sixty, group
                questions six and thirty, and reality checks four and twenty. There are also spending limits: one per visitor per
                day, one for everyone per day, and one for everyone per month. When yours or the shared daily one is used
                up, the AI features stop until 00:00 UTC; the monthly one resets on the first. People on the same network
                can share one visitor limit. The per-minute counters are
                approximate. If you hit one, the tool tells you to wait a minute.
              </p>
            </section>

            <section className="doc-section" id="advice">
              <h2>Use non-sensitive examples</h2>
              <p>
                Describe your product or audience in general terms. Leave out customer records, health information,
                access tokens, private URLs, and confidential business material. Generated names, quotes and behaviours
                are fictional; they are not information about identified people, and they should not be presented as
                such.
              </p>
              <div className="callout">
                <b>Questions about a specific request</b>
                <p>Prism keeps no record of what you asked or received, so there is nothing to look up or delete. That is the trade: no history, no recovery.</p>
              </div>
            </section>
          </div>
        </div>
      </main>
      <Footer />
    </div>
  )
}
