import { readFileSync } from 'node:fs'
import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'

async function createProject(page: Page, name: string) {
  await page.goto('/')
  await page.getByRole('button', { name: 'New project' }).first().click()
  await page.getByLabel('Project name').fill(name)
  await page.getByRole('button', { name: 'Create' }).click()
  await expect(page.getByRole('status').getByText(/^Assembled/)).toBeVisible()
}

const editor = (page: Page) => page.getByRole('textbox', { name: /^Code:/ })

async function replaceCode(page: Page, code: string) {
  await editor(page).click()
  await page.keyboard.press('ControlOrMeta+a')
  await page.keyboard.insertText(code)
}

/** Colour in the middle of the C64's screen. */
const middle = (page: Page) =>
  page.getByLabel('C64 screen').evaluate((el) => {
    const canvas = el as HTMLCanvasElement
    const copy = document.createElement('canvas')
    copy.width = canvas.width
    copy.height = canvas.height
    const g = copy.getContext('2d')
    g?.drawImage(canvas, 0, 0)
    return [
      ...(g?.getImageData(canvas.width >> 1, canvas.height >> 1, 1, 1).data ??
        []),
    ].slice(0, 3)
  })

const RED = 'BasicUpstart2(start)\nstart: lda #RED\n sta $d021\n jmp *\n'

test('a new project assembles and runs on the C64', async ({ page }) => {
  await createProject(page, 'Colours')
  await replaceCode(
    page,
    `${RED.replace('jmp *', 'ldx #0\n lda #32\nclear: sta $0400,x\n sta $0500,x\n sta $0600,x\n sta $0700,x\n inx\n bne clear\n jmp *')}`,
  )
  await page.keyboard.press('ControlOrMeta+Enter')
  await expect
    .poll(
      async () => {
        const [r, g, b] = await middle(page)
        return r > 80 && r > g * 1.3 && r > b * 1.3
      },
      { timeout: 25_000 },
    )
    .toBe(true)
})

test('mistakes are marked, listed and lead to their line', async ({ page }) => {
  await createProject(page, 'Mistakes')
  await replaceCode(page, '* = $1000\n    lda missing\n    rts\n')
  const problem = page.getByRole('button', { name: /Can't find 'missing'/ })
  await expect(problem).toContainText('main.asm:2')
  await expect(page.locator('.cm-lintRange-error')).toHaveText('missing')
  await problem.click()
  await page.keyboard.insertText('here')
  await expect(
    page.getByRole('button', { name: /'heremissing'/ }),
  ).toBeVisible()
})

test('typing in the editor stays out of the C64', async ({ page }) => {
  await createProject(page, 'Keys')
  await page.getByRole('button', { name: 'Run' }).click()
  await expect(page.getByLabel('C64 screen')).toBeFocused()
  await replaceCode(page, '// a b c')
  await editor(page).press('ArrowLeft')
  await page.keyboard.type('x')
  await expect(editor(page)).toHaveText('// a b xc')
})

test('files can be added and imported, and work survives a reload', async ({
  page,
}) => {
  await createProject(page, 'Files')
  await page.getByRole('button', { name: 'New file' }).click()
  await page.getByLabel('File name').fill('lib/colours.asm')
  await page.getByRole('button', { name: 'Create' }).click()
  await replaceCode(page, '.const MINE = 7\n')
  await page.getByRole('tab', { name: 'main.asm' }).click()
  await replaceCode(
    page,
    '#import "lib/colours.asm"\n* = $1000\n    lda #MINE\n',
  )
  await expect(
    page.getByRole('status').getByText(/^Assembled 2 bytes/),
  ).toBeVisible()
  await page.waitForTimeout(800) // the autosave
  await page.reload()
  await expect(
    page.getByRole('status').getByText(/^Assembled 2 bytes/),
  ).toBeVisible()
  await expect(editor(page)).toContainText('lda #MINE')
})

test('each file keeps its own undo history', async ({ page }) => {
  await createProject(page, 'Undo')
  await replaceCode(page, '// one')
  await page.getByRole('button', { name: 'New file' }).click()
  await page.getByLabel('File name').fill('two.asm')
  await page.getByRole('button', { name: 'Create' }).click()
  await replaceCode(page, '// two')
  await page.keyboard.press('ControlOrMeta+z')
  await expect(editor(page)).toHaveText('')
  await page.getByRole('tab', { name: 'main.asm' }).click()
  await expect(editor(page)).toHaveText('// one')
  await editor(page).click()
  await page.keyboard.press('ControlOrMeta+z')
  await expect(editor(page)).toContainText('BasicUpstart2')
})

test('a project exports as a zip and comes back', async ({ page }) => {
  await createProject(page, 'Round trip')
  await replaceCode(page, RED)
  await page.getByRole('button', { name: 'Export' }).click()
  const download = page.waitForEvent('download')
  await page.getByRole('menuitem', { name: /Whole project/ }).click()
  const zip = readFileSync(await (await download).path())
  await page.goto('/')
  await page
    .getByLabel('Import files')
    .setInputFiles({ name: 'x.zip', mimeType: 'application/zip', buffer: zip })
  await expect(page.getByRole('heading', { name: 'Round trip' })).toBeAttached()
  await expect(editor(page)).toContainText('lda #RED')
})

const NAMES = `* = $1000
    jmp finish
    lda table,x
// Where it all ends
finish:
    rts
table: .byte 1
`

test('go to a label, find its uses, and go back', async ({ page }) => {
  await createProject(page, 'Names')
  await replaceCode(page, NAMES)
  await page.keyboard.press('ControlOrMeta+Home')
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('End')
  await page.keyboard.press('F12')
  const line = page.locator('.cm-activeLine')
  await expect(line).toHaveText('finish:')
  await page.keyboard.press('Alt+ArrowLeft')
  await expect(line).toHaveText('    jmp finish')

  await page.keyboard.press('Shift+F12')
  const uses = page.getByRole('tabpanel').getByRole('listitem')
  await expect(uses).toHaveCount(2)
  await uses.first().click()
  await expect(line).toHaveText('finish:')

  await page
    .locator('.cm-line', { hasText: 'lda table' })
    .getByText('table')
    .click({ modifiers: ['ControlOrMeta'], position: { x: 90, y: 8 } })
  await expect(line).toHaveText('table: .byte 1')
})

test('help shows cycle counts, and what a label is', async ({ page }) => {
  await createProject(page, 'Help')
  await replaceCode(page, NAMES)
  const help = page.getByLabel('Help')
  await page.keyboard.press('ControlOrMeta+Home')
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('End')
  await expect(
    page.getByRole('status').getByText(/^Assembled 8 bytes/),
  ).toBeVisible()
  await page.keyboard.press('F1')
  await expect(help).toContainText('label finish = $1006 (4102)')
  await expect(help).toContainText('Where it all ends')
  await page.keyboard.press('Escape')
  await expect(help).toBeHidden()

  await page.getByText('lda', { exact: true }).hover()
  await expect(help).toContainText('Load A')
  await expect(help.locator('[aria-current]')).toHaveText('lda $1234,x34+$bd')
})

test('Enter after a finished word starts a new line', async ({ page }) => {
  await createProject(page, 'Enter')
  await replaceCode(page, '')
  await page.keyboard.type('    ld', { delay: 60 })
  await expect(page.getByRole('option', { name: /^lda/ })).toBeVisible()
  await page.keyboard.type('x #1', { delay: 60 })
  await page.keyboard.press('Enter')
  await page.keyboard.type('rts', { delay: 60 })
  await page.keyboard.press('Enter')
  await page.keyboard.type('nop')
  await expect(page.locator('.cm-line')).toHaveText([
    '    ldx #1',
    '    rts',
    '    nop',
  ])
})

const COUNTER = `BasicUpstart2(start)
* = $1000
start:
    sei
loop:
    ldx #5
    jsr count
    stx $0400
    jmp loop
count:
    inc total
    inx
    rts
total: .byte 0
`

test('breakpoints stop the program, and it can be stepped', async ({
  page,
}) => {
  await createProject(page, 'Debug')
  await replaceCode(page, COUNTER)
  await expect(page.getByRole('status').getByText(/^Assembled/)).toBeVisible()
  // On a label: it goes to the instruction below.
  await page.waitForTimeout(500)
  await page.locator('.cm-breakpoints .cm-gutterElement:visible').nth(5).click()
  await expect(page.locator('.cm-breakpoint:visible')).toHaveCount(1)
  await page.getByRole('button', { name: 'Run' }).click()

  const line = page.locator('.cm-stopped')
  await expect(line).toHaveText('    ldx #5', { timeout: 20_000 })
  await page.keyboard.press('F10')
  await expect(line).toHaveText('    jsr count')
  const registers = page.getByLabel('Registers', { exact: true })
  await expect(registers).toContainText('X05')

  await page.keyboard.press('F10')
  await expect(line).toHaveText('    stx $0400')
  await expect(registers).toContainText('X06')

  await page.getByLabel('Address or name').fill('total')
  await page.keyboard.press('Enter')
  const first = page.getByLabel('Memory contents').getByRole('cell').first()
  await expect(first).toHaveText('01')

  // Round again, and this time into the subroutine and out
  await page.getByRole('button', { name: 'Continue' }).click()
  await expect(line).toHaveText('    ldx #5')
  await page.keyboard.press('F10')
  await expect(line).toHaveText('    jsr count')
  await page.keyboard.press('F11')
  await expect(line).toHaveText('    inc total')
  await page.keyboard.press('F11')
  await expect(line).toHaveText('    inx')
  await expect(first).toHaveText('02')
  await page.keyboard.press('Shift+F11')
  await expect(line).toHaveText('    stx $0400')

  // Without the breakpoint it runs on, until paused.
  await page.locator('.cm-breakpoint:visible').click()
  await expect(page.locator('.cm-breakpoint:visible')).toHaveCount(0)
  await page.keyboard.press('F5')
  await expect(line).toHaveCount(0)
  await expect(page.getByRole('toolbar').getByRole('status')).toHaveText(
    'Running',
  )
  await page.getByRole('button', { name: 'Pause' }).click()
  await expect(line).toHaveCount(1)
})

test('breakpoints move with their line and survive a reload', async ({
  page,
}) => {
  await createProject(page, 'Moves')
  await replaceCode(page, COUNTER)
  await page.waitForTimeout(500)
  await page.keyboard.press('ControlOrMeta+Home')
  for (let i = 0; i < 6; i++) await page.keyboard.press('ArrowDown')
  await page.keyboard.press('F9')
  await expect(page.locator('.cm-breakpoint:visible')).toHaveCount(1)
  await page.keyboard.press('ControlOrMeta+Home')
  await page.keyboard.press('Enter')
  const saved = () =>
    page.evaluate(() =>
      Object.entries(localStorage)
        .filter(([k]) => k.startsWith('c64-code:breakpoints:'))
        .map(([, v]) => JSON.parse(v) as unknown),
    )
  await expect.poll(saved).toEqual([{ 'main.asm': [8] }])
  await page.waitForTimeout(800) // the autosave
  await page.reload()
  await expect(page.locator('.cm-breakpoint:visible')).toHaveCount(1)
})

test('a C64-Pad project becomes files, and adding it again updates them', async ({
  page,
}) => {
  await createProject(page, 'Assets')
  const path = 'src/c64pad/__fixtures__/every-kind.c64pad'
  const add = page.getByLabel('Add files', { exact: true })
  await add.setInputFiles(path)
  const dialog = page.getByRole('dialog', { name: 'Add from “Every Kind”' })
  await expect(dialog.getByRole('button', { name: 'Add 10' })).toBeVisible()
  await dialog.getByRole('button', { name: 'Clear: Charsets' }).click()
  await dialog.getByRole('button', { name: 'Clear: Maps' }).click()
  // A map brings its charset
  await dialog.getByRole('checkbox', { name: /^Lines/ }).check()
  await expect(
    dialog.getByRole('checkbox', { name: /^10-1 256/ }),
  ).toBeChecked()
  await dialog.getByRole('button', { name: 'Add 3' }).click()
  await expect(page.getByRole('tab', { name: 'ships.asm' })).toBeVisible()

  await page.getByRole('tab', { name: 'main.asm' }).click()
  await replaceCode(
    page,
    '* = $2000\n#import "every-kind/ships.asm"\nstart: lda #ships_mc1\n    rts\n',
  )
  await expect(page.getByRole('status').getByText(/^Assembled/)).toBeVisible()
  await editor(page).getByText('ships_mc1').click()
  await page.keyboard.press('F12')
  await expect(page.getByRole('tab', { name: 'ships.asm' })).toHaveAttribute(
    'aria-selected',
    'true',
  )
  await expect(editor(page)).toContainText('ships_mc1 = 2')

  // Changed in C64-Pad since
  const later = readFileSync(path, 'utf8').replace(
    '"multicolor1": 2,',
    '"multicolor1": 5,',
  )
  await add.setInputFiles({
    name: 'every-kind.c64pad',
    mimeType: '',
    buffer: Buffer.from(later),
  })
  const update = page.getByRole('dialog', { name: 'Update from “Every Kind”' })
  await expect(update.getByRole('checkbox', { name: /^Ships/ })).toBeChecked()
  // What is here already comes before what could be added
  await expect(
    update
      .getByRole('group', { name: 'Charsets' })
      .getByRole('checkbox')
      .first(),
  ).toHaveAccessibleName(/^10-1.*Up to date/)
  await update.getByRole('button', { name: 'Update 1' }).click()
  await expect(editor(page)).toContainText('ships_mc1 = 5')
})

test('build options reach the assembler, and mistakes in them are explained', async ({
  page,
}) => {
  await createProject(page, 'Options')
  await replaceCode(
    page,
    '* = $1000\n#if DEBUG\n    lda missing\n#endif\n    rts\n',
  )
  await expect(page.getByRole('status').getByText(/^Assembled/)).toBeVisible()
  await page.getByRole('button', { name: 'Build options' }).click()
  const box = page.getByRole('dialog', { name: 'Build options' })
  await box.getByRole('textbox').fill('-debugg')
  await box.getByRole('button', { name: 'Save' }).click()
  await expect(box.getByRole('alert')).toContainText('-debugg isn’t an option')
  await box.getByRole('textbox').fill('-define DEBUG')
  await box.getByRole('button', { name: 'Save' }).click()
  await expect(
    page.getByRole('button', { name: /Can't find 'missing'/ }),
  ).toBeVisible()
})

test('folders start closed, and show what is in them when opened', async ({
  page,
}) => {
  await createProject(page, 'Folders')
  for (const path of ['src/lib/a.asm', 'src/b.asm']) {
    await page.getByRole('button', { name: 'New file' }).click()
    await page.getByLabel('File name').fill(path)
    await page.getByRole('button', { name: 'Create' }).click()
    await expect(editor(page)).toHaveAccessibleName(`Code: ${path}`)
  }
  await page.waitForTimeout(800) // the autosave
  await page.reload()
  const files = page.getByRole('navigation', { name: 'Files' })
  const folder = (name: string) =>
    files.getByRole('button', { name, exact: true })
  const file = (path: string) => files.getByTitle(path, { exact: true })
  await expect(file('main.asm')).toBeVisible()
  await expect(folder('src/')).toHaveAttribute('aria-expanded', 'false')
  await expect(folder('lib/')).toBeHidden()

  await folder('src/').click()
  await expect(file('src/b.asm')).toBeVisible()
  await expect(folder('lib/')).toHaveAttribute('aria-expanded', 'false')
  await expect(file('src/lib/a.asm')).toBeHidden()
  await folder('lib/').click()
  await file('src/lib/a.asm').click()
  await expect(editor(page)).toHaveAccessibleName('Code: src/lib/a.asm')
  await folder('src/').click()
  await expect(file('src/lib/a.asm')).toBeHidden()
})

test('a build list makes a cartridge and runs it', async ({ page }) => {
  await createProject(page, 'Cartridge')
  const cart = `#import "red.sym"
.encoding "ascii"
.segmentdef Crt [start=0, outBin="red.crt"]
.segmentdef Rom [start=$8000, max=$9fff]
.segment Crt
.text "C64 CARTRIDGE   "
.byte 0,0,0,$40, 1,0, 0,0, 0,1, 0,0,0,0,0,0
.fill 32, 0
.text "CHIP"
.byte 0,0,$20,$10, 0,0, 0,0, $80,0, $20,0
.segmentout [segments="Rom"]
.segment Rom
  .word cold, cold
  .byte $c3, $c2, $cd, $38, $30
cold: ldx #0
!: lda part,x
  sta start,x
  inx
  bne !-
  jmp start
part: .import c64 "red.prg"
  .fill $a000 - *, $ff
`
  const file = (name: string, text: string) => ({
    name,
    mimeType: 'text/plain',
    buffer: Buffer.from(text),
  })
  await page
    .getByLabel('Add files', { exact: true })
    .setInputFiles([
      file('game.build', 'red.asm -symbolfile\ncart.asm\n'),
      file(
        'red.asm',
        '* = $c000\nstart: lda #RED\n sta $d021\n lda #$1b\n sta $d011\n jmp *\n',
      ),
      file('cart.asm', cart),
    ])
  await page.getByRole('button', { name: 'Actions for game.build' }).click()
  await page.getByRole('menuitem', { name: 'Make this the main file' }).click()
  await expect(
    page.getByRole('status').getByText(/^Assembled red\.crt, 8K/),
  ).toBeVisible()
  await page.keyboard.press('ControlOrMeta+Enter')
  await expect
    .poll(
      async () => {
        const [r, g, b] = await middle(page)
        return r > 80 && r > g * 1.3 && r > b * 1.3
      },
      { timeout: 25_000 },
    )
    .toBe(true)
})

test('a missing file’s folder can be added from the problems list', async ({
  page,
}) => {
  await createProject(page, 'Missing')
  await page.getByRole('button', { name: 'New file' }).click()
  await page.getByLabel('File name').fill('lib/colours.asm')
  await page.getByRole('button', { name: 'Create' }).click()
  await page.getByRole('tab', { name: 'main.asm' }).click()
  await replaceCode(page, '#import "colours.asm"\n* = $1000\n    rts\n')
  await page.getByRole('button', { name: 'Look in lib' }).click()
  await expect(page.getByText('No problems.')).toBeVisible()
  await page.getByRole('button', { name: 'Build options' }).click()
  await expect(page.getByRole('dialog').getByRole('textbox')).toHaveValue(
    '-libdir lib',
  )
})

test('it stops when memory changes or is read, and what it has can be changed', async ({
  page,
}) => {
  await createProject(page, 'Watch')
  await replaceCode(page, COUNTER)
  await page.getByRole('button', { name: 'Run' }).click()
  await page.getByRole('button', { name: 'Registers and memory' }).click()
  const watches = page.getByRole('region', { name: 'Stop when' })
  const address = watches.getByLabel('Address to watch')
  await address.fill('total')
  await page.keyboard.press('Enter')
  const line = page.locator('.cm-stopped')
  const why = page.getByRole('alert')
  await expect(line).toHaveText('    inx', { timeout: 20_000 })
  await expect(why).toContainText(/total \$10\w\w changed from/)

  // From the start of the next run too, not before the program begins
  await page.getByRole('button', { name: 'Start again' }).click()
  await expect(why).toHaveCount(0)
  await expect(why).toContainText('changed from 00 to 01', { timeout: 20_000 })

  await watches.getByRole('button', { name: /^Don’t stop when total/ }).click()
  await address.fill('$0400')
  await watches.getByLabel('What happens to it').selectOption('is written')
  await watches.getByRole('button', { name: 'Add' }).click()
  await page.keyboard.press('F5')
  await expect(line).toHaveText('    stx $0400')
  await expect(why).toContainText('about to write $0400')

  const registers = page.getByLabel('Registers', { exact: true })
  await registers.getByRole('button', { name: /^X 06/ }).click()
  await page.keyboard.type('2a')
  await page.keyboard.press('Enter')
  await expect(registers).toContainText('X2a')
  await registers.getByRole('button', { name: 'C clear' }).click()
  await expect(registers.getByRole('button', { name: 'C set' })).toBeVisible()
  await page.keyboard.press('F10')
  const bytes = page.getByLabel('Memory contents').getByRole('cell')
  await expect(bytes.first()).toHaveText('2a')

  await bytes.first().getByRole('button').click()
  await page.keyboard.type('01')
  await page.keyboard.press('Tab')
  await page.keyboard.type('zz')
  await expect(page.getByLabel('New value at $0401')).toHaveAttribute(
    'aria-invalid',
    'true',
  )
  await page.keyboard.press('Escape')
  await expect(bytes.first()).toHaveText('01')
})

test('the progress bar stays inside the C64 panel', async ({ page }) => {
  let load = () => {}
  const held = new Promise<void>((resolve) => (load = resolve))
  await page.route('**/c64.wasm', async (route) => {
    await held
    await route.continue()
  })
  await createProject(page, 'Loading')
  await page.getByRole('button', { name: 'Run', exact: true }).click()

  const bar = page.locator('.c64-loader')
  await expect(bar).toBeVisible()
  const inner = await bar.boundingBox()
  const outer = await page.getByRole('region', { name: 'C64' }).boundingBox()
  if (!inner || !outer) throw new Error('Nothing to measure')
  expect(inner.width).toBeGreaterThan(100)
  expect(inner.x).toBeGreaterThanOrEqual(outer.x)
  expect(inner.x + inner.width).toBeLessThanOrEqual(outer.x + outer.width)
  expect(inner.y + inner.height).toBeLessThanOrEqual(outer.y + outer.height)

  load()
  // It fades, and doesn't stay for the next run
  await expect(bar).toHaveCSS('opacity', '0', { timeout: 20_000 })
  await page.getByRole('button', { name: 'Start again' }).click()
  await expect(bar).toHaveCount(1)
  await expect(bar).toHaveCSS('opacity', '0', { timeout: 20_000 })
})

test('a name can be renamed everywhere, without moving a breakpoint', async ({
  page,
}) => {
  await createProject(page, 'Rename')
  await replaceCode(page, `${NAMES}#if NEVER\n    jmp finish\n#endif\n`)
  await expect(
    page.getByRole('status').getByText(/^Assembled 8 bytes/),
  ).toBeVisible()
  await page.keyboard.press('ControlOrMeta+Home')
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('F9')
  await expect(page.locator('.cm-breakpoint:visible')).toHaveCount(1)
  await page.keyboard.press('End')
  await page.keyboard.press('F2')

  const dialog = page.getByRole('dialog', { name: 'Rename finish' })
  await expect(dialog).toContainText('2 places in 1 file')
  await expect(dialog.getByRole('checkbox')).toBeChecked()
  const name = dialog.getByLabel('New name')
  await name.fill('table')
  await name.press('Enter')
  await expect(dialog.getByRole('alert')).toContainText('already defined')
  await name.fill('theEnd')
  await name.press('Enter')
  await expect(dialog).toBeHidden()

  await expect(page.locator('.cm-line', { hasText: 'theEnd' })).toHaveCount(3)
  await expect(page.locator('.cm-line', { hasText: 'finish' })).toHaveCount(0)
  await expect(page.locator('.cm-breakpoint:visible')).toHaveCount(1)

  // Back in the code, where one undo takes it all back
  await expect(editor(page)).toBeFocused()
  await page.keyboard.press('ControlOrMeta+z')
  await expect(page.locator('.cm-line', { hasText: 'finish' })).toHaveCount(3)
})

test('renaming keeps the running program and its watches', async ({ page }) => {
  await createProject(page, 'Rename and watch')
  await replaceCode(page, COUNTER)
  await page.getByRole('button', { name: 'Run' }).click()
  await page.getByRole('button', { name: 'Registers and memory' }).click()
  const watches = page.getByRole('region', { name: 'Stop when' })
  await watches.getByLabel('Address to watch').fill('total')
  await page.keyboard.press('Enter')
  const why = page.getByRole('alert')
  await expect(why).toContainText('total $10', { timeout: 20_000 })

  await page
    .locator('.cm-line', { hasText: 'total' })
    .getByText('total')
    .first()
    .click()
  await page.keyboard.press('F2')
  await page.getByLabel('New name').fill('score')
  await page.keyboard.press('Enter')
  await expect(page.getByRole('dialog')).toBeHidden()

  // Still stopped in the same place, and the code still matches
  await expect(page.locator('.cm-stopped')).toHaveCount(1)
  await expect(page.getByText(/The code has changed since/)).toHaveCount(0)
  await expect(
    watches.getByRole('button', { name: /^Don’t stop when score/ }),
  ).toBeVisible()
  await page.keyboard.press('F5')
  await expect(why).toContainText('score $10', { timeout: 20_000 })
})

test('numbers show in hex, decimal and binary, and can be switched', async ({
  page,
}) => {
  await createProject(page, 'Numbers')
  await replaceCode(page, '* = $1000\n    lda #10\n')
  const line = page.locator('.cm-line', { hasText: 'lda' })
  await page.keyboard.press('ControlOrMeta+Home')
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('End')
  for (const want of ['%00001010', '$0a', '10']) {
    await page.keyboard.press('F4')
    await expect(line).toHaveText(`    lda #${want}`)
  }

  const help = page.getByLabel('Help')
  await line.getByText('10').hover()
  await expect(help).toContainText('$0a')
  await expect(help.locator('[aria-current]')).toContainText('10')
  await help.getByRole('button', { name: /Binary/ }).click()
  await expect(line).toHaveText('    lda #%00001010')
  await expect(help).toBeHidden()
  await expect(editor(page)).toBeFocused()
  await page.keyboard.press('ControlOrMeta+z')
  await expect(line).toHaveText('    lda #10')

  // F1 with the pointer on it too: one box, which stays when that leaves
  await line.getByText('10').click()
  await expect(help).toBeVisible()
  await page.keyboard.press('F1')
  await expect(help).toHaveCount(1)
  await page.mouse.move(700, 600)
  await page.waitForTimeout(600)
  await expect(help).toHaveCount(1)
  await help.getByRole('button', { name: /Hex/ }).click()
  await expect(line).toHaveText('    lda #$0a')
  await page.keyboard.press('F1')
  await expect(help).toContainText('$0a')
  await page.keyboard.press('Escape')
  await expect(help).toHaveCount(0)
})

test('a project can be started from a C64-Pad one', async ({ page }) => {
  await page.goto('/')
  await page.getByRole('button', { name: 'Import' }).click()
  const chooser = page.waitForEvent('filechooser')
  await page.getByRole('menuitem', { name: 'A C64-Pad project…' }).click()
  await (await chooser).setFiles('src/c64pad/__fixtures__/every-kind.c64pad')
  const dialog = page.getByRole('dialog', {
    name: 'New project from “Every Kind”',
  })
  await dialog.getByRole('button', { name: 'Create project' }).click()

  await expect(page.getByRole('heading', { name: 'Every Kind' })).toBeAttached()
  await expect(editor(page)).toContainText('BasicUpstart2(start)')
  await expect(page.getByRole('status').getByText(/^Assembled/)).toBeVisible()
  await page.getByRole('button', { name: 'Run' }).click()
  const colours = () =>
    page.getByLabel('C64 screen').evaluate((el) => {
      const { width, height } = el as HTMLCanvasElement
      const data = (el as HTMLCanvasElement)
        .getContext('2d')
        ?.getImageData(0, height >> 1, width, 1).data
      return new Set(new Uint32Array(data?.buffer ?? new ArrayBuffer(0))).size
    })
  // The map, rather than BASIC's two blues
  await expect.poll(colours, { timeout: 25_000 }).toBeGreaterThan(6)
})

test('assets can be shown one by one, or put in main.asm', async ({ page }) => {
  await page.goto('/')
  await page
    .getByLabel('Import a C64-Pad project')
    .setInputFiles('src/c64pad/__fixtures__/every-kind.c64pad')
  await page.getByRole('button', { name: 'Create project' }).click()
  await expect(page.getByRole('status').getByText(/^Assembled/)).toBeVisible()
  const files = page.getByRole('navigation', { name: 'Files' })
  await files.getByRole('button', { name: 'every-kind/', exact: true }).click()
  const lines = files.getByRole('button', { name: 'lines.asm', exact: true })
  const showing = (what: string) =>
    page.getByText(`This is the ${what}. Run goes back to your program.`)

  await lines.click()
  await page.getByRole('button', { name: 'Show on the C64' }).click()
  await expect(showing('map “Lines”')).toBeVisible()
  await expect(page.getByLabel('C64 screen')).toBeVisible()
  await files
    .getByRole('button', { name: 'Actions for every-kind/ships.asm' })
    .click()
  await page.getByRole('menuitem', { name: 'Show on the C64' }).click()
  await expect(showing('sprites “Ships”')).toBeVisible()
  const picker = page.getByLabel('C64-Pad asset')
  await picker.selectOption({ label: 'Big picture' })
  await expect(showing('map “Big picture”')).toBeVisible()
  await picker.selectOption({ label: 'Lines' })
  await expect(showing('map “Lines”')).toBeVisible()
  await page.getByRole('button', { name: 'Run', exact: true }).click()
  await expect(showing('map “Lines”')).toBeHidden()

  // Nobody has changed main.asm, so it doesn't ask.
  await page.getByRole('button', { name: 'Use in main.asm' }).click()
  await expect(editor(page)).toContainText('It shows the map "Lines"')
  await editor(page).click()
  await page.keyboard.press('ControlOrMeta+End')
  await page.keyboard.type('// mine')
  await files.getByRole('button', { name: 'level.asm', exact: true }).click()
  await page.getByRole('button', { name: 'Use in main.asm' }).click()
  await page.getByRole('button', { name: 'Replace' }).click()
  await expect(editor(page)).toContainText('It shows the map "Level"')
  await editor(page).click()
  await page.keyboard.press('ControlOrMeta+z')
  await expect(editor(page)).toContainText('It shows the map "Lines"')
})

test('other programs are checked, without stopping the main one', async ({
  page,
}) => {
  await createProject(page, 'Two')
  await page.getByRole('button', { name: 'New file' }).click()
  await page.getByLabel('File name').fill('intro.asm')
  await page.getByRole('button', { name: 'Create' }).click()
  await expect(editor(page)).toHaveAccessibleName('Code: intro.asm')
  await replaceCode(page, '* = $1000\n    lda oops\n')
  const problem = page.getByRole('button', { name: /Can't find 'oops'/ })
  await expect(problem).toContainText('intro.asm:2')
  await expect(page.getByText(/^In other programs/)).toBeVisible()
  await expect(
    page.getByRole('status').getByText(/checked 1 other program$/),
  ).toBeVisible()
  await page.getByRole('button', { name: 'Run', exact: true }).click()
  await expect(page.getByLabel('C64 screen')).toBeVisible()

  await replaceCode(page, '* = $1000\n    lda #0\n')
  await expect(page.getByText('No problems.')).toBeVisible()
})

test('a new project can be a cartridge, which runs', async ({ page }) => {
  await page.goto('/')
  await page.getByRole('button', { name: 'New project' }).first().click()
  await page.getByLabel('Project name').fill('Cart')
  await page.getByText('Cartridge', { exact: true }).click()
  await page.getByLabel('Kind of cartridge').selectOption('Ocean 512K')
  await page.getByRole('button', { name: 'Create' }).click()
  await expect(page.getByRole('status').getByText(/^Assembled/)).toBeVisible()
  await expect(page.getByRole('tab', { name: 'main.asm' })).toBeVisible()
  await expect(
    page.getByRole('button', { name: 'Target: Ocean 512K' }),
  ).toBeVisible()
  await replaceCode(page, `${RED}`)
  await page.keyboard.press('ControlOrMeta+Enter')
  await expect
    .poll(
      async () => {
        const [r, g, b] = await middle(page)
        return r > 80 && r > g * 1.3 && r > b * 1.3
      },
      { timeout: 25_000 },
    )
    .toBe(true)
  await page.getByRole('button', { name: 'Export' }).click()
  await expect(
    page.getByRole('menuitem', { name: 'Program (Cart.crt)' }),
  ).toBeVisible()
})

test('a target can be changed, and a disk is in the drive', async ({
  page,
}) => {
  test.setTimeout(60_000)
  await createProject(page, 'Loader')
  // Loads a file from the drive it came from, which makes the screen red
  await replaceCode(
    page,
    `BasicUpstart2(start)
start: lda #1
ldx $ba
ldy #1
jsr $ffba
lda #3
ldx #<name
ldy #>name
jsr $ffbd
lda #0
jsr $ffd5
jmp $c000
name: .text "RED"
`,
  )
  await page.getByRole('button', { name: 'Target: Program' }).click()
  await page.getByText('Disk', { exact: true }).click()
  await page.getByRole('button', { name: 'Use this' }).click()
  await expect(page.getByText('make a disk now')).toBeVisible()
  await page.getByRole('button', { name: 'd64.asm', exact: true }).click()
  const source = await page
    .locator('.cm-content')
    .evaluate((el) => (el as HTMLElement).innerText)
  expect(source).toContain('.disk [filename="Loader.d64"')
  await replaceCode(
    page,
    `.disk [filename="Loader.d64"] {
[name="DISK", type="prg", prgFiles="main.prg"],
[name="RED", type="prg", segments="Red"],
}
.segment Red [start=$c000]
lda #RED
sta $d021
ldx #0
lda #32
clear: sta $0400,x
sta $0500,x
sta $0600,x
sta $0700,x
inx
bne clear
jmp *
`,
  )
  await page.keyboard.press('ControlOrMeta+Enter')
  await expect(page.getByText('The disk is in drive 8')).toBeVisible()
  await expect
    .poll(
      async () => {
        const [r, g, b] = await middle(page)
        return r > 80 && r > g * 1.3 && r > b * 1.3
      },
      { timeout: 40_000 },
    )
    .toBe(true)
  // Back to a program: the changed file stays, and isn't in the way
  await page.getByRole('button', { name: 'Target: Disk' }).click()
  await page.getByRole('dialog').getByText('Program', { exact: true }).click()
  await page.getByRole('button', { name: 'Use this' }).click()
  await expect(page.getByText(/changed d64\.asm/)).toBeVisible()
  await expect(
    page.getByRole('button', { name: 'd64.build', exact: true }),
  ).toBeHidden()
  await expect(page.getByRole('status').getByText(/^Assembled/)).toBeVisible()
})
