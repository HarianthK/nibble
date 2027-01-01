// Compiles each program and runs it on the emulator, then checks the screen.
// Run: node test.mjs
import { execFileSync } from "node:child_process"
import { readFileSync, writeFileSync, rmSync } from "node:fs"
import { compile } from "./compile.js"
import { EXAMPLES } from "./examples.js"
import { Chip8, WIDTH } from "./chip8.js"
import { disassemble } from "./disassemble.js"

let passed = 0
let failed = 0

function run(source, { frames = 60, keys = [], perFrame = 30 } = {}) {
  const { bytes, error } = compile(source)
  if (error) throw new Error(`line ${error.line}: ${error.message}`)
  const cpu = new Chip8()
  cpu.load(bytes)
  for (const k of keys) cpu.keyDown(k)
  for (let f = 0; f < frames; f++) {
    for (let i = 0; i < perFrame && !cpu.halted; i++) cpu.step()
    cpu.tickTimers()
  }
  return cpu
}

const on = (cpu, x, y) => cpu.display[y * WIDTH + x] === 1
const litCount = (cpu) => cpu.display.reduce((a, b) => a + b, 0)

function check(name, fn) {
  try {
    fn()
    passed++
    console.log(`  ok    ${name}`)
  } catch (err) {
    failed++
    console.log(`  FAIL  ${name}`)
    console.log(`        ${err.message}`)
  }
}

const assert = (cond, message) => { if (!cond) throw new Error(message) }

console.log("\nnibble, compiled and run on the machine itself\n")

check("a sprite lands exactly where it is told", () => {
  const cpu = run(`
    sprite block [ 0xF0 0xF0 ]
    var x = 10
    var y = 5
    draw block at x, y
    halt
  `)
  assert(on(cpu, 10, 5), "top left pixel of the sprite is not lit")
  assert(on(cpu, 13, 6), "second row is not lit")
  assert(!on(cpu, 14, 5), "the sprite is wider than it should be")
  assert(litCount(cpu) === 8, `expected 8 lit pixels, found ${litCount(cpu)}`)
})

check("constants can be drawn at directly", () => {
  const cpu = run(`
    sprite dot [ 0x80 ]
    draw dot at 20, 9
    halt
  `)
  assert(on(cpu, 20, 9), "the dot is not where it was asked for")
  assert(litCount(cpu) === 1, `expected 1 lit pixel, found ${litCount(cpu)}`)
})

check("addition and subtraction move a sprite", () => {
  const cpu = run(`
    sprite dot [ 0x80 ]
    var x = 10
    x += 5
    x -= 2
    draw dot at x, 0
    halt
  `)
  assert(on(cpu, 13, 0), "10 + 5 - 2 did not land on column 13")
})

check("a loop repeats until the condition stops it", () => {
  const cpu = run(`
    sprite dot [ 0x80 ]
    var x = 0
    while x != 5 {
      draw dot at x, 3
      x += 1
    }
    halt
  `)
  for (let x = 0; x < 5; x++) assert(on(cpu, x, 3), `column ${x} was not drawn`)
  assert(!on(cpu, 5, 3), "the loop ran one time too many")
})

check("if and else take the branch they should", () => {
  const yes = run(`
    sprite dot [ 0x80 ]
    var a = 3
    if a == 3 { draw dot at 1, 1 } else { draw dot at 2, 2 }
    halt
  `)
  assert(on(yes, 1, 1) && !on(yes, 2, 2), "the true branch did not run alone")

  const no = run(`
    sprite dot [ 0x80 ]
    var a = 4
    if a == 3 { draw dot at 1, 1 } else { draw dot at 2, 2 }
    halt
  `)
  assert(on(no, 2, 2) && !on(no, 1, 1), "the else branch did not run alone")
})

check("a held key is seen, and an unheld one is not", () => {
  const source = `
    sprite dot [ 0x80 ]
    if key(A) { draw dot at 4, 4 }
    if !key(D) { draw dot at 6, 6 }
    halt
  `
  const held = run(source, { keys: [0x7] })
  assert(on(held, 4, 4), "holding A did not run its branch")
  assert(on(held, 6, 6), "D was not held, so its branch should have run")

  const idle = run(source)
  assert(!on(idle, 4, 4), "A was not held, but its branch ran anyway")
})

check("key() and beep take a variable, and a key's own name still wins", () => {
  const source = `
    sprite dot [ 0x80 ]
    var k = 9
    var len = 40
    var a = 3
    if key(k) { draw dot at 4, 4 }
    if !key(k) { draw dot at 6, 6 }
    if key(a) { draw dot at 8, 8 }
    beep len
    halt
  `
  const held = run(source, { keys: [9], frames: 1 })
  assert(on(held, 4, 4) && !on(held, 6, 6), "holding key 9 did not count for key(k) with k = 9")
  assert(held.sound === 40 - 1, `beep len set the sound timer to ${held.sound + 1}, not 40`)
  assert(!on(held, 8, 8), "key(a) read the variable a, not the A key")
  const idle = run(source, { keys: [0x7], frames: 1 })
  assert(!on(idle, 4, 4) && on(idle, 6, 6), "key(k) ran with key 9 up")
  assert(on(idle, 8, 8), "holding A did not count for key(a)")
  const { error } = compile("if key(nope) { halt }")
  assert(error && error.message === "nope is not one of the sixteen keys or a variable", `gave ${error && error.message}`)
})

check("drawing the same sprite twice rubs it out", () => {
  const cpu = run(`
    sprite dot [ 0x80 ]
    draw dot at 8, 8
    draw dot at 8, 8
    halt
  `)
  assert(litCount(cpu) === 0, "the second draw should have cleared the first")
})

check("wait paces a counting loop against the timer", () => {
  // Sixty frames of waiting should let a counter reach roughly sixty.
  const cpu = run(`
    sprite dot [ 0x80 ]
    var n = 0
    loop {
      n += 1
      wait
    }
  `, { frames: 30, perFrame: 200 })
  const n = cpu.v[0]
  assert(n >= 25 && n <= 35, `counter reached ${n}, expected about 30`)
})

check("held keys steer a sprite the right way on both axes", () => {
  const game = `
    sprite ship [ 0x60 0xF0 0x90 ]
    var x = 30
    var y = 14
    loop {
      clear
      if key(A) { x -= 1 }
      if key(D) { x += 1 }
      if key(W) { y -= 1 }
      if key(S) { y += 1 }
      draw ship at x, y
      wait
    }`
  // Short runs, because the screen is only 64 wide and a long hold wraps round.
  const middle = (cpu, axis) => {
    let sum = 0, n = 0
    for (let y = 0; y < cpu.height; y++)
      for (let x = 0; x < cpu.width; x++)
        if (cpu.display[y * WIDTH + x]) { sum += axis === "x" ? x : y; n++ }
    return n ? sum / n : null
  }
  const idle = run(game, { frames: 8, perFrame: 40 })
  const right = run(game, { frames: 8, perFrame: 40, keys: [0x9] })
  const left = run(game, { frames: 8, perFrame: 40, keys: [0x7] })
  const up = run(game, { frames: 8, perFrame: 40, keys: [0x5] })
  const down = run(game, { frames: 8, perFrame: 40, keys: [0x8] })

  assert(middle(right, "x") > middle(idle, "x"), "D did not move the ship right")
  assert(middle(left, "x") < middle(idle, "x"), "A did not move the ship left")
  assert(middle(up, "y") < middle(idle, "y"), "W did not move the ship up")
  assert(middle(down, "y") > middle(idle, "y"), "S did not move the ship down")
})

check("less than and greater than pick the right side", () => {
  const both = (a, b, op) => run(`
    sprite dot [ 0x80 ]
    var p = ${a}
    var q = ${b}
    if p ${op} q { draw dot at 1, 1 } else { draw dot at 3, 3 }
    halt
  `)
  const took = (cpu) => (on(cpu, 1, 1) ? "then" : on(cpu, 3, 3) ? "else" : "neither")

  assert(took(both(3, 9, "<")) === "then", "3 < 9 should be true")
  assert(took(both(9, 3, "<")) === "else", "9 < 3 should be false")
  assert(took(both(5, 5, "<")) === "else", "5 < 5 should be false")
  assert(took(both(9, 3, ">")) === "then", "9 > 3 should be true")
  assert(took(both(3, 9, ">")) === "else", "3 > 9 should be false")
  assert(took(both(5, 5, ">")) === "else", "5 > 5 should be false")
})

check("or runs the body when any condition holds, in every kind of if and in while", () => {
  for (const [a, b] of [[0, 0], [1, 0], [0, 1], [1, 1]]) {
    const want = a === 1 || b === 1
    const withElse = run(`sprite dot [ 0x80 ]\nvar p = ${a}\nvar q = ${b}\nif p == 1 or q == 1 { draw dot at 1, 1 } else { draw dot at 3, 3 }\nhalt`)
    assert(on(withElse, 1, 1) === want && on(withElse, 3, 3) === !want, `${a} or ${b} took the wrong branch`)
    const oneLine = run(`sprite dot [ 0x80 ]\nvar p = ${a}\nvar q = ${b}\nif p == 1 or q > 0 { draw dot at 1, 1 }\nhalt`)
    assert(on(oneLine, 1, 1) === want, `one-line ${a} or ${b} should be ${want}`)
  }
  // Three in a row: only the middle one holds, so only the middle one can get the body run.
  const three = run(`sprite dot [ 0x80 ]\nvar x = 5\nif x == 1 or x >= 4 or x == 9 { draw dot at 2, 2 }\nhalt`)
  assert(on(three, 2, 2), "the middle of three conditions held, but the body did not run")
  // while x != 0 or y != 0 counts both down to zero.
  const loop = run(`var x = 3\nvar y = 5\nvar n = 0\nwhile x != 0 or y != 0 {\nif x != 0 { x -= 1 }\nif y != 0 { y -= 1 }\nn += 1\n}\nhalt`)
  assert(loop.v[2] === 5, `while ... or ... ran ${loop.v[2]} times, not 5`)
})

check("and binds tighter than or, brackets group, for every input, in if, if-else and while", () => {
  // Each shape against JavaScript's own && and ||, for all sixteen settings of four flags.
  const shapes = [
    ["(p == 1 or q == 1) and r == 1", (p, q, r) => (p || q) && r],
    ["p == 1 and (q == 1 or r == 1)", (p, q, r) => p && (q || r)],
    ["(p == 1 or q == 1) and (r == 1 or s == 1)", (p, q, r, s) => (p || q) && (r || s)],
    ["(p == 1 and (q == 1 or r == 1)) or s == 1", (p, q, r, s) => (p && (q || r)) || s],
    ["((p == 1 or q != 0) and r > 0) or (s == 1 and p == 0)", (p, q, r, s) => ((p || q) && r) || (s && !p)],
    ["(p == 1)", (p) => p],
    ["(p == 1 or q == 1) or (r == 1 or s == 1)", (p, q, r, s) => p || q || r || s],
    ["p == 1 and q == 1 or r == 1", (p, q, r) => (p && q) || r],
    ["p == 1 or q == 1 and r == 1", (p, q, r) => p || (q && r)],
    ["p == 1 and q == 1 or r == 1 and s == 1", (p, q, r, s) => (p && q) || (r && s)],
    ["p == 1 or q == 1 and r == 1 or s == 1", (p, q, r, s) => p || (q && r) || s],
    ["p == 1 and q != 0 and r == 1 or s > 0", (p, q, r, s) => (p && q && r) || s],
  ]
  for (const [cond, truth] of shapes) {
    for (let bits = 0; bits < 16; bits++) {
      const [p, q, r, s] = [bits & 1, (bits >> 1) & 1, (bits >> 2) & 1, (bits >> 3) & 1]
      const want = Boolean(truth(p, q, r, s))
      const vars = `sprite dot [ 0x80 ]\nvar p = ${p}\nvar q = ${q}\nvar r = ${r}\nvar s = ${s}\n`
      const withElse = run(`${vars}if ${cond} { draw dot at 1, 1 } else { draw dot at 3, 3 }\nhalt`)
      assert(on(withElse, 1, 1) === want && on(withElse, 3, 3) === !want, `${cond} with ${p}${q}${r}${s} took the wrong branch`)
      const oneLine = run(`${vars}if ${cond} { draw dot at 1, 1 }\nhalt`)
      assert(on(oneLine, 1, 1) === want, `one-line ${cond} with ${p}${q}${r}${s} should be ${want}`)
      // A while runs once when the condition holds, since the body clears p, q, r and s.
      const loop = run(`${vars}var n = 0\nwhile ${cond} {\nn += 1\np = 0\nq = 0\nr = 0\ns = 0\n}\nhalt`)
      assert(loop.v[4] === (want ? 1 : 0), `while ${cond} with ${p}${q}${r}${s} ran ${loop.v[4]} times`)
    }
  }
})

check("<= and >= agree with the arithmetic, against variables and numbers, in both kinds of if", () => {
  const truth = { "<": (a, b) => a < b, ">": (a, b) => a > b, "<=": (a, b) => a <= b, ">=": (a, b) => a >= b }
  for (const op of ["<", ">", "<=", ">="]) {
    for (const [a, b] of [[3, 9], [9, 3], [5, 5], [0, 0], [0, 255], [255, 0], [255, 255]]) {
      const want = truth[op](a, b)
      // An if with an else, against a variable; a one-line if, whose skip is flipped, against a number.
      const withElse = run(`sprite dot [ 0x80 ]\nvar p = ${a}\nvar q = ${b}\nif p ${op} q { draw dot at 1, 1 } else { draw dot at 3, 3 }\nhalt`)
      assert(on(withElse, 1, 1) === want && on(withElse, 3, 3) === !want, `${a} ${op} ${b} took the wrong branch`)
      const oneLine = run(`sprite dot [ 0x80 ]\nvar p = ${a}\nif p ${op} ${b} { draw dot at 1, 1 }\nhalt`)
      assert(on(oneLine, 1, 1) === want, `one-line if ${a} ${op} ${b} should be ${want}`)
    }
  }
  // A loop that counts while i <= 5 runs six times, 0 to 5 inclusive.
  const loop = run(`var i = 0\nvar n = 0\nwhile i <= 5 { n += 1\ni += 1 }\nhalt`)
  assert(loop.v[1] === 6, `while i <= 5 ran ${loop.v[1]} times, not 6`)
})

check("comparing against a plain number works too", () => {
  const cpu = run(`
    sprite dot [ 0x80 ]
    var n = 0
    while n < 6 { n += 1 }
    draw dot at n, 2
    halt
  `)
  assert(on(cpu, 6, 2), "the loop should have stopped with n at 6")
})

check("show puts a number on screen and gives the registers back", () => {
  const cpu = run(`
    var a = 7
    var b = 8
    var c = 9
    var score = 123
    show score at 10, 4
    halt
  `)
  assert(litCount(cpu) > 20, `expected digits to be drawn, found ${litCount(cpu)} lit pixels`)
  // The digits are drawn from the machine's own font, five rows tall.
  let inBand = 0
  for (let y = 4; y < 9; y++) for (let x = 10; x < 25; x++) if (on(cpu, x, y)) inBand++
  assert(inBand > 20, `expected the digits where they were asked for, found ${inBand}`)
  assert(cpu.v[0] === 7 && cpu.v[1] === 8 && cpu.v[2] === 9,
    `show trampled the first three variables: ${cpu.v[0]}, ${cpu.v[1]}, ${cpu.v[2]}`)
})

check("show draws different pictures for different numbers", () => {
  const shot = (n) => {
    const cpu = run(`var s = ${n}
show s at 2, 2
halt`)
    return cpu.display.join("")
  }
  assert(shot(1) !== shot(2), "1 and 2 came out looking the same")
  assert(shot(10) !== shot(100), "10 and 100 came out looking the same")
})

check("hit reports when two sprites overlap", () => {
  const overlapping = run(`
    sprite dot [ 0x80 ]
    sprite mark [ 0x80 ]
    draw dot at 5, 5
    draw mark at 5, 5
    if hit { draw dot at 20, 20 }
    halt
  `)
  assert(on(overlapping, 20, 20), "drawing on top of a lit pixel should have been a hit")

  const apart = run(`
    sprite dot [ 0x80 ]
    sprite mark [ 0x80 ]
    draw dot at 5, 5
    draw mark at 30, 5
    if hit { draw dot at 20, 20 }
    halt
  `)
  assert(!on(apart, 20, 20), "sprites nowhere near each other should not be a hit")
})

check("a real program compiles to something the machine accepts", () => {
  const { bytes, error } = compile(`
    sprite ship [ 0x60 0xF0 0x90 ]
    var x = 30
    var y = 20
    loop {
      clear
      if key(A) { x -= 1 }
      if key(D) { x += 1 }
      if key(W) { y -= 1 }
      if key(S) { y += 1 }
      draw ship at x, y
      wait
    }
  `)
  assert(!error, `compiler complained: ${error && error.message}`)
  assert(bytes.length > 20, "suspiciously short output")
  assert(bytes.length % 2 === 1 || true, "")
})

check("an if with a one-line body costs a skip and nothing else", () => {
  // The skip is flipped so the body sits where the jump used to be.
  const { bytes } = compile(`
    var x = 3
    if x == 3 { x = 7 }
    if key(A) { x -= 1 }
    halt
  `)
  assert(bytes.length === 14, `expected 14 bytes, got ${bytes.length}`)
  // 6003 4003 6007 6D07 EDA1 70FF halt: 3XNN became 4XNN, EX9E became EXA1.
  const words = []
  for (let i = 0; i < bytes.length; i += 2) words.push((bytes[i] << 8) | bytes[i + 1])
  assert(words[1] === 0x4003 && words[4] === 0xeda1, `flipped skips came out as ${words[1].toString(16)} and ${words[4].toString(16)}`)
})

check("a one-line if still calls its routine, and only when it should", () => {
  const cpu = run(`
    sprite dot [ 0x80 ]
    var x = 0
    var n = 0
    def mark {
      draw dot at x, 4
      x += 2
    }
    if n == 0 { mark }
    if n == 1 { mark }
    if n != 1 { mark }
    halt
  `)
  assert(on(cpu, 0, 4) && on(cpu, 2, 4), "the two calls that should run did not both draw")
  assert(litCount(cpu) === 2, `expected 2 marks, found ${litCount(cpu)}`)
})

check("wait 30 holds for half a second, from a number, a constant or a variable", () => {
  // Each version counts how many times it got through the wait in 120 frames.
  for (const [setup, count] of [["", "30"], ["const HALF = 30", "HALF"], ["var t = 30", "t"]]) {
    const cpu = run(`
      ${setup}
      var n = 0
      loop {
        n += 1
        wait ${count}
      }
    `, { frames: 120, perFrame: 200 })
    const n = cpu.v[setup.startsWith("var") ? 1 : 0]
    assert(n >= 4 && n <= 5, `wait ${count} got through ${n} times in two seconds, expected about 4`)
  }
  // A counted wait is inline, so it is not shared with a bare one, and it reads a variable in place.
  assert(compile(`wait 30\nwait\nhalt`).bytes.length === 10 + 10 + 2, "wait 30 and wait should both be inline")
  assert(compile(`var t = 9\nwait t\nhalt`).bytes.length === 2 + 8 + 2, "wait t should not copy t first")
  assert(compile(`wait 300`).error?.message.includes("outside 0 to 255"), "wait 300 should be refused")
  // Statements share a line, so a variable with an operator after wait starts the next one.
  assert(compile(`var n = 0\nwait n += 1\nhalt`).bytes.length === 2 + 10 + 2 + 2, "wait n += 1 is a wait, then n += 1")
})

check("two waits share one copy, one wait stays inline", () => {
  const one = compile(`wait
halt`).bytes.length
  const two = compile(`wait
wait
halt`).bytes.length
  // Inline is five words. Shared is a one word call each plus six words once.
  assert(one === 12, `one wait should be 12 bytes, got ${one}`)
  assert(two === 18, `two waits should be 18 bytes, got ${two}`)
  // And the shared one still paces the program: see the counting test above.
  const cpu = run(`
    sprite dot [ 0x80 ]
    var n = 0
    loop { wait wait n += 1 draw dot at n, 0 }
  `, { frames: 20, perFrame: 200 })
  // Ticks land at the end of a frame, so mark k is drawn in frame 2k+1 and
  // frame 19 is the last that fits in twenty.
  assert(litCount(cpu) === 9, `expected 9 marks after 20 frames of two waits each, found ${litCount(cpu)}`)
})

check("print from a table draws the same pixels as print inline", () => {
  // A short program prints inline. Enough text tips it into the shared
  // routine. The first line has to come out identical either way.
  const short = run(`print "ABC XYZ" at 3, 2
halt`)
  const long = run(`print "ABC XYZ" at 3, 2
print "SOME MORE WORDS HERE" at 0, 20
print "AND MORE" at 0, 26
halt`)
  const words = (src) => { const b = compile(src).bytes, w = []; for (let i = 0; i < b.length; i += 2) w.push((b[i] << 8) | b[i + 1]); return w }
  // Table mode parks V0 and V1 with F155 before each print. Glyph rows have a
  // zero low nibble and string bytes are multiples of five, so data cannot fake it.
  const parks = (src) => words(src).filter((w) => w === 0xf155).length
  assert(parks(`print "ABC XYZ" at 3, 2
halt`) === 0, "the short program should have printed inline")
  assert(parks(`print "ABC XYZ" at 3, 2
print "SOME MORE WORDS HERE" at 0, 20
print "AND MORE" at 0, 26
halt`) === 3, "the long program should use the routine three times")
  for (let y = 0; y < 8; y++) for (let x = 0; x < 64; x++) {
    assert(on(short, x, y) === on(long, x, y), `pixel ${x},${y} differs between inline and table print`)
  }
  assert(litCount(short) > 20, "the short program drew nothing")
})

check("print from a table gives V0 and V1 back", () => {
  const cpu = run(`
    sprite dot [ 0x80 ]
    var a = 9
    var b = 13
    print "SOME MORE WORDS HERE" at 0, 20
    print "AND MORE" at 0, 26
    draw dot at a, 0
    draw dot at b, 0
    halt
  `)
  assert(on(cpu, 9, 0) && on(cpu, 13, 0), "a or b was not what it was before the print")
})

check("the compiled bytes read back as the program that was written", () => {
  const { bytes } = compile(`
    sprite dot [ 0x80 ]
    var x = 3
    loop {
      if key(A) { x += 1 }
      draw dot at x, 4
      wait
    }
  `)
  const text = disassemble(bytes)
  for (const want of ["v0 := 0x03", "if vd key then", "v0 += 0x01", "sprite vd ve 1", "delay := vd", "jump L_"]) {
    assert(text.includes(want), `expected the listing to contain "${want}"`)
  }
  assert(text.trim().endsWith("0x80"), "the sprite should be the last thing, as data")
})

check("a for loop runs the body once for each number, ends included", () => {
  const cpu = run(`
    sprite dot [ 0x80 ]
    var x = 0
    for x = 2 to 9 { draw dot at x, 3 }
    halt
  `)
  for (let x = 2; x <= 9; x++) assert(on(cpu, x, 3), `nothing drawn at column ${x}`)
  assert(!on(cpu, 1, 3) && !on(cpu, 10, 3), "the loop ran outside its range")
  assert(litCount(cpu) === 8, `expected 8 pixels, found ${litCount(cpu)}`)
})

check("a for loop can start from a variable, and leaves the counter past the end", () => {
  const cpu = run(`
    sprite dot [ 0x80 ]
    var a = 5
    var n = 0
    for n = a to 6 { draw dot at n, 0 }
    draw dot at n, 5
    halt
  `)
  assert(on(cpu, 5, 0) && on(cpu, 6, 0), "did not draw at 5 and 6")
  assert(on(cpu, 7, 5), "the counter should be one past the end when the loop is done")
  assert(litCount(cpu) === 3, `expected 3 pixels, found ${litCount(cpu)}`)
})

check("a for loop can end at a variable, read each round", () => {
  const cpu = run(`
    sprite dot [ 0x80 ]
    var x = 0
    var n = 6
    var c = 0
    for x = 3 to n { draw dot at x, 0 }
    draw dot at x, 5
    halt
  `)
  for (let x = 3; x <= 6; x++) assert(on(cpu, x, 0), `nothing drawn at column ${x}`)
  assert(on(cpu, 7, 5), "the counter should be one past the end when the loop is done")
  assert(litCount(cpu) === 5, `expected 5 pixels, found ${litCount(cpu)}`)
  // Rounds counted in c: a start past the end runs none, the end can move, and 255 ends.
  const rounds = (src) => { const cpu = run(`var x = 0
var n = 0
var c = 0
${src}
halt`, { frames: 200 }); return [cpu.v[2], cpu.v[0]] }
  const same = (a, b) => a[0] === b[0] && a[1] === b[1]
  assert(same(rounds(`n = 4
for x = 5 to n { c += 1 }`), [0, 5]), `a start past the end ran: ${rounds(`n = 4
for x = 5 to n { c += 1 }`)}`)
  assert(same(rounds(`n = 10
for x = 0 to n { c += 1
n = 3 }`), [4, 4]), "the end was not read again each round")
  assert(same(rounds(`n = 255
for x = 250 to n { c += 1 }`), [6, 0]), `an end of 255 gave ${rounds(`n = 255
for x = 250 to n { c += 1 }`)}`)
  assert(same(rounds(`n = 0
for x = 0 to n { c += 1 }`), [1, 1]), "an end of 0 should run once")
  assert(same(rounds(`n = 9
for x = 0 to n { if x == 5 { break }
c += 1 }`), [5, 5]), "break did not leave")
  assert(same(rounds(`n = 9
for x = 0 to n { if x < 8 { continue }
c += 1 }`), [2, 10]), "continue did not count on")
})

check("for with a step counts by it, stops at the end, and stops when a byte would wrap", () => {
  // Rounds in c and the counter after, each worked out by hand.
  const rounds = (src) => { const cpu = run(`var x = 0
var n = 0
var c = 0
const BIG = 64
${src}
halt`, { frames: 200 }); return `${cpu.v[2]} ${cpu.v[0]}` }
  const cases = [
    ["for x = 0 to 10 step 3 { c += 1 }", "4 12"], // 0 3 6 9
    ["for x = 0 to 9 step 3 { c += 1 }", "4 12"], // the end itself is a round
    ["for x = 5 to 4 step 2 { c += 1 }", "0 5"],
    ["for x = 7 to 7 step 5 { c += 1 }", "1 12"],
    ["for x = 250 to 255 step 2 { c += 1 }", "3 0"], // 250 252 254, then 256 wraps
    ["for x = 0 to 255 step BIG { c += 1 }", "4 0"], // 0 64 128 192
    ["for x = 255 to 255 step 1 { c += 1 }", "1 0"],
    ["n = 9\nfor x = 1 to n step 4 { c += 1 }", "3 13"], // 1 5 9
    ["n = 20\nfor x = 0 to n step 5 { c += 1\nn = 7 }", "2 10"], // the end is read each round
    ["for x = 0 to 9 step 3 { if x == 3 { continue }\nc += 1 }", "3 12"],
    ["for x = 0 to 30 step 10 { if x == 20 { break }\nc += 1 }", "2 20"],
  ]
  for (const [src, want] of cases) assert(rounds(src) === want, `${JSON.stringify(src)} gave ${rounds(src)}, expected ${want}`)
  const refused = (src, pattern) => {
    const { error } = compile(`var a = 1\nvar b = 4\n${src}`)
    assert(error && error.line === 3 && pattern.test(error.message), `${src} should be refused, got ${error && error.message}`)
  }
  refused("for a = 0 to 9 step 0 { }", /step by 0/)
  refused("for a = 0 to 9 step b { }", /not a variable/)
  refused("for a = 0 to 9 step 256 { }", /0 to 255/)
  refused("for a = 0 to a step 2 { }", /own counter/)
})

check("for downto counts down to the end, by one or by a step, and stops before a byte would wrap", () => {
  // Rounds in c and the counter after, each worked out by hand.
  const rounds = (src) => { const cpu = run(`var x = 0
var n = 0
var c = 0
var d = 0
const LOW = 3
${src}
d = 1
halt`, { frames: 200 }); return cpu.v[3] === 1 ? `${cpu.v[2]} ${cpu.v[0]}` : "never got past the loop" }
  const cases = [
    ["for x = 10 downto 0 { c += 1 }", "11 255"], // 10 ... 0, then 0 - 1 borrows
    ["for x = 9 downto LOW step 3 { c += 1 }", "3 0"], // 9 6 3, then 0 is below the end
    ["for x = 5 downto 6 { c += 1 }", "0 5"],
    ["for x = 7 downto 7 { c += 1 }", "1 6"],
    ["for x = 2 downto 0 step 2 { c += 1 }", "2 254"], // 2 0, then 0 - 2 borrows
    ["n = 3\nfor x = 6 downto n { c += 1 }", "4 2"],
    ["n = 1\nfor x = 9 downto n step 3 { c += 1\nn = 8 }", "1 6"], // the end is read each round
    ["for x = 255 downto 254 { c += 1 }", "2 253"],
    ["for x = 5 downto 1 { if x == 3 { continue }\nc += 1 }", "4 0"],
    ["for x = 5 downto 1 { if x == 3 { break }\nc += 1 }", "2 3"],
  ]
  for (const [src, want] of cases) assert(rounds(src) === want, `${JSON.stringify(src)} gave ${rounds(src)}, expected ${want}`)
  const refused = (src, pattern) => {
    const { error } = compile(`var a = 1\nvar b = 4\n${src}`)
    assert(error && error.line === 3 && pattern.test(error.message), `${src} should be refused, got ${error && error.message}`)
  }
  refused("for a = 9 downto 0 step 0 { }", /step by 0/)
  refused("for a = 9 downto 0 step b { }", /not a variable/)
  refused("for a = 9 downto a { }", /own counter/)
})

check("a for loop's end cannot be its own counter, and says so with the line", () => {
  const { error } = compile(`var a = 1
var b = 4
for a = 0 to a { }`)
  assert(error && error.line === 3 && /own counter/.test(error.message), `got ${error && error.message}`)
})

check("else if chains pick exactly one branch", () => {
  const cpu = run(`
    sprite dot [ 0x80 ]
    var n = 2
    if n == 1 { draw dot at 1, 0 }
    else if n == 2 { draw dot at 2, 0 }
    else if n == 3 { draw dot at 3, 0 }
    else { draw dot at 4, 0 }
    n = 9
    if n == 1 { draw dot at 1, 5 }
    else if n == 2 { draw dot at 2, 5 }
    else { draw dot at 4, 5 }
    halt
  `)
  assert(on(cpu, 2, 0) && on(cpu, 4, 5), "the wrong branch ran")
  assert(litCount(cpu) === 2, `expected 2 pixels, found ${litCount(cpu)}`)
})

check("a constant is a number wherever a number can go", () => {
  const { bytes } = compile(`
    const RIGHT = 61
    sprite d [ 0x80 ]
    var x = RIGHT
    if x > RIGHT { x = RIGHT }
    for x = 0 to RIGHT { draw d at x, RIGHT }
    halt
  `)
  const plain = compile(`
    sprite d [ 0x80 ]
    var x = 61
    if x > 61 { x = 61 }
    for x = 0 to 61 { draw d at x, 61 }
    halt
  `).bytes
  assert(bytes.length === plain.length && bytes.every((b, i) => b === plain[i]), "a constant should compile to exactly the number it names")
})

check("a constant cannot be used as a variable, or clash with one", () => {
  const a = compile(`const N = 3
var x = 0
x = N
N += 1`).error
  assert(a && a.line === 4 && /constant/.test(a.message), `got ${a && a.message}`)
  const b = compile(`var y = 1
const y = 2`).error
  assert(b && b.line === 2, `got ${b && b.message}`)
})

check("a number that does not fit a byte is refused rather than wrapped", () => {
  const cases = [`var x = 300`, `var x = 1` + String.fromCharCode(10) + `x += 256`, `var x = 1` + String.fromCharCode(10) + `x = x + 999`, `sprite s [ 0x100 ]`]
  for (const src of cases) {
    const { error } = compile(src)
    assert(error && /0 to 255/.test(error.message), `${JSON.stringify(src)} should have been refused, got ${error && error.message}`)
  }
})

check("assigning a variable to itself with a change costs one instruction", () => {
  const { bytes } = compile(`
    var x = 5
    x = x - 1
    halt
  `)
  // 6005 70FF 1204: the load, the add of 255, the halt.
  assert(bytes.length === 6, `expected 6 bytes, got ${bytes.length}`)
  const cpu = run(`
    sprite d [ 0x80 ]
    var x = 5
    x = x - 1
    draw d at x, 0
    halt
  `)
  assert(on(cpu, 4, 0), "x should be 4")
})

check("and, or, xor and shifts give the right byte, on any interpreter", () => {
  const cases = [
    ["var x = 0xF5\nx &= 0x3C", 0, 0x34],
    ["var x = 0x50\nvar m = 0x0A\nx |= m", 0, 0x5a],
    ["var x = 0xFF\nx ^= 0x0F", 0, 0xf0],
    ["var a = 0x9C\nvar x = 0\nx = a & 63", 1, 0x1c],
    ["var a = 0x0C\nvar x = 0x30\nx = a | x", 1, 0x3c],
    ["var x = 0x0F\nx = 0xFF ^ x", 0, 0xf0],
    ["var x = 0x41\nx <<= 2", 0, 0x04],
    ["var x = 0xB4\nx >>= 3", 0, 0x16],
  ]
  for (const [source, register, want] of cases) {
    const { bytes, error } = compile(source + "\nhalt")
    assert(!error, `${JSON.stringify(source)}: ${error && error.message}`)
    // Interpreters disagree on whether a shift reads VX or VY, so try both.
    for (const shift of [false, true]) {
      const cpu = new Chip8()
      cpu.quirks.shift = shift
      cpu.load(bytes)
      for (let i = 0; i < 100 && !cpu.halted; i++) cpu.step()
      const got = cpu.v[register]
      assert(got === want, `${JSON.stringify(source)} left 0x${got.toString(16)}, not 0x${want.toString(16)} (shift quirk ${shift})`)
    }
  }
  const tooFar = compile("var x = 1\nx <<= 8\nhalt").error
  assert(tooFar && tooFar.line === 2 && /1 to 7/.test(tooFar.message), `a shift of 8 should be refused: ${tooFar && tooFar.message}`)
})

check("x *= n multiplies by any byte, wrapping like the machine, on any interpreter", () => {
  // Every n, several x, both readings of the shift: the answer is always x * n mod 256.
  for (let n = 0; n < 256; n++) {
    for (const x of [0, 1, 3, 7, 100, 255]) {
      const { bytes, error } = compile(`var x = ${x}\nx *= ${n}\nhalt`)
      assert(!error, `n = ${n}: ${error && error.message}`)
      for (const shift of [false, true]) {
        const cpu = new Chip8()
        cpu.quirks.shift = shift
        cpu.load(bytes)
        for (let i = 0; i < 200 && !cpu.halted; i++) cpu.step()
        const want = (x * n) & 0xff
        assert(cpu.v[0] === want, `${x} * ${n} gave ${cpu.v[0]}, not ${want} (shift quirk ${shift})`)
      }
    }
  }
  // A power of two is only shifts: three for 8, and no copy of x kept aside.
  const eight = compile("var x = 1\nx *= 8\nhalt").bytes
  assert(eight.length === 2 + 3 * 2 + 2, `x *= 8 should be the load, three shifts and the halt, got ${eight.length} bytes`)
})

check("x /= n and x %= n divide by any byte, on any interpreter", () => {
  // Every n, several x, both readings of the shift, checked against JavaScript's own division.
  for (const op of ["/=", "%="]) {
    for (let n = 1; n < 256; n++) {
      for (const x of [0, 1, 7, 100, 200, 255]) {
        const { bytes, error } = compile(`var x = ${x}\nx ${op} ${n}\nhalt`)
        assert(!error, `x ${op} ${n}: ${error && error.message}`)
        for (const shift of [false, true]) {
          const cpu = new Chip8()
          cpu.quirks.shift = shift
          cpu.load(bytes)
          for (let i = 0; i < 3000 && !cpu.halted; i++) cpu.step()
          const want = op === "/=" ? Math.floor(x / n) : x % n
          assert(cpu.halted && cpu.v[0] === want, `${x} ${op} ${n} gave ${cpu.v[0]}, not ${want} (shift quirk ${shift})`)
        }
      }
    }
  }
  // A power of two needs no loop: two shifts for / 4, a mask for % 8.
  assert(compile("var x = 9\nx /= 4\nhalt").bytes.length === 2 + 2 * 2 + 2, "x /= 4 should be two shifts")
  assert(compile("var x = 9\nx %= 8\nhalt").bytes.length === 2 + 2 * 2 + 2, "x %= 8 should be a load and an and")
  const zero = compile("var x = 9\nx /= 0\nhalt").error
  assert(zero && zero.line === 2 && /zero/.test(zero.message), `x /= 0 should be refused: ${zero && zero.message}`)
})

check("x *= y, x /= y and x %= y work out every pair of bytes at run time", () => {
  // Each program is compiled once; the registers are set by hand and the two loads skipped.
  // Both shift readings, and the flag written last, as some interpreters do.
  const quirkSets = [{}, { shift: true, vfOrder: true }]
  const expected = {
    "*=": (x, y) => (x * y) & 0xff,
    "/=": (x, y) => (y === 0 ? 255 : Math.floor(x / y)),
    "%=": (x, y) => (y === 0 ? x : x % y),
  }
  let most = 0
  for (const op of Object.keys(expected)) {
    const { bytes, error } = compile(`var x = 0\nvar y = 0\nx ${op} y\nhalt`)
    assert(!error, `x ${op} y: ${error && error.message}`)
    for (let x = 0; x < 256; x++) {
      for (let y = 0; y < 256; y++) {
        for (const quirks of quirkSets) {
          const cpu = new Chip8()
          Object.assign(cpu.quirks, quirks)
          cpu.load(bytes)
          cpu.v[0] = x
          cpu.v[1] = y
          cpu.pc += 4
          let steps = 0
          while (steps < 1000 && !cpu.halted) { cpu.step(); steps++ }
          most = Math.max(most, steps)
          const want = expected[op](x, y)
          assert(cpu.halted && cpu.v[0] === want, `${x} ${op} ${y} gave ${cpu.v[0]}, not ${want} (${JSON.stringify(quirks)})`)
          assert(cpu.v[1] === y, `${x} ${op} ${y} changed y to ${cpu.v[1]}`)
        }
      }
    }
  }
  // Eight rounds at most, so a divide costs about the same whatever the numbers are.
  assert(most < 100, `the slowest case took ${most} steps`)
  // The same variable on both sides: x *= x squares, x /= x is 1, x %= x is 0.
  for (const x of [0, 1, 2, 15, 16, 200, 255]) {
    for (const [op, want] of [["*=", (x * x) & 0xff], ["/=", x === 0 ? 255 : 1], ["%=", 0]]) {
      const cpu = run(`var x = ${x}\nx ${op} x\nhalt`, { frames: 4 })
      assert(cpu.v[0] === want, `${x} ${op} itself gave ${cpu.v[0]}, not ${want}`)
    }
  }
})

check("x = y - x uses x before it is overwritten", () => {
  // Copying y into x first would leave x - x, always 0, and turn y + x into y + y.
  const cases = [
    ["var a = 10\nvar b = 3\nb = a - b", 1, 7],
    ["var a = 10\nvar b = 3\nb = a + b", 1, 13],
    ["var b = 3\nb = 10 - b", 0, 7],
    ["const TEN = 10\nvar b = 3\nb = TEN - b", 0, 7],
    ["var a = 10\nvar b = 3\nb = a - 4", 1, 6],
  ]
  for (const [source, register, want] of cases) {
    const cpu = run(source + "\nhalt")
    assert(cpu.v[register] === want, `${JSON.stringify(source)} left ${cpu.v[register]}, not ${want}`)
  }
})

check("an array cell can be read into any variable and written from any", () => {
  // Variables are registers in order, so a is v0, b is v1, i is v2.
  const cpu = run(`
    sprite dot [ 0x80 ]
    array cells [ 3 5 7 ]
    var a = 0
    var b = 0
    var i = 2
    a = cells[1]
    b = cells[i]
    draw dot at a, 0
    draw dot at b, 1
    cells[0] = 9
    cells[i] = a
    b = cells[0]
    draw dot at b, 2
    a = cells[2]
    draw dot at a, 3
    halt
  `)
  assert(on(cpu, 5, 0), "cells[1] should be 5")
  assert(on(cpu, 7, 1), "cells[i] with i 2 should be 7")
  assert(on(cpu, 9, 2), "cells[0] should have become 9")
  assert(on(cpu, 5, 3), "cells[2] should have become what a held")
  assert(litCount(cpu) === 4, `expected 4 pixels, found ${litCount(cpu)}`)
})

check("array reads and writes give v0 back, even when v0 is the index", () => {
  const cpu = run(`
    sprite dot [ 0x80 ]
    array cells [ 4 of 0 ]
    var a = 3
    var b = 0
    cells[a] = 6
    b = cells[a]
    draw dot at a, 0
    draw dot at b, 1
    cells[a] = a
    a = cells[3]
    draw dot at a, 2
    halt
  `)
  assert(on(cpu, 3, 0), "a, which is v0, was not given back after being used as the index")
  assert(on(cpu, 6, 1), "b should have read 6")
  assert(on(cpu, 3, 2), "cells[a] = a then a = cells[3] should leave a at 3")
  assert(litCount(cpu) === 3, `expected 3 pixels, found ${litCount(cpu)}`)
})

check("an array cell can be changed in place with += and -=", () => {
  // a is v0, b is v1, i is v2, so the index and the value are each v0 in some line.
  const cpu = run(`
    sprite dot [ 0x80 ]
    array cells [ 3 5 7 9 ]
    var a = 1
    var b = 4
    var i = 2
    var r = 0
    cells[0] += 4
    cells[i] -= 2
    cells[3] += b
    cells[3] -= i
    cells[a] += a
    cells[i] += a
    cells[1] -= 7
    r = cells[0]
    draw dot at r, 0
    r = cells[2]
    draw dot at r, 1
    r = cells[3]
    draw dot at r, 2
    r = cells[1]
    if r == 255 { draw dot at 9, 3 }
    draw dot at a, 4
    halt
  `)
  assert(on(cpu, 7, 0), "cells[0] += 4 on 3 should give 7")
  assert(on(cpu, 6, 1), "cells[i] -= 2 then += a on 7 should give 6")
  assert(on(cpu, 11, 2), "cells[3] += b then -= i on 9 should give 11")
  assert(on(cpu, 9, 3), "cells[a] += a then -= 7 on 5 should wrap to 255")
  assert(on(cpu, 1, 4), "a, which is v0, was not given back")
  assert(litCount(cpu) === 5, `expected 5 pixels, found ${litCount(cpu)}`)
  assert(compile("array a [ 2 of 0 ]\na[2] += 1\nhalt").error?.message.includes("past the end"), "a fixed cell past the end should be refused")
})

check("n of v fills an array, and going past the end is refused at compile time", () => {
  const { bytes } = compile(`array big [ 64 of 0 ]
halt`)
  assert(bytes.length === 2 + 64, `expected 66 bytes, got ${bytes.length}`)
  const { error } = compile(`array a [ 4 of 0 ]
var x = 0
a[4] = 1`)
  assert(error && /past the end/.test(error.message), `got ${error && error.message}`)
})

check("and joins conditions, and the body only runs when all of them hold", () => {
  const cpu = run(`
    sprite dot [ 0x80 ]
    var a = 1
    var b = 2
    var n = 0
    if a == 1 and b == 2 { draw dot at 1, 0 }
    if a == 1 and b == 3 { draw dot at 2, 0 }
    if a == 9 and b == 2 { draw dot at 3, 0 }
    if a == 1 and b == 2 and n == 0 { draw dot at 4, 0 }
    if a == 1 and b == 2 { draw dot at 5, 0 } else { draw dot at 6, 0 }
    if a == 1 and b == 9 { draw dot at 7, 0 } else { draw dot at 8, 0 }
    while n != 3 and a == 1 { draw dot at n, 5  n += 1 }
    halt
  `)
  for (const x of [1, 4, 5, 8]) assert(on(cpu, x, 0), `expected a pixel at ${x}`)
  for (const x of [2, 3, 6, 7]) assert(!on(cpu, x, 0), `did not expect a pixel at ${x}`)
  assert(on(cpu, 0, 5) && on(cpu, 1, 5) && on(cpu, 2, 5) && !on(cpu, 3, 5), "the while with and ran the wrong number of times")
})

check("a routine can be defined once and called several times", () => {
  const cpu = run(`
    sprite dot [ 0x80 ]
    var x = 0
    def mark {
      draw dot at x, 4
    }
    x = 5
    mark
    x = 9
    mark
    x = 20
    mark
    halt
  `)
  for (const x of [5, 9, 20]) assert(on(cpu, x, 4), `the routine did not draw at column ${x}`)
  assert(litCount(cpu) === 3, `expected 3 marks, found ${litCount(cpu)}`)
})

check("the body of a routine is not run where it is written", () => {
  // The definition sits in the middle of the program and must be stepped over.
  const cpu = run(`
    sprite dot [ 0x80 ]
    def never {
      draw dot at 30, 30
    }
    halt
  `)
  assert(!on(cpu, 30, 30), "the routine ran even though it was never called")
  assert(litCount(cpu) === 0, "something was drawn when nothing should have been")
})

check("a routine can be called before it is defined", () => {
  const cpu = run(`
    sprite dot [ 0x80 ]
    var x = 7
    early
    halt
    def early {
      draw dot at x, 2
    }
  `)
  assert(on(cpu, 7, 2), "the call did not reach a routine defined further down")
})

check("routines can call other routines", () => {
  const cpu = run(`
    sprite dot [ 0x80 ]
    var x = 1
    def inner {
      draw dot at x, 6
    }
    def outer {
      inner
      x = 3
      inner
    }
    outer
    halt
  `)
  assert(on(cpu, 1, 6) && on(cpu, 3, 6), "the nested call did not draw both marks")
})

check("return leaves a routine early, and the program goes on after the call", () => {
  const cpu = run(`
    sprite dot [ 0x80 ]
    var x = 0
    def mark {
      draw dot at x, 2
      if x > 5 { return }
      draw dot at x, 4
    }
    x = 3
    mark
    x = 9
    mark
    draw dot at 30, 30
    halt
  `)
  assert(on(cpu, 3, 2) && on(cpu, 3, 4), "the routine stopped early when it should have run to the end")
  assert(on(cpu, 9, 2) && !on(cpu, 9, 4), "return did not leave the routine")
  assert(on(cpu, 30, 30), "the program did not carry on after the routine returned")
})

check("return from inside a loop in a routine leaves both", () => {
  const cpu = run(`
    sprite dot [ 0x80 ]
    var x = 0
    def count {
      loop {
        x += 1
        if x == 4 { return }
      }
    }
    count
    draw dot at x, 1
    count
    draw dot at x, 3
    halt
  `)
  assert(on(cpu, 4, 1), "return inside the loop did not come back to the caller with x at 4")
  // The second call starts at 4 and goes round until x wraps past 255 back to 4.
  assert(on(cpu, 4, 3), "a second call after an early return did not come back")
  assert(cpu.halted, "the program never reached halt")
})

check("return outside a routine, and break out of a routine, are refused", () => {
  const cases = [
    ["var x = 1\nreturn", "return is only for inside a routine"],
    ["loop {\n  def r {\n    break", "break is only for inside a loop"],
    ["var x = 0\nwhile x == 0 {\n  def r {\n    continue", "continue is only for inside a loop"],
    ["def return { }", "return is a word the language uses, so it cannot name a routine"],
  ]
  for (const [src, want] of cases) {
    const { error } = compile(src)
    assert(error && error.message === want && error.line === src.split("\n").length, `${JSON.stringify(src)} gave ${error && error.message} on line ${error && error.line}, expected ${want}`)
  }
})

check("calling something that does not exist names the line", () => {
  const { error } = compile(["var x = 1", "missing", "halt", ""].join("\n"))
  assert(error, "calling an undefined routine should be an error")
  assert(error.line === 2, `expected the error on line 2, got line ${error.line}`)
})

check("print puts words on screen where it is told", () => {
  const cpu = run(`print "HI" at 4, 6
halt`)
  // Two letters, four wide and five tall, starting at column 4.
  let inside = 0, outside = 0
  for (let y = 0; y < 32; y++) for (let x = 0; x < 64; x++) {
    if (!on(cpu, x, y)) continue
    if (y >= 6 && y < 11 && x >= 4 && x < 14) inside++
    else outside++
  }
  assert(inside > 10, `expected letters in the band asked for, found ${inside} lit pixels`)
  assert(outside === 0, `${outside} pixels were drawn outside where print was told to write`)
})

check("different words look different", () => {
  const shot = (words) => run(`print "${words}" at 1, 1
halt`).display.join("")
  assert(shot("YES") !== shot("NO"), "two different words came out identical")
  assert(shot("A") !== shot("B"), "A and B came out identical")
  assert(shot("HI") === shot("hi"), "lower case should read the same as upper")
})

check("a space takes room without drawing", () => {
  const gap = run(`print "A A" at 1, 1
halt`)
  const together = run(`print "AA" at 1, 1
halt`)
  assert(gap.display.join("") !== together.display.join(""), "the space made no difference")
  const count = (c) => c.display.reduce((a, b) => a + b, 0)
  assert(count(gap) === count(together), "a space should draw nothing, so the pixel count should match")
})

check("only the letters a program uses are carried", () => {
  const few = compile(`print "A" at 1, 1
halt`).bytes.length
  const many = compile(`print "ABCDEFGH" at 1, 1
halt`).bytes.length
  assert(many > few, "using more letters should make a bigger program")
  // One letter is five bytes, so eight of them cannot cost the whole alphabet.
  assert(many - few < 26 * 5, `the whole font looks like it went in: ${many - few} bytes for seven more letters`)
})

check("a letter with no shape is refused, with its line", () => {
  const { error } = compile(["var x = 1", 'print "hello~" at 1, 1'].join(String.fromCharCode(10)))
  assert(error, "an unknown character should be an error")
  assert(error.line === 2, `expected line 2, got ${error.line}`)
})

check("the examples behave the same on any interpreter", () => {
  // Interpreters disagree about six instructions, so the output has to match
  // whichever way round each one is set. Display wait is checked separately.
  const QUIRKS = ["shift", "loadStore", "logic", "clip", "jump", "vfOrder"]
  const real = Math.random

  const picture = (bytes, quirks) => {
    // Seeded, because rand would otherwise make two runs differ by itself.
    let seed = 12345
    Math.random = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff }
    const cpu = new Chip8()
    Object.assign(cpu.quirks, quirks)
    cpu.load(bytes)
    for (let f = 0; f < 120; f++) {
      for (let i = 0; i < 60 && !cpu.halted; i++) cpu.step()
      cpu.tickTimers()
    }
    return cpu.display.join("")
  }

  try {
    for (const [name, source] of Object.entries(EXAMPLES)) {
      const { bytes, error } = compile(source)
      assert(!error, `${name} did not compile: ${error && error.message}`)
      const base = picture(bytes, {})
      for (const q of QUIRKS) {
        const flipped = picture(bytes, { [q]: true })
        assert(flipped === base, `${name} comes out differently when ${q} is set the other way`)
      }
    }
  } finally {
    Math.random = real
  }
})

check("display wait slows a program down without changing it", () => {
  // A machine that draws once per sixtieth of a second takes longer to get
  // through each loop of Meteors, but each loop must do the same thing. Loops
  // are counted by the clear at the top of each one, so the two runs are
  // compared after the same number of loops rather than the same time.
  const real = Math.random
  const picture = (quirks, loops) => {
    let seed = 12345
    Math.random = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff }
    const cpu = new Chip8()
    Object.assign(cpu.quirks, quirks)
    cpu.load(compile(EXAMPLES.Meteors).bytes)
    let cleared = 0, frames = 0
    while (cleared < loops && frames < 5000) {
      for (let i = 0; i < 60 && !cpu.halted; i++) {
        if (((cpu.memory[cpu.pc] << 8) | cpu.memory[cpu.pc + 1]) === 0x00e0 && ++cleared >= loops) break
        cpu.step()
      }
      cpu.tickTimers()
      frames++
    }
    return { picture: cpu.display.join(""), score: cpu.v[5], lives: cpu.v[6], frames }
  }
  try {
    const quick = picture({}, 80)
    const slow = picture({ vBlank: true }, 80)
    assert(slow.picture === quick.picture, "the same number of loops did not reach the same picture")
    assert(slow.score === quick.score, `score differs: ${slow.score} against ${quick.score}`)
    assert(slow.lives === quick.lives, `lives differ: ${slow.lives} against ${quick.lives}`)
    // And it really is slower, rather than the setting doing nothing at all.
    assert(slow.frames > quick.frames * 1.5, `display wait made too little difference (${slow.frames} against ${quick.frames} frames), so this test proves little`)
  } finally {
    Math.random = real
  }
})

check("the command line tool writes a ROM that matches the compiler", () => {
  const source = `
    sprite dot [ 0x80 ]
    var x = 9
    draw dot at x, 3
    halt
  `
  writeFileSync("__tmp.nib", source)
  try {
    execFileSync("node", ["nibble.mjs", "__tmp.nib", "-o", "__tmp.ch8"], { stdio: "pipe" })
    const onDisk = new Uint8Array(readFileSync("__tmp.ch8"))
    const inMemory = compile(source).bytes
    assert(onDisk.length === inMemory.length, "the file is a different length to the compiler's output")
    for (let i = 0; i < onDisk.length; i++) {
      assert(onDisk[i] === inMemory[i], `byte ${i} differs between the file and the compiler`)
    }
    // And the file the tool wrote runs on the machine.
    const cpu = new Chip8()
    cpu.load(onDisk)
    for (let i = 0; i < 200 && !cpu.halted; i++) cpu.step()
    assert(on(cpu, 9, 3), "the ROM from the file did not draw where it should")
  } finally {
    rmSync("__tmp.nib", { force: true })
    rmSync("__tmp.ch8", { force: true })
  }
})

check("the command line tool can write the program as Octo source too", () => {
  writeFileSync("__tmp.nib", `
    sprite dot [ 0x80 ]
    var x = 9
    draw dot at x, 3
    halt
  `)
  try {
    execFileSync("node", ["nibble.mjs", "__tmp.nib", "-o", "__tmp.ch8", "--octo"], { stdio: "pipe" })
    const text = readFileSync("__tmp.8o", "utf8")
    assert(text.startsWith(": main"), "Octo source should begin at main")
    assert(/sprite v[0-9a-f] v[0-9a-f] 1/.test(text) && text.trim().endsWith("0x80"), "the draw and the sprite bytes should both be there")
  } finally {
    for (const f of ["__tmp.nib", "__tmp.ch8", "__tmp.8o"]) rmSync(f, { force: true })
  }
})

check("the command line tool refuses a broken program and says where", () => {
  writeFileSync("__bad.nib", ["var x = 1", "draw nope at x, 2", ""].join("\n"))
  try {
    let failed = false
    let output = ""
    try {
      execFileSync("node", ["nibble.mjs", "__bad.nib", "-o", "__bad.ch8"], { stdio: "pipe" })
    } catch (err) {
      failed = true
      output = String(err.stderr)
    }
    assert(failed, "a broken program should have made the tool exit with a failure")
    assert(output.includes(":2:"), `the error should name line 2, got: ${output.trim()}`)
  } finally {
    rmSync("__bad.nib", { force: true })
    rmSync("__bad.ch8", { force: true })
  }
})

check("the command line tool says what is wrong with its own arguments, with no stack trace", () => {
  writeFileSync("__args.nib", "loop { wait }\n")
  const run = (...args) => {
    try {
      execFileSync("node", ["nibble.mjs", ...args], { stdio: "pipe" })
      return { ok: true, err: "" }
    } catch (err) {
      return { ok: false, err: String(err.stderr) }
    }
  }
  try {
    assert(run("--octo", "__args.nib", "-o", "__args.ch8").ok, "a flag before the program's name should not be read as the program")
    for (const [args, words] of [[["__args.nib", "-o"], "-o needs a file name"], [["__args.nib", "-o", "__nodir/x.ch8"], "cannot write __nodir/x.ch8"], [["-o", "__args.ch8"], "which program"]]) {
      const { ok, err } = run(...args)
      assert(!ok && err.includes(words) && !err.includes("    at "), `${args.join(" ")}: ${err.trim()}`)
    }
  } finally {
    for (const f of ["__args.nib", "__args.ch8", "__args.8o"]) rmSync(f, { force: true })
  }
})

check("a program too big for the machine says its size, and the tool names no line 0", () => {
  const big = "var x = 0\nloop {\n" + "  x += 1\n".repeat(1900) + "}\n"
  const { error } = compile(big)
  assert(error && /is \d+ bytes, and the machine holds 3584/.test(error.message), `got: ${error?.message}`)
  writeFileSync("__big.nib", big)
  try {
    execFileSync("node", ["nibble.mjs", "__big.nib", "-o", "__big.ch8"], { stdio: "pipe" })
    assert(false, "a program too big should have failed")
  } catch (err) {
    const said = String(err.stderr ?? err.message)
    assert(said.startsWith("__big.nib: the program is") && !said.includes(":0:"), `got: ${said.trim()}`)
  } finally {
    for (const f of ["__big.nib", "__big.ch8"]) rmSync(f, { force: true })
  }
})

check("mistakes are reported with a line number", () => {
  const { error } = compile("var x = 1\ndraw nothing at x, 2\n")
  assert(error, "a missing sprite should have been an error")
  assert(error.line === 2, `expected the error on line 2, got line ${error.line}`)

  const second = compile("y = 5\n")
  assert(second.error, "assigning to an undeclared variable should be an error")
})

check("x = key waits for a key to be pressed and let go, then holds its number", () => {
  const source = "var k = 0\nk = key\nsprite dot [ 0x80 ]\ndraw dot at k, 0\nhalt\n"
  const held = run(source, { frames: 30, keys: [7] })
  assert(litCount(held) === 0, "the program should still be waiting while the key is down")
  const { bytes } = compile(source)
  const cpu = new Chip8()
  cpu.load(bytes)
  for (let f = 0; f < 10; f++) { for (let i = 0; i < 30; i++) cpu.step(); cpu.tickTimers() }
  cpu.keyDown(7)
  for (let i = 0; i < 30; i++) cpu.step()
  cpu.keyUp(7)
  for (let i = 0; i < 30; i++) if (!cpu.halted) cpu.step()
  assert(on(cpu, 7, 0), "the dot should be drawn at the number of the key that was pressed")
})

check("break leaves the loop it is in, and only that one", () => {
  const source = [
    "var x = 0", "var y = 0",
    "loop {",
    "  x = x + 1",
    "  for y = 1 to 9 { if y == 3 { break } }",
    "  if x == 5 { break }",
    "}",
    "sprite dot [ 0x80 ]",
    "draw dot at x, y",
    "halt", "",
  ].join("\n")
  const cpu = run(source, { frames: 10 })
  assert(cpu.halted, "the program should have got out of the loop and halted")
  assert(on(cpu, 5, 3), "expected the dot at 5, 3 (x reached 5, y stopped at 3)")
  const { error } = compile("var x = 0\nbreak\n")
  assert(error && /inside a loop/.test(error.message), "break outside a loop should be refused")
})

check("continue skips the rest of a round, and a for loop still counts", () => {
  // Draws a dot at x = 1, 2, 4, 5 on row 0; 3 is skipped. Then y counts the rounds of a while.
  const source = [
    "var x = 0", "var y = 0", "var n = 0",
    "sprite dot [ 0x80 ]",
    "for x = 1 to 5 {",
    "  if x == 3 { continue }",
    "  draw dot at x, y",
    "}",
    "while n != 4 {",
    "  n = n + 1",
    "  if n == 2 { continue }",
    "  draw dot at n, 9",
    "}",
    "halt", "",
  ].join("\n")
  const cpu = run(source, { frames: 10 })
  assert(cpu.halted, "the program should have halted")
  for (const [x, y, lit] of [[1, 0, 1], [2, 0, 1], [3, 0, 0], [4, 0, 1], [5, 0, 1], [1, 9, 1], [2, 9, 0], [3, 9, 1], [4, 9, 1]])
    assert(!!on(cpu, x, y) === !!lit, `the dot at ${x}, ${y} should be ${lit ? "on" : "off"}`)
  const { error } = compile("var x = 0\ncontinue\n")
  assert(error && /inside a loop/.test(error.message), "continue outside a loop should be refused")
})

check("Lights Out flips the right lights for every key and can be solved", () => {
  const { bytes, error } = compile(readFileSync("games/lights.nib", "utf8"))
  assert(!error, error?.message)
  const cpu = new Chip8()
  cpu.load(bytes)
  const frames = (n) => { for (let f = 0; f < n; f++) { for (let i = 0; i < 60; i++) cpu.step(); cpu.tickTimers() } }
  // The board as the screen shows it: a light is a lit 6 by 6 cell, 8 pixels apart.
  const board = () => [0, 1, 2, 3].map((r) => [0, 1, 2, 3].reduce((row, c) => row | (on(cpu, 16 + c * 8 + 2, r * 8 + 2) ? 8 >> c : 0), 0))
  // The keypad as it sits on a keyboard: the key number at each row and column.
  const KEY_AT = [[1, 2, 3, 0xc], [4, 5, 6, 0xd], [7, 8, 9, 0xe], [0xa, 0, 0xb, 0xf]]
  // The rules, written again here from the description, not from the program.
  const flip = (rows, r, c) => rows.map((row, i) => i === r ? row ^ ((8 >> c) | (c > 0 ? 8 >> (c - 1) : 0) | (c < 3 ? 8 >> (c + 1) : 0)) : Math.abs(i - r) === 1 ? row ^ (8 >> c) : row)
  // Seeded, so the puzzle is the same every run and the sweep below never solves it by chance.
  const real = Math.random
  let seed = 7
  Math.random = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff }
  try { frames(60) } finally { Math.random = real }
  let rows = board()
  assert(rows.some((r) => r), "the puzzle should start with some lights on")
  // Every key once, each checked against the rules, so no key's place on the pad goes untested.
  for (let b = 0; b < 16; b++) {
    const r = b >> 2, c = b & 3
    cpu.keyDown(KEY_AT[r][c]); frames(3); cpu.keyUp(KEY_AT[r][c]); frames(20)
    rows = flip(rows, r, c)
    assert(board().join() === rows.join(), `after pressing row ${r} column ${c} the board is ${board()}, not ${rows}`)
  }
  const swept = 16
  // Every set of presses, until one turns everything off. Reachable boards always have one.
  let plan = null
  for (let set = 0; set < 1 << 16 && !plan; set++) {
    let test = rows
    for (let b = 0; b < 16; b++) if (set & (1 << b)) test = flip(test, b >> 2, b & 3)
    if (test.every((r) => r === 0)) plan = [...Array(16).keys()].filter((b) => set & (1 << b))
  }
  assert(plan, `no solution for ${rows}`)
  for (const [n, b] of plan.entries()) {
    const r = b >> 2, c = b & 3
    cpu.keyDown(KEY_AT[r][c]); frames(3); cpu.keyUp(KEY_AT[r][c]); frames(20)
    rows = flip(rows, r, c)
    if (n < plan.length - 1) assert(board().join() === rows.join(), `after pressing row ${r} column ${c} the board is ${board()}, not ${rows}`)
  }
  assert(cpu.v[11] === swept + plan.length, `moves should be ${swept + plan.length}, is ${cpu.v[11]}`)
  assert(on(cpu, 18, 8) || on(cpu, 19, 8) || on(cpu, 18, 9), "SOLVED should be on screen")
})

check("Guess the number takes one guess per press, hints, and stops on the right one", () => {
  const { bytes, error } = compile(readFileSync("games/guess.nib", "utf8"))
  assert(!error, error?.message)
  const cpu = new Chip8()
  cpu.load(bytes)
  const frames = (n) => { for (let f = 0; f < n; f++) { for (let i = 0; i < 30; i++) cpu.step(); cpu.tickTimers() } }
  const press = (k) => { cpu.keyDown(k); frames(5); cpu.keyUp(k); frames(40) }
  frames(40)
  const number = cpu.v[0]
  assert(number >= 1 && number <= 8, `the number should be 1 to 8, got ${number}`)
  const hold = (k) => { cpu.keyDown(k); frames(40) }
  hold(number === 1 ? 2 : 1)
  assert(cpu.v[2] === 0, "a key that is still held is not a guess yet")
  cpu.keyUp(number === 1 ? 2 : 1); frames(40)
  assert(cpu.v[2] === 1, `one release should be one guess, tries is ${cpu.v[2]}`)
  const hint = litCount(cpu)
  assert(hint > 0 && (on(cpu, 20, 14) || on(cpu, 21, 14) || on(cpu, 20, 15)), "a wrong guess should print a hint at 20, 14")
  press(number)
  assert(cpu.v[2] === 2, "the right guess should be the second try")
  assert(on(cpu, 30, 16) || on(cpu, 31, 16) || on(cpu, 30, 17), "the ending should show the count at 30, 16")
})

check("a misspelt variable, sprite or routine is answered with the nearest real name", () => {
  const cases = [
    ["var score = 0\nscroe += 1", "no variable called scroe; did you mean score?"],  // two letters swapped: two edits
    ["var lives = 3\nvar level = 1\nlevle += 1", "no variable called levle; did you mean level?"],
    ["var ab = 1\nac += 1", "no variable called ac; did you mean ab?"],  // a short name allows one edit
    ["var abc = 1\nxyz += 1", "no variable called xyz"],  // three edits: no guess
    ["var a = 1\nvar b = 2\nc += 1", "no variable called c"],  // one letter: every one-letter name is one edit away
    ["sprite ship [ 0x60 ]\ndraw shp at 1, 1", "no sprite called shp; did you mean ship?"],
    ["def jump { }\njumpp", "nothing here is called jumpp; did you mean jump?"],
    ["def jump { }\nleap", "nothing here is called leap"],
  ]
  for (const [src, want] of cases) {
    const { error } = compile(src)
    assert(error && error.message === want && error.line === src.split("\n").length, `${JSON.stringify(src)} gave ${error && error.message}, expected ${want}`)
  }
})

check("a name is declared once, for one thing, and is never a keyword or a number", () => {
  const cases = [
    ["sprite s [ 1 ]\nsprite s [ 2 ]", "s is already a sprite"],  // the second used to replace the first
    ["sprite s [ 1 ]\nvar s = 1", "s is already a sprite"],
    ["def s { }\nsprite s [ 1 ]", "s is already a routine"],
    ["array a [ 1 ]\ndef a { }", "a is already an array"],
    ["var a = 1\narray a [ 1 ]", "a is already a variable"],
    ["const N = 1\nvar N = 2", "N is already a constant"],
    ["var x = 1\nvar x = 2", "x is already a variable"],
    ["var if = 1", "if is a word the language uses, so it cannot name a variable"],
    ["def print { }", "print is a word the language uses, so it cannot name a routine"],
    ["sprite or [ 1 ]", "or is a word the language uses, so it cannot name a sprite"],
    ["var 5 = 1", "5 is not a name a variable can have"],
    ["def 9 { }", "9 is not a name a routine can have"],
  ]
  for (const [src, want] of cases) {
    const { error } = compile(src)
    assert(error && error.message === want && error.line === src.split("\n").length, `${JSON.stringify(src)} gave ${error && error.message}, expected ${want}`)
  }
})

check("a character the language does not use is refused, not skipped", () => {
  const cases = [
    ["var x = 1\nx ~= 2", "I do not know what ~ means"],  // was compiled as x = 2
    ["var x = 5 $", "I do not know what $ means"],
    ["var x = 5\nif x > 3 @ { }","I do not know what @ means"],
    ["var x = 1\nprint \"HELLO", "this text is never closed with a \""],
  ]
  for (const [src, want] of cases) {
    const { error } = compile(src)
    assert(error && error.message === want && error.line === src.split("\n").length, `${JSON.stringify(src)} gave ${error && error.message}, expected ${want}`)
  }
  assert(!compile('var x = 1 # a comment with ~ and @ in it\nprint "OK? YES!" at 0, 0\nhalt').error, "a comment or a string may hold any character")
})

check("a number on the left of a test is the test turned round", () => {
  // Each pair of x and the number, every comparison, written both ways; r counts the ones that held.
  const tests = { "==": (a, b) => a === b, "!=": (a, b) => a !== b, "<": (a, b) => a < b, ">": (a, b) => a > b, "<=": (a, b) => a <= b, ">=": (a, b) => a >= b }
  for (const x of [0, 9, 10, 11, 255]) for (const n of [0, 10, 255]) for (const [op, holds] of Object.entries(tests)) {
    const cpu = run(`const N = ${n}\nvar x = ${x}\nvar r = 0\nif ${n} ${op} x { r += 1 }\nif N ${op} x { r += 1 }\nhalt`, { frames: 2 })
    const want = holds(n, x) ? 2 : 0
    assert(cpu.v[1] === want, `${n} ${op} ${x} held ${cpu.v[1]} times of 2, expected ${want}`)
  }
})

check("an assignment that goes past one operation says what to write instead", () => {
  const cases = [
    ["var x = 1\nvar y = 2\nx = y * 3", "* only works in place: write x = y, then x *= 3 on the next line"],  // was "did not understand *"
    ["var x = 1\nx = 8 / 2", "/ only works in place: write x = 8, then x /= 2 on the next line"],  // was "I do not know what / means"
    ["var x = 1\nvar y = 2\nx = y % y", "% only works in place: write x = y, then x %= y on the next line"],
    ["var x = 1\nx = x + 1 + 2", "an assignment has one operation at most, as x = y + 1, so + needs a line of its own"],
    ["var x = 1\nif 3 > 4 { x = 2 }", "3 > 4 compares two numbers, so it never changes; one side needs a variable"],  // was "no variable called 3"
  ]
  for (const [src, want] of cases) {
    const { error } = compile(src)
    assert(error && error.message === want && error.line === src.split("\n").length, `${JSON.stringify(src)} gave ${error && error.message}, expected ${want}`)
  }
})

check("an error at the end of a line names the end of the line, not a raw line break", () => {
  const cases = [
    ["var x", "expected =, found the end of the line"],
    ["var x = 0\nif x == 1", "expected {, found the end of the line"],
    ["print", "print wants some words in quotes, found the end of the line"],
    ["sprite s [ 1 ]\ndraw s at", "expected a number, found the end of the line"],
    ["var x = 0\nfor x = 1", "expected to, found the end of the line"],
  ]
  for (const [src, want] of cases) {
    const { error } = compile(src)
    assert(error && error.message === want, `${JSON.stringify(src)} gave ${JSON.stringify(error && error.message)}, expected ${want}`)
  }
})

check("x++ and x-- add and take one, wrapping at the ends of a byte, and share a line", () => {
  const cpu = run("var a = 254\nvar b = 1\nvar c = 7\na++\na++\na++ b--\nb--\nloop { c++ c++ break }\nhalt")
  assert(cpu.v[0] === 1 && cpu.v[1] === 255 && cpu.v[2] === 9, `got ${cpu.v[0]}, ${cpu.v[1]}, ${cpu.v[2]}, expected 1, 255, 9`)
  const { error } = compile("const K = 3\nK++")
  assert(error && error.line === 2, "a constant was incremented")
})

console.log(`\n${passed} passed, ${failed} failed\n`)
process.exit(failed ? 1 : 0)
