import { Router } from 'express'
import prisma from '../lib/prisma.js'
import { authenticate } from '../middleware/auth.js'

const router = Router()
router.use(authenticate)

// GET /api/topology — aggregated devices, interfaces, and device links
router.get('/', async (_req, res, next) => {
  try {
    const [devices, links] = await Promise.all([
      prisma.device.findMany({
        orderBy: [{ type: 'asc' }, { name: 'asc' }],
        select: {
          id: true,
          name: true,
          ip: true,
          type: true,
          vendor: true,
          model: true,
          location: true,
          status: true,
          uptimeSeconds: true,
          cpuPct: true,
          memPct: true,
          probeLatency: true,
          lastSeen: true,
          lastProbeAt: true,
          interfaces: {
            select: { id: true, name: true, status: true, speed: true },
            orderBy: { name: 'asc' },
          },
          _count: {
            select: {
              odps: true,
              sourcedCustomers: true,
              alerts: { where: { resolved: false } },
            },
          },
        },
      }),
      prisma.deviceLink.findMany({
        orderBy: { createdAt: 'asc' },
        include: {
          fromDevice: { select: { id: true, name: true, ip: true, type: true, status: true } },
          toDevice:   { select: { id: true, name: true, ip: true, type: true, status: true } },
        },
      }),
    ])

    const linkedIds = new Set()
    for (const link of links) {
      linkedIds.add(link.fromDeviceId)
      linkedIds.add(link.toDeviceId)
    }

    const summary = {
      totalDevices: devices.length,
      onlineDevices: devices.filter(d => d.status === 'ACTIVE').length,
      offlineDevices: devices.filter(d => d.status === 'OFFLINE').length,
      warningDevices: devices.filter(d => d.status === 'WARNING' || d.status === 'MAINTENANCE').length,
      totalLinks: links.length,
      unlinkedCount: devices.filter(d => !linkedIds.has(d.id)).length,
    }

    res.json({ devices, links, summary })
  } catch (e) {
    next(e)
  }
})

export default router
