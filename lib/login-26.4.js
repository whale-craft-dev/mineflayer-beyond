'use strict'

const crypto = require('node:crypto')
const path = require('node:path')
const { createRequire } = require('node:module')

const PATCHED = Symbol.for('mineflayer-beyond.login264')
const FIXED_SALT = Buffer.from('2c57d311d9daf28773382f892c0a48fc5e4ac355533c9a90', 'hex')

function isNewLogin (options) {
  return options.protocolVersion === 778 || options.protocolVersion === 779
}

// Java 26.4 SessionKeyExchange，参考 node-minecraft-protocol PR #1561（MIT）。
function deriveSession (packet, username, protocolVersion, keyPair = crypto.generateKeyPairSync('x25519')) {
  const { privateKey, publicKey } = keyPair
  const clientKey = publicKey.export({ type: 'spki', format: 'der' })
  const serverKey = Buffer.from(packet.publicKey)
  const shared = crypto.diffieHellman({ privateKey, publicKey: crypto.createPublicKey({ key: serverKey, type: 'spki', format: 'der' }) })
  const nonce = Buffer.alloc(8)
  nonce.writeBigInt64BE(BigInt(packet.salt))
  const version = Buffer.alloc(4)
  version.writeInt32BE(protocolVersion)
  const salt = Buffer.concat([nonce, FIXED_SALT])
  const names = `a=${packet.serverId};b=${username}`
  const connection = `${names};protocol=${protocolVersion}`
  const derive = (info, length) => Buffer.from(crypto.hkdfSync('sha256', shared, salt, info, length))
  const signature = crypto.createHmac('sha256', derive(`verify;${names}`, 32))
    .update(version).update('+').update(nonce).update('+')
    .update(Buffer.from([packet.shouldAuthenticate ? 1 : 2]))
    .update(`+${packet.serverId}+`).update(serverKey).update(`+${username}+`).update(clientKey).digest()
  const digest = crypto.createHmac('sha256', derive(`authenticate;${names}`, 32))
    .update(serverKey).update('+').update(clientKey).digest().subarray(0, 25)

  // Java Arrays.hashCode(byte[]) + Random.nextBytes produces both 16-byte IVs.
  let hash = 1
  for (const byte of signature) hash = (Math.imul(hash, 31) + (byte << 24 >> 24)) | 0
  let seed = (BigInt(hash) ^ 0x5deece66dn) & 0xffffffffffffn
  const ivs = Buffer.alloc(32)
  for (let i = 0; i < ivs.length; i += 4) {
    seed = (seed * 0x5deece66dn + 11n) & 0xffffffffffffn
    ivs.writeUInt32LE(Number(seed >> 16n), i)
  }
  return {
    publicKey: clientKey,
    signature,
    serverId: BigInt(`0x${digest.toString('hex')}`).toString(32).toUpperCase().padStart(40, '0'),
    cipher: crypto.createCipheriv('aes-128-cfb8', derive(`b_to_a;${connection}`, 16), ivs.subarray(16)),
    decipher: crypto.createDecipheriv('aes-128-cfb8', derive(`a_to_b;${connection}`, 16), ivs.subarray(0, 16))
  }
}

function applyOptions (client, options) {
  if (options & 1) {
    const keys = client.pendingEncryption
    if (!keys) throw new Error('26.4 服务器在密钥交换之前请求加密')
    if (client.cipher) throw new Error('26.4 服务器重复请求加密')
    client.cipher = keys.cipher
    client.decipher = keys.decipher
    client.cipher.on('error', err => client.emit('error', err))
    client.decipher.on('error', err => client.emit('error', err))
    client.framer.unpipe(client.socket)
    client.framer.pipe(client.cipher).pipe(client.socket)
    client.socket.unpipe(client.splitter)
    client.socket.pipe(client.decipher).pipe(client.splitter)
    delete client.pendingEncryption
  }
  if (options & 2) {
    if (client.pendingCompressionThreshold == null) throw new Error('26.4 服务器在发送压缩阈值之前请求压缩')
    client.compressionThreshold = client.pendingCompressionThreshold
    delete client.pendingCompressionThreshold
  }
}

// 保留旧版客户端插件的安装逻辑，仅接管实际 26.4.x 连接的对应一次性事件。
function replaceOnce (client, event, installOriginal, options, handler) {
  installOriginal(client, options)
  const original = client.listeners(event).at(-1)
  client.removeListener(event, original)
  client.once(event, packet => {
    if (isNewLogin(options)) handler(packet, original)
    else original.call(client, packet)
  })
}

function installLogin264 (ctx) {
  const entry = ctx.stack['minecraft-protocol'].entry
  const mc = ctx.require(entry)
  if (mc[PATCHED]) return
  const req = createRequire(entry)
  const dir = ctx.stack['minecraft-protocol'].dir
  function wrap (name, makeWrapper) {
    const filename = path.join(dir, 'src', 'client', `${name}.js`)
    const original = req(filename)
    require.cache[filename].exports = makeWrapper(original)
  }

  wrap('encrypt', original => (client, options) => {
    replaceOnce(client, 'encryption_begin', original, options, packet => {
      async function exchange () {
        const keys = deriveSession(packet, client.username, options.protocolVersion)
        if (packet.shouldAuthenticate) {
          if (!options.haveCredentials) throw new Error('此服务器需要已登录的 Minecraft 账号')
          const fetch = req('node-fetch')
          const response = await fetch(`${options.sessionServer || 'https://sessionserver.mojang.com'}/session/minecraft/join`, {
            method: 'POST',
            agent: options.agent,
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ accessToken: options.accessToken, selectedProfile: client.session.selectedProfile.id, serverId: keys.serverId })
          })
          if (!response.ok) throw new Error(`Minecraft session join failed with HTTP ${response.status}`)
        }
        client.pendingEncryption = keys
        client.write('encryption_begin', { publicKey: keys.publicKey, signature: keys.signature })
      }
      exchange().catch(err => {
        client.emit('error', err)
        client.end('encryptionLoginError')
      })
    })
  })

  wrap('compress', original => (client, options) => {
    replaceOnce(client, 'compress', original, options, packet => {
      client.pendingCompressionThreshold = packet.threshold
    })
  })

  wrap('play', original => (client, options) => {
    client.on('apply_options', packet => {
      if (!isNewLogin(options)) return
      client.write('options_applied', {})
      applyOptions(client, packet.options)
    })
    replaceOnce(client, 'success', original, options, (packet, onLogin) => {
      const write = client.write
      client.write = function (name, params) {
        const result = write.call(this, name, params)
        if (name === 'login_acknowledged') applyOptions(client, packet.options)
        return result
      }
      try {
        onLogin.call(client, packet)
      } finally {
        client.write = write
      }
    })
  })

  const from = path.join(dir, 'src', 'createClient.js')
  delete require.cache[from]
  mc.createClient = req(from)
  mc[PATCHED] = true
}

module.exports = { installLogin264, deriveSession }
