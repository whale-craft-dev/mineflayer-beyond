#!/usr/bin/env node
'use strict'

/**
 * 发布前核对运行时依赖和数据包版本。兄弟仓库只通过 npm install --no-save 接入本地开发环境。
 */
const pkg = require('../package.json')

const localDeps = Object.entries({ ...pkg.dependencies, ...pkg.devDependencies })
  .filter(([, spec]) => String(spec).startsWith('file:'))

const badRuntimeDeps = localDeps.filter(([name]) => name in (pkg.dependencies || {}))

if (badRuntimeDeps.length > 0) {
  console.error('[check-publishable] 不能发布：运行时依赖里还有本地路径：')
  for (const [name, spec] of badRuntimeDeps) console.error(`  - ${name}: ${spec}`)
  console.error('请填写已经发布到 npm 的数据包精确版本。')
  process.exit(1)
}

const dataVersion = pkg.dependencies?.['@whale-craft/mc-data-beyond']
if (!/^\d+\.\d+\.\d+(?:-[\w.-]+)?(?:\+[\w.-]+)?$/.test(dataVersion || '')) {
  console.error('[check-publishable] 数据包依赖必须使用精确的 npm 版本。')
  process.exit(1)
}

console.log('[check-publishable] PASS')
