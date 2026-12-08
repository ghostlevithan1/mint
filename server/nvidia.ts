import type { IncomingMessage, ServerResponse } from 'node:http'
import type { Connect, Plugin } from 'vite'
import { handleChatHttp, handleCspReportHttp, handleStatusHttp } from './node-http'
import { guardApi } from './limits'
import { handleSearchHttp, handleWebHttp } from './web'

export function mintNvidiaProxy(): Plugin {
  const install = (middlewares: Connect.Server, root: string) => {
    middlewares.use('/api/status', (req: IncomingMessage, res: ServerResponse) => {
      handleStatusHttp(req, res, root)
    })

    middlewares.use('/api/web', (req: IncomingMessage, res: ServerResponse) => {
      if (!guardApi(req, res, 'web')) return
      void handleWebHttp(req, res)
    })

    middlewares.use('/api/search', (req: IncomingMessage, res: ServerResponse) => {
      if (!guardApi(req, res, 'web')) return
      void handleSearchHttp(req, res)
    })

    // Same route as the production server, so CSP reports are handled in dev too.
    middlewares.use('/api/csp-report', (req: IncomingMessage, res: ServerResponse) => {
      void handleCspReportHttp(req, res)
    })

    middlewares.use('/api/chat', (req: IncomingMessage, res: ServerResponse) => {
      if (!guardApi(req, res, 'chat')) return
      void handleChatHttp(req, res, root)
    })
  }

  return {
    name: 'mint-nvidia-proxy',
    configureServer(server) {
      install(server.middlewares, server.config.root)
    },
    configurePreviewServer(server) {
      install(server.middlewares, server.config.root)
    },
  }
}
