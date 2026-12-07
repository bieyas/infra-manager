import { Router } from 'express'
import net from 'node:net'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { execFile as execFileCb, spawn } from 'node:child_process'
import { promisify } from 'node:util'
import prisma from '../lib/prisma.js'
import { authenticate, requireRole } from '../middleware/auth.js'
import { checkRemoteNatHelper } from '../lib/remoteProxyNatV2.js'

const execFile = promisify(execFileCb)
const __dirname = path.dirname(fileURLToPath(import.meta.url))
const REPO_ROOT = path.resolve(__dirname, '../../..')
const LOG_DIR = path.join(REPO_ROOT, 'logs')
const STATUS_FILE = path.join(LOG_DIR, 'deploy-status.json')
const LOG_FILE = path.join(LOG_DIR, 'deploy.log')
const DEPLOY_SCRIPT = path.join(REPO_ROOT, 'deploy', 'deploy-prod.sh')

async function gitCmd(args, timeout = 10000) {
  const { stdout } = await execFile('git', ['-C', REPO_ROOT, ...args], { timeout })
  return stdout.trim()
}

function readJsonSafe(filePath) {
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8'))
  } catch {
    return null
  }
}

function readTailSafe(filePath, maxLines = 40) {
  try {
    const content = fs.readFileSync(filePath, 'utf8')
    return content.split(/\r?\n/).filter(Boolean).slice(-maxLines).join('\n')
  } catch {
    return ''
  }
}

const router = Router()
const SETTING_ID = 'remote-onu'

router.use(authenticate)

function validCidr(value) {
  const [address, prefix, ...extra] = String(value || '').split('/')
  return extra.length === 0
    && net.isIP(address) === 4
    && (prefix === undefined || (/^\d+$/.test(prefix) && Number(prefix) <= 32))
}

async function getSettings() {
  return await prisma.remoteOnuSetting.findUnique({ where: { id: SETTING_ID } }) || {
    id: SETTING_ID,
    version: 'v1',
    natIngressInterface: null,
    natSourceCidr: null,
  }
}

router.get('/remote-onu', requireRole('ADMIN'), async (_req, res, next) => {
  try {
    const settings = await getSettings()
    const helperReady = await checkRemoteNatHelper(settings.natIngressInterface).then(() => true).catch(() => false)
    res.json({
      version: settings.version,
      ingressInterface: settings.natIngressInterface,
      sourceCidr: settings.natSourceCidr,
      helperReady,
    })
  } catch (error) {
    next(error)
  }
})

router.patch('/remote-onu', requireRole('ADMIN'), async (req, res, next) => {
  try {
    const version = String(req.body.version || '').toLowerCase()
    const ingressInterface = String(req.body.ingressInterface || '').trim()
    const sourceCidr = String(req.body.sourceCidr || '').trim()
    if (!['v1', 'v2'].includes(version)) return res.status(422).json({ error: 'Versi remote ONU tidak valid' })

    if (version === 'v2') {
      if (!/^[a-zA-Z0-9_.:-]{1,15}$/.test(ingressInterface)) {
        return res.status(422).json({ error: 'Interface ingress NAT belum valid' })
      }
      if (!validCidr(sourceCidr)) return res.status(422).json({ error: 'Allowlist sumber harus berupa IPv4 CIDR' })
      const helperReady = await checkRemoteNatHelper(ingressInterface).then(() => true).catch(() => false)
      if (!helperReady) {
        return res.status(409).json({ error: 'Helper NAT v2 belum siap. Pasang helper root dan izin sudo terbatas terlebih dahulu.' })
      }
    }

    const settings = await prisma.remoteOnuSetting.upsert({
      where: { id: SETTING_ID },
      update: {
        version,
        natIngressInterface: ingressInterface || null,
        natSourceCidr: sourceCidr || null,
      },
      create: {
        id: SETTING_ID,
        version,
        natIngressInterface: ingressInterface || null,
        natSourceCidr: sourceCidr || null,
      },
    })
    const helperReady = await checkRemoteNatHelper(settings.natIngressInterface).then(() => true).catch(() => false)
    res.json({
      version: settings.version,
      ingressInterface: settings.natIngressInterface,
      sourceCidr: settings.natSourceCidr,
      helperReady,
    })
  } catch (error) {
    next(error)
  }
})

router.get('/system-update', requireRole('ADMIN'), async (req, res, next) => {
  try {
    const branch = await gitCmd(['rev-parse', '--abbrev-ref', 'HEAD']).catch(() => 'unknown')
    const currentCommit = await gitCmd(['rev-parse', '--short', 'HEAD']).catch(() => 'unknown')
    const logLine = await gitCmd(['log', '-1', '--format=%cI|%s']).catch(() => '')
    const [currentDate = null, currentMessage = ''] = logLine.split('|')
    const dirty = Boolean(await gitCmd(['status', '--porcelain']).catch(() => ''))

    let fetchError = null
    if (req.query.fetch === '1' && branch !== 'unknown') {
      try {
        await gitCmd(['fetch', 'origin', branch], 15000)
      } catch (err) {
        fetchError = err.message
      }
    }

    const remoteCommit = branch !== 'unknown'
      ? await gitCmd(['rev-parse', '--short', `origin/${branch}`]).catch(() => null)
      : null
    const behindRaw = branch !== 'unknown'
      ? await gitCmd(['rev-list', '--count', `HEAD..origin/${branch}`]).catch(() => '0')
      : '0'
    const behindCount = Number.parseInt(behindRaw, 10) || 0
    const pendingRaw = behindCount > 0
      ? await gitCmd(['log', '--oneline', '-n', '10', `HEAD..origin/${branch}`]).catch(() => '')
      : ''
    const pendingCommits = pendingRaw ? pendingRaw.split(/\r?\n/).filter(Boolean) : []

    const deployStatus = readJsonSafe(STATUS_FILE)
    const recentLog = readTailSafe(LOG_FILE, 40)

    res.json({
      branch,
      currentCommit,
      currentDate,
      currentMessage,
      remoteCommit,
      behindCount,
      pendingCommits,
      dirty,
      fetchError,
      scriptReady: fs.existsSync(DEPLOY_SCRIPT),
      canUpdate: branch === 'main' && !dirty && behindCount > 0 && deployStatus?.state !== 'running',
      deployStatus,
      recentLog,
    })
  } catch (error) {
    next(error)
  }
})

router.post('/system-update', requireRole('ADMIN'), async (req, res, next) => {
  try {
    const branch = await gitCmd(['rev-parse', '--abbrev-ref', 'HEAD']).catch(() => 'unknown')
    if (branch !== 'main' && process.env.ALLOW_UPDATE_ANY_BRANCH !== '1') {
      return res.status(409).json({ error: `Update hanya diizinkan pada branch production "main" (saat ini: "${branch}")` })
    }
    const dirty = Boolean(await gitCmd(['status', '--porcelain']).catch(() => ''))
    if (dirty) {
      return res.status(409).json({ error: 'Working tree di server memiliki perubahan lokal yang belum di-commit.' })
    }
    if (!fs.existsSync(DEPLOY_SCRIPT)) {
      return res.status(404).json({ error: 'Skrip deploy/deploy-prod.sh tidak ditemukan.' })
    }
    const currentStatus = readJsonSafe(STATUS_FILE)
    const isStale = currentStatus?.startedAt && (Date.now() - new Date(currentStatus.startedAt).getTime() > 15 * 60 * 1000)
    if (currentStatus?.state === 'running' && !isStale) {
      return res.status(409).json({ error: 'Proses pembaruan sedang berjalan.' })
    }

    fs.mkdirSync(LOG_DIR, { recursive: true })
    const initialStatus = {
      state: 'running',
      step: 'Menjalankan skrip deploy...',
      error: null,
      startedAt: new Date().toISOString(),
      finishedAt: null,
      triggeredBy: req.user?.email || req.user?.id || 'admin',
    }
    fs.writeFileSync(STATUS_FILE, JSON.stringify(initialStatus, null, 2))

    const logFd = fs.openSync(LOG_FILE, 'w')
    const child = spawn('bash', [DEPLOY_SCRIPT], {
      cwd: REPO_ROOT,
      detached: true,
      stdio: ['ignore', logFd, logFd],
      env: { ...process.env, APP_DIR: REPO_ROOT, BRANCH: branch },
    })
    child.unref()
    fs.closeSync(logFd)

    res.status(202).json({
      ok: true,
      message: 'Pembaruan sistem dimulai di background.',
      deployStatus: initialStatus,
    })
  } catch (error) {
    next(error)
  }
})

export default router