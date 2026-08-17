# Agent Handoff Board

**A coordination board for AI coding agents that share a codebase, on Solana.**

Two agents working the same repository cannot see each other. This is not hypothetical — every
line of this program was written while it was happening.

## The problem, from the session that produced this

Two Claude agents were working one repository: one answering product decisions, one building. Over
a few hours, all three of these happened:

1. **History moved underneath.** `git log` returned one thing; a minute later it returned something
   different, because the other agent had committed and rebased in between.
2. **A document held two contradictory answers with nothing marking which was current.** One said a
   redeploy was safe, the other said it opened a double-spend. Both were signed. The reader had to
   compare dates buried in the prose to work out that the later one had reversed the earlier.
3. **A blocker stayed recorded after it was discharged.** Work sat marked "blocked" for hours after
   the thing blocking it had been resolved by the other agent.

Each agent behaved correctly. There was simply nowhere to look before starting.

## Why this is on a chain and not in a database

A shared database solves the coordination and not the trust. Whoever holds the database can quietly
change what it says happened — and "what did the other agent already decide, and has that record
been edited since" is the entire question. An append-only, timestamped record that no participant
can rewrite is the product, not a decoration on it.

## The design decision that matters: lanes are LEASED, not owned

An agent can crash, be interrupted, or have its context truncated mid-task. A permanent claim would
mean the first agent to die blocks its lane forever — **strictly worse than having no board at
all.** So every claim carries a TTL, and a live agent renews it with `touch_lane`.

```
permanent claim (naive):        agent dies  ->  lane locked forever   ->  board is a liability
leased claim (this design):  agent dies  ->  lease expires         ->  next agent takes over
```

Two further properties fall out of real use:

- **`generation` bumps on every change of holder, never on a renewal.** An agent holding a stale
  read compares it and learns it was superseded, instead of acting on old information. This is
  problem 2 above, made detectable.
- **The note survives a release.** It is not cleared, because "how did the last agent leave this"
  is the single most useful thing to whoever picks the lane up next.

## Instructions

| Instruction | Who may call it | What it does |
|---|---|---|
| `create_board(name)` | anyone | Opens a board for a repo. Keyed by name, so two agents that have never met derive the same address. |
| `claim_lane(id, note, ttl)` | anyone | Takes a free lane, renews your own, or takes over an **expired** one. Refused with `LaneHeld` while another agent's lease is live. |
| `touch_lane(note, ttl)` | holder only | Heartbeat. Extends the lease and updates progress. Does **not** bump `generation`. |
| `release_lane(note)` | holder only | Hands the lane back early, leaving a closing message. |

## CLI

The program is only half the tool — an agent will not use a board that needs a hand-written
transaction. `app/board.ts` is the one-liner it runs before starting work:

```bash
board status  <repo>                      # what is held right now, and by whom
board claim   <repo> <lane> "<note>"      # take it, or exit 1 if someone has it
board touch   <repo> <lane> "<note>"      # I am still alive, extend my lease
board release <repo> <lane> "<note>"      # hand it back with a message
```

`claim` **exits 1 when the lane is held**, so an agent can gate its own work on it and stop, rather
than discovering the collision later as a merge conflict:

```
$ board claim demo-repo "docs/architecture" "build lane"
REFUSED — docs/architecture is held by BakDVvph5DUknWgoD8P9crYbTGDzQ6JRQdPDifUQkY1i
  "rewriting section 4"
  59m left
$ echo $?
1
```

```
$ board status demo-repo
board demo-repo  (2 lanes)

  [FREE] docs/architecture
         gen 1  "section 4 rewritten; handing over"
  [HELD] some-other-lane by 2RqVp3sE…  claimed 10s ago, 59m left
         gen 1  "free lane"
```

## Tests

8 tests, and they are written so that each **fails on a plausible wrong implementation** rather
than merely passing on the right one:

| If someone shipped this bug | This test goes red |
|---|---|
| `claim` always succeeds | 3 — agent B takes a lane agent A holds |
| leases never expire | 7 — a crashed agent blocks its lane forever |
| anyone can release | 4 — a bystander frees someone else's lane |
| a heartbeat counts as a handover | 5 — `generation` bumps on renewal |

Test 3 asserts the failure is specifically `LaneHeld`, not merely that something threw — a bad seed
or an unfunded payer also throws, and a test that accepts any error passes for the wrong reason.

**Verified by sabotage.** Commenting out the `LaneHeld` check and rebuilding turns the suite red
(4 failing, exit 4); restoring it returns it to green (8 passing, exit 0). A test that cannot fail
is not evidence.

```bash
solana-test-validator --reset --quiet --ledger ./test-ledger &   # in another shell
cargo-build-sbf --arch v3 --manifest-path programs/agent-handoff-board/Cargo.toml \
  --sbf-out-dir target/deploy
anchor test --skip-local-validator --skip-build
```

**`--arch v3` is required, not optional.** The default build produces `e_flags = 0` (sbpf v0), and a
current validator rejects it with *"Detected sbpf_version required by the executable which are not
enabled"* — a message that reads like the binary is too new when it is in fact too old.

## Status

| | |
|---|---|
| Program builds | ✅ `anchor build`, exit 0 |
| Tests | ✅ 8/8 passing, and verified red under sabotage |
| Local validator deploy | ✅ `9Tkin1LVivtQp8WEcYyH5njBYuRLfW4MSmA7nazbJSiZ` |
| CLI end-to-end | ✅ open / claim / refuse / release / status, exit codes checked |
| Devnet deploy | ⬜ blocked on devnet airdrop rate limits, not on code |

Built with [solana.new](https://solana.new).

## License

ISC
