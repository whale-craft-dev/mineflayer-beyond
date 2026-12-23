'use strict'

const path = require('node:path')

// 26.4 的时间和组件数据使用完整 64 位 VarLong；补齐发布版的解释器原生类型。
function installProtocolTypes264 (ctx) {
  const dir = ctx.stack['minecraft-protocol'].dir
  const types = ctx.require(path.join(dir, 'src', 'datatypes', 'minecraft.js'))
  const compiler = ctx.require(path.join(dir, 'src', 'datatypes', 'compiler-minecraft.js'))
  const proto = ctx.require(ctx.stack.protodef.entry)
  const [readInt, writeInt, sizeInt] = proto.types.varint
  const [readLong, writeLong, sizeLong] = proto.types.varint64

  types.varlong = [
    (buffer, offset) => {
      const result = readLong(buffer, offset)
      const signed = BigInt.asIntN(64, result.value)
      const number = Number(signed)
      return { value: Number.isSafeInteger(number) ? number : signed, size: result.size }
    },
    (value, buffer, offset) => writeLong(BigInt.asUintN(64, BigInt(value)), buffer, offset),
    value => sizeLong(BigInt.asUintN(64, BigInt(value)))
  ]
  compiler.Read.varlong = ['native', types.varlong[0]]
  compiler.Write.varlong = ['native', types.varlong[1]]
  compiler.SizeOf.varlong = ['native', types.varlong[2]]

  if (!types.registryEntryHolder) {
    types.registryEntryHolder = [
      function (buffer, offset, { baseName, otherwise }, context) {
        const id = readInt(buffer, offset)
        if (id.value !== 0) return { value: { [baseName]: id.value - 1 }, size: id.size }
        const entry = this.read(buffer, offset + id.size, otherwise.type, context)
        return { value: { [otherwise.name]: entry.value }, size: id.size + entry.size }
      },
      function (value, buffer, offset, { baseName, otherwise }, context) {
        if (value[baseName] != null) return writeInt(value[baseName] + 1, buffer, offset)
        return this.write(value[otherwise.name], buffer, writeInt(0, buffer, offset), otherwise.type, context)
      },
      function (value, { baseName, otherwise }, context) {
        return value[baseName] != null ? sizeInt(value[baseName] + 1) : 1 + this.sizeOf(value[otherwise.name], otherwise.type, context)
      }
    ]
  }
  if (!types.registryEntryHolderSet) {
    types.registryEntryHolderSet = [
      function (buffer, offset, { base, otherwise }, context) {
        const count = readInt(buffer, offset)
        if (count.value === 0) {
          const tag = this.read(buffer, offset + count.size, base.type, context)
          return { value: { [base.name]: tag.value }, size: count.size + tag.size }
        }
        const entries = []
        let size = count.size
        for (let i = 1; i < count.value; i++) {
          const entry = this.read(buffer, offset + size, otherwise.type, context)
          entries.push(entry.value)
          size += entry.size
        }
        return { value: { [otherwise.name]: entries }, size }
      },
      function (value, buffer, offset, { base, otherwise }, context) {
        if (value[base.name] != null) return this.write(value[base.name], buffer, writeInt(0, buffer, offset), base.type, context)
        const entries = value[otherwise.name]
        offset = writeInt(entries.length + 1, buffer, offset)
        for (const entry of entries) offset = this.write(entry, buffer, offset, otherwise.type, context)
        return offset
      },
      function (value, { base, otherwise }, context) {
        if (value[base.name] != null) return 1 + this.sizeOf(value[base.name], base.type, context)
        const entries = value[otherwise.name]
        return sizeInt(entries.length + 1) + entries.reduce((size, entry) => size + this.sizeOf(entry, otherwise.type, context), 0)
      }
    ]
  }

  // 1.68.0 的编译器写入 metadata 循环结束符时重复加了一次 offset。
  compiler.Write.entityMetadataLoop = ['parametrizable', (compiler, { type, endVal }) => {
    return compiler.wrapCode(`for (const i in value) {\n  offset = ${compiler.callType('value[i]', type)}\n}\nreturn ctx.u8(${endVal}, buffer, offset)`)
  }]

  const nbt = ctx.require('prismarine-nbt')
  if (!nbt.addTypesToInterperter) nbt.addTypesToInterperter = nbt.addTypesToInterpreter
}

module.exports = { installProtocolTypes264 }
