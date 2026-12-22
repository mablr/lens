# Lens

Read-only browser inspector for public Tempo accounts. Run `npm ci`, `npm test`, `npm run build`, then `npm run preview` with Node 24 or newer. For development use `npm run dev`.

Choose Mainnet or Moderato and paste a **public address** or transaction hash. A hash selects the sender at the end of the transaction’s block. Lens never asks you to sign in or sign a transaction. Never paste private keys, recovery phrases or session tokens.

The network counter checks the head every two seconds while visible. Overview refreshes the account snapshot every 30 seconds unless pinned or the block menu is open. Other tabs keep a consistent snapshot until you refresh. Use the block menu to pin, jump or step through blocks. Share copies a link to the displayed snapshot.

The browser queries the selected network's public RPC directly. Lookups appear in your browser's URL fragment, history and copied links. Verified means a recovered owner configuration matched the onchain commitment, not that a user or wallet is trusted. A signer address alone does not reveal its signature algorithm.

Discovery starts with the last 100,000 blocks ending at the selected block. Lens also searches older state for the current owner configuration. The initial map reads up to 16 recently observed keys, reverse lookup checks up to 12 parent grants, and Permissions can scan earlier authorizations or check a known key at the snapshot. Manually discovered keys stay in that tab. Results are partial, especially for old or high-volume accounts. Unsubmitted grants and vouchers, app names and device identities aren't public.

Lens uses `@tempoxyz/ds` with Zyzz, Inter and JetBrains Mono. See the [Tempo account documentation](https://tempo.com/docs/concepts/accounts) for the protocol model.

Lens is independent and is not endorsed by Tempo. The accuracy of the information shown is not guaranteed.
