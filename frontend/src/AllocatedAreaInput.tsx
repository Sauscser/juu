import { useEffect, useId, useState } from 'react'
import type { GeoBoundarySelection } from './GeoBoundaryPicker'

type AllocatedUnit = { id: string; name: string; active?: boolean; jurisdiction?: GeoBoundarySelection }

export function allocatedAreaLabel(unit: AllocatedUnit): string {
  return `${unit.name} · ${unit.jurisdiction?.boundaryName ?? ''}`
}

// Lists only active units below the signed-in user that have a saved geographic jurisdiction.
export function AllocatedAreaInput({
  units,
  value,
  onChange,
  geography,
  emptyLabel,
}: {
  units: AllocatedUnit[]
  value: string
  onChange: (unitId: string) => void
  geography?: GeoBoundarySelection
  emptyLabel: string
}) {
  const listId = useId()
  const geographic = units.filter((unit) => unit.active !== false && unit.jurisdiction)
  const inGeography = geographic.filter((unit) => {
    if (!geography || !unit.jurisdiction) return true
    if (geography.boundaryLevel === 'CONTINENT') return unit.jurisdiction.continent === geography.continent
    return unit.jurisdiction.countryCode === geography.countryCode
  })
  const selected = units.find((unit) => unit.id === value)
  const selectedText = selected?.jurisdiction ? allocatedAreaLabel(selected) : ''
  const [text, setText] = useState(selectedText)
  useEffect(() => setText(selectedText), [selectedText])

  return (
    <label className="form-field">
      <span>Allocated area</span>
      <input
        list={listId}
        value={text}
        placeholder={emptyLabel}
        aria-label="Allocated area"
        onFocus={(event) => event.target.select()}
        onChange={(event) => {
          const next = event.target.value
          setText(next)
          if (!next.trim()) {
            onChange('')
            return
          }
          const match = geographic.find((unit) => allocatedAreaLabel(unit).toLocaleLowerCase() === next.trim().toLocaleLowerCase())
          if (match) onChange(match.id)
        }}
      />
      <datalist id={listId}>
        {inGeography.map((unit) => <option key={unit.id} value={allocatedAreaLabel(unit)} />)}
      </datalist>
    </label>
  )
}
