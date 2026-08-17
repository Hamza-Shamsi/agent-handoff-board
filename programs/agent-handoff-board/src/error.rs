use anchor_lang::prelude::*;

#[error_code]
pub enum ErrorCode {
    #[msg("another agent holds this lane and its lease has not expired")]
    LaneHeld,
    #[msg("only the current holder may touch or release this lane")]
    NotHolder,
    #[msg("board name cannot be empty")]
    EmptyName,
    #[msg("board name too long")]
    NameTooLong,
    #[msg("lane id cannot be empty")]
    EmptyLaneId,
    #[msg("lane id too long")]
    LaneIdTooLong,
    #[msg("note too long")]
    NoteTooLong,
    #[msg("ttl must be positive and at most 24h")]
    InvalidTtl,
}
