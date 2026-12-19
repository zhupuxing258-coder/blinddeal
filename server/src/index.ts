import { createApp } from './app.js'
import { loadConfig } from './config.js'

try {
  const config = loadConfig()
  const server = createApp({ config }).listen(config.port, () => {
    console.log('BlindDeal listening on port', config.port, 'in', config.mode, 'mode')
  })
  server.on('error', () => { console.error('Could not start BlindDeal listener'); process.exitCode = 1 })
} catch {
  console.error('BlindDeal startup failed. Check configuration and ledger access.')
  process.exitCode = 1
}
