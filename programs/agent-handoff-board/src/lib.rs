pub mod constants;
pub mod error;
pub mod instructions;
pub mod state;

use anchor_lang::prelude::*;

pub use constants::*;
pub use instructions::*;
pub use state::*;

declare_id!("9Tkin1LVivtQp8WEcYyH5njBYuRLfW4MSmA7nazbJSiZ");

/// # Agent Handoff Board
///
/// A coordination board for AI coding agents that share a codebase.
///
/// The problem is specific and was hit in practice while building this: two agents working the
/// same repository cannot see one another. One rewrites history under the other, a document ends
/// up holding two contradictory answers with nothing marking which is current, and a blocker stays
/// recorded long after it was discharged. Each agent behaves correctly on its own. There is simply
/// nowhere to look before starting.
///
/// A shared database solves the coordination and not the trust: whoever holds the database can
/// quietly change what it says happened. The value of this record is that it cannot be edited
/// after the fact, which is why it belongs on a chain rather than in a table.
///
/// ## The design decision that matters: LANES ARE LEASED, NOT OWNED
///
/// An agent can crash, be interrupted, or have its context truncated mid-task. A permanent claim
/// would mean the first agent to die blocks its lane forever — strictly worse than no board at
/// all. So every claim carries a TTL, and a live agent renews it with `touch_lane`.
///
/// This is the same conclusion distributed job queues reach for worker assignment, for the same
/// reason: work handed to a worker that may die has to be able to expire on its own.
#[program]
pub mod agent_handoff_board {
    use super::*;

    /// Open a board for a codebase. One per repo, keyed by name.
    pub fn create_board(ctx: Context<CreateBoard>, name: String) -> Result<()> {
        crate::instructions::create_board::handle_create_board(ctx, name)
    }

    /// Take a lane, or take over one whose lease has expired.
    pub fn claim_lane(
        ctx: Context<ClaimLane>,
        lane_id: String,
        note: String,
        ttl_secs: i64,
    ) -> Result<()> {
        crate::instructions::claim_lane::handle_claim_lane(ctx, lane_id, note, ttl_secs)
    }

    /// Heartbeat: renew the lease and report progress. Holder only.
    pub fn touch_lane(ctx: Context<TouchLane>, note: String, extend_secs: i64) -> Result<()> {
        crate::instructions::touch_lane::handle_touch_lane(ctx, note, extend_secs)
    }

    /// Hand the lane back early, leaving a closing note for whoever picks it up.
    pub fn release_lane(ctx: Context<ReleaseLane>, note: String) -> Result<()> {
        crate::instructions::release_lane::handle_release_lane(ctx, note)
    }
}
