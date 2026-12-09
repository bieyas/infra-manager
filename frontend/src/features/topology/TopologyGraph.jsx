import React, { useMemo, useState, useRef, useCallback } from 'react'
import {
  ZoomIn, ZoomOut, Maximize2, Server, Shield, Wifi,
  Router as RouterIcon, Cpu, HardDrive, Box,
} from 'lucide-react'
import StatusDot from '../../components/ui/StatusDot'
import clsx from 'clsx'

const NODE_W = 216
const NODE_H = 74
const H_GAP = 44
const V_GAP = 92
const PAD_X = 48
const PAD_Y = 44

const TYPE_ICONS = {
  ROUTER:   { icon: RouterIcon, color: 'text-violet-400',  border: 'border-violet-500/35' },
  OLT:      { icon: Cpu,        color: 'text-cyan-400',    border: 'border-cyan-500/35' },
  SWITCH:   { icon: Server,     color: 'text-emerald-400', border: 'border-emerald-500/35' },
  FIREWALL: { icon: Shield,     color: 'text-amber-400',   border: 'border-amber-500/35' },
  AP:       { icon: Wifi,       color: 'text-sky-400',     border: 'border-sky-500/35' },
  SERVER:   { icon: HardDrive,  color: 'text-indigo-400',  border: 'border-indigo-500/35' },
  ONU:      { icon: Box,        color: 'text-teal-400',    border: 'border-teal-500/35' },
  OTHER:    { icon: Box,        color: 'text-slate-400',   border: 'border-slate-500/35' },
}

function mapStatus(deviceStatus) {
  if (deviceStatus === 'ACTIVE') return 'online'
  if (deviceStatus === 'OFFLINE') return 'offline'
  if (deviceStatus === 'WARNING' || deviceStatus === 'MAINTENANCE') return 'warning'
  return 'unknown'
}

function edgeColor(status) {
  if (status === 'online') return '#10b981'
  if (status === 'offline') return '#ef4444'
  if (status === 'warning') return '#f59e0b'
  return '#64748b'
}

function computeHierarchyLayout(devices, links) {
  const linkedIds = new Set()
  const childrenByParent = new Map()
  const parentsByChild = new Map()

  for (const link of links) {
    linkedIds.add(link.fromDeviceId)
    linkedIds.add(link.toDeviceId)
    if (!childrenByParent.has(link.toDeviceId)) childrenByParent.set(link.toDeviceId, [])
    childrenByParent.get(link.toDeviceId).push(link.fromDeviceId)
    if (!parentsByChild.has(link.fromDeviceId)) parentsByChild.set(link.fromDeviceId, [])
    parentsByChild.get(link.fromDeviceId).push(link.toDeviceId)
  }

  const linkedDevices = devices.filter(d => linkedIds.has(d.id))
  if (linkedDevices.length === 0) {
    return { positions: new Map(), width: 640, height: 320 }
  }

  const roots = linkedDevices.filter(d => !parentsByChild.has(d.id))
  if (roots.length === 0) roots.push(linkedDevices[0])

  const levelOf = new Map()
  const queue = []
  for (const r of roots) {
    levelOf.set(r.id, 0)
    queue.push(r.id)
  }

  while (queue.length > 0) {
    const curr = queue.shift()
    const nextLevel = (levelOf.get(curr) ?? 0) + 1
    for (const childId of childrenByParent.get(curr) || []) {
      if (!levelOf.has(childId)) {
        levelOf.set(childId, nextLevel)
        queue.push(childId)
      }
    }
  }

  for (const d of linkedDevices) {
    if (!levelOf.has(d.id)) levelOf.set(d.id, 0)
  }

  const rows = new Map()
  for (const d of linkedDevices) {
    const lvl = levelOf.get(d.id) ?? 0
    if (!rows.has(lvl)) rows.set(lvl, [])
    rows.get(lvl).push(d)
  }

  const maxCols = Math.max(...Array.from(rows.values()).map(arr => arr.length), 1)
  const contentWidth = maxCols * NODE_W + Math.max(0, maxCols - 1) * H_GAP
  const totalWidth = Math.max(680, contentWidth + PAD_X * 2)
  const sortedLevels = Array.from(rows.keys()).sort((a, b) => a - b)
  const totalHeight = Math.max(
    360,
    sortedLevels.length * NODE_H + Math.max(0, sortedLevels.length - 1) * V_GAP + PAD_Y * 2
  )

  const positions = new Map()
  for (const lvl of sortedLevels) {
    const row = rows.get(lvl)
    const rowWidth = row.length * NODE_W + Math.max(0, row.length - 1) * H_GAP
    const startX = (totalWidth - rowWidth) / 2
    const y = PAD_Y + lvl * (NODE_H + V_GAP)
    row.forEach((dev, idx) => {
      positions.set(dev.id, {
        x: startX + idx * (NODE_W + H_GAP),
        y,
      })
    })
  }

  return { positions, width: totalWidth, height: totalHeight }
}

function collectReachable(startId, adjMap) {
  const visited = new Set()
  const queue = [startId]
  while (queue.length > 0) {
    const curr = queue.shift()
    for (const nxt of adjMap.get(curr) || []) {
      if (!visited.has(nxt) && nxt !== startId) {
        visited.add(nxt)
        queue.push(nxt)
      }
    }
  }
  return visited
}

export default function TopologyGraph({
  devices,
  links,
  selectedId,
  onSelect,
  linkHealthStatus,
}) {
  const containerRef = useRef(null)
  const [zoom, setZoom] = useState(1)
  const [pan, setPan] = useState({ x: 0, y: 0 })
  const [dragging, setDragging] = useState(false)
  const dragOrigin = useRef({ x: 0, y: 0, panX: 0, panY: 0 })

  const { positions, width, height } = useMemo(
    () => computeHierarchyLayout(devices, links),
    [devices, links]
  )

  const deviceMap = useMemo(() => new Map(devices.map(d => [d.id, d])), [devices])

  // Compute upstream & downstream impact paths from selectedId
  const { upstreamIds, downstreamIds, highlightedIds } = useMemo(() => {
    if (!selectedId || !positions.has(selectedId)) {
      return { upstreamIds: new Set(), downstreamIds: new Set(), highlightedIds: null }
    }
    const upAdj = new Map()
    const downAdj = new Map()
    for (const l of links) {
      if (!upAdj.has(l.fromDeviceId)) upAdj.set(l.fromDeviceId, [])
      upAdj.get(l.fromDeviceId).push(l.toDeviceId)
      if (!downAdj.has(l.toDeviceId)) downAdj.set(l.toDeviceId, [])
      downAdj.get(l.toDeviceId).push(l.fromDeviceId)
    }
    const up = collectReachable(selectedId, upAdj)
    const down = collectReachable(selectedId, downAdj)
    const all = new Set([selectedId, ...up, ...down])
    return { upstreamIds: up, downstreamIds: down, highlightedIds: all }
  }, [selectedId, links, positions])

  const resetView = useCallback(() => {
    setZoom(1)
    setPan({ x: 0, y: 0 })
  }, [])

  const handleWheel = useCallback((e) => {
    e.preventDefault()
    const delta = e.deltaY < 0 ? 0.1 : -0.1
    setZoom(z => Math.min(2, Math.max(0.45, Number((z + delta).toFixed(2)))))
  }, [])

  const handlePointerDown = (e) => {
    if (e.target.closest('[data-topo-node]') || e.target.closest('[data-topo-control]')) return
    setDragging(true)
    dragOrigin.current = { x: e.clientX, y: e.clientY, panX: pan.x, panY: pan.y }
  }

  const handlePointerMove = (e) => {
    if (!dragging) return
    setPan({
      x: dragOrigin.current.panX + (e.clientX - dragOrigin.current.x),
      y: dragOrigin.current.panY + (e.clientY - dragOrigin.current.y),
    })
  }

  const handlePointerUp = () => setDragging(false)

  if (positions.size === 0) {
    return (
      <div className="py-10 text-center text-xs text-muted">
        Belum ada link antar perangkat untuk ditampilkan dalam Graph View. Tambahkan link terlebih dahulu.
      </div>
    )
  }

  const selectedDevice = selectedId ? deviceMap.get(selectedId) : null

  return (
    <div className="space-y-2">
      <div
        ref={containerRef}
        onWheel={handleWheel}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerLeave={handlePointerUp}
        className={clsx(
          'relative w-full h-[460px] overflow-hidden rounded-lg border border-[var(--border)] bg-[var(--bg-secondary)] select-none',
          dragging ? 'cursor-grabbing' : 'cursor-grab'
        )}
        style={{
          backgroundImage: 'radial-gradient(circle, rgba(148,163,184,0.16) 1px, transparent 1px)',
          backgroundSize: '20px 20px',
        }}
      >
        {/* Top-left impact badge when a linked node is selected */}
        {selectedDevice && highlightedIds && (
          <div
            data-topo-control
            className="absolute top-3 left-3 z-10 flex flex-wrap items-center gap-2 rounded-lg border border-[var(--border)] bg-[var(--bg-card)]/90 backdrop-blur px-2.5 py-1.5 text-[11px]"
          >
            <span className="font-semibold text-primary">{selectedDevice.name}</span>
            <span className="text-muted">•</span>
            <span className="text-sky-400">Upstream: {upstreamIds.size}</span>
            <span className="text-muted">•</span>
            <span className={selectedDevice.status === 'OFFLINE' ? 'text-rose-400 font-medium' : 'text-emerald-400'}>
              Downstream terdampak: {downstreamIds.size}
            </span>
          </div>
        )}

        {/* Top-right zoom controls */}
        <div
          data-topo-control
          className="absolute top-3 right-3 z-10 flex items-center gap-1 rounded-lg border border-[var(--border)] bg-[var(--bg-card)]/90 backdrop-blur p-1"
        >
          <button
            type="button"
            onClick={() => setZoom(z => Math.min(2, Number((z + 0.15).toFixed(2))))}
            className="p-1.5 rounded hover:bg-[var(--bg-secondary)] text-secondary hover:text-primary"
            title="Perbesar"
          >
            <ZoomIn size={14} />
          </button>
          <span className="px-1.5 text-[10px] font-mono text-muted">{Math.round(zoom * 100)}%</span>
          <button
            type="button"
            onClick={() => setZoom(z => Math.max(0.45, Number((z - 0.15).toFixed(2))))}
            className="p-1.5 rounded hover:bg-[var(--bg-secondary)] text-secondary hover:text-primary"
            title="Perkecil"
          >
            <ZoomOut size={14} />
          </button>
          <button
            type="button"
            onClick={resetView}
            className="p-1.5 rounded hover:bg-[var(--bg-secondary)] text-secondary hover:text-primary"
            title="Reset posisi & zoom"
          >
            <Maximize2 size={14} />
          </button>
        </div>

        {/* Transformed Graph Layer */}
        <div
          className="origin-top-left transition-transform duration-75"
          style={{
            width,
            height,
            transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`,
          }}
        >
          {/* SVG Edges */}
          <svg width={width} height={height} className="absolute inset-0 pointer-events-none">
            {links.map(link => {
              const parentPos = positions.get(link.toDeviceId)
              const childPos = positions.get(link.fromDeviceId)
              if (!parentPos || !childPos) return null

              const x1 = parentPos.x + NODE_W / 2
              const y1 = parentPos.y + NODE_H
              const x2 = childPos.x + NODE_W / 2
              const y2 = childPos.y
              const midY = (y1 + y2) / 2
              const pathD = `M ${x1} ${y1} C ${x1} ${midY}, ${x2} ${midY}, ${x2} ${y2}`

              const st = linkHealthStatus(link)
              const color = edgeColor(st)
              const inHighlight = !highlightedIds || (
                highlightedIds.has(link.fromDeviceId) &&
                highlightedIds.has(link.toDeviceId) &&
                (link.fromDeviceId === selectedId || link.toDeviceId === selectedId ||
                  (upstreamIds.has(link.fromDeviceId) && upstreamIds.has(link.toDeviceId)) ||
                  (downstreamIds.has(link.fromDeviceId) && downstreamIds.has(link.toDeviceId)))
              )

              const labelX = (x1 + x2) / 2
              const labelY = midY

              return (
                <g key={link.id} opacity={inHighlight ? 1 : 0.18}>
                  <path
                    d={pathD}
                    fill="none"
                    stroke={color}
                    strokeWidth={inHighlight && highlightedIds ? 2.5 : 1.75}
                    strokeDasharray={st === 'offline' ? '6 4' : undefined}
                  />
                  <circle cx={x1} cy={y1} r={3} fill={color} />
                  <circle cx={x2} cy={y2} r={3} fill={color} />
                  <g transform={`translate(${labelX}, ${labelY})`}>
                    <rect
                      x={-54}
                      y={-10}
                      width={108}
                      height={20}
                      rx={5}
                      fill="var(--bg-card)"
                      stroke="var(--border)"
                    />
                    <text
                      textAnchor="middle"
                      dominantBaseline="central"
                      fill="var(--text-secondary)"
                      fontSize="9.5"
                      fontFamily="monospace"
                    >
                      {`${link.toPort} ↔ ${link.fromPort}`.slice(0, 18)}
                    </text>
                  </g>
                </g>
              )
            })}
          </svg>

          {/* Device Nodes */}
          {Array.from(positions.entries()).map(([id, pos]) => {
            const dev = deviceMap.get(id)
            if (!dev) return null
            const meta = TYPE_ICONS[dev.type] || TYPE_ICONS.OTHER
            const Icon = meta.icon
            const st = mapStatus(dev.status)
            const isSelected = selectedId === id
            const isDownstreamAffected = downstreamIds.has(id) && selectedDevice?.status === 'OFFLINE'
            const dimmed = highlightedIds && !highlightedIds.has(id)

            return (
              <div
                key={id}
                data-topo-node
                role="button"
                tabIndex={0}
                onClick={() => onSelect(id)}
                onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onSelect(id) } }}
                style={{ left: pos.x, top: pos.y, width: NODE_W, height: NODE_H }}
                className={clsx(
                  'absolute rounded-lg border bg-[var(--bg-card)] px-3 py-2 flex items-center gap-2.5 cursor-pointer transition-all shadow-sm',
                  meta.border,
                  isSelected && 'ring-2 ring-[var(--accent)] shadow-lg',
                  isDownstreamAffected && !isSelected && 'ring-2 ring-rose-500/70',
                  dimmed ? 'opacity-25' : 'hover:brightness-110'
                )}
              >
                <div className="w-8 h-8 rounded-md bg-[var(--bg-secondary)] flex items-center justify-center shrink-0">
                  <Icon size={15} className={meta.color} />
                </div>
                <div className="flex-1 min-w-0">
                  <div className="flex items-center justify-between gap-1">
                    <p className="text-xs font-semibold text-primary truncate">{dev.name}</p>
                    <StatusDot status={st} pulse={st === 'online'} size="sm" />
                  </div>
                  <p className="text-[10px] font-mono text-muted truncate">{dev.ip}</p>
                  <p className="text-[10px] text-muted truncate">
                    {dev.type}
                    {dev.probeLatency != null ? ` • ${dev.probeLatency} ms` : ''}
                  </p>
                </div>
              </div>
            )
          })}
        </div>
      </div>

      {/* Legend */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-muted px-1">
        <div className="flex flex-wrap items-center gap-3">
          <span className="inline-flex items-center gap-1.5">
            <span className="w-3 h-0.5 bg-emerald-500 inline-block" /> Link Normal
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-3 h-0.5 bg-amber-500 inline-block" /> Warning
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-3 h-0.5 border-t-2 border-dashed border-red-500 inline-block" /> Putus / Offline
          </span>
        </div>
        <span>Scroll untuk zoom • Drag kanvas untuk geser • Klik node untuk highlight jalur</span>
      </div>
    </div>
  )
}
