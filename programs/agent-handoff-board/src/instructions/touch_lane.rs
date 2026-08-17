use anchor_lang::prelude::*;

use crate::{constants::*, error::ErrorCode, state::Lane};

#[derive(Accounts)]
pub struct TouchLane<'info> {
    pub agent: Signer<'info>,
    #[account(mut, seeds = [LANE_SEED, lane.board.as_ref(), lane.id.as_bytes()], bump = lane.bump)]
    pub lane: Account<'info, Lane>,
}

/// Renew the lease and report progress — the heartbeat that says this agent is still alive.
///
/// Holder-only. Letting anyone else extend a lease would defeat expiry, which is the single
/// property protecting the board from a dead agent.
pub fn handle_touch_lane(ctx: Context<TouchLane>, note: String, extend_secs: i64) -> Result<()> {
    require!(note.len() <= MAX_NOTE_LEN, ErrorCode::NoteTooLong);
    require!(
        extend_secs > 0 && extend_secs <= MAX_TTL_SECS,
        ErrorCode::InvalidTtl
    );

    let now = Clock::get()?.unix_timestamp;
    let lane = &mut ctx.accounts.lane;

    require!(lane.holder == ctx.accounts.agent.key(), ErrorCode::NotHolder);

    lane.note = note;
    lane.expires_at = now.saturating_add(extend_secs);
    // generation is deliberately NOT bumped: a heartbeat is not a handover.

    emit!(LaneTouched {
        lane: lane.key(),
        holder: lane.holder,
        expires_at: lane.expires_at,
    });
    Ok(())
}

#[event]
pub struct LaneTouched {
    pub lane: Pubkey,
    pub holder: Pubkey,
    pub expires_at: i64,
}
