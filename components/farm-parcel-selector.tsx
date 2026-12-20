'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import { Check, ChevronDown, MapPin, Search } from 'lucide-react'
import type { HydroBallProbe } from '@/lib/smartsoil-data'
import { joinLabelParts, probeCropLabel } from '@/lib/display-labels'

type FarmParcelSelectorProps = {
  probes: HydroBallProbe[]
  selectedProbeId: string
  onSelect: (probeId: string) => void
}

function searchKey(value: string) {
  return value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLocaleLowerCase('es')
}

export function FarmParcelSelector({ probes, selectedProbeId, onSelect }: FarmParcelSelectorProps) {
  const [open, setOpen] = useState(false)
  const [search, setSearch] = useState('')
  const rootRef = useRef<HTMLDivElement>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const searchRef = useRef<HTMLInputElement>(null)
  const selectedProbe = probes.find((probe) => probe.id === selectedProbeId) ?? probes[0]
  const showSearch = probes.length > 3

  const groupedProbes = useMemo(() => {
    const query = searchKey(search.trim())
    const groups = new Map<string, HydroBallProbe[]>()

    for (const probe of probes) {
      const searchable = searchKey(`${probe.farm} ${probe.plot} ${probe.crop} ${probe.name}`)
      if (query && !searchable.includes(query)) continue
      const farmAndCrop = joinLabelParts([probe.farm, probeCropLabel(probe)]) || probe.name
      groups.set(farmAndCrop, [...(groups.get(farmAndCrop) ?? []), probe])
    }

    return [...groups.entries()]
  }, [probes, search])

  useEffect(() => {
    if (!open) return

    const handlePointerDown = (event: PointerEvent) => {
      if (event.target instanceof Node && !rootRef.current?.contains(event.target)) {
        setOpen(false)
        setSearch('')
      }
    }
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      setOpen(false)
      setSearch('')
      triggerRef.current?.focus()
    }

    document.addEventListener('pointerdown', handlePointerDown)
    document.addEventListener('keydown', handleKeyDown)
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown)
      document.removeEventListener('keydown', handleKeyDown)
    }
  }, [open])

  useEffect(() => {
    if (open && showSearch) searchRef.current?.focus()
  }, [open, showSearch])

  const closeMenu = () => {
    setOpen(false)
    setSearch('')
  }

  const selectProbe = (probeId: string) => {
    onSelect(probeId)
    closeMenu()
    triggerRef.current?.focus()
  }

  const selectedLabel = selectedProbe
    ? joinLabelParts([selectedProbe.farm, probeCropLabel(selectedProbe), selectedProbe.name])
    : 'No hay parcelas disponibles'

  return (
    <div className="farm-parcel-control" ref={rootRef}>
      <button
        ref={triggerRef}
        type="button"
        className="farm-parcel-trigger"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={open ? 'farm-parcel-popover' : undefined}
        aria-label={`Cambiar finca o parcela activa. ${selectedLabel}`}
        title={selectedLabel}
        onClick={() => setOpen((isOpen) => !isOpen)}
      >
        <span className="farm-parcel-trigger-icon"><MapPin size={17} aria-hidden="true" /></span>
        <span className="farm-parcel-trigger-copy">
          <small>FINCA · CULTIVO ACTIVO</small>
          <strong title={selectedLabel}>
            {selectedProbe ? joinLabelParts([selectedProbe.farm, probeCropLabel(selectedProbe)]) : 'No hay sondas HydroBall'}
          </strong>
          {selectedProbe && <span title={selectedProbe.name}>{selectedProbe.name}</span>}
        </span>
        <ChevronDown className="farm-parcel-trigger-chevron" size={16} aria-hidden="true" />
      </button>

      {open && (
        <div className="farm-parcel-popover" id="farm-parcel-popover" role="dialog" aria-label="Seleccionar finca y parcela">
          <div className="farm-parcel-popover-heading">
            <div>
              <strong>Selecciona una sonda HydroBall</strong>
              <span>{probes.length} sondas disponibles</span>
            </div>
            <MapPin size={16} aria-hidden="true" />
          </div>
          {showSearch && (
            <label className="farm-parcel-search">
              <Search size={16} aria-hidden="true" />
              <input
                ref={searchRef}
                type="search"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder="Buscar finca, parcela o cultivo"
                aria-label="Buscar finca, parcela o cultivo"
              />
              <kbd>ESC</kbd>
            </label>
          )}
          <div className="farm-parcel-options" role="listbox" aria-label="Sondas HydroBall">
            {groupedProbes.length ? groupedProbes.map(([farmAndCrop, farmProbes]) => (
              <div className="farm-parcel-group" role="group" aria-label={farmAndCrop} key={farmAndCrop}>
                <div className="farm-parcel-group-label"><span>{farmAndCrop}</span><small>{farmProbes.length}</small></div>
                {farmProbes.map((probe) => {
                  const active = probe.id === selectedProbeId
                  const optionLabel = joinLabelParts([probe.farm, probeCropLabel(probe), probe.name])
                  return (
                    <button
                      type="button"
                      role="option"
                      aria-selected={active}
                      className={`farm-parcel-option${active ? ' is-selected' : ''}`}
                      key={probe.id}
                      title={optionLabel}
                      onClick={() => selectProbe(probe.id)}
                    >
                      <span className="farm-parcel-option-copy">
                        <strong>{probe.name}</strong>
                        <small>{probe.plot ? `${probe.plot} · ` : ''}ID ${probe.id}</small>
                      </span>
                      {active && <Check size={17} aria-hidden="true" />}
                    </button>
                  )
                })}
              </div>
            )) : (
              <div className="farm-parcel-no-results" role="status">
                No hay coincidencias. Prueba con otra finca, parcela o cultivo.
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  )
}
