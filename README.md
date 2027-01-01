# Nibble

A small language that compiles to CHIP-8 machine code, with the machine to run
it on.

Live at **[nibble-lang.vercel.app](https://nibble-lang.vercel.app)**. Write a
program on the left, press compile, and play it on the right. The bytes shown
under the screen are the real output, and they would run on any CHIP-8
interpreter.

```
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
}
```

That compiles to 53 bytes.

## Why

I had already built [a CHIP-8 emulator](https://github.com/HarianthK/chip8) and
checked it against a published instruction suite. Having a machine you trust is
what makes writing a compiler for it worth doing: when a program misbehaves, the
machine is not the suspect, so the fault is yours to find.

It also makes the tests unusually honest. They compile a program, run it on the
emulator, and look at which pixels came on. Nothing checks the parser in
isolation, so a test can only pass if the whole path works.

## The language

**Variables** live in the machine's registers, so there are thirteen of them.
Each holds a byte, and a number outside 0 to 255 is refused rather than wrapped.

```
var x = 30
x = 12
x += 1
x -= 4
x++
y--
x = y + 3
x &= 63
x = y | 0x80
x ^= mask
x >>= 2
x *= 5
x /= 3
x %= 10
x *= y
```

`&`, `|` and `^` are the machine's own AND, OR and XOR, one instruction each
between two variables. `x &= 63` is the cheap way to wrap a position around
the 64-pixel-wide screen. Shifts move one place per instruction, 1 to 7 places,
and give the same answer on every interpreter. Do them before a `draw`, not
between a `draw` and its `if hit`: some interpreters clear the collision flag
on AND, OR and XOR.

`x++` and `x--` are `x += 1` and `x -= 1`, and wrap at the ends of a byte the same way.

The machine cannot multiply, so `x *= 5` is built from doubling and adding:
about two instructions per bit of the number. A power of two is only shifts, so
`x *= 8` costs three instructions. Like everything else it wraps at 256.
Dividing is missing too, so `x /= 3` and `x %= 10` take the number away until it
would go below zero, counting; a power of two is a shift or a mask instead, so
`x /= 4` costs two instructions.

A variable works on the right as well: `x *= y`, `x /= y` and `x %= y` run a
small loop, eight rounds at most. Dividing by a variable that holds 0 gives 255,
with x as the remainder.

**Constants** name a number. They cost nothing, since the number is put
wherever the name is used, and they cannot be changed or used as a variable.

```
const RIGHT = 61
if x > RIGHT { x = RIGHT }
```

**Sprites** are rows of bytes, one bit per pixel, at most fifteen rows.

```
sprite ball [ 0x60 0xF0 0xF0 0x60 ]
draw ball at x, y
draw ball at 20, 9
```

Drawing flips pixels rather than painting them, which is how the machine works.
Drawing the same sprite twice in the same place rubs it out again, and that is
how you move something: draw, erase, draw somewhere else.

**Arrays** are the only memory beyond the thirteen variables. A cell holds a
byte, the index can be a number or a variable, and reading or writing one
costs a few instructions because the machine can only move bytes through its
first register, which is parked and put back around the move.

```
array notes [ 3 5 7 ]
array body [ 64 of 0 ]
x = body[i]
body[i] = x
body[i] += 1
```

`body[i] += x` and `-=` change a cell in place, with a number or a variable on
the right. It reads the cell, adds, and writes it back, about six instructions.

**Conditions** cover equality, size, keys, and whether two sprites just
touched.

```
if x == 5 { ... } else { ... }
if x == 5 { ... } else if x == 6 { ... } else { ... }
if x == 5 and y == 6 { ... }
if x == 0 or x == 63 { ... }
if x != y { ... }
if x < 10 { ... }
if x > y { ... }
if x >= 10 { ... }
if x <= y { ... }
if 10 > x { ... }      # the same as x < 10
if key(A) { ... }
if !key(D) { ... }
if hit { ... }
```

`hit` is true when the sprite you just drew turned off a pixel that was already
lit, which is the only collision test the machine has. Check it straight after
a `draw`. `and` joins conditions: the body runs only when all of them hold, and
the first one that fails is where the machine leaves. `or` runs the body as soon as one
holds. Both can be used in one condition, and `and` binds tighter, as in most
languages: `x == 0 and y == 0 or lives == 0` means
`(x == 0 and y == 0) or lives == 0`. Brackets group the other way when you
need it: `(x == 0 or x == 63) and moving == 1`.

**Loops** run forever, until a condition fails, or once for each number in a
range, ends included. The counter is one of your variables, the start can be a
number or another variable, and so can the end. A variable end is read again
each round, so a body that moves it changes how far the loop goes, and a start
past the end runs nothing. `step` counts by any number from 1 to 255, which
is how a row of sprites gets spaced out, and a stepped loop may end at 255.

```
loop { ... }
while x != 10 { ... }
for x = 2 to 9 { draw dot at x, 3 }
for x = 0 to 60 step 4 { draw dot at x, 8 }
loop { if key(E) { break } }
```

`downto` counts the other way, and takes `step` too: `for x = 9 downto 2 { ... }` runs with
x at 9, 8 ... 2, and `for x = 9 downto 0 step 3` runs 9, 6, 3, 0. The end can be a number or a
variable, and the loop stops before the counter would go below 0, so counting down to 0 works.

`break` leaves the loop it is written in, and only that one. `continue` skips the rest
of the round and starts the next one; in a `for`, the count still goes up first.

**Routines** let you name a piece of code and use it more than once. Call one by
writing its name on a line of its own. A routine can be called before it appears
in the file, and it can call other routines. `return` leaves a routine early,
from anywhere in it, a loop included; `break` and `continue` inside a routine
only reach loops inside that routine.

```
def newBlock {
  by = 6
  rand bx, 0x3F
}

newBlock
```

There are no parameters and no local variables. Routines work on the same
thirteen variables everything else does, because those are the machine's
registers and there is nowhere else to put anything.

**Numbers on screen.** `show score at 1, 0` writes a variable out in the
font built into the machine, as many digits as it needs: 7, not 007. That is
how a game gets a score.

**Words on screen.** `print "GAME OVER" at 10, 6` writes text, four pixels wide
and five tall per letter. Letters, digits and a little punctuation are all
there, and only the characters a program actually uses are carried in the
output, so a program saying one word does not pay for the whole alphabet.

**Waiting for a key.** `k = key` stops the program until a key is pressed and
let go, then leaves that key's number in the variable. That is how a title
screen waits for the player, and it is the one thing the keypad can do that
`if key(A)` cannot: it does not need to know which key. A variable works inside
`key()` too, so after `k = key`, `if key(k)` asks whether that same key is still
held. A key's name wins over a variable's: `key(a)` is always the A key.

**The rest.** `clear` wipes the screen. `wait` holds until the next sixtieth of
a second, which is how you get a steady frame rate, and `wait 30` holds for
thirty of them, half a second; the count can be a constant or a variable too,
so `wait speed` lets a game speed up. `rand name, 0x3F` puts a
random number in a variable. `beep 4` makes a noise, and `beep len` takes the length from a variable. `halt` stops.

The sixteen keys are the CHIP-8 keypad, written as they sit on a keyboard:
`1 2 3 4`, `Q W E R`, `A S D F`, `Z X C V`.

## Running it

No build step and no dependencies.

```bash
python -m http.server 3120
node test.mjs
```

Then open <http://localhost:3120>.

## Compiling to a file

The browser is not the only way in. The command line tool writes a plain `.ch8`
ROM, which any CHIP-8 interpreter will run.

```bash
node nibble.mjs games/catch.nib
# games/catch.ch8  167 bytes
```

The example programs are in `games/` as `.nib` source, with their compiled ROMs
beside them. `meteors.nib` was the first real game: a dodging game with a score,
three lives, and an ending that says GAME OVER and offers another go, in 418
bytes. It uses most of the language, including routines to start a fresh rock.
`pong.nib` is two player Pong with a score, first to nine, in 445 bytes.
`snake.nib` is Snake, the body kept in two arrays used as a ring, in 591 bytes.
`guess.nib` is Guess the Number, in 377 bytes: the machine picks 1 to 8, you
press a key, it says HIGHER or LOWER, and it counts your tries. It is the
example for `key` and `break`: one press is one guess, and the guessing loop
ends the moment the guess is right.
`lights.nib` is Lights Out on the keypad, in 578 bytes: the sixteen keys are a
4 by 4 board, and pressing one flips it and its neighbours. It is the example
for the bit operators: each row is a byte, a press is one `^=`, the neighbours'
mask is built with `<<=`, `>>=` and `|=`, and cells are placed with `<<= 3`
since the machine cannot multiply. Puzzles are made by pressing keys at random
from all off, so every one can be solved.
`breakout.nib` keeps its bricks as an array of flags and finds the one under
the ball by repeated subtraction, since the machine has no divide, in 717 bytes. Drop one into
[the emulator](https://harianthk.github.io/chip8) under "Load a program" and it
plays, with no mention of Nibble anywhere in the file. A test compiles the same
program both ways and compares the output byte for byte, so the tool and the
playground cannot drift apart.

Add `--octo` and it also writes `games/catch.8o`, the same program as Octo
source, read back from the bytes. That is a way out of Nibble: take the file
to [Octo](https://johnearnest.github.io/Octo/) and carry on there.

Mistakes name the file, the line, and the line's text:

```
games/broken.nib:2: no sprite called nope
  draw nope at x, 2
```

## Deploying

```bash
node scripts/deploy.mjs
```

Two things make this worth having over `vercel deploy --prod`. The Vercel CLI
answers "Not authorized" on a first call often enough to be normal, and the same
call straight after goes through, so the script retries once before giving up.
More importantly it then fetches every file back from the live site and compares
it against the copy on disk, because a deploy that reports success while the
site still serves the previous version is the failure that actually costs you
time. It only says the deploy worked once the site proves it.

## Built with

Nothing. It is six files of JavaScript, served as they are. The emulator and
the disassembler are copied in from my
[CHIP-8 project](https://github.com/HarianthK/chip8), which runs every program
in the community archive. The disassembler is what draws "Read it as Octo
source" under the bytes: the output read back as text, so the compiler's
choices can be seen rather than guessed at.

## Notes

How the compiler works, and the decisions behind it, are in [DOCS.md](DOCS.md).
