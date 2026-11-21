// Reads a Word (.docx) file in the order it is written, and keeps the pictures and tables that sit between the questions.
// The text comes out as plain lines (with Word's automatic numbering written out, such as "1." and "A."), and a line like
// ⟦IMG:pic1⟧ or ⟦TBL:0⟧ marks the place where a picture or a table was. Nothing here needs a library.

export type DocxPicture = { id: string; bytes: Uint8Array; type: string }
export type DocxContent = { text: string; tables: string[][][]; pictures: Record<string, DocxPicture>; warnings: string[] }

const MIME: Record<string, string> = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', bmp: 'image/bmp' }

// ---------- reading the zip ----------

type ZipEntry = { method: number; csize: number; local: number }

function listZip(bytes: Uint8Array): Map<string, ZipEntry> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  let eocd = -1
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 65557); i -= 1) if (view.getUint32(i, true) === 0x06054b50) { eocd = i; break }
  if (eocd < 0) throw new Error('NOT_ZIP')
  const total = view.getUint16(eocd + 10, true)
  let offset = view.getUint32(eocd + 16, true)
  const entries = new Map<string, ZipEntry>()
  for (let n = 0; n < total; n += 1) {
    if (view.getUint32(offset, true) !== 0x02014b50) break
    const nameLength = view.getUint16(offset + 28, true)
    const extraLength = view.getUint16(offset + 30, true)
    const commentLength = view.getUint16(offset + 32, true)
    const name = new TextDecoder().decode(bytes.subarray(offset + 46, offset + 46 + nameLength)).replace(/\\/g, '/').replace(/^\//, '')
    entries.set(name, { method: view.getUint16(offset + 10, true), csize: view.getUint32(offset + 20, true), local: view.getUint32(offset + 42, true) })
    offset += 46 + nameLength + extraLength + commentLength
  }
  return entries
}

async function entryBytes(bytes: Uint8Array, entry: ZipEntry): Promise<Uint8Array> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const start = entry.local + 30 + view.getUint16(entry.local + 26, true) + view.getUint16(entry.local + 28, true)
  const raw = bytes.subarray(start, start + entry.csize)
  if (entry.method === 0) return raw
  if (entry.method !== 8) throw new Error('UNSUPPORTED_ZIP')
  if (typeof DecompressionStream === 'undefined') throw new Error('NO_DECOMPRESS')
  const stream = new Blob([raw as BlobPart]).stream().pipeThrough(new DecompressionStream('deflate-raw'))
  return new Uint8Array(await new Response(stream).arrayBuffer())
}

const decode = (value: Uint8Array) => new TextDecoder().decode(value)

function unescapeXml(value: string): string {
  return value.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'")
    .replace(/&#x([0-9a-f]+);/gi, (_m, hex) => String.fromCodePoint(parseInt(hex, 16))).replace(/&#(\d+);/g, (_m, dec) => String.fromCodePoint(Number(dec))).replace(/&amp;/g, '&')
}

// ---------- Word's automatic numbering ("1.", "A)") ----------

type Level = { fmt: string; text: string; start: number }

function parseNumbering(xml: string): { abstracts: Map<string, Level[]>; nums: Map<string, string> } {
  const abstracts = new Map<string, Level[]>()
  for (const abstract of xml.matchAll(/<w:abstractNum\b[^>]*w:abstractNumId="(\d+)"[^>]*>([\s\S]*?)<\/w:abstractNum>/g)) {
    const levels: Level[] = []
    for (const level of abstract[2].matchAll(/<w:lvl\b[^>]*w:ilvl="(\d+)"[^>]*>([\s\S]*?)<\/w:lvl>/g)) {
      levels[Number(level[1])] = {
        fmt: /<w:numFmt\b[^>]*w:val="([^"]+)"/.exec(level[2])?.[1] ?? 'decimal',
        text: /<w:lvlText\b[^>]*w:val="([^"]*)"/.exec(level[2])?.[1] ?? '',
        start: Number(/<w:start\b[^>]*w:val="(\d+)"/.exec(level[2])?.[1] ?? 1),
      }
    }
    abstracts.set(abstract[1], levels)
  }
  const nums = new Map<string, string>()
  for (const num of xml.matchAll(/<w:num\b[^>]*w:numId="(\d+)"[^>]*>([\s\S]*?)<\/w:num>/g)) {
    const abstractId = /<w:abstractNumId\b[^>]*w:val="(\d+)"/.exec(num[2])?.[1]
    if (abstractId) nums.set(num[1], abstractId)
  }
  return { abstracts, nums }
}

const letters = (n: number) => { let out = ''; let value = n; while (value > 0) { value -= 1; out = String.fromCharCode(97 + (value % 26)) + out; value = Math.floor(value / 26) } return out }
const roman = (n: number) => { const parts: [number, string][] = [[1000, 'm'], [900, 'cm'], [500, 'd'], [400, 'cd'], [100, 'c'], [90, 'xc'], [50, 'l'], [40, 'xl'], [10, 'x'], [9, 'ix'], [5, 'v'], [4, 'iv'], [1, 'i']]; let out = ''; let value = n; for (const [size, text] of parts) while (value >= size) { out += text; value -= size } return out }
const formatCounter = (fmt: string, n: number) => fmt === 'upperLetter' ? letters(n).toUpperCase() : fmt === 'lowerLetter' ? letters(n) : fmt === 'upperRoman' ? roman(n).toUpperCase() : fmt === 'lowerRoman' ? roman(n) : String(n)

// ---------- the document ----------

export async function readDocxContent(buffer: ArrayBuffer): Promise<DocxContent> {
  const bytes = new Uint8Array(buffer)
  const entries = listZip(bytes)
  const documentEntry = entries.get('word/document.xml')
  if (!documentEntry) throw new Error('NO_DOC')
  const documentXml = decode(await entryBytes(bytes, documentEntry))
  const bodyStart = documentXml.indexOf('<w:body')
  // pictures often appear twice in Word files (a modern copy and an old "fallback" copy): keep the modern one only
  const body = (bodyStart >= 0 ? documentXml.slice(bodyStart) : documentXml).replace(/<mc:Fallback>[\s\S]*?<\/mc:Fallback>/g, '')

  const rels = new Map<string, string>()
  const relsEntry = entries.get('word/_rels/document.xml.rels')
  if (relsEntry) {
    for (const rel of decode(await entryBytes(bytes, relsEntry)).matchAll(/<Relationship\b[^>]*>/g)) {
      const id = /\bId="([^"]+)"/.exec(rel[0])?.[1]
      const target = /\bTarget="([^"]+)"/.exec(rel[0])?.[1]
      if (id && target) rels.set(id, target)
    }
  }
  const numberingEntry = entries.get('word/numbering.xml')
  const numbering = numberingEntry ? parseNumbering(decode(await entryBytes(bytes, numberingEntry))) : { abstracts: new Map<string, Level[]>(), nums: new Map<string, string>() }

  const warnings: string[] = []
  const pictures: Record<string, DocxPicture> = {}
  const pictureByRel = new Map<string, string | null>()
  async function pictureFor(rId: string): Promise<string | null> {
    if (pictureByRel.has(rId)) return pictureByRel.get(rId) ?? null
    let id: string | null = null
    const target = rels.get(rId)
    if (target) {
      const path = target.startsWith('/') ? target.slice(1) : `word/${target.replace(/^\.\//, '')}`
      const entry = entries.get(path)
      const extension = path.split('.').pop()?.toLowerCase() || ''
      if (entry && MIME[extension]) {
        id = `pic${Object.keys(pictures).length + 1}`
        pictures[id] = { id, bytes: await entryBytes(bytes, entry), type: MIME[extension] }
      } else if (entry) {
        const note = `A picture saved as .${extension} cannot be used. In Word, right-click it, choose Save as Picture, save it as PNG, and insert that PNG instead.`
        if (!warnings.includes(note)) warnings.push(note)
      }
    }
    pictureByRel.set(rId, id)
    return id
  }
  async function picturesIn(inner: string): Promise<string[]> {
    const ids: string[] = []
    for (const match of inner.matchAll(/<a:blip\b[^>]*\br:embed="([^"]+)"|<v:imagedata\b[^>]*\br:id="([^"]+)"/g)) {
      const id = await pictureFor(match[1] ?? match[2])
      if (id && !ids.includes(id)) ids.push(id)
    }
    return ids
  }

  const paragraphText = (inner: string) => [...inner.matchAll(/<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>|<w:tab\s*\/>|<w:br\s*\/>/g)].map((m) => (m[1] !== undefined ? unescapeXml(m[1]) : ' ')).join('')

  const counters = new Map<string, number[]>()
  function numberLabel(inner: string): string {
    const numId = /<w:numPr>[\s\S]*?<w:numId\b[^>]*w:val="(\d+)"/.exec(inner)?.[1]
    if (!numId || numId === '0') return ''
    const abstractId = numbering.nums.get(numId)
    const levels = abstractId ? numbering.abstracts.get(abstractId) : undefined
    if (!levels) return ''
    const level = Number(/<w:ilvl\b[^>]*w:val="(\d+)"/.exec(inner)?.[1] ?? 0)
    const definition = levels[level]
    if (!definition) return ''
    const state = counters.get(numId) ?? []
    state[level] = (state[level] ?? definition.start - 1) + 1
    state.length = level + 1 // starting a level restarts the deeper ones
    counters.set(numId, state)
    if (definition.fmt === 'bullet' || definition.fmt === 'none' || !definition.text) return ''
    return definition.text.replace(/%(\d)/g, (_m, digit) => {
      const index = Number(digit) - 1
      return formatCounter(levels[index]?.fmt ?? 'decimal', state[index] ?? levels[index]?.start ?? 1)
    }).trim()
  }

  const lines: string[] = []
  const tables: string[][][] = []
  for (const block of body.matchAll(/<w:tbl\b[\s\S]*?<\/w:tbl>|<w:p\b[\s\S]*?<\/w:p>/g)) {
    const chunk = block[0]
    if (chunk.startsWith('<w:tbl')) {
      const rowsOut = [...chunk.matchAll(/<w:tr\b[\s\S]*?<\/w:tr>/g)].map((tr) => [...tr[0].matchAll(/<w:tc\b[\s\S]*?<\/w:tc>/g)].map((tc) => [...tc[0].matchAll(/<w:p\b[\s\S]*?<\/w:p>/g)].map((p) => paragraphText(p[0]).trim()).filter(Boolean).join(' ')))
      const kept = rowsOut.filter((row) => row.some(Boolean))
      if (kept.length) { tables.push(kept); lines.push(`⟦TBL:${tables.length - 1}⟧`) }
      for (const id of await picturesIn(chunk)) lines.push(`⟦IMG:${id}⟧`) // pictures placed inside table cells
      continue
    }
    const label = numberLabel(chunk)
    const text = paragraphText(chunk).trim()
    if (text) lines.push(label ? `${label} ${text}` : text)
    for (const id of await picturesIn(chunk)) lines.push(`⟦IMG:${id}⟧`)
  }
  if (/<m:oMath\b/.test(body)) warnings.push('This document has Word equations. They cannot be read yet, so check the questions that contain them.')
  return { text: lines.join('\n'), tables, pictures, warnings }
}

// Makes a picture ready to save: shrinks it (long side 1400 px) and re-saves it as PNG or JPG, which every device can show.
export async function preparePicture(picture: DocxPicture): Promise<Blob> {
  const bitmap = await createImageBitmap(new Blob([picture.bytes as BlobPart], { type: picture.type }))
  const scale = Math.min(1, 1400 / Math.max(bitmap.width, bitmap.height))
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(bitmap.width * scale))
  canvas.height = Math.max(1, Math.round(bitmap.height * scale))
  const context = canvas.getContext('2d')
  if (!context) throw new Error('NO_CANVAS')
  const keepsPng = picture.type !== 'image/jpeg'
  if (!keepsPng) { context.fillStyle = '#ffffff'; context.fillRect(0, 0, canvas.width, canvas.height) }
  context.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
  bitmap.close()
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, keepsPng ? 'image/png' : 'image/jpeg', 0.88))
  if (!blob) throw new Error('NO_BLOB')
  if (blob.size > 4_000_000) throw new Error('TOO_LARGE')
  return blob
}
