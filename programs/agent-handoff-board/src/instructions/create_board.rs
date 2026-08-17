use anchor_lang::prelude::*;

use crate::{constants::*, error::ErrorCode, state::Board};

#[derive(Accounts)]
#[instruction(name: String)]
pub struct CreateBoard<'info> {
    #[account(mut)]
    pub payer: Signer<'info>,
    #[account(
        init,
        payer = payer,
        space = 8 + Board::INIT_SPACE,
        seeds = [BOARD_SEED, name.as_bytes()],
        bump
    )]
    pub board: Account<'info, Board>,
    pub system_program: Program<'info, System>,
}

pub fn handle_create_board(ctx: Context<CreateBoard>, name: String) -> Result<()> {
    require!(!name.is_empty(), ErrorCode::EmptyName);
    require!(name.len() <= MAX_NAME_LEN, ErrorCode::NameTooLong);

    let board = &mut ctx.accounts.board;
    board.authority = ctx.accounts.payer.key();
    board.name = name;
    board.lanes = 0;
    board.bump = ctx.bumps.board;

    msg!("board created: {}", board.name);
    Ok(())
}
