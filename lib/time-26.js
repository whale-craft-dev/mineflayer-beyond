'use strict'

const path = require('node:path')

function longToBigInt (value) {
  return Array.isArray(value) ? BigInt.asIntN(64, (BigInt(value[0]) << 32n) | (BigInt(value[1]) & 0xffffffffn)) : BigInt(value)
}

function injectTime (bot) {
  bot.time = { doDaylightCycle: null, bigTime: null, time: null, timeOfDay: null, day: null, isDay: null, moonPhase: null, bigAge: null, age: null, clocks: {} }
  let names = []
  bot._client.on('registry_data', packet => {
    if (packet.id === 'minecraft:world_clock') names = packet.entries.map(entry => entry.key.replace(/^minecraft:/, ''))
  })

  function applyTime () {
    const clock = bot.time.clocks.overworld ?? Object.values(bot.time.clocks).sort((a, b) => a.id - b.id)[0]
    if (!clock) return
    const time = BigInt(clock.totalTicks)
    Object.assign(bot.time, {
      doDaylightCycle: clock.rate > 0,
      bigTime: time,
      time: Number(time),
      timeOfDay: Number(time % 24000n),
      day: Number(time / 24000n),
      isDay: time % 24000n >= 0n && time % 24000n < 13000n,
      moonPhase: Number((time / 24000n) % 8n)
    })
  }

  bot._client.on('update_time', ({ age, clockUpdates }) => {
    bot.time.bigAge = longToBigInt(age)
    bot.time.age = Number(bot.time.bigAge)
    for (const clock of clockUpdates) {
      const name = names[clock.id] ?? bot.registry.dimensionsById?.[clock.id]?.name ?? `unknown_clock_${clock.id}`
      bot.time.clocks[name] = { ...clock }
    }
    applyTime()
    bot.emit('time')
  })
  bot.on('physicsTick', () => {
    for (const clock of Object.values(bot.time.clocks)) {
      clock.partialTick += clock.rate
      const ticks = Math.floor(clock.partialTick)
      clock.partialTick -= ticks
      clock.totalTicks += typeof clock.totalTicks === 'bigint' ? BigInt(ticks) : ticks
    }
    applyTime()
  })
}

function installTime264 (ctx) {
  const file = path.join(ctx.stack.mineflayer.dir, 'lib', 'plugins', 'time.js')
  const original = ctx.require(file)
  require.cache[file].exports = function (bot, options) {
    if (bot.protocolVersion >= 778) return injectTime(bot)
    return original(bot, options)
  }
}

module.exports = { installTime264 }
