use anchor_lang::prelude::*;

use crate::constants::*;

/// One board per codebase. Keyed by name so two agents that have never met derive the same address.
#[account]
#[derive(InitSpace)]
pub struct Board {
    pub authority: Pubkey,
    #[max_len(MAX_NAME_LEN)]
    pub name: String,
    /// How many lanes have ever been opened on this board.
    pub lanes: u32,
    pub bump: u8,
}

/// A unit of work exactly one agent may hold at a time.
#[account]
#[derive(InitSpace)]
pub struct Lane {
    pub board: Pubkey,
    #[max_len(MAX_LANE_ID_LEN)]
    pub id: String,
    /// `Pubkey::default()` means free. Deliberately not an `Option`, so the account size is fixed
    /// and a released lane costs the same as a held one.
    pub holder: Pubkey,
    /// What the holder is doing — or, after a release, how it ended. Kept on release rather than
    /// cleared: "how did the last agent leave this" is the most useful thing to the next one.
    #[max_len(MAX_NOTE_LEN)]
    pub note: String,
    pub claimed_at: i64,
    /// The lease. Past this, anyone may take the lane.
    pub expires_at: i64,
    /// Bumped on every change of HOLDER, never on a renewal. An agent holding a stale read
    /// compares this to find out it was superseded instead of acting on old information.
    pub generation: u64,
    pub bump: u8,
}

impl Lane {
    pub fn is_free(&self) -> bool {
        self.holder == Pubkey::default()
    }

    /// Held by someone else whose lease is still alive. The only state that refuses a claim.
    pub fn is_held_by_other(&self, caller: &Pubkey, now: i64) -> bool {
        !self.is_free() && self.holder != *caller && now < self.expires_at
    }
}
