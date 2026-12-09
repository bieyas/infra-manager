import React, { useState, useEffect, useMemo, useCallback } from 'react'
import { useNavigate } from 'react-router-dom'
import {
  Server, Shield, Wifi, Router as RouterIcon, Cpu, HardDrive, Box,
  ChevronDown, ChevronUp, Link2, RefreshCw, Plus, Trash2, Search,
  ExternalLink, Activity, Unlink, X, GitFork, ListTree,
} from 'lucide-react'
import Card, { CardHeader, CardBody } from '../components/ui/Card'
import StatusDot from '../components/ui/StatusDot'
import Badge from '../components/ui/Badge'
import Button from '../components/ui/Button'
import Input from '../components/ui/Input'
import TopologyGraph from '../features/topology/TopologyGraph'
import { api } from '../lib/api'
import { useAuth } from '../context/AuthContext'
import { useToast } from '../context/ToastContext'
import clsx from 'clsx'

const TYPE_META = {
  ROUTER:   { icon: RouterIcon, color: 'text-violet-400',  bg: 'bg-violet-500/10 border-violet-500/20',  label: 'Router' },
  OLT:      { icon: Cpu,        color: 'text-cyan-400',    bg: 'bg-cyan-500/10 border-cyan-500/20',      label: 'OLT' },
  SWITCH:   { icon: Server,     color: 'text-emerald-400', bg: 'bg-emerald-500/10 border-emerald-500/20',label: 'Switch' },
  FIREWALL: { icon: Shield,     color: 'text-amber-400',   bg: 'bg-amber-500/10 border-amber-500/20',    label: 'Firewall' },
  AP:       { icon: Wifi,       color: 'text-sky-400',     bg: 'bg-sky-500/10 border-sky-500/20',        label: 'Access Point' },
  SERVER:   { icon: HardDrive,  color: 'text-indigo-400',  bg: 'bg-indigo-500/10 border-indigo-500/20',  label: 'Server' },
  ONU:      { icon: Box,        color: 'text-teal-400',    bg: 'bg-teal-500/10 border-teal-500/20',      label: 'ONU' },
  OTHER:    { icon: Box,        color: 'text-slate-400',   bg: 'bg-slate-500/10 border-slate-500/20',    label: 'Lainnya' },
}

const LINK_TYPES = ['fiber', 'sfp', 'copper', 'uplink', 'wireless']

function mapStatus(deviceStatus) {
  if (deviceStatus === 'ACTIVE') return 'online'
  if (deviceStatus === 'OFFLINE') return 'offline'
  if (deviceStatus === 'WARNING' || deviceStatus === 'MAINTENANCE') return 'warning'
  return 'unknown'
}

function linkHealthStatus(link) {
  const from = mapStatus(link.fromDevice?.status)
  const to   = mapStatus(link.toDevice?.status)
  if (from === 'offline' || to === 'offline') return 'offline'
  if (from === 'warning' || to === 'warning') return 'warning'
  if (from === 'online' && to === 'online') return 'online'
  return 'unknown'
}

function formatLatency(ms) {
  if (ms === null || ms === undefined) return '—'
  return `${ms} ms`
}

function TopoNode({
  device,
  parentLink,
  childrenByParent,
  deviceMap,
  depth = 0,
  expandedState,
  toggleExpand,
  selectedId,
  onSelect,
  ancestors = new Set(),
}) {
  const meta = TYPE_META[device.type] || TYPE_META.OTHER
  const Icon = meta.icon
  const status = mapStatus(device.status)
  const childEntries = (childrenByParent.get(device.id) || []).filter(
    entry => !ancestors.has(entry.device.id)
  )
  const hasChildren = childEntries.length > 0
  const expanded = expandedState[device.id] !== false
  const isSelected = selectedId === device.id
  const nextAncestors = new Set(ancestors)
  nextAncestors.add(device.id)

  return (
    <div className={depth > 0 ? 'ml-4 md:ml-7 border-l border-[var(--border)] pl-3.5' : ''}>
      <div
        role="button"
        tabIndex={0}
        onClick={() => onSelect(device.id)}
        onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onSelect(device.id) } }}
        className={clsx(
          'flex items-center gap-2.5 p-2.5 rounded-lg border cursor-pointer transition-all mb-1.5',
          meta.bg,
          isSelected
            ? 'ring-2 ring-[var(--accent)] brightness-110'
            : 'hover:brightness-110'
        )}
      >
        <div className="w-7 h-7 rounded-md flex items-center justify-center bg-[var(--bg-card)] shrink-0">
          <Icon size={14} className={meta.color} />
        </div>

        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-1.5 flex-wrap">
            <p className="text-xs font-semibold text-primary leading-tight truncate">{device.name}</p>
            <span className="text-[9px] font-mono uppercase px-1.5 py-0.2 rounded bg-[var(--bg-card)] text-muted">
              {device.type}
            </span>
            {device._count?.alerts > 0 && (
              <Badge variant="critical" className="text-[9px] px-1 py-0">
                {device._count.alerts} alert
              </Badge>
            )}
          </div>
          <div className="flex items-center gap-2 flex-wrap mt-0.5">
            <span className="text-[10px] font-mono text-muted">{device.ip}</span>
            {device.model && (
              <span className="text-[10px] text-muted truncate">• {device.model}</span>
            )}
            {parentLink && (
              <span className="text-[10px] font-mono text-secondary bg-[var(--bg-card)] px-1.5 py-0.2 rounded">
                {parentLink.fromPort} → {parentLink.toPort}
                {parentLink.linkType ? ` (${parentLink.linkType})` : ''}
              </span>
            )}
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {device.probeLatency != null && (
            <span className="hidden sm:inline text-[10px] font-mono text-muted">
              {device.probeLatency} ms
            </span>
          )}
          <StatusDot status={status} pulse={status === 'online'} />
          {hasChildren && (
            <button
              type="button"
              aria-label={expanded ? 'Collapse children' : 'Expand children'}
              onClick={e => { e.stopPropagation(); toggleExpand(device.id) }}
              className="p-1 rounded hover:bg-[var(--bg-card)] text-muted"
            >
              {expanded ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
            </button>
          )}
        </div>
      </div>

      {hasChildren && expanded && (
        <div className="space-y-0">
          {childEntries.map(entry => {
            const child = deviceMap.get(entry.device.id)
            if (!child) return null
            return (
              <TopoNode
                key={`${device.id}-${entry.link.id}`}
                device={child}
                parentLink={entry.link}
                childrenByParent={childrenByParent}
                deviceMap={deviceMap}
                depth={depth + 1}
                expandedState={expandedState}
                toggleExpand={toggleExpand}
                selectedId={selectedId}
                onSelect={onSelect}
                ancestors={nextAncestors}
              />
            )
          })}
        </div>
      )}
    </div>
  )
}

export default function Topology() {
  const navigate = useNavigate()
  const { user } = useAuth()
  const toast = useToast()
  const canEdit = user?.role === 'ADMIN' || user?.role === 'TECHNICIAN'

  const [data, setData] = useState({ devices: [], links: [], summary: null })
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [expanded, setExpanded] = useState({})
  const [selectedId, setSelectedId] = useState(null)
  const [search, setSearch] = useState('')
  const [typeFilter, setTypeFilter] = useState('ALL')
  const [viewMode, setViewMode] = useState('graph')
  const [probingId, setProbingId] = useState(null)

  // Add link modal state
  const [linkModalOpen, setLinkModalOpen] = useState(false)
  const [savingLink, setSavingLink] = useState(false)
  const [linkForm, setLinkForm] = useState({
    fromDeviceId: '',
    fromPort: '',
    toDeviceId: '',
    toPort: '',
    linkType: 'fiber',
    description: '',
  })

  const loadTopology = useCallback(async (isRefresh = false) => {
    if (isRefresh) setRefreshing(true)
    else setLoading(true)
    try {
      const res = await api.get('/topology')
      setData(res)
      setSelectedId(prev => (prev && res.devices.some(d => d.id === prev) ? prev : res.devices[0]?.id || null))
    } catch (err) {
      toast.error(err.message || 'Gagal memuat topologi jaringan')
    } finally {
      setLoading(false)
      setRefreshing(false)
    }
  }, [toast])

  useEffect(() => {
    loadTopology(false)
  }, [loadTopology])

  const toggleExpand = id => {
    setExpanded(prev => ({ ...prev, [id]: prev[id] === false }))
  }

  const deviceMap = useMemo(
    () => new Map(data.devices.map(d => [d.id, d])),
    [data.devices]
  )

  const filteredDevices = useMemo(() => {
    const q = search.trim().toLowerCase()
    return data.devices.filter(d => {
      if (typeFilter !== 'ALL' && d.type !== typeFilter) return false
      if (!q) return true
      return (
        d.name.toLowerCase().includes(q) ||
        d.ip.toLowerCase().includes(q) ||
        (d.model || '').toLowerCase().includes(q) ||
        (d.vendor || '').toLowerCase().includes(q)
      )
    })
  }, [data.devices, search, typeFilter])

  const filteredIdSet = useMemo(
    () => new Set(filteredDevices.map(d => d.id)),
    [filteredDevices]
  )

  // Build parent -> children map from DeviceLink (toDevice = upstream parent, fromDevice = downstream child)
  const { rootDevices, childrenByParent, unlinkedDevices } = useMemo(() => {
    const hasParent = new Set()
    const hasAnyLink = new Set()
    const childrenMap = new Map()

    for (const link of data.links) {
      hasParent.add(link.fromDeviceId)
      hasAnyLink.add(link.fromDeviceId)
      hasAnyLink.add(link.toDeviceId)

      const childDevice = deviceMap.get(link.fromDeviceId)
      if (!childDevice) continue
      if (!childrenMap.has(link.toDeviceId)) childrenMap.set(link.toDeviceId, [])
      childrenMap.get(link.toDeviceId).push({ device: childDevice, link })
    }

    const roots = []
    const unlinked = []
    for (const d of filteredDevices) {
      if (!hasAnyLink.has(d.id)) {
        unlinked.push(d)
      } else if (!hasParent.has(d.id)) {
        roots.push(d)
      }
    }

    // Fallback if all linked devices form a cycle (none without parent)
    if (roots.length === 0 && data.links.length > 0) {
      for (const d of filteredDevices) {
        if (hasAnyLink.has(d.id)) {
          roots.push(d)
          break
        }
      }
    }

    return { rootDevices: roots, childrenByParent: childrenMap, unlinkedDevices: unlinked }
  }, [data.links, filteredDevices, deviceMap])

  const visibleLinks = useMemo(() => {
    if (!search.trim() && typeFilter === 'ALL') return data.links
    return data.links.filter(
      l => filteredIdSet.has(l.fromDeviceId) || filteredIdSet.has(l.toDeviceId)
    )
  }, [data.links, filteredIdSet, search, typeFilter])

  const selectedDevice = selectedId ? deviceMap.get(selectedId) : null
  const selectedUplinks = useMemo(
    () => data.links.filter(l => l.fromDeviceId === selectedId),
    [data.links, selectedId]
  )
  const selectedDownlinks = useMemo(
    () => data.links.filter(l => l.toDeviceId === selectedId),
    [data.links, selectedId]
  )

  const openAddLinkModal = (presetFromId = '') => {
    const defaultFrom = presetFromId || selectedId || data.devices[0]?.id || ''
    const defaultTo = data.devices.find(d => d.id !== defaultFrom)?.id || ''
    setLinkForm({
      fromDeviceId: defaultFrom,
      fromPort: '',
      toDeviceId: defaultTo,
      toPort: '',
      linkType: 'fiber',
      description: '',
    })
    setLinkModalOpen(true)
  }

  const handleCreateLink = async (e) => {
    e.preventDefault()
    if (!linkForm.fromDeviceId || !linkForm.toDeviceId || !linkForm.fromPort.trim() || !linkForm.toPort.trim()) {
      toast.error('Perangkat asal, port asal, perangkat uplink, dan port uplink wajib diisi')
      return
    }
    if (linkForm.fromDeviceId === linkForm.toDeviceId) {
      toast.error('Perangkat asal dan perangkat uplink tidak boleh sama')
      return
    }
    setSavingLink(true)
    try {
      await api.post(`/devices/${linkForm.fromDeviceId}/links`, {
        fromPort: linkForm.fromPort.trim(),
        toDeviceId: linkForm.toDeviceId,
        toPort: linkForm.toPort.trim(),
        linkType: linkForm.linkType || null,
        description: linkForm.description.trim() || null,
      })
      toast.success('Link topologi berhasil ditambahkan')
      setLinkModalOpen(false)
      await loadTopology(true)
    } catch (err) {
      toast.error(err.message || 'Gagal menambahkan link')
    } finally {
      setSavingLink(false)
    }
  }

  const handleDeleteLink = async (link) => {
    try {
      await api.delete(`/devices/${link.fromDeviceId}/links/${link.id}`)
      toast.success('Link berhasil dihapus')
      await loadTopology(true)
    } catch (err) {
      toast.error(err.message || 'Gagal menghapus link')
    }
  }

  const handleProbeDevice = async (deviceId) => {
    setProbingId(deviceId)
    try {
      await api.post(`/devices/${deviceId}/probe`, {})
      toast.success('Probe perangkat selesai')
      await loadTopology(true)
    } catch (err) {
      toast.error(err.message || 'Gagal melakukan probe perangkat')
    } finally {
      setProbingId(null)
    }
  }

  const fromDeviceInterfaces = deviceMap.get(linkForm.fromDeviceId)?.interfaces || []
  const toDeviceInterfaces = deviceMap.get(linkForm.toDeviceId)?.interfaces || []
  const summary = data.summary || {
    totalDevices: data.devices.length,
    onlineDevices: 0,
    offlineDevices: 0,
    warningDevices: 0,
    totalLinks: data.links.length,
    unlinkedCount: 0,
  }

  return (
    <div className="p-3 md:p-4 space-y-4 animate-fade-in">
      {/* Top Summary & Controls */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant="info">{summary.totalDevices} Perangkat</Badge>
          <Badge variant="online">{summary.onlineDevices} Online</Badge>
          {summary.offlineDevices > 0 && (
            <Badge variant="offline">{summary.offlineDevices} Offline</Badge>
          )}
          <Badge variant="accent">{summary.totalLinks} Link</Badge>
          {summary.unlinkedCount > 0 && (
            <Badge variant="warning">{summary.unlinkedCount} Belum Terhubung</Badge>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            icon={RefreshCw}
            loading={refreshing}
            onClick={() => loadTopology(true)}
          >
            Refresh
          </Button>
          {canEdit && (
            <Button
              variant="primary"
              size="sm"
              icon={Plus}
              onClick={() => openAddLinkModal()}
              disabled={data.devices.length < 2}
            >
              Tambah Link
            </Button>
          )}
        </div>
      </div>

      {/* Filter Bar */}
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative flex-1 min-w-[200px] max-w-xs">
          <Search size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-muted pointer-events-none" />
          <Input
            value={search}
            onChange={e => setSearch(e.target.value)}
            placeholder="Cari perangkat, IP, model..."
            className="pl-8 text-xs"
          />
        </div>
        <div className="flex flex-wrap items-center gap-1">
          {['ALL', 'ROUTER', 'OLT', 'SWITCH', 'FIREWALL', 'AP', 'SERVER'].map(t => (
            <button
              key={t}
              type="button"
              onClick={() => setTypeFilter(t)}
              className={clsx(
                'px-2.5 py-1 rounded-md text-[11px] font-medium transition-colors',
                typeFilter === t
                  ? 'bg-[var(--accent)] text-white'
                  : 'bg-[var(--bg-secondary)] text-secondary hover:text-primary border border-[var(--border)]'
              )}
            >
              {t === 'ALL' ? 'Semua' : t}
            </button>
          ))}
        </div>
      </div>

      {/* Main Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        {/* Topology Tree & Unlinked Devices */}
        <div className="lg:col-span-2 space-y-4">
          <Card>
            <CardHeader className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="text-sm font-semibold text-primary">
                  {viewMode === 'graph' ? 'Diagram Topologi Interaktif' : 'Hierarki Topologi Perangkat'}
                </span>
                <Badge variant="online">Live DB</Badge>
              </div>
              <div className="flex items-center gap-1 rounded-lg border border-[var(--border)] bg-[var(--bg-secondary)] p-0.5">
                <button
                  type="button"
                  onClick={() => setViewMode('graph')}
                  className={clsx(
                    'inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-[11px] font-medium transition-colors',
                    viewMode === 'graph'
                      ? 'bg-[var(--accent)] text-white'
                      : 'text-secondary hover:text-primary'
                  )}
                >
                  <GitFork size={12} />
                  Graph
                </button>
                <button
                  type="button"
                  onClick={() => setViewMode('tree')}
                  className={clsx(
                    'inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-[11px] font-medium transition-colors',
                    viewMode === 'tree'
                      ? 'bg-[var(--accent)] text-white'
                      : 'text-secondary hover:text-primary'
                  )}
                >
                  <ListTree size={12} />
                  Tree
                </button>
              </div>
            </CardHeader>
            <CardBody className="overflow-x-auto">
              {loading ? (
                <p className="text-xs text-muted py-4">Memuat topologi perangkat...</p>
              ) : viewMode === 'graph' ? (
                <TopologyGraph
                  devices={filteredDevices}
                  links={visibleLinks}
                  selectedId={selectedId}
                  onSelect={setSelectedId}
                  linkHealthStatus={linkHealthStatus}
                />
              ) : rootDevices.length === 0 ? (
                <div className="py-6 text-center space-y-2">
                  <p className="text-xs text-muted">
                    {data.links.length === 0
                      ? 'Belum ada link antar perangkat. Klik "Tambah Link" untuk menyusun hierarki topologi.'
                      : 'Tidak ada perangkat yang cocok dengan filter.'}
                  </p>
                </div>
              ) : (
                rootDevices.map(root => (
                  <TopoNode
                    key={root.id}
                    device={root}
                    parentLink={null}
                    childrenByParent={childrenByParent}
                    deviceMap={deviceMap}
                    depth={0}
                    expandedState={expanded}
                    toggleExpand={toggleExpand}
                    selectedId={selectedId}
                    onSelect={setSelectedId}
                  />
                ))
              )}
            </CardBody>
          </Card>

          {unlinkedDevices.length > 0 && (
            <Card>
              <CardHeader className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Unlink size={14} className="text-amber-400" />
                  <span className="text-sm font-semibold text-primary">
                    Perangkat Belum Terhubung ({unlinkedDevices.length})
                  </span>
                </div>
              </CardHeader>
              <CardBody className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {unlinkedDevices.map(device => {
                  const meta = TYPE_META[device.type] || TYPE_META.OTHER
                  const Icon = meta.icon
                  const st = mapStatus(device.status)
                  return (
                    <div
                      key={device.id}
                      onClick={() => setSelectedId(device.id)}
                      className={clsx(
                        'flex items-center justify-between gap-2 p-2.5 rounded-lg border cursor-pointer transition-all',
                        meta.bg,
                        selectedId === device.id ? 'ring-2 ring-[var(--accent)]' : 'hover:brightness-110'
                      )}
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <Icon size={14} className={meta.color} />
                        <div className="min-w-0">
                          <p className="text-xs font-semibold text-primary truncate">{device.name}</p>
                          <p className="text-[10px] font-mono text-muted truncate">
                            {device.ip} • {device.type}
                          </p>
                        </div>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <StatusDot status={st} pulse={st === 'online'} />
                        {canEdit && data.devices.length >= 2 && (
                          <button
                            type="button"
                            onClick={e => { e.stopPropagation(); openAddLinkModal(device.id) }}
                            className="text-[10px] px-2 py-1 rounded bg-[var(--bg-card)] text-secondary hover:text-primary border border-[var(--border)]"
                          >
                            Hubungkan
                          </button>
                        )}
                      </div>
                    </div>
                  )
                })}
              </CardBody>
            </Card>
          )}
        </div>

        {/* Right Column: Selected Node Details + Links List */}
        <div className="space-y-4">
          {selectedDevice && (
            <Card>
              <CardHeader className="flex items-center justify-between">
                <span className="text-sm font-semibold text-primary truncate">
                  {selectedDevice.name}
                </span>
                <Badge variant={mapStatus(selectedDevice.status)}>
                  {selectedDevice.status}
                </Badge>
              </CardHeader>
              <CardBody className="space-y-3 text-xs">
                <div className="grid grid-cols-2 gap-2 rounded-lg bg-[var(--bg-secondary)] border border-[var(--border)] p-2.5">
                  <div>
                    <p className="text-[10px] text-muted">IP Address</p>
                    <p className="font-mono text-primary">{selectedDevice.ip}</p>
                  </div>
                  <div>
                    <p className="text-[10px] text-muted">Tipe / Vendor</p>
                    <p className="text-primary truncate">
                      {selectedDevice.type} {selectedDevice.vendor ? `• ${selectedDevice.vendor}` : ''}
                    </p>
                  </div>
                  <div>
                    <p className="text-[10px] text-muted">Latency Probe</p>
                    <p className="font-mono text-primary">{formatLatency(selectedDevice.probeLatency)}</p>
                  </div>
                  <div>
                    <p className="text-[10px] text-muted">CPU / RAM</p>
                    <p className="font-mono text-primary">
                      {selectedDevice.cpuPct != null ? `${Math.round(selectedDevice.cpuPct)}%` : '—'}
                      {' / '}
                      {selectedDevice.memPct != null ? `${Math.round(selectedDevice.memPct)}%` : '—'}
                    </p>
                  </div>
                  <div>
                    <p className="text-[10px] text-muted">Interface</p>
                    <p className="font-mono text-primary">{selectedDevice.interfaces?.length || 0}</p>
                  </div>
                  <div>
                    <p className="text-[10px] text-muted">Pelanggan / ODP</p>
                    <p className="font-mono text-primary">
                      {selectedDevice._count?.sourcedCustomers || 0} / {selectedDevice._count?.odps || 0}
                    </p>
                  </div>
                </div>

                {/* Uplinks & Downlinks for selected device */}
                {(selectedUplinks.length > 0 || selectedDownlinks.length > 0) && (
                  <div className="space-y-1.5">
                    {selectedUplinks.map(l => (
                      <div key={l.id} className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded bg-[var(--bg-secondary)] border border-[var(--border)]">
                        <div className="min-w-0">
                          <p className="text-[10px] text-muted">Uplink</p>
                          <p className="text-[11px] font-mono text-primary truncate">
                            {l.fromPort} → {l.toDevice?.name} ({l.toPort})
                          </p>
                        </div>
                        {canEdit && (
                          <button
                            type="button"
                            onClick={() => handleDeleteLink(l)}
                            className="p-1 text-rose-400 hover:bg-rose-500/10 rounded"
                            title="Hapus link"
                          >
                            <Trash2 size={12} />
                          </button>
                        )}
                      </div>
                    ))}
                    {selectedDownlinks.map(l => (
                      <div key={l.id} className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded bg-[var(--bg-secondary)] border border-[var(--border)]">
                        <div className="min-w-0">
                          <p className="text-[10px] text-muted">Downlink</p>
                          <p className="text-[11px] font-mono text-primary truncate">
                            {l.fromDevice?.name} ({l.fromPort}) → {l.toPort}
                          </p>
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <Button
                    variant="outline"
                    size="sm"
                    icon={Activity}
                    loading={probingId === selectedDevice.id}
                    onClick={() => handleProbeDevice(selectedDevice.id)}
                  >
                    Probe
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    icon={ExternalLink}
                    onClick={() => navigate(`/devices/${selectedDevice.id}`)}
                  >
                    Detail Device
                  </Button>
                  {canEdit && data.devices.length >= 2 && (
                    <Button
                      variant="primary"
                      size="sm"
                      icon={Plus}
                      onClick={() => openAddLinkModal(selectedDevice.id)}
                    >
                      Uplink
                    </Button>
                  )}
                </div>
              </CardBody>
            </Card>
          )}

          {/* Links List */}
          <Card>
            <CardHeader className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Link2 size={14} className="accent-text" />
                <span className="text-sm font-semibold text-primary">
                  Links ({visibleLinks.length})
                </span>
              </div>
            </CardHeader>
            <CardBody className="space-y-1.5 p-0 pb-3 max-h-[420px] overflow-y-auto">
              {visibleLinks.length === 0 ? (
                <p className="text-xs text-muted px-4 py-3">Belum ada link antar perangkat.</p>
              ) : (
                visibleLinks.map(link => {
                  const st = linkHealthStatus(link)
                  return (
                    <div
                      key={link.id}
                      className="flex items-center gap-2 px-4 py-2 hover:bg-[var(--accent-glow)] transition-colors"
                    >
                      <StatusDot status={st} size="sm" />
                      <div className="flex-1 min-w-0">
                        <p className="text-[11px] font-medium text-primary truncate">
                          {link.fromDevice?.name} → {link.toDevice?.name}
                        </p>
                        <p className="text-[10px] text-muted font-mono truncate">
                          {link.fromPort} ↔ {link.toPort}
                          {link.linkType ? ` • ${link.linkType}` : ''}
                        </p>
                      </div>
                      <Badge variant={st === 'unknown' ? 'neutral' : st}>{st}</Badge>
                      {canEdit && (
                        <button
                          type="button"
                          onClick={() => handleDeleteLink(link)}
                          className="p-1 text-muted hover:text-rose-400 rounded"
                          title="Hapus link"
                        >
                          <Trash2 size={12} />
                        </button>
                      )}
                    </div>
                  )
                })
              )}
            </CardBody>
          </Card>
        </div>
      </div>

      {/* Add Link Modal */}
      {linkModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
          <div className="w-full max-w-md rounded-xl border border-[var(--border)] bg-[var(--bg-card)] shadow-2xl">
            <div className="flex items-center justify-between px-4 py-3 border-b border-[var(--border)]">
              <div className="flex items-center gap-2">
                <Link2 size={15} className="accent-text" />
                <h3 className="text-sm font-semibold text-primary">Tambah Link Uplink Perangkat</h3>
              </div>
              <button
                type="button"
                onClick={() => setLinkModalOpen(false)}
                className="p-1 rounded hover:bg-[var(--bg-secondary)] text-muted"
              >
                <X size={15} />
              </button>
            </div>

            <form onSubmit={handleCreateLink} className="p-4 space-y-3 text-xs">
              <div className="space-y-1">
                <label className="font-medium text-secondary">Perangkat Downstream (Asal)</label>
                <select
                  value={linkForm.fromDeviceId}
                  onChange={e => setLinkForm(f => ({ ...f, fromDeviceId: e.target.value, fromPort: '' }))}
                  className="w-full px-3 py-2 rounded-lg border border-[var(--border)] bg-[var(--bg-secondary)] text-primary"
                >
                  {data.devices.map(d => (
                    <option key={d.id} value={d.id}>{d.name} ({d.ip})</option>
                  ))}
                </select>
              </div>

              <div className="space-y-1">
                <label className="font-medium text-secondary">Port Asal</label>
                <Input
                  list="from-ports-list"
                  value={linkForm.fromPort}
                  onChange={e => setLinkForm(f => ({ ...f, fromPort: e.target.value }))}
                  placeholder="Contoh: ether1, sfp-sfpplus1, GE0/0/1"
                />
                <datalist id="from-ports-list">
                  {fromDeviceInterfaces.map(i => (
                    <option key={i.id} value={i.name} />
                  ))}
                </datalist>
              </div>

              <div className="space-y-1">
                <label className="font-medium text-secondary">Perangkat Upstream (Parent / Uplink)</label>
                <select
                  value={linkForm.toDeviceId}
                  onChange={e => setLinkForm(f => ({ ...f, toDeviceId: e.target.value, toPort: '' }))}
                  className="w-full px-3 py-2 rounded-lg border border-[var(--border)] bg-[var(--bg-secondary)] text-primary"
                >
                  {data.devices
                    .filter(d => d.id !== linkForm.fromDeviceId)
                    .map(d => (
                      <option key={d.id} value={d.id}>{d.name} ({d.ip})</option>
                    ))}
                </select>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div className="space-y-1">
                  <label className="font-medium text-secondary">Port Uplink</label>
                  <Input
                    list="to-ports-list"
                    value={linkForm.toPort}
                    onChange={e => setLinkForm(f => ({ ...f, toPort: e.target.value }))}
                    placeholder="Contoh: ether2, SFP1/0"
                  />
                  <datalist id="to-ports-list">
                    {toDeviceInterfaces.map(i => (
                      <option key={i.id} value={i.name} />
                    ))}
                  </datalist>
                </div>

                <div className="space-y-1">
                  <label className="font-medium text-secondary">Tipe Link</label>
                  <select
                    value={linkForm.linkType}
                    onChange={e => setLinkForm(f => ({ ...f, linkType: e.target.value }))}
                    className="w-full px-3 py-2 rounded-lg border border-[var(--border)] bg-[var(--bg-secondary)] text-primary"
                  >
                    {LINK_TYPES.map(t => (
                      <option key={t} value={t}>{t}</option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="space-y-1">
                <label className="font-medium text-secondary">Keterangan (Opsional)</label>
                <Input
                  value={linkForm.description}
                  onChange={e => setLinkForm(f => ({ ...f, description: e.target.value }))}
                  placeholder="Contoh: Trunk OLT JGRT ke Core Router"
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-2">
                <Button type="button" variant="outline" size="sm" onClick={() => setLinkModalOpen(false)}>
                  Batal
                </Button>
                <Button type="submit" variant="primary" size="sm" loading={savingLink}>
                  Simpan Link
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  )
}
