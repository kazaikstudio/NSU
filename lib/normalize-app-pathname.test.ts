import assert from 'node:assert/strict'
import test from 'node:test'
import { normalizeAppPathname } from './normalize-app-pathname'

test('normalizes static export trailing slashes', () => {
  assert.equal(normalizeAppPathname('/pictures/'), '/pictures')
  assert.equal(normalizeAppPathname('/'), '/')
})

test('strips the GitHub Pages base path before matching routes', () => {
  assert.equal(normalizeAppPathname('/NSU/pictures/', '/NSU'), '/pictures')
  assert.equal(normalizeAppPathname('/NSU/', '/NSU'), '/')
  assert.equal(normalizeAppPathname('/NSU-other/pictures/', '/NSU'), '/NSU-other/pictures')
})
