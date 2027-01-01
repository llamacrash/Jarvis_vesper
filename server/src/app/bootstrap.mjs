import { config } from '../core/config.mjs'
import { createGatewayApplication } from './gateway-application.mjs'
import { createVesperToolSource, registerVesperHttpRoutes } from '../vesper/vesper-tool-source.mjs'

const vesperToolSource = createVesperToolSource({
  env: process.env,
  parentPort: process.parentPort || null,
  stateDirectory: config.stateDirectory,
})

// Only the local Electron host provides this trusted port. A normal Gateway
// must remain runnable without installing the optional desktop agent.
let createInteraction
if ((process.platform === 'darwin' || process.platform === 'win32') && process.parentPort
  && ['0', '1'].includes(process.env.VESPER_AUDIO_COMPUTER_USE)) {
  const { createSkydiveInteractionFactory } = await import('../interaction/skydive.mjs')
  createInteraction = createSkydiveInteractionFactory({
    port: process.parentPort,
    vesperBrain: vesperToolSource.brain,
  })
}

const application = createGatewayApplication({
  createInteraction,
  frontendToolSources: [vesperToolSource],
  registerExtraRoutes: app => registerVesperHttpRoutes(app, vesperToolSource, null),
})

if (process.parentPort) {
  process.parentPort.on('message', ({ data }) => {
    if (data?.type !== 'vesper-mission-action') return
    const { action, missionId } = data
    if (action === 'cancel' && missionId) vesperToolSource.brain.cancelMission(missionId)
    else if (action === 'cancel_all') vesperToolSource.brain.cancelAll()
    else if (action === 'foreground' && missionId) vesperToolSource.brain.bringMissionToFront(missionId)
  })
}

export const app = application.app
export const server = application.server
export const services = { ...application.services, vesper: vesperToolSource }
export const start = application.start
export const close = application.close
