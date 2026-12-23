'use strict'

const data = require('./data')

const ENTITY_MOVE_PATCHED = Symbol.for('mineflayer-beyond.entityMovePatched')

/** 26.3 的实体移动及传送确认协议适配。 */
function patchMovement (bot) {
  const pack = data.byMajorVersion(bot.version)
  if (!pack || pack.protocolVersion !== bot.protocolVersion || !pack.nativeTypes.some(name => name === 'entityDelta' || name === 'entityDeltaV2')) return

  const client = bot._client
  if (!client || client[ENTITY_MOVE_PATCHED]) return
  client[ENTITY_MOVE_PATCHED] = true

  patchTeleportConfirm(bot, client)
  const conv = require('mineflayer/lib/conversions')

  const emit = client.emit
  client.emit = function (event, ...args) {
    const packet = args[0]
    if (event === 'position' && bot.entity && packet?.flags && typeof packet.flags === 'object' && packet.dx !== undefined) {
      const entity = bot.entity
      const velocity = entity.velocity.clone()
      const oldYaw = conv.toNotchianYaw(entity.yaw)
      const oldPitch = conv.toNotchianPitch(entity.pitch)
      const yaw = (packet.flags.yaw ? oldYaw : 0) + packet.yaw
      const pitch = (packet.flags.pitch ? oldPitch : 0) + packet.pitch
      const result = emit.apply(this, [event, ...args])
      if (packet.flags.yawDelta) {
        const pitchDelta = (oldPitch - pitch) * Math.PI / 180
        const yawDelta = (oldYaw - yaw) * Math.PI / 180
        const y = velocity.y * Math.cos(pitchDelta) + velocity.z * Math.sin(pitchDelta)
        const z = velocity.z * Math.cos(pitchDelta) - velocity.y * Math.sin(pitchDelta)
        velocity.set(velocity.x * Math.cos(yawDelta) + z * Math.sin(yawDelta), y, z * Math.cos(yawDelta) - velocity.x * Math.sin(yawDelta))
      }
      entity.velocity.set(
        (packet.flags.dx ? velocity.x : 0) + packet.dx,
        (packet.flags.dy ? velocity.y : 0) + packet.dy,
        (packet.flags.dz ? velocity.z : 0) + packet.dz
      )
      return result
    }
    if ((event === 'rel_entity_move' || event === 'entity_move_look') && packet?.move) {
      // 保留分段信息，同时提供上游读取的累计位移。
      const { dX, dY, dZ, onGround, steps } = packet.move
      const entity = bot.entities?.[packet.entityId]
      const pos = entity?.position
      let delta = { dX, dY, dZ }
      if (pos && steps.length) {
        const target = { x: pos.x, y: pos.y, z: pos.z }
        for (const step of steps) {
          if (step.dX !== 0) target.x = (Math.round(target.x * 4096) + step.dX) / 4096
          if (step.dY !== 0) target.y = (Math.round(target.y * 4096) + step.dY) / 4096
          if (step.dZ !== 0) target.z = (Math.round(target.z * 4096) + step.dZ) / 4096
        }
        delta = { dX: (target.x - pos.x) * 4096, dY: (target.y - pos.y) * 4096, dZ: (target.z - pos.z) * 4096 }
        entity.onGround = onGround
      }
      args[0] = { ...packet, ...delta, onGround, steps }
    } else if (event === 'sync_entity_position' && (packet?.positionType === 'linear' || packet?.positionType === 'stepped')) {
      // 分段路径中的坐标是绝对位置，采用最后一个位置。
      // 26.3 的同步包已移除速度字段，保留最近一次已知速度。
      const entity = bot.entities?.[packet.entityId]
      const position = packet.positionType === 'linear' ? packet : packet.steps.at(-1) ?? entity?.position
      const velocity = entity?.velocity
      if (entity) {
        entity.onGround = packet.onGround
        if (packet.headYaw !== undefined) entity.headYaw = conv.fromNotchianYaw(packet.headYaw)
      }
      args[0] = {
        ...packet,
        x: position?.x ?? 0,
        y: position?.y ?? 0,
        z: position?.z ?? 0,
        dx: velocity?.x ?? 0,
        dy: velocity?.y ?? 0,
        dz: velocity?.z ?? 0
      }
    } else if ((event === 'spawn_entity' || event === 'entity_velocity') && packet?.velocity) {
      // lpVec3 已经是方块/刻单位，旧 entities 插件仍会除以 8000。
      const v = packet.velocity
      args[0] = { ...packet, velocity: { x: v.x * 8000, y: v.y * 8000, z: v.z * 8000 } }
    } else if (event === 'player_rotation' && bot.entity && (packet?.relativeYaw || packet?.relativePitch)) {
      args[0] = {
        ...packet,
        yaw: (packet.relativeYaw ? conv.toNotchianYaw(bot.entity.yaw) : 0) + packet.yaw,
        pitch: (packet.relativePitch ? conv.toNotchianPitch(bot.entity.pitch) : 0) + packet.pitch
      }
    }
    return emit.apply(this, [event, ...args])
  }
}

/** 26.3 的传送确认需要回传对应传送解析后的坐标和旋转。 */
function patchTeleportConfirm (bot, client) {
  const { toNotchianYaw, toNotchianPitch } = require('mineflayer/lib/conversions')
  const pending = new Map()
  let latestId
  let redundantMove

  // 4.39.1 在下一个 tick 集中发送确认，期间可能收到多次传送。
  // 在上游应用 position 包之前记录每次传送独立的目标值。
  client.prependListener('position', packet => {
    if (!bot.entity || !bot._replyOnNextTick) return
    const { position, yaw, pitch } = bot.entity
    const flags = packet.flags
    latestId = packet.teleportId
    pending.set(packet.teleportId, {
      x: (flags.x ? position.x : 0) + packet.x,
      y: (flags.y ? position.y : 0) + packet.y,
      z: (flags.z ? position.z : 0) + packet.z,
      yRot: (flags.yaw ? toNotchianYaw(yaw) : 0) + packet.yaw,
      xRot: (flags.pitch ? toNotchianPitch(pitch) : 0) + packet.pitch
    })
  })

  const write = client.write
  client.write = function (name, params) {
    if (name === 'teleport_confirm' && pending.has(params.teleportId)) {
      const target = pending.get(params.teleportId)
      pending.delete(params.teleportId)
      if (bot.protocolVersion >= 778) {
        redundantMove = target
        if (params.teleportId !== latestId) return
      }
      params = { ...target, ...params }
    } else if (name === 'position_look' && redundantMove) {
      const target = redundantMove
      redundantMove = undefined
      if (params.x === target.x && params.y === target.y && params.z === target.z && params.yaw === target.yRot && params.pitch === target.xRot) return
    } else if (name === 'tick_end') {
      redundantMove = undefined
    }
    return write.call(this, name, params)
  }

  const clear = () => { pending.clear(); latestId = undefined; redundantMove = undefined }
  client.on('login', clear)
  client.on('respawn', clear)
  client.on('state', state => { if (state !== 'play') clear() })
  client.on('end', clear)
}

module.exports = { patchMovement }
