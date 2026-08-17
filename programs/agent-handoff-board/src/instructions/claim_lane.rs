use anchor_lang::prelude::*;

use crate::{constants::*, error::ErrorCode, state::*};

#[derive(Accounts)]
#[instruction(lane_id: String)]
pub struct ClaimLane<'info> {
    #[account(mut)]
    pub agent: Signer<'info>,
    #[account(mut, seeds = [BOARD_SEED, board.name.as_bytes()], bump = board.bump)]
    pub board: Account<'info, Board>,
    #[account(
        init_if_needed,
        payer = agent,
        space = 8 + Lane::INIT_SPACE,
        seeds = [LANE_SEED, board.key().as_ref(), lane_id.as_bytes()],
        bump
    )]
    pub lane: Account<'info, Lane>,
    pub system_program: Program<'info, System>,
}

/// Claim a lane, or take over one whose lease has expired.
///
/// Succeeds when the lane is free, when the caller already holds it (renewal is idempotent), or
/// when the previous holder's lease has run out. Refuses only while another agent's lease is live.
pub fn handle_claim_lane(
    ctx: Context<ClaimLane>,
    lane_id: String,
    note: String,
    ttl_secs: i64,
) -> Result<()> {
    require!(!lane_id.is_empty(), ErrorCode::EmptyLaneId);
    require!(lane_id.len() <= MAX_LANE_ID_LEN, ErrorCode::LaneIdTooLong);
    require!(note.len() <= MAX_NOTE_LEN, ErrorCode::NoteTooLong);
    require!(
        ttl_secs > 0 && ttl_secs <= MAX_TTL_SECS,
        ErrorCode::InvalidTtl
    );

    let now = Clock::get()?.unix_timestamp;
    let caller = ctx.accounts.agent.key();

    // The one check the whole program exists for. Without the expiry half of it, the first agent
    // to crash would block this lane permanently and the board would be worse than no board.
    require!(
        !ctx.accounts.lane.is_held_by_other(&caller, now),
        ErrorCode::LaneHeld
    );

    let is_handover = ctx.accounts.lane.holder != caller;
    if is_handover {
        ctx.accounts.board.lanes = ctx.accounts.board.lanes.saturating_add(1);
    }

    let lane = &mut ctx.accounts.lane;
    if is_handover {
        lane.generation = lane.generation.saturating_add(1);
    }

    lane.board = ctx.accounts.board.key();
    lane.id = lane_id;
    lane.holder = caller;
    lane.note = note;
    lane.claimed_at = now;
    lane.expires_at = now.saturating_add(ttl_secs);
    lane.bump = ctx.bumps.lane;

    emit!(LaneClaimed {
        board: lane.board,
        lane: lane.key(),
        holder: caller,
        generation: lane.generation,
        expires_at: lane.expires_at,
    });

    msg!("lane {} claimed by {} until {}", lane.id, caller, lane.expires_at);
    Ok(())
}

#[event]
pub struct LaneClaimed {
    pub board: Pubkey,
    pub lane: Pubkey,
    pub holder: Pubkey,
    pub generation: u64,
    pub expires_at: i64,
}
