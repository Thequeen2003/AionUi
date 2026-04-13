# Mock UI States

## State 1: Weak Seller Watch

- Market: `Bitcoin Up or Down - Mock 4:00PM-4:05PM ET`
- UP falls from `52¢` to `47¢`
- Best bid remains firm near `51¢`
- Bid ladder stays thicker than ask ladder
- Signal:
  - `WATCH FOR PANIC SELLER`
  - Reason:
    - `Visible asks dropped quickly while buyers remain above. Weak sellers may be present.`

## State 2: FOMO Buyer Watch

- UP jumps from `52¢` to `57¢`
- Best bid lifts to `55¢`
- Recent fills print as buys
- Signal:
  - `WATCH FOR FOMO BUYER`
  - Reason:
    - `Fast upward movement suggests aggressive buyers. Good area to look for exits, not new entries.`

## State 3: Chop / Stay Out

- Spread stays at `1¢`
- Visible prices barely move
- UP and DOWN stay near balance
- Signal:
  - `HIGH CHOP STAY OUT`
  - Reason:
    - `Spread is narrow and movement is flat. No clear edge.`

## State 4: Exit Window Present

- Position text is visible
- Current best bid improves above the position average
- Signal:
  - `EXIT WINDOW PRESENT`
  - Reason:
    - `Current position may be recoverable because visible bids improved above earlier levels.`
