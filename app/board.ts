#!/usr/bin/env -S npx tsx
/**
 * board — the CLI an agent actually runs.
 *
 * The program is only half the tool. An agent will not use a coordination board that needs a
 * hand-written transaction, so the interface has to be one line it can run before it starts work:
 *
 *   board status  <repo>                      what is held right now, and by whom
 *   board claim   <repo> <lane> "<note>"      take it, or fail loudly if someone has it
 *   board touch   <repo> <lane> "<note>"      heartbeat: I am still alive, extend my lease
 *   board release <repo> <lane> "<note>"      hand it back, leaving a message for the next agent
 *
 * `claim` exits non-zero when the lane is held. That is the point: an agent can put it in front of
 * its own work and stop, rather than discovering the collision afterwards in a git conflict.
 */
import * as anchor from "@anchor-lang/core";
import { Program } from "@anchor-lang/core";
import { AgentHandoffBoard } from "../target/types/agent_handoff_board";
import fs from "fs";
import os from "os";

const DEFAULT_TTL = 3600; // 1h — a task longer than this should be heartbeating anyway

function loadProgram() {
  const url = process.env.ANCHOR_PROVIDER_URL ?? "https://api.devnet.solana.com";
  const walletPath =
    process.env.ANCHOR_WALLET ?? `${os.homedir()}/.config/solana/id.json`;

  const kp = anchor.web3.Keypair.fromSecretKey(
    Buffer.from(JSON.parse(fs.readFileSync(walletPath, "utf8")))
  );
  const provider = new anchor.AnchorProvider(
    new anchor.web3.Connection(url, "confirmed"),
    new anchor.Wallet(kp),
    { commitment: "confirmed" }
  );
  anchor.setProvider(provider);

  const idl = JSON.parse(
    fs.readFileSync(`${__dirname}/../target/idl/agent_handoff_board.json`, "utf8")
  );
  return {
    program: new Program(idl, provider) as Program<AgentHandoffBoard>,
    me: kp.publicKey,
  };
}

const enc = (s: string) => Buffer.from(s);

function pdas(programId: anchor.web3.PublicKey, repo: string, lane?: string) {
  const [board] = anchor.web3.PublicKey.findProgramAddressSync(
    [enc("board"), enc(repo)],
    programId
  );
  const lanePda = lane
    ? anchor.web3.PublicKey.findProgramAddressSync(
        [enc("lane"), board.toBuffer(), enc(lane)],
        programId
      )[0]
    : undefined;
  return { board, lane: lanePda };
}

const ago = (ts: number) => {
  const s = Math.floor(Date.now() / 1000) - ts;
  if (s < 60) return `${s}s ago`;
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  return `${Math.floor(s / 3600)}h ago`;
};

const left = (ts: number) => {
  const s = ts - Math.floor(Date.now() / 1000);
  return s <= 0 ? "EXPIRED" : s < 3600 ? `${Math.floor(s / 60)}m left` : `${Math.floor(s / 3600)}h left`;
};

async function main() {
  const [cmd, repo, lane, ...rest] = process.argv.slice(2);
  const note = rest.join(" ");

  if (!cmd || !repo) {
    console.error(
      "usage:\n" +
        "  board status  <repo>\n" +
        "  board open    <repo>                     (one-time, creates the board)\n" +
        "  board claim   <repo> <lane> <note>\n" +
        "  board touch   <repo> <lane> <note>\n" +
        "  board release <repo> <lane> <note>"
    );
    process.exit(2);
  }

  const { program, me } = loadProgram();
  const { board, lane: lanePda } = pdas(program.programId, repo, lane);

  switch (cmd) {
    case "open": {
      const sig = await program.methods
        .createBoard(repo)
        .accountsPartial({ board, payer: me })
        .rpc();
      console.log(`board opened for ${repo}\n  ${board.toBase58()}\n  tx ${sig}`);
      break;
    }

    case "status": {
      // Every lane is a PDA of this board, so one filtered scan gives the whole picture without
      // needing an index or a server.
      const lanes = await program.account.lane.all([
        { memcmp: { offset: 8, bytes: board.toBase58() } },
      ]);
      if (lanes.length === 0) {
        console.log(`no lanes open on ${repo}`);
        break;
      }
      console.log(`board ${repo}  (${lanes.length} lane${lanes.length > 1 ? "s" : ""})\n`);
      for (const { account: l } of lanes) {
        const free = l.holder.equals(anchor.web3.PublicKey.default);
        const expired = !free && l.expiresAt.toNumber() <= Math.floor(Date.now() / 1000);
        const state = free ? "FREE" : expired ? "STALE" : "HELD";
        const who = free ? "" : ` by ${l.holder.toBase58().slice(0, 8)}…`;
        const when = free
          ? ""
          : `  claimed ${ago(l.claimedAt.toNumber())}, ${left(l.expiresAt.toNumber())}`;
        console.log(`  [${state}] ${l.id}${who}${when}`);
        console.log(`         gen ${l.generation}  "${l.note}"`);
      }
      break;
    }

    case "claim": {
      try {
        const sig = await program.methods
          .claimLane(lane, note || "(no note)", new anchor.BN(DEFAULT_TTL))
          .accountsPartial({ board, lane: lanePda, agent: me })
          .rpc();
        console.log(`claimed ${lane}\n  tx ${sig}`);
      } catch (e: any) {
        if (String(e).includes("LaneHeld")) {
          // Exit 1 on purpose: an agent can gate its own work on this and stop before it collides.
          const l = await program.account.lane.fetch(lanePda!);
          console.error(
            `REFUSED — ${lane} is held by ${l.holder.toBase58()}\n` +
              `  "${l.note}"\n  ${left(l.expiresAt.toNumber())}`
          );
          process.exit(1);
        }
        throw e;
      }
      break;
    }

    case "touch": {
      const sig = await program.methods
        .touchLane(note || "(working)", new anchor.BN(DEFAULT_TTL))
        .accountsPartial({ lane: lanePda, agent: me })
        .rpc();
      console.log(`renewed ${lane}\n  tx ${sig}`);
      break;
    }

    case "release": {
      const sig = await program.methods
        .releaseLane(note || "(done)")
        .accountsPartial({ lane: lanePda, agent: me })
        .rpc();
      console.log(`released ${lane}\n  tx ${sig}`);
      break;
    }

    default:
      console.error(`unknown command: ${cmd}`);
      process.exit(2);
  }
}

main().catch((e) => {
  console.error(e.message ?? e);
  process.exit(1);
});
