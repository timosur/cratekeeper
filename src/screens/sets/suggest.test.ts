import assert from 'node:assert/strict'
import { test } from 'node:test'
import { suggest } from './suggest.ts'

/** Noon local time, so the day is the same in every time zone. */
const modified = new Date(2025, 2, 2, 12).getTime() / 1000
const of = (file_name: string, date: string | null = null, title?: string) => suggest({ file_name, title, modified_epoch: modified }, date)
const found = (date: string, name: string) => ({ date, name, fromFile: false })

void test('a date at the end of the name is read with the day first', () => {
  assert.deepEqual(of('einstein - boulderroom after hours 22-11-24.MP3'), found('2024-11-22', 'einstein - boulderroom after hours'))
})

void test('a date joined to the name with a dash is taken off with the dash', () => {
  assert.deepEqual(of('Chill-20-08-23.MP3'), found('2023-08-20', 'Chill'))
})

void test('a date that starts with a four-digit year is read year first', () => {
  assert.deepEqual(of('2024-11-22 einstein.mp3'), found('2024-11-22', 'einstein'))
})

void test('dots and underscores separate a date too', () => {
  assert.deepEqual(of('einstein 22.11.24.mp3'), found('2024-11-22', 'einstein'))
  assert.deepEqual(of('2024_11_22_einstein.mp3'), found('2024-11-22', 'einstein'))
})

void test('a four-digit year at the end of a date is read', () => {
  assert.deepEqual(of('einstein 22-11-2019.mp3'), found('2019-11-22', 'einstein'))
})

void test('a name without a date gets the date of the file and says so', () => {
  assert.deepEqual(of('ZOOM0004.MP3'), { date: '2025-03-02', name: 'ZOOM0004', fromFile: true })
})

void test('an impossible date stays in the name', () => {
  assert.deepEqual(of('set 45-13-24.mp3'), { date: '2025-03-02', name: 'set 45-13-24', fromFile: true })
})

void test('a date and name in the tags win over the file name', () => {
  assert.deepEqual(of('Chill-20-08-23.mp3', '2021-05-04', 'Sunday'), found('2021-05-04', 'Sunday'))
})
