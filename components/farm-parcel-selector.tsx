'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import { Check, ChevronDown, MapPin, Search } from 'lucide-react'
import type { HydroBallProbe } from '@/lib/smartsoil-data'
import { joinLabelParts, probeCropLabel } from '@/lib/display-labels'

type FarmParcelSelectorProps = {
  probes: HydroBallProbe[]
  selectedProbeId: string
  onSelect: (probeId: string) => void
  variant?: 'topbar' | 'sidebar'
}

function searchKey(value: string) {
  return value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLocaleLowerCase('es')
}

export function FarmParcelSelector({ probes, selectedProbeId, onSelect, variant = 'topbar' }: FarmParcelSelectorProps) {
  const popoverId = `farm-parcel-popover-${variant}`
  const [open, setOpen] = useState(false)
  const [search, setSearch] = useState('')
  const rootRef = useRef<HTMLDivElement>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const searchRef = useRef<HTMLInputElement>(null)
  const selectedProbe = probes.find((probe) => probe.id === selectedProbeId) ?? probes[0]
  const showSearch = probes.length > 3

  const groupedProbes = useMemo(() => {
    const query = searchKey(search.trim())
    const farms = new Map<string, Map<string, HydroBallProbe[]>>()

    for (const probe of probes) {
      const searchable = searchKey(`${probe.farm} ${probe.plot} ${probe.crop} ${probe.name}`)
      if (query && !searchable.includes(query)) continue
      const farm = probe.farm?.trim() || 'Sin finca'
      const plot = probe.plot?.trim() || 'Sin parcela'
      if (!farms.has(farm)) farms.set(farm, new Map())
      const plots = farms.get(farm)!
      plots.set(plot, [...(plots.get(plot) ?? []), probe])
    }

    return [...farms.entries()].map(([farm, plots]) => ({
      farm,
      count: [...plots.values()].reduce((total, list) => total + list.length, 0),
      plots: [...plots.entries()],
    }))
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
    <div className={`farm-parcel-control farm-parcel-control-${variant}`} ref={rootRef}>
      <button
        ref={triggerRef}
        type="button"
        className={`farm-parcel-trigger${variant === 'sidebar' ? ' farm-parcel-trigger-sidebar' : ''}`}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={open ? popoverId : undefined}
        aria-label={`Cambiar finca o parcela activa. ${selectedLabel}`}
        title={selectedLabel}
        onClick={() => setOpen((isOpen) => !isOpen)}
      >
        {variant === 'sidebar' ? (
          <>
            <span className="farm-card-head">
              <span className="farm-card-label"><MapPin size={14} aria-hidden="true" /> FINCA ACTIVA</span>
              <span className="farm-card-change">Cambiar <ChevronDown className="farm-parcel-trigger-chevron" size={14} aria-hidden="true" /></span>
            </span>
            {selectedProbe ? (
              <>
                <strong className="farm-card-name">{selectedProbe.farm || 'Sin finca'}</strong>
                <span className="farm-card-detail">{joinLabelParts([selectedProbe.plot, probeCropLabel(selectedProbe) !== selectedProbe.plot ? probeCropLabel(selectedProbe) : '']) || 'Sin parcela'}</span>
                <span className="farm-card-probe">Sonda {selectedProbe.name}</span>
              </>
            ) : <strong className="farm-card-name">No hay sondas HydroBall</strong>}
          </>
        ) : (
          <>
            <span className="farm-parcel-trigger-icon"><MapPin size={18} aria-hidden="true" /></span>
            <span className="farm-parcel-trigger-copy">
              <small>FINCA ACTIVA · TOCA PARA CAMBIAR</small>
              {selectedProbe ? (
                <span className="farm-parcel-breadcrumb" title={selectedLabel}>
                  <strong>{selectedProbe.farm || 'Sin finca'}</strong>
                  <i aria-hidden="true">›</i>
                  <span>{selectedProbe.plot || probeCropLabel(selectedProbe) || 'Sin parcela'}</span>
                  <i aria-hidden="true">›</i>
                  <span className="farm-parcel-breadcrumb-probe">{selectedProbe.name}</span>
                </span>
              ) : <strong>No hay sondas HydroBall</strong>}
            </span>
            <ChevronDown className="farm-parcel-trigger-chevron" size={16} aria-hidden="true" />
          </>
        )}
      </button>

      {open && (
        <div className="farm-parcel-popover" id={popoverId} role="dialog" aria-label="Seleccionar finca y parcela">
          <div className="farm-parcel-popover-heading">
            <div>
              <strong>Finca › parcela › sonda</strong>
              <span>{probes.length} sondas HydroBall disponibles</span>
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
            {groupedProbes.length ? groupedProbes.map(({ farm, count, plots }) => (
              <div className="farm-parcel-group" role="group" aria-label={farm} key={farm}>
                <div className="farm-parcel-group-label"><span>{farm}</span><small>{count} {count === 1 ? 'sonda' : 'sondas'}</small></div>
                {plots.map(([plot, plotProbes]) => (
                  <div className="farm-parcel-plot" key={`${farm}-${plot}`}>
                    <div className="farm-parcel-plot-label">{plot}</div>
                    {plotProbes.map((probe) => {
                      const active = probe.id === selectedProbeId
                      const optionLabel = joinLabelParts([probe.farm, probe.plot, probeCropLabel(probe), probe.name])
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
                          <span className="farm-parcel-option-dot" aria-hidden="true" />
                          <span className="farm-parcel-option-copy">
                            <strong>{probe.name}</strong>
                            <small>{joinLabelParts([probeCropLabel(probe), `ID ${probe.id}`])}</small>
                          </span>
                          {active ? <span className="farm-parcel-option-active"><Check size={15} aria-hidden="true" /> Activa</span> : <ChevronDown className="farm-parcel-option-arrow" size={15} aria-hidden="true" />}
                        </button>
                      )
                    })}
                  </div>
                ))}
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
