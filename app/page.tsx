import { SmartSoilDashboard } from '@/components/smartsoil-dashboard'
import { hydroBallProbes } from '@/lib/smartsoil-data'

export const dynamic = 'force-dynamic'

export default function Page() {
  const configuredProbeId = process.env.DENODL_DEVICE_ID?.trim()
  const initialProbeId = configuredProbeId && /^\d+$/.test(configuredProbeId)
    ? configuredProbeId
    : hydroBallProbes[0].id

  return <SmartSoilDashboard initialProbeId={initialProbeId} />
}
