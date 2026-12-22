# [Lens](https://mablr.github.io/lens/)

See who can sign for a [Tempo account](https://tempo.com/docs/concepts/accounts), what each access key can spend, and how that changed over time.

![Lens showing a WebAuthn owner and a scoped access key with 100 USDC.e remaining, even though the wallet balance is zero](docs/overview.png)

Choose **Mainnet** or **Moderato** and paste a public address or transaction hash. A hash opens the sender’s account at the end of that block. Step through blocks or share a pinned snapshot.

## Run locally

Requires Node.js 24 or newer.

```sh
npm ci
npm run dev
```

## Reading a snapshot

- **Read-only.** Lens queries public RPCs directly. Lookups appear in browser history and shared links. Never paste a private key.
- **Verified** means the owner configuration matches its onchain commitment. It says nothing about the account’s trustworthiness.
- **Discovery is partial.** Lens starts with 100,000 blocks and up to 16 recent keys. Use **Permissions** to scan earlier grants or check a specific key.

_Tempo does not endorse Lens. Lens does not guarantee the accuracy of the information shown._
