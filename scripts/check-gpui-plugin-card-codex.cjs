const { WebSocketServer } = require('ws')
const endpoint = new URL(process.argv[2])
if (endpoint.hostname !== '127.0.0.1') process.exit(2)
const server = new WebSocketServer({ host: endpoint.hostname, port: Number(endpoint.port) })
server.on('connection', connection => connection.on('message', raw => {
  const request = JSON.parse(raw)
  if (request.method && request.id !== undefined) {
    connection.send(JSON.stringify({ id: request.id, result: {} }))
  }
}))
