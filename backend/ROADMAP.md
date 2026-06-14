# Trumpfolio Bot · Beginner Roadmap

This is your end‑to‑end walkthrough for taking the bot from "code on
disk" to "live, distributing xStocks every five minutes on Solana
mainnet."

It assumes **you've never done this before**, so it spells out everything
including the gotchas that will burn you if you skip them.

---

## 0 · Pre-minting the CA (do this first if you want a vanity address)

You can generate the mint address (a.k.a. CA) **before launching** the
coin, lock the bot to it, dry-run everything, and then launch on
pump.fun using the same keypair. The address you grind never changes.

```bash
npm run grind-mint                       # default: address ends in "pump"
npm run grind-mint -- --suffix=TF        # ends in "TF"
npm run grind-mint -- --prefix=Tf        # starts with "Tf"
```

Output:
- the chosen public key (your future CA)
- `mint-keypair.json` saved next to `package.json` (gitignored, mode 600)

> **Treat `mint-keypair.json` like a wallet seed.** Whoever has this
> file owns the mint authority. Move it to a USB stick or password
> manager after launch.

When you're ready to launch the coin, you have two paths:

| Path | How |
|---|---|
| **pump.fun web UI** | Doesn't accept custom mint keypairs — you'll get whatever address it gives you. Skip the grind step. |
| **Third-party launcher** | Photon, BullX, Axiom, Bloom all let you supply a custom mint keypair. Recommended for vanity. |
| **Pump.fun SDK launch** | Submit the launch transaction yourself using `@pump-fun/pump-sdk`. Ask me to wire this and I will. |

Once you have the address (grind or launch), put it in `.env`:

```env
TRUMPFOLIO_MINT=<your CA here>
```

The bot then knows the coin even before there's any trading volume.

---

## 1 · What the bot actually does

A cron job that wakes up every 5 minutes and runs the following chain:

```
┌──────────────────────┐
│ 1. Claim creator fees│  pump.fun → treasury (SOL)
└──────────┬───────────┘
           │
┌──────────▼───────────┐
│ 2. Buy the basket    │  Jupiter v2 swap: SOL → 12 xStocks (Token-2022)
└──────────┬───────────┘  weighted: 13.7% NVDA, 12.3% TSLA, ...
           │
┌──────────▼───────────┐
│ 3. Snapshot holders  │  getProgramAccounts on the $TRUMPFOLIO mint
└──────────┬───────────┘
           │
┌──────────▼───────────┐
│ 4. Distribute        │  SPL/Token-2022 transferChecked, batched ×12 stocks
└──────────────────────┘  pro-rata by each holder's basis-point share
```

---

## 2 · What you need before writing or running anything

| # | Item | Why | Where to get it |
|---|---|---|---|
| 1 | A funded **treasury wallet** (Solana) | Receives creator fees, pays for swaps + airdrop gas | Phantom / Solflare → export base58 secret key |
| 2 | Your **$TRUMPFOLIO mint address** | Identifies the token whose fees we claim & whose holders we airdrop to | Launch your token on pump.fun first |
| 3 | A **paid RPC endpoint** | The default `api.mainnet-beta.solana.com` rate‑limits and cannot reliably send transactions | Helius / QuickNode / Triton (free tiers OK to start) |
| 4 | (optional) **Jupiter API key** | Higher quote rate limits and dedicated landing | https://portal.jup.ag/ |
| 5 | A **server** to run the cron 24/7 | Local laptop will pause when you close the lid | Fly.io / Railway / a small VPS / a free-tier Render service |

> **DELL and Micron don't exist as xStocks** at the time of writing. The
> bot is configured to skip them (`enabled: false`) and renormalise the
> remaining 10 to 100%. If Backed Finance lists them later, flip
> `enabled: true` in `src/config.ts` and the bot will start including
> them automatically.

---

## 3 · One‑time setup

### 3.1 Install Node 20+ and tooling

You can check with `node -v` (should be v20.10 or higher). If you need it:
- Windows: install from https://nodejs.org/
- Or use `nvm` / `volta` if you've worked with Node before

### 3.2 Install dependencies

From `c:\Users\PC\Desktop\TRUMP FOLIO\backend`:

```bash
npm install
```

### 3.3 Create your `.env`

Copy the template and fill in real values:

```bash
copy .env.example .env
```

Open `.env` in your editor. Minimal required fields for the first dry run:

```env
SOLANA_RPC_URL=https://your-rpc-here
TREASURY_PRIVATE_KEY=base58 secret key (NEVER share)
TRUMPFOLIO_MINT=your-token-mint-here
DRY_RUN=1
```

> **About the private key.** Phantom: Settings → Manage Accounts →
> three‑dot → Show Private Key. It looks like a long base58 string
> (NOT a JSON array). The bot rejects malformed keys.
>
> Treat this file like a password. The `.gitignore` already excludes
> `.env`, but never commit it, never share screenshots of it, never
> paste it into a chat. Use a wallet you can rotate.

---

## 4 · Sanity checks (before going live)

Run each in order. Every one of these is non‑destructive — they only
read on‑chain state.

### 4.1 Wallet is loaded correctly

```bash
npm run check:wallet
```

Expected: prints your treasury pubkey + current SOL balance.

### 4.2 pump.fun sees the token

```bash
npm run check:fees
```

Expected: prints name / symbol / creator / graduation status. If the
`creator` field doesn't match your treasury pubkey, **fees won't flow
into your treasury** — you must launch the coin from the treasury
wallet, or set up a fee‑sharing config that routes to it.

### 4.3 Holders snapshot works

```bash
npm run check:holders
```

Expected: lists the top 25 holders by balance with their bps share.
If the list is empty, the RPC's `getProgramAccounts` may have returned
nothing (some RPCs disable that call without a paid plan). Switch RPCs.

### 4.4 First end‑to‑end dry run

`DRY_RUN=1` in `.env`, then:

```bash
npm run once
```

Expected console output:
- pump.fun claim is built but **not signed/sent** (you'll see
  `DRY_RUN=1 → not signing...`)
- Jupiter quotes for all 10 enabled holdings print
- Holders snapshot prints
- Distribute step says it would send N transactions but doesn't

If everything looks reasonable, you're ready to go live.

---

## 5 · Going live

Two ways to go live, depending on how cautious you want to be.

### 5a · Claim-only mode (recommended right after launch)

Useful right after the coin launches but before you trust the buy +
distribute pipeline. The bot auto-claims fees every 5 minutes and
parks the SOL in the treasury. No swaps, no airdrops.

```env
DRY_RUN=0
CLAIM_ONLY=1
```

```bash
npm run dev
```

You'll see SOL accumulating in your treasury as people trade the coin.
Sanity-check the claim signatures on Solscan. When you're satisfied:

### 5b · Full pipeline

1. Confirm the treasury wallet has at least ~0.05 SOL for gas + ATA
   rent (the bot keeps a configurable reserve, default 0.05 SOL).
2. Set `DRY_RUN=0` **and** `CLAIM_ONLY=0` in `.env`.
3. Run **one** real cycle first:

```bash
npm run once
```

This will:
- claim fees
- buy the basket
- distribute one airdrop cycle to the *current* holders

Inspect the signatures on Solscan. If everything settled, start the
scheduler:

```bash
npm run dev          # foreground, hot‑reload (good for iteration)
# or
npm run build && npm start   # production
```

---

## 6 · Deploying to your VPS (Ubuntu 22.04 / 24.04)

You picked a self-managed VPS. I've packaged everything you need in
`backend/deploy/`. Two equivalent paths — pick one.

### Path A · PM2 (fastest, recommended)

PM2 daemonises the bot, restarts it on crash, rotates logs, and survives
reboots. Three commands and you're done.

**1) Provision a Linux user (don't run things as root):**

```bash
adduser --disabled-password --gecos "" deploy
usermod -aG sudo deploy
rsync -a ~/.ssh/authorized_keys /home/deploy/.ssh/
chown -R deploy:deploy /home/deploy/.ssh
```

**2) Copy the backend folder to the server:**

From your Windows machine (PowerShell):

```bash
scp -r "c:\Users\PC\Desktop\TRUMP FOLIO\backend" deploy@YOUR_SERVER_IP:~/trumpfolio
```

Or use git if you've pushed the project up. Don't ever scp your `.env`
— create it on the server.

**3) Run the bootstrap script on the server:**

```bash
ssh deploy@YOUR_SERVER_IP
cd ~/trumpfolio
bash deploy/vps-setup.sh
```

That script:
- Installs Node 20 + PM2 + fail2ban + UFW (allowing only SSH)
- Creates `.env` from the template if missing
- `npm ci && npm run build`
- Starts the bot under PM2 + sets it to autostart on reboot

**4) Fill in the env on the server:**

```bash
nano ~/trumpfolio/.env       # paste the real Helius URL, treasury key, mint
pm2 restart trumpfolio
pm2 logs trumpfolio          # tail live logs
```

**Useful PM2 commands:**

```bash
pm2 status                   # health overview
pm2 logs trumpfolio --lines 200
pm2 restart trumpfolio
pm2 reload trumpfolio        # graceful reload after `git pull && npm run build`
pm2 stop trumpfolio
```

### Path B · systemd (no PM2)

If you'd rather avoid PM2 and use the standard Linux init system:

```bash
sudo cp ~/trumpfolio/deploy/trumpfolio.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now trumpfolio
journalctl -u trumpfolio -f
```

The unit file is already hardened with `ProtectSystem`, `MemoryMax`,
`NoNewPrivileges`, etc. — see `deploy/trumpfolio.service`.

### Path C · Docker (optional)

If you'd rather containerize:

```bash
docker build -t trumpfolio-bot .
docker run -d --restart unless-stopped \
  --env-file .env --name trumpfolio trumpfolio-bot
docker logs -f trumpfolio
```

### Updating later

```bash
ssh deploy@YOUR_SERVER_IP
cd ~/trumpfolio
git pull        # or rsync the new code
npm ci
npm run build
pm2 reload trumpfolio
```

---

## 7 · Decisions you need to make

I left these as TODOs in the config rather than guessing. Tell me which
direction you want on each and I'll wire it up.

| # | Decision | Default in code | Alternatives |
|---|---|---|---|
| A | **Who is the creator?** | The treasury wallet | A multisig that owns the creator role and routes fees via a sharing config |
| B | **Dust threshold** | `1_000_000` raw token units (~0.001% of typical supply) | Lower to reach more wallets, higher to save on tx fees |
| C | **Excluded wallets** | Empty | Add LP pool, burn address, team/marketing wallets so they don't receive their own airdrop |
| D | **Hot vs warm signing** | Treasury private key in `.env` | Use AWS KMS / Fireblocks / Squads multisig for the airdrop step |
| E | **DELL / MU fallback** | Skipped (weights renormalised) | Substitute with another semiconductor xStock (CRWDx? AVGOx?) or a USDC reserve |
| F | **Jupiter landing** | Managed (`/order` + `/execute`) | Self-built via `/build` if you want Jito + custom priority fee logic |
| G | **Holder snapshot timing** | Live, at each cycle | Snapshot once per epoch, cache, distribute from cache |
| H | **Audit log** | stdout (pino) only | Postgres + on-chain memo so the "Public Ledger" page can read it |

---

## 8 · Real risks I want you to read

This is moving real money in a regulated context. Some of these are
legal/operational, not technical:

1. **xStocks are securities.** They're issued by Backed under Swiss DLT
   regulation; in some jurisdictions distributing them is a regulated
   activity. The bot does not check recipient KYC; **you** are
   responsible for understanding whether airdropping them to anonymous
   wallets is compliant in your jurisdiction. Lawyer.

2. **Pump.fun creator fees can be redirected.** If someone migrates
   your coin to a sharing config without your consent (only the current
   admin can do this, but admin keys can be compromised), fees can be
   diverted. The bot detects this via the pump.fun API.

3. **A compromised treasury wallet drains everything.** It holds (a)
   accumulated SOL between cycles, (b) the freshly-bought xStocks
   before they're distributed. Minimise both by running the cycle
   often (which the 5‑minute cadence does) and by NOT funding the
   wallet with anything beyond gas + buffer.

4. **Slippage / failed swaps.** A leg can fail (rate limited, route
   missing, slippage too tight). The bot continues with the legs that
   succeeded; the failed leg's SOL stays in the treasury and rolls
   into next cycle. Watch the logs.

5. **Holder snapshot inaccuracy.** Between snapshot and the last
   distribute transfer (~30s), holders can transfer or sell. They get
   their old share for this cycle and the new share next cycle. This
   is fine, but be ready for "why didn't I get my drop" support DMs
   from people who sold 10 seconds before the snapshot.

6. **Transaction size limits.** v0 transactions fit ~64 accounts; with
   2 instructions per recipient (ATA create + transfer) we batch 8
   recipients per tx. If you have 5,000 holders, that's 625 txs per
   leg × 10 legs = 6,250 txs per 5‑min cycle. Solana can handle this
   but your priority‑fee budget cannot. **Plan for fewer cycles or
   tiered distributions when holder count crosses ~1,000.**

---

## 9 · File map

```
backend/
├── package.json          // deps + npm scripts
├── tsconfig.json
├── .env.example          // copy to .env
├── .gitignore
├── ROADMAP.md            // this file
└── src/
    ├── config.ts         // 12 holdings + env loader + normaliseWeights()
    ├── logger.ts         // pino logger
    ├── solana.ts         // RPC connection + treasury keypair
    ├── cron.ts           // the orchestrator (entry point)
    ├── pump/
    │   └── fees.ts       // step 1: claim creator fees
    ├── jupiter/
    │   └── swap.ts       // step 2: SOL → 12 xStocks
    ├── holders/
    │   └── snapshot.ts   // step 3a: enumerate eligible holders
    ├── airdrop/
    │   └── distribute.ts // step 3b: pro-rata SPL transfers
    └── scripts/
        ├── check-wallet.ts
        ├── check-fees.ts
        └── check-holders.ts
```

---

## 10 · Decisions made + open milestones

Decisions locked from our last sync:

| Topic | Decision |
|---|---|
| Token status | Not launched yet → bot runs in **DRY_RUN=1** until the mint exists |
| RPC | **Helius** (free tier) — `.env.example` already points at the right URL pattern |
| Hosting | Self-managed **VPS** (Ubuntu) — see section 6, Path A (PM2) |
| DELL & MU substitution | **Sector substitutes**: DELL → AVGO (Broadcom), MU → MRVL (Marvell). Both wired in `src/config.ts` and shown on the website ledger with a "†" footnote. |

Open milestones (work I can do as soon as you give the green light):

1. **Persistent audit log** — SQLite (`state.db`) recording every cycle's
   claimed-amount, swap signatures, per-holder distributions.
   Idempotency keys to make retries safe.
2. **Public ledger HTTP API** — a tiny Express server inside the worker
   exposing `/api/stats` (live treasury/distributed/holders/cycles) and
   `/api/cycles` (history feed). The website's `data-counter="0"`
   placeholders read from this.
3. **Health & alerting** — a `/healthz` endpoint + a Discord/Telegram
   webhook ping on cycle failure.
4. **Wallet-connect on the dashboard** — Phantom / Solflare / WalletConnect
   adapter so the "Select Wallet" button actually opens a modal.
