# HANDOFF: ezwallet

**Updated:** 2026-12-29 · **Repo:** `KattyFury/arc-ezwallet` (public) · **Local:** `D:\Codes\arc-ezwallet`
**Status:** ezwallet.cash and test.ezwallet.cash serve **Arc MAINNET** (real money). The app is being re-framed as payment-only. **On `test` only (owner: test site first, not `main`): the new Home ("One card") + navbar, and the swap core. No screen uses the cross-chain part yet, no real transfer made.**

Read `CLAUDE.md` and this file first. No guessed numbers: official docs, then a live measurement. Older detail: `docs/archive/`, `MAINNET-AUDIT.md`.

## Workflow
Every change goes to BOTH branches: commit on `test`, `git checkout main && git merge --ff-only test`, push both. Pages auto-deploys both. The new version reaches `main` once, when all three parts are done; until then its code stays on `test`.

## Next, in order
1. Owner tries the new Home on test.ezwallet.cash.
2. First real transfer, small, with the owner's OK: one Relay route, one CCTP route, one deposit into Arc. Asked 2026-12-27, no answer yet: 5 USDC Arc to Base; needs his OK and a Base address that is not his ezwallet address.
3. Swap screen: add the network choice (one screen for swap + bridge).
4. Web3 login: the button and popup are gone from Login (2026-12-29, `test`). People already logged in with MetaMask keep working (`web3wallet` branches in boot, PinGate, SendConfirm, MenuScreen) but cannot log in again after sign-out. Before `main`: warn them. Later: delete those branches.
5. Owner, before clean up: Borrow > "Repay all & close" on the test loan, then swap the returned cirBTC to USDC.
6. Before `main`: set `RELAY_API_KEY` (secret; value = `EZWALLET_RELAY_API_KEY` in `.secrets/keys.env`) on the mainnet Pages project. The test site has it. Without it Relay routes answer 503.

## New Home (built 2026-12-29, replaces layout B)
- Owner's pick: option 1 "One card", with Send and Receive as two flat full-width buttons, one above the other. No QR on Home.
- `src/screens/Home.jsx`, on the 10-row grid: row 1 address + copy + bell; rows 2-5 one card (USDC, EURC, "Other tokens" unfolds inside it, folds after 10 min without a touch); rows 6-9 shortcuts, Send, Receive; row 10 navbar.
- `src/shortcuts.js`: 7 shortcuts, chosen and ordered by the user, saved per wallet on the device; the 8th button is always Edit.
- `src/components/NotifBell.jsx` (was NotifArea): polls every 5 s, green pill over row 1 for 6 s when money arrives, tap = full list (24 h). Used on Home and Receive only.
- `src/screens/Receive.jsx`: plain wallet QR, address, Share, "Set amount" (CreateQR).
- Navbar: Home, Contacts, History, Account (`MenuScreen.jsx`). Swap is a shortcut and in Service hub. Saved QR has a row in Account.
- Checked: tests, build, render to HTML without a browser. NOT checked: how it looks on a screen, taps, the pill with real money. Codex review pending (its login expired).
- Known, accepted: a brand-new wallet whose first history read fails right before its first payment gets no notification; balance and History are right.

## Decided 2026-12-27 (wins over the older list below)
- Login: email + PIN only. Web3 login (MetaMask) and "Pay from" are removed. Warn current MetaMask users first.
- Main balance = USDC and EURC amounts side by side ("1,250.00 USDC  340.50 EURC"), no USD total. Other assets are secondary, in a dropdown.
- Features: send, receive, swap + bridge merged into one.
- Send opens two choices: paste address (left), scan QR (right). Receive opens the wallet QR, custom amount from there.
- The old plan file on the Desktop was deleted by the owner; this file is the spec.

## Swap core (built 2026-12-27)
- One endpoint, `/api/swap`. No `toChain` = same-chain swap, unchanged (Circle kit). `toChain` = `functions/api/_bridge.js` + `_bridgeCore.js`; actions and params are listed at the top of `_bridge.js`.
- Out of Arc: 25 EVM chains (`src/chains.js`), 21 by Relay, 4 by Circle CCTP forwarding (Sei, XDC, Codex, EDGE: not on Relay). USDC only: from EURC, Relay gives a call we cannot check, so swap to USDC first. No Solana, Tron, Bitcoin yet.
- Into Arc: Relay deposit address (`depositAddress`), Relay chains only. `refundTo`: `'sender'` for a personal wallet; for an exchange the UI must ask for an address on that chain. Recovery owner = the user's own wallet (one personal_sign, Relay "Programmatic Withdrawals"; no screen for it yet).
- We never sign provider calldata: Relay's terms are checked and their hash recomputed, the batch is built here, simulated, then one PIN. The user's own Arc address is refused as receiver on another chain.
- UI rules: new `refId` (uuid) per confirm, same one on retry; send back the `minOut` shown; follow with `bridgeStatus` using the Arc tx hash.
- CCTP stuck (`attested: true`, no `txHash` for long): anyone can deliver the same message + attestation (`iris-api.circle.com/v2/messages/26?transactionHash=`) with `receiveMessage` on the destination. Never burn again.
- Check: `RELAY_API_KEY=... node tools/verify-bridge.mjs <Arc address holding USDC> [amount]` (quotes + simulation, spends nothing). 2026-12-27: 26 of 26 OK; 5 USDC arrives as 4.85 to 4.98.
- Not tested: a signed transfer, delivery, a refund, a withdrawal. XDC's USDC address is from Circle's list, not read on chain.
- Relay: default 50 quotes/min; it ignores unknown query filters, so always check the returned rows.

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
