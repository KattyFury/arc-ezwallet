# HANDOFF: ezwallet

**Updated:** 2026-12-27 · **Repo:** `KattyFury/arc-ezwallet` (public) · **Local:** `D:\Codes\arc-ezwallet`
**Status:** ezwallet.cash and test.ezwallet.cash serve **Arc MAINNET** (real money). The app is being re-framed as payment-only. Core first, UI later. **No code changed yet.**

Read `CLAUDE.md` and this file first. No guessed numbers: official docs, then a live measurement. Older detail: `docs/archive/`, `MAINNET-AUDIT.md`.

## Workflow
Every change goes to BOTH branches: commit on `test`, `git checkout main && git merge --ff-only test`, push both. Pages auto-deploys both. The new version reaches `main` once, when all three parts are done; until then its code stays on `test`.

## Next, in order
1. Owner picks the swap/bridge provider (suggested: Relay) and creates its API key.
2. Core on `test`: one "Swap" that covers same-chain swap and bridge, like Jumper / Relay.
3. Owner, before clean up: Borrow > "Repay all & close" on the test loan, then swap the returned cirBTC to USDC.
4. UI (layout B below).

## Decided 2026-12-27 (wins over the older list below)
- Login: email + PIN only. Web3 login (MetaMask) and "Pay from" are removed. Warn current MetaMask users first.
- Main balance = USDC and EURC amounts side by side ("1,250.00 USDC  340.50 EURC"), no USD total. Other assets are secondary, in a dropdown.
- Features: send, receive, swap + bridge merged into one.
- Home = one screen, layout B, top to bottom: balance, notifications, wallet QR, one row (Contacts, Send, Receive, Saved QR), navbar.
- Send opens two choices: paste address (left), scan QR (right). Receive opens custom QR.
- Proposed, not confirmed: navbar Home, Swap, History, Menu.
- The old plan file on the Desktop was deleted by the owner; this file is the spec.

## Swap/bridge providers (measured 2026-12-27, 20 USDC, quotes only, no trade made)
| Route | LI.FI out | Relay out |
|---|---|---|
| Arc USDC > Base USDC | 19.9453 | 19.9694 |
| Base USDC > Arc USDC | 19.9500 (est. 18 min) | 19.9761 |
| Arc USDC > BNB USDT | 19.9371 | 19.9657 |
| Arc USDC > Arbitrum USDC | 19.9460 | 19.9681 |
| Arc USDC > Arc EURC | 18.6436 | not measured (rate limit) |
- Both list Arc mainnet (5042). LI.FI takes a fixed $0.05 at this size. Relay estimates about 1 s.
- Relay deposit address: user sends from any wallet, it arrives on Arc, no signature or gas from us. Needs an API key, so into Arc is **not tested**. A wrong token sent there may be lost.
- Relay `/quote/v3` needs a key on every call, server-side; default 50 quotes/min. Key price is not stated in its docs. Docs: https://docs.relay.link/llms.txt

## Decided earlier (50 questions, 2026-12-23)
- **Product:** pay anyone, on the network they use, from one balance on Arc. First users do not know crypto. English UI. Network words only when the user must choose.
- **Tabs:** Pay (first screen: balance + pay), Get paid, History, Menu. Bell top right.
- **Remove with code:** Lending, Borrow, Memes, Service hub (after the loan is closed). **Hide:** Exchange, back right after v1 as USDC⇄EURC in Menu; auto-convert needs its swap core. Other tokens: view + send in Menu.
- **Login:** email main, MetaMask small. MetaMask also gets "Pay from" (app preselects, user pays that chain's gas).
- **Pay:** ask "What does the receiver use?" (ezwallet / exchange / other wallet) when the address has no network; popular networks first. Fee on top, receiver gets the exact amount, no app fee. USDC default. Short of USDC: convert EURC, shown before the PIN. One PIN. Review shows fee, network, total, time. Note only inside Arc. Warn on a new address from 100 USDC. No limit. Receipt updates itself, saves as image.
- **Get paid:** Arc QR, "From another network" button, exchange guide for Arc withdrawals only.
- **Gather to Arc:** separate line under the balance, one tap + PIN, 0 gas for the user, always Fast where supported. Fee = estimated gas + about $0.10. Too small: shown, disabled. Gas wallet low: Telegram alert; empty: button locked.
- **Contract:** not upgradeable, pause only, never holds user money. Pause right and fee wallet = owner's wallet; server holds only gas wallets. Claude writes, Codex reviews, tests, owner tries small real money. App says "not independently audited".
- **Notices:** bell + email (Resend exists).
- **After v1:** invite link, request link.

## Technical facts (checked 2026-12-23)
- CCTP V2 TokenMessengerV2 `0x28b5a0e9C621a5BadaA536219b3a228C8168cf5d` on every chain used except EDGE: `0x98706A006bc632Df31CAdFCBD43F38887ce2ca5c`. Arc domain 26. USDC addresses: Circle's official list.
- Pay out reaches 21 chains through Circle forwarding (all CCTP USDC EVM chains except Morph). Fees: `GET iris-api.circle.com/v2/burn/USDC/fees/{src}/{dst}?forward=true`, never hardcode.
- USDC answers EIP-3009 on all 22 source chains. BNB Chain USDC (18 decimals) has no EIP-3009 or permit, so gathering there needs BNB gas.
- Pay = one Multicall3From batch (approve + `depositForBurnWithHook`, hook `cctp-forward`), not tested yet.
- Gather = user signs `ReceiveWithAuthorization`; nonce = hash of the terms (app fee, maxFee, finality) so the server cannot change them; mint recipient is always the signer.
- Fast attestations expire after 24 h: `POST /v2/reattest/{nonce}`. Retry the same burn, never burn again.
- EURC forwarding fee is paid in the source native token, so it needs its own path.
- `_convertCore.js` simulation expects the receiver's Arc balance to rise and can spend cirBTC: both must change. `src/qrFormat.js` rejects other chain ids.
- Pages has no cron: watching transfers with the app closed needs a scheduled Worker. Authenticate, simulate and cap gas for every relay request.
- Not known: whether the receiver gets exactly the amount when the real fee is below maxFee; contract deploy cost; which exchanges withdraw USDC on Arc (press names Kraken, Gate, KuCoin, Crypto.com).

## Gotchas
- Auto mode refuses Borrow Kit calls that create an intent: ask the owner first. Test loan `82b716bb…`.
- No opacity for states (`.btn-success:disabled` stays solid green).
- Not re-shot since the redesign: email code step, PinGate / ForgotPin, Paste / Contacts inputs.
