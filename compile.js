// Nibble: a small language that compiles to CHIP-8 machine code.
// The language is described in the README.

// V0 to VC hold variables. VD and VE are scratch, VF is the machine's own flag.
const SCRATCH_A = 0xd
const SCRATCH_B = 0xe
const MAX_VARS = 0xd
const PROGRAM_START = 0x200

const KEYS = {
  1: 0x1, 2: 0x2, 3: 0x3, 4: 0xc,
  Q: 0x4, W: 0x5, E: 0x6, R: 0xd,
  A: 0x7, S: 0x8, D: 0x9, F: 0xe,
  Z: 0xa, X: 0x0, C: 0xb, V: 0xf,
}

// A four by five letter for every character `print` can write. Only the ones a
// program actually uses are put in the output.
const LETTERS = {
  A: [0x60, 0x90, 0xf0, 0x90, 0x90], B: [0xe0, 0x90, 0xe0, 0x90, 0xe0],
  C: [0x70, 0x80, 0x80, 0x80, 0x70], D: [0xe0, 0x90, 0x90, 0x90, 0xe0],
  E: [0xf0, 0x80, 0xe0, 0x80, 0xf0], F: [0xf0, 0x80, 0xe0, 0x80, 0x80],
  G: [0x70, 0x80, 0xb0, 0x90, 0x70], H: [0x90, 0x90, 0xf0, 0x90, 0x90],
  I: [0xe0, 0x40, 0x40, 0x40, 0xe0], J: [0x30, 0x10, 0x10, 0x90, 0x60],
  K: [0x90, 0xa0, 0xc0, 0xa0, 0x90], L: [0x80, 0x80, 0x80, 0x80, 0xf0],
  M: [0x90, 0xf0, 0xf0, 0x90, 0x90], N: [0x90, 0xd0, 0xb0, 0x90, 0x90],
  O: [0x60, 0x90, 0x90, 0x90, 0x60], P: [0xe0, 0x90, 0xe0, 0x80, 0x80],
  Q: [0x60, 0x90, 0x90, 0xb0, 0x70], R: [0xe0, 0x90, 0xe0, 0xa0, 0x90],
  S: [0x70, 0x80, 0x60, 0x10, 0xe0], T: [0xe0, 0x40, 0x40, 0x40, 0x40],
  U: [0x90, 0x90, 0x90, 0x90, 0x60], V: [0x90, 0x90, 0x90, 0x60, 0x60],
  W: [0x90, 0x90, 0xf0, 0xf0, 0x90], X: [0x90, 0x90, 0x60, 0x90, 0x90],
  Y: [0x90, 0x90, 0x60, 0x40, 0x40], Z: [0xf0, 0x10, 0x60, 0x80, 0xf0],
  "0": [0x60, 0x90, 0x90, 0x90, 0x60], "1": [0x40, 0xc0, 0x40, 0x40, 0xe0],
  "2": [0xe0, 0x10, 0x60, 0x80, 0xf0], "3": [0xe0, 0x10, 0x60, 0x10, 0xe0],
  "4": [0x90, 0x90, 0xf0, 0x10, 0x10], "5": [0xf0, 0x80, 0xe0, 0x10, 0xe0],
  "6": [0x60, 0x80, 0xe0, 0x90, 0x60], "7": [0xf0, 0x10, 0x20, 0x40, 0x40],
  "8": [0x60, 0x90, 0x60, 0x90, 0x60], "9": [0x60, 0x90, 0x70, 0x10, 0x60],
  "!": [0x40, 0x40, 0x40, 0x00, 0x40], "?": [0xe0, 0x10, 0x60, 0x00, 0x40],
  ".": [0x00, 0x00, 0x00, 0x00, 0x40], ",": [0x00, 0x00, 0x00, 0x40, 0x80],
  "-": [0x00, 0x00, 0xf0, 0x00, 0x00], ":": [0x00, 0x40, 0x00, 0x40, 0x00],
}

// The words statements and expressions are made of; none of them can be a name.
const ASSIGN = ["=", "+=", "-=", "*=", "/=", "%=", "&=", "|=", "^=", "<<=", ">>="]
const KEYWORDS = new Set("and array at beep break clear const continue def draw downto else for halt hit if key loop of or print rand return show sprite step to var wait while".split(" "))

// A token as an error message names it; the line break and the end of the file have no text of their own.
const said = (t) => (t === "\n" ? "the end of the line" : t === "<end>" ? "the end of the file" : t)

class Fault extends Error {
  constructor(message, line) {
    super(message)
    this.line = line
  }
}

// The known name nearest a misspelt one: at most two edits away (Levenshtein), one for 2 or 3 letters, none for 1.
function didYouMean(word, names) {
  const distance = (a, b) => {
    let row = [...Array(b.length + 1).keys()]
    for (let i = 1; i <= a.length; i++) {
      const next = [i]
      for (let j = 1; j <= b.length; j++) next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1))
      row = next
    }
    return row[b.length]
  }
  let best, bestDistance = Math.min(2, word.length >> 1) + 1
  for (const name of names) {
    const d = distance(word, name)
    if (d < bestDistance) [best, bestDistance] = [name, d]
  }
  return best === undefined ? "" : `; did you mean ${best}?`
}

function lex(source) {
  const tokens = []
  const lines = source.split("\n")
  lines.forEach((text, index) => {
    const line = index + 1
    let stripped = text
    let quoted = false
    for (let i = 0; i < text.length; i++) {
      if (text[i] === '"') quoted = !quoted
      if (text[i] === "#" && !quoted) { stripped = text.slice(0, i); break }
    }
    // The two character operators have to be tried before the single ones, or
    // != would come out as ! followed by =.
    // Sticky, so a character no token starts with stops the match instead of being stepped over.
    const re = /\s*("[^"]*"|[A-Za-z_][A-Za-z0-9_]*|0x[0-9a-fA-F]+|\d+|[[\]{}(),]|<<=|>>=|[+\-*/%&|^]=|[=!<>]=|[=+\-*/%!<>&|^])/y
    let m, end = 0
    while ((m = re.exec(stripped))) { tokens.push({ text: m[1], line }); end = re.lastIndex }
    const left = stripped.slice(end).trim()
    if (left[0] === '"') throw new Fault('this text is never closed with a "', line)
    if (left) throw new Fault(`I do not know what ${left[0]} means`, line)
    tokens.push({ text: "\n", line })
  })
  tokens.push({ text: "<end>", line: lines.length })
  return tokens
}

export function compile(source) {
  let tokens
  try { tokens = lex(source) } catch (err) { return { bytes: null, error: { message: err.message, line: err.line } } }
  let at = 0

  const peek = () => tokens[at].text
  const line = () => tokens[at].line
  const next = () => tokens[at++].text
  const skipNewlines = () => { while (peek() === "\n") at++ }
  const eat = (what) => {
    if (peek() !== what) throw new Fault(`expected ${what}, found ${said(peek())}`, line())
    return next()
  }
  // A named number is a number wherever it appears, so it is not a name.
  const consts = new Map()
  const isName = (t) => /^[A-Za-z_][A-Za-z0-9_]*$/.test(t) && !consts.has(t)

  const vars = new Map()
  const sprites = new Map()
  const arrays = new Map()
  const routines = new Map()
  const calls = []
  const breaks = [] // one list of jump slots per loop currently open
  const continues = [] // the same, for continue, patched to where the next round starts
  let inRoutine = 0
  // Every declaration comes through here, so no two things share a name and no keyword is one.
  const declare = (name, what, ln) => {
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) throw new Fault(`${name} is not a name a ${what} can have`, ln)
    if (KEYWORDS.has(name)) throw new Fault(`${name} is a word the language uses, so it cannot name a ${what}`, ln)
    for (const [kind, names] of [["a constant", consts], ["a variable", vars], ["an array", arrays], ["a sprite", sprites], ["a routine", routines]]) {
      if (names.has(name)) throw new Fault(`${name} is already ${kind}`, ln)
    }
  }
  // Sets the delay timer from a register and spins until the machine has counted it down at 60Hz.
  const emitWaitFor = (timer) => {
    emit(0xf015 | (timer << 8))
    const spin = here()
    emit(0xf007 | (SCRATCH_A << 8))
    emit(0x3000 | (SCRATCH_A << 8) | 0)
    emit(0x1000 | spin)
  }
  const emitWait = () => { emit(0x6000 | (SCRATCH_A << 8) | 1); emitWaitFor(SCRATCH_A) }
  // wait 30 takes a count only from words no statement starts with: a number, or a var or const
  // name with no operator after it. Statements share lines, so wait n += 1 is two of them.
  const declared = new Set(tokens.filter((t, i) => ["var", "const"].includes(tokens[i - 1]?.text)).map((t) => t.text))
  const waitCount = (i) => /^\d/.test(tokens[i + 1].text) || (declared.has(tokens[i + 1].text) && !ASSIGN.includes(tokens[i + 2]?.text))
  // Only a bare wait is the same every time, so only those are shared.
  const shareWait = tokens.filter((t, i) => t.text === "wait" && !waitCount(i)).length >= 2
  const waitCalls = []
  // Showing a number is the same work every time, so two or more shows
  // share one copy of it, the way wait does.
  const shareShow = tokens.filter((t) => t.text === "show").length >= 2
  const showCalls = []
  // Draws the three digits parked in v0 to v2 at (vD, vE), leaving out the
  // zeros in front: 7 rather than 007, 42 rather than 042.
  const emitDigits = () => {
    const draw = (digit) => { emit(0xf029 | (digit << 8)); emit(0xd005 | (SCRATCH_A << 8) | (SCRATCH_B << 4)); emit(0x7000 | (SCRATCH_A << 8) | 5) }
    emit(0x4000)                       // hundreds: only if v0 is not zero
    const skipH = emit(0x1000)
    draw(0)
    code[skipH] = 0x1000 | here()
    emit(0x8011)                       // tens: only if v0 or v1 is not zero
    emit(0x4000)
    const skipT = emit(0x1000)
    draw(1)
    code[skipT] = 0x1000 | here()
    emit(0xf229)                       // units, always
    emit(0xd005 | (SCRATCH_A << 8) | (SCRATCH_B << 4))
  }
  // Print is drawn letter by letter inline, or from a table of glyph offsets
  // by one shared routine. Whichever is smaller for this program wins.
  const printed = tokens.filter((t, i) => t.text === "print" && tokens[i + 1]?.text.startsWith('"')).map((t, i) => tokens[tokens.indexOf(t) + 1].text.slice(1, -1))
  const inlineCost = printed.reduce((n, str) => n + 4 + [...str].reduce((m, c) => m + (c === " " ? 2 : 6), 0), 0)
  const tableCost = printed.reduce((n, str) => n + 16 + str.length + 1, 0) + 22 + (printed.some((str) => str.includes(" ")) ? 5 : 0)
  const tablePrint = printed.length > 0 && tableCost < inlineCost
  const printCalls = []
  const strings = []
  const glyphs = new Map()
  const code = []
  const fixups = []
  // Six bytes of working memory, only reserved if a program shows a number.
  let needsScratch = false

  const emit = (word) => { code.push(word & 0xffff); return code.length - 1 }
  // Every skip the machine has comes in a pair, one taken when the other is not.
  const flipSkip = (w) => {
    const top = w & 0xf000
    if (top === 0x3000 || top === 0x4000) return w ^ 0x7000
    if (top === 0x5000 || top === 0x9000) return w ^ 0xc000
    return w ^ 0x003f // EX9E and EXA1
  }
  const here = () => PROGRAM_START + code.length * 2
  const spriteRef = (name, ln, plus = 0) => {
    const slot = emit(0xa000)
    fixups.push({ slot, name, plus, line: ln })
  }

  // Points i at one cell of an array: a fixed cell by address, a variable one
  // by adding the register. Both leave i ready for a load or save of v0.
  const cellRef = (name, ln) => {
    eat("[")
    const idx = next()
    eat("]")
    if (isName(idx)) { spriteRef(name, ln); emit(0xf01e | (reg(idx, ln) << 8)) }
    else {
      const k = number(idx, ln)
      if (k >= arrays.get(name).length) throw new Fault(`${name} has ${arrays.get(name).length} cells, so ${k} is past the end`, ln)
      spriteRef(name, ln, k)
    }
  }
  // Reads and writes go through v0, which belongs to the program, so it is
  // parked in the working memory show already uses and put back afterwards.
  const parkV0 = () => { scratchRef(3); emit(0xf055) }
  const unparkV0 = () => { scratchRef(3); emit(0xf065) }

  // Each letter is a five row sprite, laid down after the code like any other.
  const glyphRef = (ch) => {
    if (!glyphs.has(ch)) glyphs.set(ch, LETTERS[ch])
    const slot = emit(0xa000)
    fixups.push({ slot, glyph: ch })
  }

  // Showing a number needs somewhere to put its digits and somewhere to park
  // the registers that reading them back borrows.
  const scratchRef = (offset) => {
    const slot = emit(0xa000)
    fixups.push({ slot, scratch: offset })
    needsScratch = true
  }

  const reg = (name, ln) => {
    if (consts.has(name)) throw new Fault(`${name} is a constant, and only a variable can go there`, ln)
    if (!vars.has(name)) throw new Fault(`no variable called ${name}${didYouMean(name, vars.keys())}`, ln)
    return vars.get(name)
  }

  const number = (t, ln) => {
    if (consts.has(t)) return consts.get(t)
    const n = t.startsWith("0x") ? parseInt(t, 16) : parseInt(t, 10)
    if (Number.isNaN(n)) throw new Fault(said(t) === t ? `${t} is not a number` : `expected a number, found ${said(t)}`, ln)
    // Everything here is a byte, and a number that wraps would be a silent
    // mistake rather than the one asked for.
    if (n < 0 || n > 255) throw new Fault(`${t} is outside 0 to 255, which is all a byte can hold`, ln)
    return n
  }

  // x *= y at run time: halve a copy of y each round, adding the doubling copy of x
  // whenever a 1 falls out. Both copies are taken first, so x *= x works too.
  const multiplyBy = (x, y) => {
    const [a, b] = [SCRATCH_A, SCRATCH_B]
    emit(0x8000 | (a << 8) | (x << 4))
    emit(0x8000 | (b << 8) | (y << 4))
    emit(0x6000 | (x << 8))
    const top = here()
    emit(0x4000 | (b << 8))
    const out = emit(0x1000)
    emit(0x8006 | (b << 8) | (b << 4))
    emit(0x3f00)
    emit(0x8004 | (x << 8) | (a << 4))
    emit(0x800e | (a << 8) | (a << 4))
    emit(0x1000 | top)
    code[out] = 0x1000 | here()
  }

  // x /= y and x %= y at run time, by long division: eight rounds, one quotient bit each.
  // DOCS.md has the walk-through, and why doubling the remainder never overflows.
  const divideBy = (x, y, remainder) => {
    const [a, b] = [SCRATCH_A, SCRATCH_B]
    if (x === y) {
      // x / x is 1, or 255 for 0 as any division by 0 gives; x % x is always 0.
      if (remainder) { emit(0x6000 | (x << 8)); return }
      emit(0x3000 | (x << 8)); emit(0x6002 | (x << 8)); emit(0x70ff | (x << 8))
      return
    }
    // a is the remainder so far and b counts the rounds. Each round moves x's top bit into
    // a, and when a holds at least y, takes y off and writes a 1 into the bit x just freed.
    emit(0x6000 | (a << 8))
    emit(0x6008 | (b << 8))
    const top = here()
    emit(0x800e | (a << 8) | (a << 4))
    emit(0x800e | (x << 8) | (x << 4))
    emit(0x80f4 | (a << 8))
    emit(0x8005 | (a << 8) | (y << 4))
    emit(0x3f00)
    emit(0x7001 | (x << 8))
    emit(0x3f01)
    emit(0x8004 | (a << 8) | (y << 4))
    emit(0x70ff | (b << 8))
    emit(0x3000 | (b << 8))
    emit(0x1000 | top)
    if (remainder) emit(0x8000 | (x << 8) | (a << 4))
  }

  // AND, OR and XOR only work between registers, so a number goes through a scratch one first.
  const BITWISE = { "&": 2, "|": 1, "^": 3 }
  const isBitwise = (t) => t === "&" || t === "|" || t === "^"
  const operand = (t, ln) => {
    if (isName(t)) return reg(t, ln)
    emit(0x6000 | (SCRATCH_A << 8) | (number(t, ln) & 0xff))
    return SCRATCH_A
  }

  // Loads a value into a scratch register when an instruction needs one there.
  const intoScratch = (which, ln) => {
    const t = next()
    if (isName(t)) emit(0x8000 | (which << 8) | (reg(t, ln) << 4))
    else emit(0x6000 | (which << 8) | (number(t, ln) & 0xff))
    return which
  }

  function condition() {
    // Emits a skip that is taken when the condition holds, so the caller can
    // put a jump straight after it to leap over the body.
    const ln = line()
    if (peek() === "hit") {
      // The machine sets its flag when a drawn sprite turns off a pixel that
      // was already lit, which is the only collision test it has.
      next()
      emit(0x4f00)
      return
    }
    if (peek() === "key" || peek() === "!") {
      const negated = peek() === "!"
      if (negated) next()
      eat("key"); eat("(")
      const t = next(), k = t.toUpperCase()
      eat(")")
      // A key's own name wins over a variable's, so key(a) is always the A key.
      if (!(k in KEYS) && !vars.has(t)) throw new Fault(`${t} is not one of the sixteen keys or a variable`, ln)
      // The key number goes in a register, then EX9E skips when that key is
      // down and EXA1 when it is up.
      const r = k in KEYS ? SCRATCH_A : vars.get(t)
      if (k in KEYS) emit(0x6000 | (SCRATCH_A << 8) | KEYS[k])
      emit(0xe000 | (r << 8) | (negated ? 0xa1 : 0x9e))
      return
    }
    let leftName = next()
    let op = next()
    let rightTok = next()
    // A number or constant on the left is the same test turned round: 10 > x is x < 10.
    const TURNED = { "==": "==", "!=": "!=", "<": ">", ">": "<", "<=": ">=", ">=": "<=" }
    if (!isName(leftName) && isName(rightTok) && op in TURNED) [leftName, op, rightTok] = [rightTok, TURNED[op], leftName]
    if (!isName(leftName) && !isName(rightTok)) throw new Fault(`${leftName} ${op} ${rightTok} compares two numbers, so it never changes; one side needs a variable`, ln)
    const left = reg(leftName, ln)

    if (op === "<" || op === ">" || op === "<=" || op === ">=") {
      // Subtracting sets the flag to 1 when there was nothing to borrow, which
      // is to say when the first number was the larger. So a < b leaves it 0.
      const load = (which, tok) => {
        if (isName(tok)) emit(0x8000 | (which << 8) | (reg(tok, ln) << 4))
        else emit(0x6000 | (which << 8) | (number(tok, ln) & 0xff))
      }
      // a >= b is a < b the other way out: the same subtraction, skipping on a flag of 1.
      if (op === "<" || op === ">=") { load(SCRATCH_A, leftName); load(SCRATCH_B, rightTok) }
      else { load(SCRATCH_A, rightTok); load(SCRATCH_B, leftName) }
      emit(0x8005 | (SCRATCH_A << 8) | (SCRATCH_B << 4))
      emit(op === "<" || op === ">" ? 0x3f00 : 0x4f00)
      return
    }

    if (op !== "==" && op !== "!=") throw new Fault(`${op} is not one of == != < > <= >=`, ln)
    if (isName(rightTok)) {
      const right = reg(rightTok, ln)
      emit((op === "==" ? 0x5000 : 0x9000) | (left << 8) | (right << 4))
    } else {
      const n = number(rightTok, ln) & 0xff
      emit((op === "==" ? 0x3000 : 0x4000) | (left << 8) | n)
    }
  }

  function block() {
    eat("{")
    skipNewlines()
    while (peek() !== "}") {
      if (peek() === "<end>") throw new Fault("missing a closing brace", line())
      statement()
      skipNewlines()
    }
    eat("}")
  }

  function statement() {
    const ln = line()
    const word = peek()

    if (word === "const") {
      next()
      const name = next()
      declare(name, "constant", ln)
      eat("=")
      consts.set(name, number(next(), ln))
      return
    }

    if (word === "var") {
      next()
      const name = next()
      declare(name, "variable", ln)
      if (vars.size >= MAX_VARS) throw new Fault(`too many variables, ${MAX_VARS} is the limit`, ln)
      const r = vars.size
      vars.set(name, r)
      eat("=")
      emit(0x6000 | (r << 8) | (number(next(), ln) & 0xff))
      return
    }

    if (word === "array") {
      next()
      const name = next()
      declare(name, "array", ln)
      eat("[")
      const cells = []
      while (peek() !== "]") {
        if (peek() === "\n") { next(); continue }
        const v = number(next(), ln)
        // [ 64 of 0 ] is sixty four cells all holding zero.
        if (peek() === "of") { next(); const fill = number(next(), ln); for (let i = 0; i < v; i++) cells.push(fill); continue }
        cells.push(v)
      }
      eat("]")
      if (!cells.length) throw new Fault(`array ${name} has no cells`, ln)
      if (cells.length > 255) throw new Fault(`an array can have at most 255 cells`, ln)
      arrays.set(name, cells)
      return
    }

    if (word === "sprite") {
      next()
      const name = next()
      declare(name, "sprite", ln)
      eat("[")
      const bytes = []
      while (peek() !== "]") {
        if (peek() === "\n") { next(); continue }
        bytes.push(number(next(), ln) & 0xff)
      }
      eat("]")
      if (!bytes.length) throw new Fault(`sprite ${name} has no rows`, ln)
      if (bytes.length > 15) throw new Fault(`a sprite can be at most 15 rows`, ln)
      sprites.set(name, bytes)
      return
    }

    if (word === "clear") { next(); emit(0x00e0); return }
    if (word === "halt") { next(); const spot = here(); emit(0x1000 | spot); return }

    if (word === "wait") {
      if (waitCount(at)) {
        next()
        const t = next()
        if (isName(t)) emitWaitFor(reg(t, ln))
        else { emit(0x6000 | (SCRATCH_A << 8) | number(t, ln)); emitWaitFor(SCRATCH_A) }
        return
      }
      next()
      // Ten bytes inline, or a call to one shared copy once there are two.
      if (shareWait) waitCalls.push(emit(0x2000))
      else emitWait()
      return
    }

    if (word === "beep") {
      next()
      const t = next()
      if (vars.has(t)) { emit(0xf018 | (vars.get(t) << 8)); return }
      emit(0x6000 | (SCRATCH_A << 8) | (number(t, ln) & 0xff))
      emit(0xf018 | (SCRATCH_A << 8))
      return
    }

    if (word === "rand") {
      next()
      const target = reg(next(), ln)
      eat(",")
      emit(0xc000 | (target << 8) | (number(next(), ln) & 0xff))
      return
    }

    if (word === "draw") {
      next()
      const spriteName = next()
      if (!sprites.has(spriteName)) throw new Fault(`no sprite called ${spriteName}${didYouMean(spriteName, sprites.keys())}`, ln)
      eat("at")
      const x = intoScratch(SCRATCH_A, ln)
      eat(",")
      const y = intoScratch(SCRATCH_B, ln)
      spriteRef(spriteName, ln)
      emit(0xd000 | (x << 8) | (y << 4) | sprites.get(spriteName).length)
      return
    }

    if (word === "show") {
      next()
      const value = reg(next(), ln)
      eat("at")
      const xTok = next()
      eat(",")
      const yTok = next()

      // The digits go to memory first, since reading them back lands them in
      // V0 to V2, which belong to the program and are parked meanwhile.
      scratchRef(0)
      emit(0xf033 | (value << 8))
      if (isName(xTok)) emit(0x8000 | (SCRATCH_A << 8) | (reg(xTok, ln) << 4))
      else emit(0x6000 | (SCRATCH_A << 8) | (number(xTok, ln) & 0xff))
      if (isName(yTok)) emit(0x8000 | (SCRATCH_B << 8) | (reg(yTok, ln) << 4))
      else emit(0x6000 | (SCRATCH_B << 8) | (number(yTok, ln) & 0xff))
      if (shareShow) { showCalls.push(emit(0x2000)); return }
      scratchRef(3)
      emit(0xf255)
      scratchRef(0)
      emit(0xf265)
      emitDigits()
      scratchRef(3)
      emit(0xf265)
      return
    }

    if (word === "print") {
      next()
      const text = next()
      if (!text.startsWith('"')) throw new Fault(`print wants some words in quotes, found ${said(text)}`, ln)
      eat("at")
      const xTok = next()
      eat(",")
      const yTok = next()

      const put = (which, tok) => {
        if (isName(tok)) emit(0x8000 | (which << 8) | (reg(tok, ln) << 4))
        else emit(0x6000 | (which << 8) | (number(tok, ln) & 0xff))
      }
      if (tablePrint) {
        // The routine walks the string in V1 and reads each byte into V0, so
        // both are parked in memory around the call, the way show does it.
        if (strings.length + text.length > 255) throw new Fault("too much text to print in one program", ln)
        scratchRef(3)
        emit(0xf155)
        emit(0x6100 | strings.length)
        for (const raw of text.slice(1, -1)) {
          const ch = raw.toUpperCase()
          if (!(ch in LETTERS) && ch !== " ") throw new Fault(`there is no letter for ${raw}`, ln)
          if (!glyphs.has(ch)) glyphs.set(ch, ch === " " ? [0, 0, 0, 0, 0] : LETTERS[ch])
          strings.push([...glyphs.keys()].indexOf(ch) * 5)
        }
        strings.push(0xff)
        put(SCRATCH_A, xTok)
        put(SCRATCH_B, yTok)
        printCalls.push(emit(0x2000))
        scratchRef(3)
        emit(0xf165)
        return
      }

      put(SCRATCH_A, xTok)
      put(SCRATCH_B, yTok)

      for (const raw of text.slice(1, -1)) {
        const ch = raw.toUpperCase()
        if (ch !== " ") {
          if (!(ch in LETTERS)) throw new Fault(`there is no letter for ${raw}`, ln)
          glyphRef(ch)
          emit(0xd005 | (SCRATCH_A << 8) | (SCRATCH_B << 4))
        }
        // Step along whether or not anything was drawn, so spaces take room.
        emit(0x7000 | (SCRATCH_A << 8) | 5)
      }
      return
    }

    // break inside a loop leaves it, continue starts its next round. Each open loop collects its own.
    const loopBody = () => {
      breaks.push([])
      continues.push([])
      block()
      return [breaks.pop(), continues.pop()]
    }
    const jumpTo = (slots, spot) => { for (const o of slots) code[o] = 0x1000 | spot }
    const closeLoop = (outs) => jumpTo(outs, here())

    if (word === "break") {
      next()
      if (!breaks.length) throw new Fault("break is only for inside a loop", ln)
      breaks[breaks.length - 1].push(emit(0x1000))
      return
    }

    if (word === "return") {
      next()
      if (!inRoutine) throw new Fault("return is only for inside a routine", ln)
      emit(0x00ee)
      return
    }

    if (word === "continue") {
      next()
      if (!continues.length) throw new Fault("continue is only for inside a loop", ln)
      continues[continues.length - 1].push(emit(0x1000))
      return
    }

    if (word === "loop") {
      next()
      const top = here()
      const [outs, again] = loopBody()
      jumpTo(again, top)
      emit(0x1000 | top)
      closeLoop(outs)
      return
    }

    // and binds tighter than or, and brackets group. Each part falls through when it holds and
    // leaves jumps: t into the body, f out of it. DOCS.md has the layout.
    const part = () => {
      if (peek() !== "(") {
        condition()
        return { t: [], f: [emit(0x1000)] }
      }
      next()
      const r = either()
      eat(")")
      return r
    }
    const both = () => {
      const r = part()
      while (peek() === "and") {
        next()
        for (const j of r.t) code[j] = 0x1000 | here()
        const s = part()
        r.t = s.t
        r.f.push(...s.f)
      }
      return r
    }
    const either = () => {
      const r = both()
      while (peek() === "or") {
        next()
        // The last test's jump out is right after its skip: flip the skip, and it jumps into the body.
        const last = code.length - 1
        code[last - 1] = flipSkip(code[last - 1])
        r.t.push(last)
        r.f = r.f.filter((j) => j !== last)
        for (const j of r.f) code[j] = 0x1000 | here()
        const s = both()
        r.t.push(...s.t)
        r.f = s.f
      }
      return r
    }
    // Returns the jumps out, in order; toBody says whether any jump goes into the body.
    const conditions = () => {
      const { t, f } = either()
      for (const j of t) code[j] = 0x1000 | here()
      f.sort((a, b) => a - b)
      f.toBody = t.length
      return f
    }

    if (word === "while") {
      next()
      const top = here()
      const outs = conditions()
      const [broken, again] = loopBody()
      jumpTo(again, top)
      emit(0x1000 | top)
      closeLoop([...outs, ...broken])
      return
    }

    if (word === "for") {
      // for x = a to b { ... } runs the body with x at a, a+1 ... b. A number end is
      // tested against one more than it, which is the cheapest test; a variable end below.
      next()
      const target = reg(next(), ln)
      eat("=")
      const first = next()
      if (isName(first)) emit(0x8000 | (target << 8) | (reg(first, ln) << 4))
      else emit(0x6000 | (target << 8) | (number(first, ln) & 0xff))
      const down = peek() === "downto"
      if (down) next()
      else eat("to")
      const lastTok = next()
      if (down) {
        // downto: run while x >= end, leave when taking the step (1 if none) borrows. See DOCS.md.
        let step = 1
        if (peek() === "step") {
          next()
          const by = next()
          if (isName(by)) throw new Fault("a for steps by a number, not a variable", ln)
          step = number(by, ln)
          if (step === 0) throw new Fault("a for cannot step by 0", ln)
        }
        if (isName(lastTok) && reg(lastTok, ln) === target) throw new Fault("the end of a for cannot be its own counter", ln)
        const top = here()
        emit(isName(lastTok) ? 0x8000 | (SCRATCH_B << 8) | (reg(lastTok, ln) << 4) : 0x6000 | (SCRATCH_B << 8) | number(lastTok, ln))
        emit(0x8000 | (SCRATCH_A << 8) | (target << 4))
        emit(0x8005 | (SCRATCH_A << 8) | (SCRATCH_B << 4))
        emit(0x3f01)
        const jumpOut = emit(0x1000)
        const [broken, again] = loopBody()
        jumpTo(again, here())
        emit(0x6000 | (SCRATCH_A << 8) | step)
        emit(0x8005 | (target << 8) | (SCRATCH_A << 4))
        emit(0x3f01)
        const borrowed = emit(0x1000)
        emit(0x1000 | top)
        closeLoop([jumpOut, borrowed, ...broken])
        return
      }
      if (peek() === "step") {
        // step n: run while x <= end and leave when adding n carries past 255, so any end
        // works. Loops without a step keep their shorter forms. See DOCS.md.
        next()
        const by = next()
        if (isName(by)) throw new Fault("a for steps by a number, not a variable", ln)
        const step = number(by, ln)
        if (step === 0) throw new Fault("a for cannot step by 0", ln)
        if (isName(lastTok) && reg(lastTok, ln) === target) throw new Fault("the end of a for cannot be its own counter", ln)
        const top = here()
        emit(isName(lastTok) ? 0x8000 | (SCRATCH_A << 8) | (reg(lastTok, ln) << 4) : 0x6000 | (SCRATCH_A << 8) | number(lastTok, ln))
        emit(0x8005 | (SCRATCH_A << 8) | (target << 4))
        emit(0x3f01)
        const jumpOut = emit(0x1000)
        const [broken, again] = loopBody()
        jumpTo(again, here())
        emit(0x6000 | (SCRATCH_A << 8) | step)
        emit(0x8004 | (target << 8) | (SCRATCH_A << 4))
        emit(0x4f01)
        const carried = emit(0x1000)
        emit(0x1000 | top)
        closeLoop([jumpOut, carried, ...broken])
        return
      }
      if (isName(lastTok)) {
        // A variable end is read each round: run while x <= end, which a start past the end never
        // is, and leave when x wraps to 0, since every byte is <= 255.
        const end = reg(lastTok, ln)
        if (end === target) throw new Fault("the end of a for cannot be its own counter", ln)
        const top = here()
        emit(0x8000 | (SCRATCH_A << 8) | (end << 4))
        emit(0x8005 | (SCRATCH_A << 8) | (target << 4))
        emit(0x3f01)
        const jumpOut = emit(0x1000)
        const [broken, again] = loopBody()
        jumpTo(again, here())
        emit(0x7001 | (target << 8))
        emit(0x3000 | (target << 8))
        emit(0x1000 | top)
        closeLoop([jumpOut, ...broken])
        return
      }
      const last = number(lastTok, ln)
      if (last > 254) throw new Fault("for can count up to 254 at most", ln)
      const top = here()
      emit(0x4000 | (target << 8) | (last + 1))
      const jumpOut = emit(0x1000)
      const [broken, again] = loopBody()
      jumpTo(again, here()) // the count still goes up
      emit(0x7000 | (target << 8) | 1)
      emit(0x1000 | top)
      closeLoop([jumpOut, ...broken])
      return
    }

    if (word === "if") {
      next()
      const outs = conditions()
      const jumpOver = outs[outs.length - 1]
      block()
      skipNewlines()
      if (peek() === "else") {
        next()
        const jumpPastElse = emit(0x1000)
        for (const o of outs) code[o] = 0x1000 | here()
        // else if is another if in the else branch, without the braces.
        if (peek() === "if") statement()
        else block()
        code[jumpPastElse] = 0x1000 | here()
      } else if (outs.length === 1 && !outs.toBody && code.length === jumpOver + 2 && (code[jumpOver + 1] & 0xf000) !== 0x1000) {
        // A one-word body needs no jump: flip the skip and put the body
        // where the jump was. See DOCS.md for why jumps are left alone.
        code[jumpOver - 1] = flipSkip(code[jumpOver - 1])
        code[jumpOver] = code.pop()
        for (const c of calls) if (c.slot === jumpOver + 1) c.slot = jumpOver
      } else {
        for (const o of outs) code[o] = 0x1000 | here()
      }
      return
    }

    if (word === "def") {
      next()
      const name = next()
      declare(name, "routine", ln)
      // The body sits in the middle of the program, so step over it.
      const skip = emit(0x1000)
      routines.set(name, here())
      // A loop around the def is not the routine's to leave: break there would jump out without returning.
      const outer = [breaks.splice(0), continues.splice(0)]
      inRoutine++
      block()
      inRoutine--
      breaks.push(...outer[0]); continues.push(...outer[1])
      emit(0x00ee)
      code[skip] = 0x1000 | here()
      return
    }

    // name[i] = value puts a number or a variable into one cell.
    if (arrays.has(word) && tokens[at + 1]?.text === "[") {
      const name = next()
      // name[i] += v and -= v: read the cell, change it, write it back, pointing i at it each time.
      if (tokens[at + 2]?.text === "]" && (tokens[at + 3]?.text === "+=" || tokens[at + 3]?.text === "-=")) {
        eat("[")
        const idx = next()
        eat("]")
        const op = next()
        const value = next()
        // v0 is the register the cell passes through, so an index or value held there is copied to a scratch one first.
        parkV0()
        let ix = isName(idx) ? reg(idx, ln) : 0
        if (isName(idx) && ix === 0) { emit(0x8000 | (SCRATCH_A << 8)); ix = SCRATCH_A }
        let vx = isName(value) ? reg(value, ln) : 0
        if (isName(value) && vx === 0) { emit(0x8000 | (SCRATCH_B << 8)); vx = SCRATCH_B }
        const k = isName(idx) ? 0 : number(idx, ln)
        if (!isName(idx) && k >= arrays.get(name).length) throw new Fault(`${name} has ${arrays.get(name).length} cells, so ${k} is past the end`, ln)
        const point = () => { if (isName(idx)) { spriteRef(name, ln); emit(0xf01e | (ix << 8)) } else spriteRef(name, ln, k) }
        point()
        emit(0xf065)
        if (isName(value)) emit(0x8000 | (vx << 4) | (op === "+=" ? 4 : 5))
        else emit(0x7000 | ((op === "+=" ? number(value, ln) : 256 - number(value, ln)) & 0xff))
        point()
        emit(0xf055)
        unparkV0()
        return
      }
      // The cell's address is worked out before v0 is touched, in case the
      // index is v0 itself.
      const parkNeeded = () => { const t = tokens[at]?.text; return !(isName(t) && vars.get(t) === 0) }
      // Peek past ] = to see what is being stored.
      let look = at
      while (tokens[look] && tokens[look].text !== "=") look++
      const valueTok = tokens[look + 1]?.text
      const valueIsV0 = isName(valueTok ?? "") && vars.get(valueTok) === 0
      if (!valueIsV0) parkV0()
      cellRef(name, ln)
      eat("=")
      const value = next()
      if (!valueIsV0) {
        if (isName(value)) emit(0x8000 | (reg(value, ln) << 4))
        else emit(0x6000 | (number(value, ln) & 0xff))
      }
      emit(0xf055)
      if (!valueIsV0) unparkV0()
      return
    }

    // x++ and x-- are x += 1 and x -= 1; the lexer sees the sign twice.
    if (isName(word) && vars.has(word) && ["+", "-"].includes(tokens[at + 1]?.text) && tokens[at + 2]?.text === tokens[at + 1].text) {
      const target = reg(next(), ln)
      emit(0x7000 | (target << 8) | (next() === "+" ? 1 : 0xff))
      next()
      return
    }

    // A name on its own is a call. A name followed by an operator is not.
    if (isName(word) && !ASSIGN.includes(tokens[at + 1]?.text)) {
      const name = next()
      const slot = emit(0x2000)
      calls.push({ slot, name, line: ln })
      return
    }

    if (isName(word)) {
      const name = next()
      const target = reg(name, ln)
      const op = next()
      if (op === "+=" || op === "-=") {
        const t = next()
        if (isName(t)) {
          emit(0x8000 | (target << 8) | (reg(t, ln) << 4) | (op === "+=" ? 4 : 5))
        } else {
          const n = number(t, ln) & 0xff
          // Subtracting a constant is adding its complement, which wraps the
          // same way the machine's own eight bit registers do.
          emit(0x7000 | (target << 8) | ((op === "+=" ? n : 256 - n) & 0xff))
        }
        return
      }
      if (op === "&=" || op === "|=" || op === "^=") {
        const from = operand(next(), ln)
        emit(0x8000 | (target << 8) | (from << 4) | BITWISE[op[0]])
        return
      }
      if (op === "*=") {
        // The machine has no multiply. Reading n's bits from the top, each one doubles x and
        // a set bit adds the original back: x * 5 is ((x * 2) * 2) + x. It wraps as a byte does.
        const t = next()
        if (isName(t)) { multiplyBy(target, reg(t, ln)); return }
        const bits = number(t, ln).toString(2)
        if (bits === "0") { emit(0x6000 | (target << 8)); return }
        const rest = bits.slice(1)
        if (rest.includes("1")) emit(0x8000 | (SCRATCH_A << 8) | (target << 4))
        for (const bit of rest) {
          emit(0x800e | (target << 8) | (target << 4))
          if (bit === "1") emit(0x8004 | (target << 8) | (SCRATCH_A << 4))
        }
        return
      }
      if (op === "/=" || op === "%=") {
        const t = next()
        if (isName(t)) { divideBy(target, reg(t, ln), op === "%="); return }
        const n = number(t, ln)
        if (n === 0) throw new Fault("dividing by zero", ln)
        if ((n & (n - 1)) === 0) {
          // A power of two: dividing is shifting right, and the remainder is the low bits.
          if (op === "/=") for (let s = n; s > 1; s >>= 1) emit(0x8006 | (target << 8) | (target << 4))
          else { emit(0x6000 | (SCRATCH_A << 8) | (n - 1)); emit(0x8002 | (target << 8) | (SCRATCH_A << 4)) }
          return
        }
        // No divide either: take n away until it would go below zero, counting in a scratch
        // register, then put the last one back. What is left is the remainder; the count, the quotient.
        emit(0x6000 | (SCRATCH_B << 8))
        emit(0x6000 | (SCRATCH_A << 8) | n)
        const top = here()
        emit(0x8005 | (target << 8) | (SCRATCH_A << 4))
        emit(0x4f00)
        const toUndo = emit(0x1000)
        emit(0x7001 | (SCRATCH_B << 8))
        emit(0x1000 | top)
        code[toUndo] = 0x1000 | here()
        emit(0x8004 | (target << 8) | (SCRATCH_A << 4))
        if (op === "/=") emit(0x8000 | (target << 8) | (SCRATCH_B << 4))
        return
      }
      if (op === "<<=" || op === ">>=") {
        // One place per instruction, shifting x by itself: interpreters disagree on whether
        // 8XY6 shifts VX or VY, and with X and Y the same the answer is the same either way.
        const n = number(next(), ln)
        if (n < 1 || n > 7) throw new Fault(`a shift moves 1 to 7 places, not ${n}`, ln)
        for (let i = 0; i < n; i++) emit(0x8000 | (target << 8) | (target << 4) | (op === "<<=" ? 0xe : 0x6))
        return
      }
      if (op !== "=") throw new Fault(`expected = after ${name}, found ${said(op)}`, ln)
      const first = next()
      // x = key holds the program until a key is pressed and let go.
      if (first === "key" && peek() !== "(") { emit(0xf00a | (target << 8)); return }
      if (arrays.has(first)) {
        // x = name[i]: the cell arrives in v0, then goes where it was asked for.
        if (target !== 0) parkV0()
        cellRef(first, ln)
        emit(0xf065)
        if (target !== 0) { emit(0x8000 | (target << 8)); unparkV0() }
        return
      }
      // x = y - x: copying y in first would destroy x, so the machine's reversed subtract
      // (VX = VY - VX) does it in place; a number first goes through a scratch register.
      const second = tokens[at + 1]?.text
      if ((peek() === "+" || peek() === "-" || isBitwise(peek())) && isName(second) && reg(second, ln) === target && !(isName(first) && reg(first, ln) === target)) {
        const sign = next()
        next()
        const from = operand(first, ln)
        emit(0x8000 | (target << 8) | (from << 4) | (sign === "+" ? 4 : sign === "-" ? 7 : BITWISE[sign]))
        return
      }
      // x = x + 1 needs no copy of x into itself first.
      if (isName(first)) { if (reg(first, ln) !== target) emit(0x8000 | (target << 8) | (reg(first, ln) << 4)) }
      else emit(0x6000 | (target << 8) | (number(first, ln) & 0xff))
      // An optional second term, so x = y + 1 works as well as x = y.
      if (peek() === "+" || peek() === "-") {
        const sign = next()
        const t = next()
        if (isName(t)) {
          emit(0x8000 | (target << 8) | (reg(t, ln) << 4) | (sign === "+" ? 4 : 5))
        } else {
          const n = number(t, ln) & 0xff
          emit(0x7000 | (target << 8) | ((sign === "+" ? n : 256 - n) & 0xff))
        }
      } else if (isBitwise(peek())) {
        const sign = next()
        const from = operand(next(), ln)
        emit(0x8000 | (target << 8) | (from << 4) | BITWISE[sign])
      }
      // One operation is as long as an assignment gets; anything after it is said here, not left to puzzle the next statement.
      const rest = peek()
      if (["*", "/", "%"].includes(rest)) throw new Fault(`${rest} only works in place: write ${name} = ${first}, then ${name} ${rest}= ${tokens[at + 1]?.text} on the next line`, ln)
      if (rest !== "\n" && rest !== "}" && rest !== "<end>") throw new Fault(`an assignment has one operation at most, as ${name} = y + 1, so ${rest} needs a line of its own`, ln)
      return
    }

    if (consts.has(word)) throw new Fault(`${word} is a constant, and only a variable can go there`, ln)
    throw new Fault(`did not understand ${word}`, ln)
  }

  try {
    skipNewlines()
    while (peek() !== "<end>") {
      statement()
      skipNewlines()
    }
    if (waitCalls.length) {
      const at = here()
      emitWait()
      emit(0x00ee)
      for (const slot of waitCalls) code[slot] = 0x2000 | at
    }
    if (showCalls.length) {
      // The caller has done the BCD and set vD and vE; this parks v0 to v2,
      // draws, and puts them back.
      const at = here()
      scratchRef(3)
      emit(0xf255)
      scratchRef(0)
      emit(0xf265)
      emitDigits()
      scratchRef(3)
      emit(0xf265)
      emit(0x00ee)
      for (const slot of showCalls) code[slot] = 0x2000 | at
    }
    if (printCalls.length) {
      // Reads a glyph offset from the table at V1, returns on 0xFF, otherwise
      // draws that glyph at (VD, VE) and steps both along.
      const at = here()
      fixups.push({ slot: emit(0xa000), table: true })
      emit(0xf11e)
      emit(0xf065)
      emit(0x40ff)
      emit(0x00ee)
      fixups.push({ slot: emit(0xa000), glyphBase: true })
      emit(0xf01e)
      emit(0xd005 | (SCRATCH_A << 8) | (SCRATCH_B << 4))
      emit(0x7000 | (SCRATCH_A << 8) | 5)
      emit(0x7101)
      emit(0x1000 | at)
      for (const slot of printCalls) code[slot] = 0x2000 | at
    }

    // Sprites live after the code, which is why their addresses are only known
    // once every instruction has been counted.
    const bytes = []
    for (const word of code) bytes.push((word >> 8) & 0xff, word & 0xff)
    const placed = new Map()
    for (const [name, rows] of sprites) {
      placed.set(name, PROGRAM_START + bytes.length)
      bytes.push(...rows)
    }
    for (const [name, cells] of arrays) {
      placed.set(name, PROGRAM_START + bytes.length)
      bytes.push(...cells)
    }
    for (const { slot, name, line: ln } of calls) {
      const address = routines.get(name)
      if (address === undefined) throw new Fault(`nothing here is called ${name}${didYouMean(name, routines.keys())}`, ln)
      const word = 0x2000 | address
      code[slot] = word
      bytes[slot * 2] = (word >> 8) & 0xff
      bytes[slot * 2 + 1] = word & 0xff
    }

    const scratchAt = PROGRAM_START + bytes.length
    if (needsScratch) bytes.push(0, 0, 0, 0, 0, 0)
    const glyphAt = new Map()
    for (const [ch, rows] of glyphs) {
      glyphAt.set(ch, PROGRAM_START + bytes.length)
      bytes.push(...rows)
    }
    const glyphBase = glyphs.size ? glyphAt.values().next().value : PROGRAM_START + bytes.length
    const tableAt = PROGRAM_START + bytes.length
    bytes.push(...strings)
    for (const { slot, name, plus = 0, scratch, glyph, table, glyphBase: base, line: ln } of fixups) {
      const found = table ? tableAt : base ? glyphBase
        : glyph !== undefined ? glyphAt.get(glyph)
        : scratch === undefined ? placed.get(name) : scratchAt + scratch
      const address = found === undefined ? undefined : found + plus
      if (address === undefined) throw new Fault(`no sprite called ${name}`, ln)
      const word = 0xa000 | address
      bytes[slot * 2] = (word >> 8) & 0xff
      bytes[slot * 2 + 1] = word & 0xff
    }
    if (bytes.length > 4096 - PROGRAM_START) throw new Fault(`the program is ${bytes.length} bytes, and the machine holds ${4096 - PROGRAM_START}`, 0)
    return { bytes: Uint8Array.from(bytes), error: null }
  } catch (err) {
    if (err instanceof Fault) return { bytes: null, error: { message: err.message, line: err.line } }
    throw err
  }
}
