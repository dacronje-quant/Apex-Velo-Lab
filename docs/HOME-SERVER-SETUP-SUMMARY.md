# Home Server Setup Summary

Planning session summary (1 January 2027). Goal: move all always-on Docker services off Flashy (Windows PC with RX 9070 XT) onto a dedicated mini PC, keeping Flashy as a non-24/7 client.

## Hardware

- **Mini PC:** Beelink SER5 MAX, AMD Ryzen 7 7735HS (8C/16T, up to 4.75 GHz), 24 GB LPDDR5 (soldered), 1 TB NVMe SSD, AMD Radeon 680M iGPU, 2.5 GbE, Wi-Fi 6, dual M.2 slots.
- **Swedish price:** ~6,099 SEK (7735HS, 24 GB, 1 TB on Amazon.se); 7,699 SEK listed on Prisjakt for the 7735U variant. 7735U variant also ~7,699 SEK. Check current listings.
- **RAM note:** 24 GB is soldered; no upgrade path without a different chassis.
- **Power:** ~10-15 W idle vs ~100 W+ for the 9070 XT system.

## Storage

- **WD Red Plus 12 TB** (WD120EFGX), 3.5-inch, SATA III, 7200 RPM, 512 MB cache, CMR, ~260 MB/s. ~$300-350 / ~3,000-3,500 SEK.
- **Enclosure:** Sabrent tool-free 3.5-inch USB 3.0 enclosure (EC-KSL3, ~$26) or lay-flat dock (EC-DFLT, ~$30). Must support UASP.
- **Performance:** USB 3.0 UASP link (~450-500 MB/s usable) is never the bottleneck for a 7200 RPM HDD; the drive's mechanics are. No meaningful loss versus internal SATA for media streaming.
- Mount the WD Red as a data volume; Jellyfin media library read-only into the container; config and cache on the internal NVMe.

## Software layout (Linux host, Ubuntu Server or Debian)

- **Jellyfin 12.4** in Docker with AMD VA-API hardware transcoding (pass /dev/dri/renderD128, add render group GID). Radeon 680M handles transcodes.
- **MediaSphere and Jeeves** as separate Docker Compose stacks.
- **Apex Velo Lab** Node.js 24 server with SQLite, started via launchd equivalent (systemd), served over Tailscale.
- Flashy (Windows + 9070 XT) becomes a pure client: Jellyfin desktop UI and development machine, not always-on.
- Backup: scheduled rsync/restic from mini PC to Flashy over Tailscale when Flashy is awake, or manual config copy. Do not rely on Flashy being 24/7.

## Networking

- Tailscale on mini PC, phone, and Flashy. Enable MagicDNS and HTTPS certificates.
- Use `tailscale serve` (private) only. Never `tailscale funnel` (public).
- Tailscale ACLs: restrict which tailnet devices can reach the server ports.
- Firewall on mini PC: allow only the Tailscale interface.
- Access Apex Velo from anywhere via https://<machine>.<tailnet>.ts.net.

## API keys

- ANTHROPIC_API_KEY, GEMINI_API_KEY, OPENAI_API_KEY live in the mini PC's .env, readable only by the service user, never committed to git.
- Phone apps call the mini PC over Tailscale; keys are not stored on the phone.

## Open items

- spotlight-tv branch spotlight-1.5.0 (version 1.5.0) has no open PR against main (1.4.0). Jeeves button branch shares its tip. PR + merge still pending (attempted via Grok Bot).
- Foodora 100 SEK discount: check minimum order threshold in app under Mina rabatter before ordering under 400 SEK.
- WhatsApp linked-device MCP server idea was discussed but not pursued.
