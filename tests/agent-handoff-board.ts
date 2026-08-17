/**
 * Tests for agent-handoff-board.
 *
 * Written so each one FAILS on a plausible wrong implementation, rather than merely passing on the
 * right one. The three ways this program could be wrong and still look fine:
 *
 *   1. claim always succeeds     -> test 3 goes green when it must be red
 *   2. leases never expire       -> test 7 hangs the lane forever
 *   3. anyone can release        -> test 4 lets a bystander free someone else's lane
 *
 * Each is a bug someone would plausibly ship. Each turns exactly one test red.
 */
import * as anchor from "@anchor-lang/core";
import { Program } from "@anchor-lang/core";
import { AgentHandoffBoard } from "../target/types/agent_handoff_board";
import { assert } from "chai";

describe("agent-handoff-board", () => {
  anchor.setProvider(anchor.AnchorProvider.env());
  const program = anchor.workspace.agentHandoffBoard as Program<AgentHandoffBoard>;
  const provider = anchor.getProvider() as anchor.AnchorProvider;

  // Two agents that do not share a key. The whole premise is that they cannot see each other.
  const agentA = anchor.web3.Keypair.generate();
  const agentB = anchor.web3.Keypair.generate();

  // A unique board per run, so a re-run does not collide with the previous run's PDAs.
  const BOARD_NAME = `demo-repo-${Date.now()}`;
  const LANE = "docs/architecture";

  let boardPda: anchor.web3.PublicKey;
  let lanePda: anchor.web3.PublicKey;

  const enc = (s: string) => Buffer.from(s);
  const lanePdaFor = (id: string) =>
    anchor.web3.PublicKey.findProgramAddressSync(
      [enc("lane"), boardPda.toBuffer(), enc(id)],
      program.programId
    )[0];

  before(async () => {
    for (const kp of [agentA, agentB]) {
      const sig = await provider.connection.requestAirdrop(
        kp.publicKey,
        5 * anchor.web3.LAMPORTS_PER_SOL
      );
      const bh = await provider.connection.getLatestBlockhash();
      await provider.connection.confirmTransaction({ signature: sig, ...bh });
    }
    [boardPda] = anchor.web3.PublicKey.findProgramAddressSync(
      [enc("board"), enc(BOARD_NAME)],
      program.programId
    );
    lanePda = lanePdaFor(LANE);
  });

  it("1. creates a board that both agents derive identically", async () => {
    await program.methods
      .createBoard(BOARD_NAME)
      .accountsPartial({ board: boardPda, payer: provider.wallet.publicKey })
      .rpc();

    const board = await program.account.board.fetch(boardPda);
    assert.equal(board.name, BOARD_NAME);
    assert.equal(board.lanes, 0);
  });

  it("2. agent A claims a lane", async () => {
    await program.methods
      .claimLane(LANE, "rewriting section 4", new anchor.BN(3600))
      .accountsPartial({ board: boardPda, lane: lanePda, agent: agentA.publicKey })
      .signers([agentA])
      .rpc();

    const lane = await program.account.lane.fetch(lanePda);
    assert.equal(lane.holder.toBase58(), agentA.publicKey.toBase58());
    assert.equal(lane.generation.toNumber(), 1);
  });

  it("3. agent B is REFUSED while A's lease is live - the whole point", async () => {
    let failed = false;
    try {
      await program.methods
        .claimLane(LANE, "build lane", new anchor.BN(3600))
        .accountsPartial({ board: boardPda, lane: lanePda, agent: agentB.publicKey })
        .signers([agentB])
        .rpc();
    } catch (e: any) {
      failed = true;
      // Not just "it threw": a bad seed or an unfunded payer also throws. It has to be refused
      // for THE stated reason, or this test would pass for the wrong cause.
      assert.include(e.toString(), "LaneHeld");
    }
    assert.isTrue(failed, "B must not be able to take a lane A holds");

    const lane = await program.account.lane.fetch(lanePda);
    assert.equal(lane.holder.toBase58(), agentA.publicKey.toBase58());
    assert.equal(lane.generation.toNumber(), 1, "a refused claim must not bump generation");
  });

  it("4. a bystander cannot release someone else's lane", async () => {
    let failed = false;
    try {
      await program.methods
        .releaseLane("done")
        .accountsPartial({ lane: lanePda, agent: agentB.publicKey })
        .signers([agentB])
        .rpc();
    } catch (e: any) {
      failed = true;
      assert.include(e.toString(), "NotHolder");
    }
    assert.isTrue(failed, "only the holder may release");
  });

  it("5. the holder renews its lease, and a renewal does NOT bump generation", async () => {
    const before = await program.account.lane.fetch(lanePda);
    await program.methods
      .touchLane("still working", new anchor.BN(7200))
      .accountsPartial({ lane: lanePda, agent: agentA.publicKey })
      .signers([agentA])
      .rpc();

    const after = await program.account.lane.fetch(lanePda);
    assert.isAbove(after.expiresAt.toNumber(), before.expiresAt.toNumber());
    assert.equal(
      after.generation.toNumber(),
      before.generation.toNumber(),
      "a heartbeat is not a handover"
    );
  });

  it("6. after release, B takes it and generation increments", async () => {
    await program.methods
      .releaseLane("section 4 rewritten, handing over")
      .accountsPartial({ lane: lanePda, agent: agentA.publicKey })
      .signers([agentA])
      .rpc();

    const freed = await program.account.lane.fetch(lanePda);
    assert.equal(freed.holder.toBase58(), anchor.web3.PublicKey.default.toBase58());
    // The closing note survives release. Whoever picks this up next needs it.
    assert.include(freed.note, "handing over");

    await program.methods
      .claimLane(LANE, "build lane", new anchor.BN(3600))
      .accountsPartial({ board: boardPda, lane: lanePda, agent: agentB.publicKey })
      .signers([agentB])
      .rpc();

    const taken = await program.account.lane.fetch(lanePda);
    assert.equal(taken.holder.toBase58(), agentB.publicKey.toBase58());
    assert.equal(taken.generation.toNumber(), 2, "a real handover must bump generation");
  });

  it("7. an expired lease is takeable - a crashed agent cannot block a lane forever", async () => {
    const SHORT = "short-lease-lane";
    const shortPda = lanePdaFor(SHORT);

    await program.methods
      .claimLane(SHORT, "about to die", new anchor.BN(1))
      .accountsPartial({ board: boardPda, lane: shortPda, agent: agentA.publicKey })
      .signers([agentA])
      .rpc();

    // The one property that cannot be checked without real time passing.
    await new Promise((r) => setTimeout(r, 3000));

    await program.methods
      .claimLane(SHORT, "taking over from a dead agent", new anchor.BN(3600))
      .accountsPartial({ board: boardPda, lane: shortPda, agent: agentB.publicKey })
      .signers([agentB])
      .rpc();

    const lane = await program.account.lane.fetch(shortPda);
    assert.equal(lane.holder.toBase58(), agentB.publicKey.toBase58());
    assert.include(lane.note, "dead agent");
  });

  it("8. rejects an oversized note and a bad ttl rather than truncating", async () => {
    const cases: [string, string, number, string][] = [
      ["note-too-long", "x".repeat(281), 3600, "NoteTooLong"],
      ["ttl-zero", "ok", 0, "InvalidTtl"],
      ["ttl-over-24h", "ok", 86_401, "InvalidTtl"],
    ];

    for (const [laneId, note, ttl, expected] of cases) {
      const pda = lanePdaFor(laneId);
      let failed = false;
      try {
        await program.methods
          .claimLane(laneId, note, new anchor.BN(ttl))
          .accountsPartial({ board: boardPda, lane: pda, agent: agentA.publicKey })
          .signers([agentA])
          .rpc();
      } catch (e: any) {
        failed = true;
        assert.include(e.toString(), expected, `${laneId} should fail with ${expected}`);
      }
      assert.isTrue(failed, `expected ${expected} for ${laneId}`);
    }
  });
});
