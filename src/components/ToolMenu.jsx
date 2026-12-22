import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import FlowingMenu from './FlowingMenu.jsx'
import TiltedCard from './TiltedCard.jsx'

export default function ToolMenu({ tools }) {
  const [selected, setSelected] = useState(0)
  const navigate = useNavigate()
  const preview = tools[Math.min(selected, tools.length - 1)]

  return (
    <div className="cardnav-panel-inner">
      <div className="cardnav-menu">
        <FlowingMenu items={tools} selected={selected} onSelect={setSelected} />
      </div>
      {preview && (
        <div className="cardnav-preview">
          <TiltedCard key={preview.label} {...preview} imageUrl={preview.cardImageUrl} onLaunch={() => navigate(preview.route)} />
        </div>
      )}
    </div>
  )
}
