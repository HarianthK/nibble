# Notes on Nibble

How the compiler works, what it decides and why, and the bugs worth remembering.
The README covers writing and running programs.

## How it works

Three passes, all in `compile.js`.

The **lexer** turns the text into tokens, keeping the line number on each one so
mistakes can be reported where they happened. The two character operators are
matched before the single ones, or `!=` would come out as `!` followed by `=`.

The **parser** reads statements directly into machine code rather than building
a tree first, because the language has no expressions deep enough to need one.

**Jumps are patched afterwards.** When an `if` is compiled, the place it needs to
jump to is not known yet, so a blank jump is written down and its position
remembered. Once the body has been compiled and the address is known, the blank
is filled in. Same for `while`, `else`, and for sprite addresses, which are only
settled once every instruction has been counted and the sprites are laid out
after the code.

## Running the same everywhere

Interpreters disagree about six instructions, and a program leaning on one of
them behaves differently depending on where you run it. Saying the output "runs
on any interpreter" is only worth saying if it has been checked, so a test
compiles every example and runs it under each setting both ways round, comparing
the screens.

That test found two real faults, both in the games rather than the compiler.
Both scattered a two pixel wide sprite with `rand` up to column 63, so it
straddled the right edge and either wrapped or was cut off. And the catch game
let its block reach the bottom row, where wrapping put it back on top of the
score and counted as a catch. Neither would have shown up here, because this
emulator wraps; they would have appeared for somebody else.

Display wait is the exception and is checked separately. It made the oldest
machines draw once per sixtieth of a second, so Meteors, which draws three
sprites a loop, takes three times as long to reach the same place. The test
checks exactly that: the same picture, the same score and the same lives after
three times as many frames.

## Decisions worth knowing

**Thirteen variables, not sixteen.** The machine has sixteen registers. `VF` is
where it reports carries and collisions, so it cannot hold anything of yours,
and two more are kept as scratch for instructions that demand their operands in
registers. That leaves thirteen.

**Subtracting a constant is adding its complement.** There is no "subtract a
number" instruction, only "add a number", so `x -= 3` compiles to `x += 253`.
Eight bit registers wrap, so the answer is the same.

**Less-than is built, not borrowed.** CHIP-8 has no compare instruction beyond
equality. So `a < b` subtracts one from the other and reads the flag the machine
sets when there was nothing to borrow, which is left at zero exactly when the
first number was the smaller. `a > b` is the same subtraction the other way
round. Equal counts as neither, which the tests check at the boundary.

**Showing a number borrows three registers and gives them back.** The
instruction that splits a number into digits writes them into memory, and the
only way to read them out again lands them in the first three registers. Those
belong to the program, so they are copied into spare memory first and put back
afterwards. A test sets three variables, shows a number, and checks all three
survived.

**Timers are counted against the clock, not against frames.** `wait` and the
sound both run off the machine's sixty times a second timer. Ticking that once
per animation frame is right only on a sixty hertz screen: on a 120Hz monitor
every program would run at double speed. The elapsed milliseconds are
accumulated instead, so a second of real time is sixty ticks whatever the screen
is doing.

**A definition sits in the middle of the program and has to be stepped over.**
The machine starts at the top and runs forwards, so a routine written halfway
down would otherwise be executed on the way past. Each definition is preceded by
a jump over its own body, patched once the body has been compiled and its length
is known.

**Errors carry a line number** and name what was expected. A compiler that says
only "syntax error" is a compiler you argue with.

## Arrays, and why a cell costs what it does

The machine moves bytes between memory and registers only through `FX55` and
`FX65`, and those always start at `v0`. So reading `body[i]` into `x` means:
park `v0` in the working memory, point `i` at the array, add the index
register to `i`, load one byte into `v0`, copy it to `x`, and put `v0` back.
Six instructions, or three when `x` is `v0` itself, which the compiler
notices. Writing is the mirror image, with one care taken: the cell's address
is worked out before `v0` is overwritten with the value, because the index
might be `v0`. A test uses `v0` as the index for both a read and a write and
checks it comes back untouched.

A constant index is cheaper, since the address is settled at compile time and
patched in like a sprite's. It is also checked against the array's length, so
`a[4]` on a four cell array is refused rather than reading the next thing in
memory.

Snake is the reason arrays exist. Its body is two arrays of sixty four cells
used as a ring: the head goes in at one end, the tail comes off the other, and
growing is simply leaving the tail on for a step.

## Why `for` ends on a number

`for x = a to b` tests for the end by comparing the counter with `b + 1`, one
instruction, because the machine can compare a register with a number in a
single skip. Comparing with another register instead would need the end kept
one higher in a scratch register or an extra subtraction every pass, and the
program that needs a variable end can write it as a `while`. The counter is
left at `b + 1` when the loop is done, which is what the test checks.

## Making the output smaller

The machine has no conditional jump, only a conditional skip of one
instruction. So `if` used to compile to a skip that is taken when the
condition holds, followed by a jump over the body: two words of overhead. But
every skip comes in a pair. `3XNN` skips when equal and `4XNN` when not, `5XY0`
and `9XY0` likewise, `EX9E` and `EXA1` for keys, and the flag tests are `3F00`
and `4F00`. When the body is a single word, the compiler flips the skip and
puts the body where the jump was. Overhead becomes one word.

It only does this for an `if` with no `else`, because with an `else` the body
has to be followed by a jump past the alternative, and a skip would land on
that jump. And it never treats a jump as a body, since `halt` is a jump to
itself and would carry the wrong address after moving. A call as the body is
fine, and the compiler moves the slot it will patch later along with it.

`wait` is the other place bytes went. It is five words inline: set the delay
timer, then spin reading it until it reaches zero. A program that waits twice
or more now gets one copy of that at the end of its code, with a call in each
place. A call is one word and the copy is six, so it pays for itself at two
uses and is left inline at one. The compiler counts the `wait` tokens before it
starts, which is simpler than deciding at the end and moving code about.

`print` was the biggest sink of all. Each letter was three words inline: point
`I` at the glyph, draw it, step along. Six bytes a letter, and Meteors says
twenty three letters. Now a program with enough text gets one drawing routine
and a table of one byte per character, each byte the glyph's offset from the
start of the glyph block, with `0xFF` to end a string. Spaces become a blank
glyph rather than a special case, five bytes once instead of two words of
routine. The routine walks the table in `V1` and reads each byte into `V0`,
which belong to the program, so they are parked in the same six bytes of
working memory that `show` uses and put back after. That parking is most of
the sixteen byte cost per print, and the routine is twenty two once, so the
compiler adds both up against the inline cost before it starts and takes the
smaller. A program that prints one short word stays inline. Meteors drops
thirty seven bytes.

`show` went the same way as `wait` later on, with one more thing folded in.
It used to draw three digits always, so a score of seven read 007. It now
skips the zeros in front, which costs five words, and a program that shows a
number in two places gets one shared copy of the whole thing, which pays for
those five words and more: Meteors went from 447 to 435 bytes while its score
became readable. A program with a single show keeps it inline and pays the
five words, so Catch went from 157 to 167. The display wait test had to
change with it, since it had assumed a fixed number of draws per loop; it
now compares the two runs after the same number of loops instead.

The proof is not the unit test but a recording. Before the change, every
example and game was compiled, run for six hundred frames under three key
scripts with the random generator seeded, and every frame's screen hashed.
After the change the hashes had to match exactly, and they do, while the
programs got 174 bytes smaller between them. Breaking either half of the flip
on purpose makes the recording disagree, which is what makes it worth trusting.

One thing that recording taught: it has to give each frame more instructions
than the longest loop body, or it measures speed rather than behaviour. A
smaller program gets further in thirty steps, and the two games with the
longest loops showed as changed until every program was paced by its `wait`.

## `break`, and waiting for a key

Two things the games kept wanting and the language could not say.

`break` compiles to a jump with nowhere to go yet. Each loop that opens
pushes an empty list; every `break` inside it adds its jump's slot to the
top list; when the loop closes, all of them are patched to the address just
past it, together with the loop's own exit. Nesting falls out of the stack:
a `break` in a `for` inside a `loop` leaves the `for`, because the `for`'s
list is the one on top. Outside any loop it is refused at compile time,
since a jump to nowhere would be the worst kind of bug to find at run time.

`k = key` is the machine's `FX0A`, and it is the only way a program can
wait without knowing which key is coming. On the original hardware, and on
this emulator, that instruction completes when the key is released, not
when it goes down, so the test for it presses a key, runs, releases it, and
only then expects the program to have moved on. A version that stored a
number and carried on failed that test, which is how the test was checked.

## A bug worth recording

The lexer originally had no rule for a bare `!`, only for `!=`. So `!key(D)`
quietly lost its `!` and compiled to `key(D)`, the exact opposite of what was
written, with no error anywhere. The test that caught it holds one key down,
leaves another up, and checks which branches ran. A parser test would have
passed, because the parser was perfectly happy.

The same gap was waiting for `<` and `>`, which the lexer also had no rule for,
only `<=` and `>=`. Knowing the shape of the bug is what made it a two second
fix the second time rather than an afternoon.


## Bits, and the subtraction that always gave 0

`&`, `|` and `^` map straight onto the machine's 8XY1, 8XY2 and 8XY3, which only
work between two registers. A number on the right is loaded into a scratch
register first, so `x &= 63` costs two instructions and `x &= mask` one.

Shifts were the interesting part. Interpreters disagree about 8XY6 and 8XYE:
the original COSMAC VIP shifts VY and puts the result in VX, while later ones
shift VX and ignore VY. Nibble writes every shift with X and Y the same
register, and then both readings are the same instruction. A shift of n places
is n instructions, since the machine only ever moves one place; more than 7
would empty the byte, so it is refused. The check runs every case with the shift
quirk set both ways.

Adding the second-term form, `x = y & 15`, turned up a bug that had been there
since the first version. An assignment with two terms copied the first term
into the variable and then applied the second, so `x = y - x` copied y over x
and then computed x - x: always 0. `x = y + x` gave y + y. Now when the second
term is the variable itself, it is done in place: addition and the bitwise
operators do not care about order, and subtraction uses 8XY7, the machine's
reversed subtract, which computes VY - VX directly.

## Multiplying on a machine that cannot

CHIP-8 has add, subtract and one-place shifts, and nothing else for arithmetic.
`x *= n` is built from those the way it is done by hand in binary: read n's bits
from the top, and for each one after the first, double x, then if the bit is
set, add the original x back. x * 5 is 101 in binary, so it is x, doubled, doubled
again, plus x: ((x * 2) * 2) + x. The original x is kept in a scratch register
for the adding, and only when some bit after the first is set, so a power of two
is pure shifts. Times 0 is a load of 0 and times 1 is nothing at all.

The doubling is a shift of x by itself, as for `<<=`, so it gives the same answer
whichever way an interpreter reads the shift. The check compiles every n from 0
to 255 against six values of x and runs each under both shift quirks: 3,072 runs,
each compared with x * n mod 256. A variable on the right was refused at
first, since multiplying by one means a loop; the section on variables below is
how it works now.

## Dividing by taking away

There is no divide either, and Breakout already did it by hand: to find which
brick the ball is under, it subtracted the brick width until it could not. `x /= n`
and `x %= n` now do that themselves. n goes in one scratch register and a count
in the other; each pass subtracts n from x, and the borrow flag says whether x
went below zero. When it does, the last subtraction is added back, leaving the
remainder in x, and for `/=` the count is copied in. Each pass is four
instructions run, so the slowest case, 255 divided by 3, is 85 passes and about
350 instructions; dividing by 1 never loops, since 1 is a power of two.

A power of two skips the loop: dividing is shifting right, by x itself as for
`>>=` so both readings of the shift agree, and the remainder is x and n - 1. The
check compiles every n from 1 to 255 against six values of x for both operators
and runs each under both shift quirks, 6,120 runs, comparing with JavaScript's
own division. Leaving the last subtraction in, leaving the loop on the wrong
flag, and an off-by-one mask each make it fail.

## Multiplying and dividing by a variable

`x *= y` cannot be unrolled at compile time, since nobody knows y yet. The
loop does the same thing from the other end: copy x and y into the two scratch
registers, set x to 0, then halve the copy of y each round. The bit that falls
out lands in the flag; when it is 1, the copy of x is added in. Then that copy
doubles. When the copy of y reaches 0 the loop ends, so it runs once per bit of
y, eight times at most. Both copies are taken before x is cleared, which is why
`x *= x` squares rather than giving 0.

Dividing by a variable is long division in binary, the way it is done on paper.
One scratch register is the remainder so far and the other counts eight rounds.
Each round doubles the remainder, shifts x left, and adds the bit that fell off
x into the remainder: the flag is the bit, and adding the flag register is the
whole move. Then y comes off the remainder. If that did not borrow, the
quotient bit is 1, and it goes into the low bit of x, which the shift has just
emptied, so x turns from the number being divided into the answer one bit at a
time. If it borrowed, y goes back on. The first version had a separate path for
a y of 128 or more, out of fear that doubling the remainder would overflow.
Breaking that path changed nothing, and the reason is that the remainder before
a round holds at most the bits of x read so far, so it is under 128 until the
last round. The path was deleted.

Every pair of x and y is checked, all 65,536 of them for each of the three
operators, under both readings of the shift and with the flag written last as
some interpreters do: 393,216 runs against JavaScript's own arithmetic. The
slowest takes 87 instructions, where dividing by a number takes up to 350.
Dividing by 0 cannot be refused when the 0 is in a variable, so it does what
the long division does with nothing to take away: the quotient is 255 and the
remainder is x. `x /= x` and `x %= x` are compiled as 1 (255 for 0) and 0.
Eleven breakages, and every one fails the check.

## Counting to a variable

A `for` with a number at the end compiles to one test at the top: skip the
jump out while the counter is not one more than the end. That only works
because the end is known, and it is why an end of 255 was refused: one more
than 255 is 0, which is where a counter starting at 0 begins.

A variable end cannot be added to before the test, so the loop asks the
real question each round: is the end minus the counter free of a borrow?
`8XY5` sets the flag to 1 exactly when there was nothing to borrow, so the
end is copied to a scratch register, the counter taken from it, and the jump
out is skipped when the flag is 1, which is the same trick `<=` uses in an
`if`. That handles a start past the end (the first test fails, nothing runs)
and an end the body changes (it is read every time). An end of 255 is the
one case the test cannot stop, since every byte is at most 255, so after the
count goes up the loop also leaves when the counter has wrapped to 0. It
takes seven instructions against the number form's four, so a number end
still gets the short form.

The counter as its own end, `for x = 0 to x`, would always pass the test and
stop only by wrapping, so it is refused. The checks count rounds in a
variable: four columns drawn for 3 to 6 and the counter left at 7; none for
5 to 4; four when the body moves the end from 10 to 3; six for 250 to 255,
with the counter at 0; one for 0 to 0; and `break` and `continue` inside.
Six breakages fail them: the skip inverted, the subtraction the wrong way
round, no exit on wrapping, `continue` jumping past the count, the end read
once before the loop, and the counter allowed as its own end.

## `and` and `or` together

A condition is groups of `and` joined by `or`, so `and` binds tighter, the
way it does in C, Python and JavaScript. The machine has no way to combine
truth values, only to skip the next instruction, so the grouping is all in
where the jumps go:

- Inside a group, each part is its usual skip followed by a jump that runs
  when the part fails. In the last group, that jump leaves the condition, as
  it always did for `and`. In any earlier group, it goes to the start of the
  next group instead, because the next group can still make the whole thing
  true.
- When a group isn't the last, its final skip is flipped, the same flip `or`
  already used, so that the jump after it runs when the part holds and goes
  straight into the body.

`a and b or c` is therefore: test a, failing to c; test b, holding into the
body and failing to c; test c, failing out. No part is tested twice, and none
is tested once the answer is known.

A plain `and` chain is one group, and a plain `or` chain is groups of one, so
every earlier program compiles to exactly the same bytes; all 21 games and
examples were compared. The check runs five mixed shapes against
JavaScript's `&&` and `||` for all sixteen settings of four flags, in an
if-else, a one-line if and a while. Each of five breakages fails it: a
group's failure leaving instead of trying the next group, the group's end not
flipped, the last group's failures dropped, the next group's start patched
too late, and the jumps into the body left unpatched.

## Counting by more than one

`for x = 0 to 60 step 4` cannot use the plain loop's test, which waits for the
counter to equal one more than the end: counting by 4 from 0, the counter
never equals 61. So a stepped loop asks the variable end's question, end minus
counter free of a borrow, for a number end as well, after loading the number
into the scratch register. Going past 255 is the other way out. `7XNN` adds
without telling anyone, so the step is put in the scratch register and added
with `8XY4`, which sets the flag on a carry, and a carry leaves the loop. That
also means a stepped loop can end at 255, which the plain one refuses.

Loops without `step` keep their shorter forms, so every game and example
compiles to the bytes it did before. The step must be a number or a constant,
1 to 255; 0 would never end and a variable step is refused rather than
half-supported. The checks count rounds and read the counter afterwards, each
case worked out by hand: 0 to 10 by 3 runs 4 rounds and leaves 12, 250 to 255
by 2 runs 3 and leaves 0, a start past the end runs none, a variable end is
read each round, and `continue` and `break` behave. Eight breakages fail them,
among them dropping the carry exit, which only the 250 case notices, and
putting the step after `continue`'s landing point.

## A character the lexer does not know

The lexer used to find each token by searching forward from the last one, so a
character that starts no token, such as `~`, `$` or `@`, was stepped over
without a word. `x ~= 2` compiled as `x = 2`, and `var x = 5 $` compiled as if
the `$` were not there. The pattern is now sticky: it has to match exactly where
the last token ended, and whatever is left on the line once it stops, other than
blanks, is reported with its line. A `"` left over means a string that is never
closed, which gets its own message. Comments are cut off before this check, so
they may hold anything, and so may a closed string.

## One place that hands out names

Each of the five things a program can name (a constant, a variable, an array,
a sprite and a routine) used to check for clashes on its own, and each check
had gaps. A second `sprite s` quietly replaced the first. A sprite and a
variable could share a name, and so could a routine and an array, so a use of
the name meant whichever the compiler happened to look up first. `var if = 1`
and `def print { }` were accepted, which made the keyword a name and broke
every later `if` or `print`. `var 5 = 1` and `def 9 { }` compiled too.

All five now call one `declare`. It checks that the word has the shape of a
name and is not one of the language's own words, then refuses it if any of the
five kinds already uses it, naming which kind that is. The keyword list is
every word a statement or an expression starts with or contains, `or` and `of`
included. Every example still compiles.

Taking out any one of the checks in `declare`, or any of the five calls to it,
makes a test fail. The array's call at first did not, since no test declared an
array second. `var a = 1` then `array a` now does.

## Errors that pointed at the wrong thing

A differential run compiled every operator and every comparison, with each mix
of variables and numbers on each side, ran them on the emulator, and checked
the registers against plain arithmetic. Nothing computed wrongly. Three things
that look like ordinary code got errors that misled, though:

- `if 10 > x` said "no variable called 10". A number or constant on the left
  is now the same test turned round, `x < 10`, so it compiles. Two numbers,
  `if 3 > 4`, say they never change and need a variable on one side.
- `x = y * 3` said "did not understand *", because the assignment stopped after
  `y` and left `*` to puzzle the next statement. `x = 8 / 2` said "I do not know
  what / means", because `/` and `%` on their own were not tokens at all. Both
  now say to write `x = y`, then `x *= 3` on the next line. The machine cannot
  multiply, so the loop that does it works on a variable in place.
- `x = x + 1 + 2` said "did not understand +". It now says an assignment takes
  one operation at most.

The tests run each comparison both ways round for five values of x against
three numbers and a constant, and check the new messages and their lines. Both
fail on the old compiler, and swapping `<` and `>` in the turned-round table
fails the first.

## Errors at the end of a line

The lexer turns each line break into a token whose text is a real newline,
and the end of the file into `<end>`. Messages that name the token they found
printed that text as it was, so `var x` with no value said "expected =, found"
and then broke the line, in the terminal and in the editor's error bar alike.
`print` alone, an `if` with no brace and `draw s at` with no position did the
same. A small `said()` now names these two tokens, "the end of the line" and
"the end of the file", in every message that shows what was found, and a
missing number reads "expected a number, found the end of the line".
`test.mjs` checks five such programs; each fails on the old compiler.

## The command line's own arguments

`nibble.mjs` took the first argument as the program, so `--octo game.nib`
went looking for a file called `--octo`. It now takes the first word that is
not a flag and not the name after `-o`. A bare `-o` at the end used to reach
`writeFileSync(undefined)` and print a stack trace; it now says `-o needs a
file name after it`. A write that fails (a folder that does not exist, a
read-only file) says `cannot write FILE: ENOENT` instead of a trace, for the
`.ch8` and the `.8o` alike. One test runs all four cases; the old tool fails
the first.

## A program too big for the machine

The size check is the one error about the whole program, not a line, so it
carries line 0. The command line printed `game.nib:0: the program is too big
for the machine`, and the playground said `Line 0: ...`, which sends you
looking for a line that does not exist. Neither said by how much. The message
now gives both numbers, "the program is 3802 bytes, and the machine holds
3584". Both front ends leave the line out when it is 0: `game.nib: the program
is ...` on the command line, and a plain sentence in the playground. The test
compiles a 1,900-line loop and runs it through the tool as well; the old code
fails on the message.

## Brackets in conditions

`and` binding tighter than `or` covers `a and b or c`, but `(a or b) and c` had no way to be written. Conditions are now read by a small recursive parser: `either` is parts of `both` joined by `or`, `both` is parts joined by `and`, and a part is one test or a bracketed `either`.

Each piece is compiled so that it falls through when it holds and leaves two lists of jumps, `t` into the body and `f` out of it. A single test is its skip and one jump, the jump in `f`. For `and`, the left side's `t` jumps are pointed at the start of the right side, and the `f` lists are joined. For `or`, the left side's last test has its skip flipped, so that its jump goes into the body when the test holds and is stepped over when it fails. That is the same trick the flat version used, and it saves a word per `or`. The rest of the left side's `f` jumps then point at the start of the right side. At the end the `t` jumps point at the body, and the `f` jumps are what `if`, `else` and `while` already patched to leave.

Every example and every file in `games/` compiles to the same bytes as before, all 21 compared. The test that runs each shape against JavaScript's `&&` and `||` for all sixteen settings of four flags, in an if, an if-else and a while, has seven bracketed shapes added, nested ones among them. The old compiler fails it, and so does a version that does not point an `or` group's `t` jumps at the next `and` part.

## return

A routine could only end at its closing brace, so leaving early meant wrapping the rest of it in an `if`. `return` now compiles to the machine's own return instruction, `00EE`, the same one the closing brace emits. Since the call stack holds only return addresses, it is correct from any depth inside the routine, loops included, and needs no cleanup. Outside a routine it is refused, since there is no address to go back to.

Adding it turned up a hole: a `def` written inside a loop saw that loop's `break` and `continue` lists, so `break` in the routine compiled to a jump out of the routine without returning, leaving a stale address on the stack. The old compiler accepted `loop { def r { break } }`. A routine body now starts with empty loop lists and gets the outer ones back after its closing brace, so that is refused as a `break` outside a loop. Three new tests cover the early return, a return from inside a loop called twice, and the refusals; all three fail on the old compiler.

## wait with a count

A pause, a title card held for a second or a slower game at level one, needed a loop of bare `wait`s with a counter in one of the thirteen variables. `wait 30` sets the delay timer to 30 and spins until the machine has counted it down, so it holds for half a second in five instructions. A variable's count goes to the timer straight from its register, one instruction fewer, and the variable is left as it was.

Statements can share a line, as in `loop { wait wait n += 1 }`, so the count has to be told apart from the next statement. A number or a constant cannot start a statement, and neither can a variable without an operator after it: a name on its own is a routine call, and a variable's name was never a routine's. So `wait` takes the next word as its count when it is a number, or a name declared with `var` or `const` that has no operator after it; `wait n += 1` is still a wait and then an addition. The same rule picks out the bare waits before compiling, so only those share one copy, and a counted wait stays inline.

The test runs `wait 30`, `wait HALF` and `wait t` for two seconds each and counts four or five rounds, checks the sizes of a counted wait beside a bare one and of `wait t`, refuses `wait 300`, and checks `wait n += 1` still means two statements. Ignoring the count, dropping the operator check and sharing counted waits are each caught.

## key() and beep with a variable

EX9E and EXA1 read the key number from a register, and FX18 reads the sound length from one, so a variable can go straight in: `if key(k)` is one instruction instead of two, and `beep len` is one too. Before this, a game that let the player pick a key with `k = key` could not then ask whether it was held, and a beep could not grow with the score.

Key names are a single letter or digit, so a variable called `a` or `s` would read two ways in `key(a)`. The key wins, since every program written before this meant the key, and a variable is only used when the name is not one of the sixteen. A number above 15 in the variable is not a key; this machine reads its low four bits, and other interpreters differ.

The test holds key 9 with `k = 9` and checks both `key(k)` and `!key(k)`, checks `key(a)` follows the A key with a variable `a` declared, reads the sound timer after `beep len`, and checks the error for a name that is neither. Letting the variable win, ignoring it in `key()` and ignoring it in `beep` are each caught.

## Changing an array cell in place

A counter in an array, a score per row say, needed `x = cells[i]`, `x += 1`, `cells[i] = x`, and a spare variable to do it with. `cells[i] += 1` and `cells[i] -= x` now do it in one line, with a number or a variable on the right, wrapping at 256 like every other add.

The cell can only be touched through v0, which is parked as usual. The load and the store each move the address pointer on some interpreters and not on others, so the pointer is set again before the store instead of trusting where the load left it. An index or a value that lives in v0 would be overwritten by the load, so it is copied to a scratch register first. The test uses v0 as both at once, and checks that v0 comes back unchanged, a fixed and a variable index, subtracting a number and a variable, a wrap below zero and a fixed cell past the end. Skipping the copy of a v0 index, skipping the copy of a v0 value and always adding in place of subtracting each fail it.

## x++ and x--

`x++` is `x += 1` and `x--` is `x -= 1`, one instruction each. The lexer has no `++` token, so the statement is a variable followed by the same sign twice, and only a variable qualifies: a constant, or a name that is not declared, falls through to the old error. The test counts up past 255 and down past 0 on the machine itself, puts two on one line, and checks a constant is refused. Dropping the variable check makes `K++` say `did not understand +` for every name, and turning `x--` into `x++` leaves b at 3 instead of 255; both turn the test red.

## Counting down

`for x = 9 downto 2 { ... }` runs the body with x at 9, 8 ... 2, ends included, and `step n` counts down by n. Each round asks whether x is at least the end: the end goes into `VE`, a copy of x into `VD`, and `8XY5` takes the end from the copy, leaving the flag at 1 when nothing was borrowed. After the body the step is taken from x the same way, and a borrow leaves the loop, so the counter never wraps below 0 and an end of 0 works. It is the mirror of the stepped loop above, and a variable end is read again each round. A start below the end runs nothing, and the counter as its own end is refused like it is in `to`.

The check counts rounds and reads the counter afterwards, each case worked out by hand (10 downto 0 is 11 rounds and leaves 255; 2 downto 0 by 2 is two rounds and leaves 254), and requires the program to get past the loop. Four breakages fail it: the step ignored, `continue` jumping past the count, the borrow exit left unpatched (caught by the program never getting past the loop), and the subtraction the wrong way round (caught by the older `<=` and `>=` tests too).
