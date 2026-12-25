# The front page in three modes, and swapping inside the ATM

## Front page: 2D, 3D OG and Simp

The page opens exactly as before. The switch beside the buttons picks how the picture behind them is drawn.

| Mode | What it is |
| --- | --- |
| 2D | the flat picture |
| 3D OG | Keone at his slot machine: the scene the page has always opened with |
| Simp | the casino of the 3D tour around him: mon animals playing on the floor, the team walking about in their own masks, the ATM, the projector and the Monad office outside the window |

- **Dragging the picture sideways** also brings the room in, with a mouse or a finger. The drag goes round the room in 13 stops and settles on one. Back at the first stop, or with "Back", the old scene is on again. An upward swipe on a phone still scrolls the page.
- **Nothing extra loads until someone drags or presses Simp.** Adverts, the prize board and the projector are read then too.
- **Weak phones and data saver** get 2D and 3D OG only. Without WebGL there is just the picture and no switch. If the room fails to load or the graphics chip gives up, the old scene comes back.
- **Remembered:** 2D is, on that device. Simp never is, so every visit opens with the page people know.
- **Reduced motion:** the camera steps from stop to stop, and the animals and the team stand still.
- **Code:** `src/components/home/` (`HeroStage`, `HeroModes`, `HeroRoom`, `visit.ts`), the room itself in `src/tour/world/`, the stops in `src/tour/glide.ts`.
- **With every release:** add the build to `src/tour/builds.ts`. The projector shows its newest entry and what is being built next.

## The ATM: USDC or AUSD to MON without leaving the site

- The server asks Dirol for the swap, reads every word of what comes back, and turns it away if it isn't the coin, amount and wallet asked for. It then rehearses the whole swap on Monad's present state. The page shows what will arrive and the least the swap may pay before the wallet opens.
- **Two signatures at most:** a permission for exactly the amount typed, then the swap. A permission that is left over can be taken back on the same screen.
- **Limits:** 10,000 USDC or AUSD a swap. `SWAP_PAUSED=1` in the site's settings stops swaps; prices still show.
- **Code:** `src/lib/atm/`, `src/components/atm/`. The rehearsal contract, `contracts/src/atm/SwapRehearsal.sol`, is never put on Monad: its code only travels with a read. After changing it, run `forge build --root contracts && node contracts/export-atm.mjs`.
- Dirol's own contracts were not reviewed.
