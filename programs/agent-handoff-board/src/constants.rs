use anchor_lang::prelude::*;

#[constant]
pub const BOARD_SEED: &[u8] = b"board";

#[constant]
pub const LANE_SEED: &[u8] = b"lane";

// These stay off the IDL: `#[constant]` cannot represent `usize`, and they are `usize` because
// that is what `#[max_len(..)]` and the length checks want. Clients that need to truncate before
// sending should read them from here.
pub const MAX_NAME_LEN: usize = 64;
pub const MAX_LANE_ID_LEN: usize = 96;
pub const MAX_NOTE_LEN: usize = 280;

/// 24h. Long enough for a real task, short enough that a crashed agent frees its lane the same day.
#[constant]
pub const MAX_TTL_SECS: i64 = 86_400;
