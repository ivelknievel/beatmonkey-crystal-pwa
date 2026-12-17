# Sleeve attribution companion patch
This patch targets the deployed Core and downloader sources (not the older vendored Core snapshot in this repository). Verify with git apply --check from the Core root before applying. Deploy Core and the downloader worker before publishing the PWA; the UI hides the row if the endpoint is unavailable.

The source of truth is the private import queue, not the YouTube uploader or the last person requesting a download. YouTube downloads from before the receipt change are intentionally uncredited. SoundCloud uses the confirmed publication job. A caller must be signed in and have access to the Navidrome library. The endpoint returns only the Navidrome display name, never email, credentials or job details, with private no-store caching.

Check the authenticated sleeve path with a fresh import, a duplicate import and an account without access to the set; only then deploy the PWA. No historical guesses or library backfill.
