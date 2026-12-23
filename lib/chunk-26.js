'use strict'

const path = require('node:path')
const { createRequire } = require('node:module')

// 26.3 使用小端位图的光照掩码，26.4 改为每个方块一个 biome。
function adaptChunk (ctx, Chunk, registry) {
  const req = createRequire(ctx.stack['prismarine-chunk'].entry)
  const common = path.join(ctx.stack['prismarine-chunk'].dir, 'src', 'pc', 'common')
  const BitArray = req(path.join(common, 'BitArrayNoSpan.js'))
  const palette = req(path.join(common, 'PaletteContainer.js'))
  const varInt = req(path.join(common, 'varInt.js'))
  const { SmartBuffer } = req('smart-buffer')
  const perBlock = registry.version.version >= 778
  const biomeCapacity = 4096
  const maxLocalBits = 8

  function hasBit (mask, index) { return ((mask[index >> 3] ?? 0) >> (index & 7)) & 1 }
  function maskBytes (mask) {
    const bytes = Buffer.alloc(Math.ceil(mask.capacity / 8))
    let length = 0
    for (let i = 0; i < mask.capacity; i++) {
      if (mask.get(i)) {
        bytes[i >> 3] |= 1 << (i & 7)
        length = (i >> 3) + 1
      }
    }
    return bytes.subarray(0, length)
  }

  class BiomeSection {
    constructor (maxBits, data) {
      this.data = data ?? new palette.SingleValueContainer({
        noSizePrefix: true, capacity: biomeCapacity, bitsPerValue: 1, maxBits: maxLocalBits, maxBitsPerBlock: maxBits
      })
    }

    static read (reader, maxBits) {
      const bits = reader.readUInt8()
      if (bits === 0) {
        const section = new BiomeSection(maxBits)
        section.data.value = varInt.read(reader)
        return section
      }
      const options = { noSizePrefix: true, bitsPerValue: bits, capacity: biomeCapacity, maxBits: maxLocalBits, maxBitsPerBlock: maxBits }
      if (bits > maxLocalBits) return new BiomeSection(maxBits, new palette.DirectPaletteContainer(options).readBuffer(reader, bits))
      const count = varInt.read(reader)
      options.palette = Array.from({ length: count }, () => varInt.read(reader))
      return new BiomeSection(maxBits, new palette.IndirectPaletteContainer(options).readBuffer(reader, bits))
    }

    static fromJson (maxBits, json) {
      const parsed = JSON.parse(json)
      const data = palette.fromJson(json)
      data.noSizePrefix = true
      // Released DirectPaletteContainer.fromJson does not retain its supplied BitArray.
      if (parsed.type === 'direct') data.data = BitArray.fromJson(parsed.data)
      return new BiomeSection(maxBits, data)
    }

    get (pos) { return this.data.get((pos.y << 8) | (pos.z << 4) | pos.x) }
    set (pos, value) { this.data = this.data.set((pos.y << 8) | (pos.z << 4) | pos.x, value) }
    write (reader) { this.data.write(reader) }
    toJson () { return this.data.toJson() }
  }

  function sectionPos (pos, minY) { return { x: pos.x, y: (pos.y - minY) & 15, z: pos.z } }

  return class Chunk26 extends Chunk {
    constructor (options) {
      super(options)
      if (perBlock) this.biomes = options?.biomes ?? Array.from({ length: this.numSections }, () => new BiomeSection(this.maxBitsPerBiome))
    }

    static fromJson (json) {
      const original = Chunk.fromJson(json)
      const chunk = Object.assign(new this({ minY: original.minY, worldHeight: original.worldHeight }), original)
      if (perBlock) chunk.biomes = JSON.parse(json).biomes.map(data => BiomeSection.fromJson(chunk.maxBitsPerBiome, data))
      return chunk
    }

    getBiome (pos) {
      if (!perBlock) return super.getBiome(pos)
      return this.biomes[(pos.y - this.minY) >> 4]?.get(sectionPos(pos, this.minY)) ?? 0
    }

    getBlock (pos) {
      const block = super.getBlock(pos)
      const biome = registry.biomes[this.getBiome(pos)]
      if (biome) block.biome = biome
      return block
    }

    setBiome (pos, value) {
      if (!perBlock) return super.setBiome(pos, value)
      this.biomes[(pos.y - this.minY) >> 4]?.set(sectionPos(pos, this.minY), value)
    }

    load (data) {
      if (!perBlock) return super.load(data)
      const reader = SmartBuffer.fromBuffer(data)
      for (let i = 0; i < this.numSections; i++) {
        this.sections[i] = Chunk.section.read(reader, this.maxBitsPerBlock, true, true)
        this.biomes[i] = BiomeSection.read(reader, this.maxBitsPerBiome)
      }
    }

    loadBiomes (data) {
      if (!perBlock) return super.loadBiomes(data)
      const reader = SmartBuffer.fromBuffer(data)
      this.biomes = Array.from({ length: this.numSections }, () => BiomeSection.read(reader, this.maxBitsPerBiome))
    }

    loadParsedLight (sky, block, skyMask, blockMask, emptySky, emptyBlock) {
      // 流里的 BitSet 和 nibble 数组都是小端，BitArray.data 则按低 32 位在前存储。
      function read (sections, data, mask, empty, incoming, incomingEmpty) {
        let index = 0
        for (let y = 0; y < sections.length; y++) {
          const isEmpty = hasBit(incomingEmpty, y)
          if (!hasBit(incoming, y) && !isEmpty) continue
          empty.set(y, isEmpty)
          mask.set(y, 1 - isEmpty)
          const section = new BitArray({ capacity: 4096, bitsPerValue: 4 })
          if (!isEmpty) {
            const buffer = Buffer.from(data[index++])
            for (let n = 0; n < section.data.length; n++) section.data[n] = buffer.readUInt32LE(n * 4)
          }
          sections[y] = section
        }
      }
      read(this.skyLightSections, sky, this.skyLightMask, this.emptySkyLightMask, skyMask, emptySky)
      read(this.blockLightSections, block, this.blockLightMask, this.emptyBlockLightMask, blockMask, emptyBlock)
    }

    dumpLight () {
      function write (sections, mask) {
        return sections.flatMap((section, i) => {
          if (!section || !mask.get(i)) return []
          const buffer = Buffer.alloc(2048)
          for (let n = 0; n < section.data.length; n++) buffer.writeUInt32LE(section.data[n], n * 4)
          return [buffer]
        })
      }
      return {
        skyLight: write(this.skyLightSections, this.skyLightMask),
        blockLight: write(this.blockLightSections, this.blockLightMask),
        skyLightMask: maskBytes(this.skyLightMask),
        blockLightMask: maskBytes(this.blockLightMask),
        emptySkyLightMask: maskBytes(this.emptySkyLightMask),
        emptyBlockLightMask: maskBytes(this.emptyBlockLightMask)
      }
    }
  }
}

module.exports = { adaptChunk }
