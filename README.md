# AnimePls

A recommendation app for AniList users. React, Vite and an Express server running on Node.js 24.12+ with built-in SQLite. No separate database or worker is needed.

## Local development

```sh
npm ci
npm run dev
```

Open [localhost on port 3000](http://localhost:3000). Connect an AniList list to see recommendations. Without OAuth credentials, the sign-in dialog offers a read-only public username lookup.

## Sign in with AniList

1. Register an application in [AniList Developer Settings](https://anilist.co/settings/developer). Use `http://localhost:3000/auth/callback` as the redirect URL in development.
2. Copy `.env.example` to `.env`. Fill in `ANILIST_CLIENT_ID` and `ANILIST_CLIENT_SECRET`. Keep the secret on the server. For a custom port or domain, set `APP_URL` to the exact browser origin and use that origin followed by `/auth/callback` in AniList.
3. Restart the server. With both credentials present, the public username fallback is disabled. Sign in, approve the app and let the initial sync finish. Choose **Sync list** from the account menu to refresh.

The [authorization code flow](https://anilist.gitbook.io/anilist-apiv2-docs/docs/guide/auth/authorization-code) checks state and exchanges the code on the server. The browser receives an HTTP-only session cookie. Tokens and personalized feeds stay in server memory for up to a day or until logout or restart. The raw list is discarded after scoring. Bookmarks and the public-list Blind mode setting stay in local browser storage. For signed-in users, Complete series only, Blind mode and exclusions are saved per AniList account in SQLite under `CACHE_DIR` and follow the account across browsers. Both settings start off for accounts without saved preferences. Use the exclude button on a title to hide it from recommendations. Open **Excluded anime** in the account menu to restore titles. No AniList mutations are sent.

## Production

Set `APP_URL` to the public HTTPS origin, update the OAuth redirect and configure the credentials. Set `PORT` for the listener. Mount a persistent writable directory at `CACHE_DIR` (default `.cache`). Keep the server source, package files, dependencies and built frontend together.

```sh
npm ci
npm test
npm run build
npm start
```

Run one Node process behind an HTTPS reverse proxy. Sessions and the AniList queue are process-local. Multiple replicas would need a shared request scheduler and session store. A cold production sync can take several minutes. Browser polling only queries this server.

## Container releases and dependency updates

Every PR runs the tests and production build in Docker, then smoke-tests the resulting image. Successful CI on `main` publishes the Linux AMD64 image to `ghcr.io/clammet/anime-pls` with both the full commit SHA and `latest`. The publishing workflow uses the repository's `GITHUB_TOKEN`.

Enable Renovate after the workflows land on `main`.

1. Enable **Allow auto-merge** in the GitHub repository settings. Create an active ruleset for `main` that requires `Build and smoke-test image` and `Dependency update safety` from GitHub Actions, with **Require branches to be up to date before merging** enabled. Use an ordinary PR to register the checks if they are missing from the picker.
2. Install the fleet's Renovate GitHub App on `clammet/anime-pls`. The required permissions are documented in the [shared runner setup](https://github.com/yuzuyuzuyu/repo-automation/tree/v1.0.50#consumer-contract).
3. Set the two Actions secrets, then the Actions variable.

   ```sh
   gh secret set RENOVATE_APP_PRIVATE_KEY --repo clammet/anime-pls
   gh secret set RENOVATE_GITHUB_LOOKUP_TOKEN --repo clammet/anime-pls
   gh variable set RENOVATE_APP_CLIENT_ID --repo clammet/anime-pls
   ```

Run **Renovate** manually with `dry-run` for a preview or wait for the hourly schedule. The shared policy opens dependency PRs and enables automerge for eligible updates after the release-age and required checks pass. A merged update goes through the same main CI and image publication. To deploy on Yuzuyu, use the manual AnimePls playbook under `playbooks/services/anime-pls/` in the infrastructure repository.

## How recommendations work

Each sync reads the whole anime list in chunks of 500, normalizes scores to 100 and deduplicates custom lists. This catches deletions and changes even when list ordering changes. Recommendations exclude all listed titles and follow AniList’s sequel links to exclude later entries in a dropped series. A sequel can appear once its anime prequels are marked completed or repeating. When multiple sequels in the same series qualify, the earliest release appears. Candidates come from the recommendations attached to favorite anime and a popularity fallback for sparse results. Eligible formats are TV, short TV, ONA, OVA and movies, excluding adult content and titles that have yet to start. Titles follow the synced AniList profile’s title language and fall back to Romaji when a variant is unavailable.

- **Taste Match** learns genre and tag preferences from your list. Scores above 60 increase affinity and lower scores reduce it. Unrated completions and drops provide weaker signals. Taste fit contributes 45% of the score, and the AniList average contributes 55%. Genres and tags contribute equally to taste fit when both kinds of evidence are available. Tags carry more weight when AniList rates them highly relevant to a title. Spoiler tags count toward the score and can be revealed in the title details when Blind mode is off.
- **Community** sums log-scaled recommendation votes weighted by the user's opinion of each seed. The strongest connection in the pool earns 45 points. The AniList average contributes up to 55 more. Without evidence, each engine falls back to the AniList average. Match percentages are ranking scores, not probabilities.
- **Complete series only** follows AniList's version 2 SOURCE and SEQUEL edges recursively, including sequels of source material and sources of sequels. Every visited work must be FINISHED. Missing links for adaptations, unknown statuses, cycles, out-of-budget branches and hiatuses fail closed. Spin-offs, alternative versions and side stories don't count. This cannot detect unannounced sequels or prove full adaptation.
- **Blind mode** shows covers and titles while hiding scores and recommendation details. Bookmarks stay available, and signed-in users can still exclude titles.

## Cache and traffic

There is no catalog crawl. A single queue spaces upstream requests at least ten seconds apart, lowers throughput for tighter reported limits and honors Retry-After and rate-limit resets. See [AniList rate limits](https://anilist.gitbook.io/anilist-apiv2-docs/docs/guide/rate-limiting) and [terms of use](https://anilist.gitbook.io/anilist-apiv2-docs/docs/guide/terms-of-use).

| Budget | Development | Production |
| --- | ---: | ---: |
| Favorite seeds per sync | 5 | 24 |
| Candidate titles per sync | 24 | 150 |
| Completion nodes per check | 60 | 1,200 |
| Cached anime / relation nodes | 30 / 60 | 5,000 / 10,000 |
| Cached seed links / discovery pages | 6 / 2 | 1,000 / 40 |
| Cached cover thumbnails | 24 | 500 |

Development and production use separate SQLite files. Public projections are keyed by kind, version and ID or query page. Only missing or stale rows are fetched in batches. Seed links expire after three days and other projections after one day. Pruning removes excess and old rows. For a field change, bump only the affected key version.

The app fetches [AniList cover URLs](https://github.com/AniList/docs/blob/master/docs/reference/object/mediacoverimage.md) as the browser requests them, with an 8 MiB limit per cover. Image files live under `CACHE_DIR/recommendations-covers` in production and `CACHE_DIR/development-covers` locally. SQLite tracks each file's name, content type and expiry. The server caps the CDN's cache lifetime at seven days and removes expired or evicted files. Concurrent misses for the same image share one download. The frontend build contains only the app icon.

## Tests

`npm test` uses synthetic records, in-memory SQLite and temporary cover caches. It checks list parsing, scoring, graph traversal, incomplete data, request scheduling, cache refresh and cover storage. `npm run build` type-checks the frontend, server and tests before bundling.

Series metadata, recommendation votes and cover thumbnails come from [AniList](https://anilist.co). Artwork belongs to its respective rights holders.
