use anchor_lang::prelude::*;

use crate::{constants::*, error::ErrorCode, state::Lane};

#[derive(Accounts)]
pub struct ReleaseLane<'info> {
    pub agent: Signer<'info>,
    #[account(mut, seeds = [LANE_SEED, lane.board.as_ref(), lane.id.as_bytes()], bump = lane.bump)]
    pub lane: Account<'info, Lane>,
}

/// Hand a lane back early, with a closing note.
///
/// The account is zeroed rather than closed, so `generation` survives. A lane's history is the
/// point: an agent that reads it later needs to know how many times it has changed hands.
pub fn handle_release_lane(ctx: Context<ReleaseLane>, note: String) -> Result<()> {
    require!(note.len() <= MAX_NOTE_LEN, ErrorCode::NoteTooLong);

    let lane = &mut ctx.accounts.lane;
    require!(lane.holder == ctx.accounts.agent.key(), ErrorCode::NotHolder);

    let previous = lane.holder;
    lane.holder = Pubkey::default();
    lane.note = note; // kept, not cleared — this is the handover message
    lane.expires_at = 0;

    emit!(LaneReleased {
        lane: lane.key(),
        previous_holder: previous,
        generation: lane.generation,
    });

    msg!("lane {} released by {}", lane.id, previous);
    Ok(())
}

#[event]
pub struct LaneReleased {
    pub lane: Pubkey,
    pub previous_holder: Pubkey,
    pub generation: u64,
}
