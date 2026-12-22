import { compareRows } from '../data/profileFields.js'

export default function CompareTable({ personas, kind }) {
  return (
    <div className="compare" role="region" aria-label="Profiles side by side" tabIndex={0}>
      <table className="compare-table">
        <thead>
          <tr>
            <td />
            {personas.map((persona, index) => (
              <th key={index} scope="col">
                <span className="compare-name">{persona.name}, {persona.age}</span>
                <span className="compare-role">{persona.jobTitle}</span>
                <span className="compare-role">{persona.location}</span>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {compareRows(kind, personas).map(({ label, key, values }) => (
            <tr key={key}>
              <th scope="row">{label}</th>
              {values.map((value, index) => (
                <td key={index} className={key === 'quote' ? 'compare-quote' : undefined}>
                  {Array.isArray(value) ? <ul>{value.map((item, i) => <li key={i}>{item}</li>)}</ul> : value || '—'}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
