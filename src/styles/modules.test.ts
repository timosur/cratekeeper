import assert from 'node:assert/strict'
import { globSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { test } from 'node:test'

// TypeScript accepts any class name of a CSS module, and a wrong one only shows as missing styling.
void test('components use exactly the classes their CSS modules define', () => {
  const used = new Map<string, Set<string | undefined>>()
  for (const file of globSync('src/**/*.tsx')) {
    const code = readFileSync(file, 'utf8')
    for (const [, name, specifier] of code.matchAll(/import (\w+) from '(.+\.module\.css)'/g)) {
      const module = path.join(path.dirname(file), specifier!)
      const classes = used.get(module) ?? new Set<string | undefined>()
      for (const [, className] of code.matchAll(new RegExp(`(?<![/\\w])${name}\\.(\\w+)`, 'g'))) classes.add(className)
      used.set(module, classes)
    }
  }
  for (const module of globSync('src/**/*.module.css')) {
    const css = readFileSync(module, 'utf8').replace(/\/\*[^]*?\*\/|:global\(.*?\)/g, '')
    const defined = new Set([...css.matchAll(/\.([a-zA-Z][\w-]*)/g)].map(([, className]) => className))
    assert.deepEqual(used.get(module), defined, module)
  }
})
