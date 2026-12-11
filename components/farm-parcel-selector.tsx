'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import { Check, ChevronDown, MapPin, Search } from 'lucide-react'
import type { HydroBallProbe } from '@/lib/smartsoil-data'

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
      groups.set(probe.farm, [...(groups.get(probe.farm) ?? []), probe])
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
    ? `${selectedProbe.farm} · ${selectedProbe.plot} · ${selectedProbe.crop} · ${selectedProbe.name}`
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
          <small>FINCA · PARCELA ACTIVA</small>
          <strong title={selectedLabel}>
            {selectedProbe ? <>{selectedProbe.farm}<i> · </i>{selectedProbe.plot}</> : 'No hay parcelas disponibles'}
          </strong>
          {selectedProbe && <span title={`${selectedProbe.crop} · ${selectedProbe.name}`}>{selectedProbe.crop} · {selectedProbe.name}</span>}
        </span>
        <ChevronDown className="farm-parcel-trigger-chevron" size={16} aria-hidden="true" />
      </button>

      {open && (
        <div className="farm-parcel-popover" id="farm-parcel-popover" role="dialog" aria-label="Seleccionar finca y parcela">
          <div className="farm-parcel-popover-heading">
            <div>
              <strong>Selecciona una parcela</strong>
              <span>{probes.length} parcelas disponibles</span>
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
          <div className="farm-parcel-options" role="listbox" aria-label="Parcelas">
            {groupedProbes.length ? groupedProbes.map(([farm, farmProbes]) => (
              <div className="farm-parcel-group" role="group" aria-label={farm} key={farm}>
                <div className="farm-parcel-group-label"><span>{farm}</span><small>{farmProbes.length}</small></div>
                {farmProbes.map((probe) => {
                  const active = probe.id === selectedProbeId
                  const optionLabel = `${probe.farm} · ${probe.plot} · ${probe.crop} · ${probe.name}`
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
                        <strong>{probe.plot}</strong>
                        <small>{probe.crop}<i> · </i>{probe.name}</small>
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
