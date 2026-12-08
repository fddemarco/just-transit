# Learnings

Just Transit is a learning experiment: a trip planner for Buenos Aires built in a few days, mostly by AI coding
sessions working in parallel and one person reviewing and merging. These are the things that went wrong, the choices
that were harder than expected, and what we would do again. Each one points to where it lives in the repo.

## Data

**Free transit data exists, but it is old.** The City's live feeds (API Transporte) need a registration we never got
through. The open-data copies on BA Data are free and need no sign-up, but the bus timetable dates from late 2019 and
the train feed from early 2020. `roll-gtfs-calendar.py` replays old timetables on current dates and marks the feed, so
the app can say "approximate" instead of pretending. Moovit and Google Maps were ruled out because their terms forbid
reuse. See [DATA_SOURCES.md](DATA_SOURCES.md).

**When no feed exists, build one, and make the parser strict.** No current train GTFS exists, so `pdf2gtfs.py` reads
the operators' timetable PDFs. It fails on any column count, time order or cross-table mismatch, so a layout change
breaks the run instead of producing wrong times. The result is committed, so CI never depends on operator sites that
return 403 to scripts.

**Open-data files are messier than their names suggest.** The subte "zip" holds one inner zip (`fd4ea5b`). A feed
without `feed_info.txt` made OTP fail every plan with a 502 (`0ab1e8a`). Rolling a feed from its earliest date left the
subte with no weekday trips, because weekend service started two months earlier. These only showed up against real
data, so test against the real graph, not just the demo fixture.

**Downloads from government servers fail.** The 200 MB bus feed is served from a slow CDN. `download()` in
`infra/otp/scripts/_common.sh` checks byte-range support, fetches in parallel chunks, resumes after a cut, caches
unchanged files, and falls back to a `data-mirror` release and then to Mobility Database. Hosting a mirror on Hugging
Face was considered. A GitHub release asset did the same job without another account.

## Routing engine

**We stayed on OpenTripPlanner.** MOTIS looked lighter and faster, and a RAPTOR engine compiled to WebAssembly could
in theory route in the browser. Both were dropped under the project's dependency rule: only projects with a large
community and a reputable organization behind them, because small or single-maintainer projects are a supply-chain risk.
GraphHopper qualifies, but its transit routing lacks features the app uses, such as stops along the way. Running OTP
itself in the browser through GraalVM's WebAssembly target was ruled out on memory alone (about 3.3 GB at the time).

**Shrink the input, not the engine.** OTP needed 2.3 GB of RAM for the whole metropolitan area (AMBA). Four cuts got it
to about 0.6 GB with the same best trip times on the test searches. The numbers are in
[infra/otp/README.md](../infra/otp/README.md#area-caba-by-default).

1. Crop both the streets and the timetables to CABA plus 1.5 km (`clip-gtfs.py`). Cropping only the streets barely
   helped: buses are most of the graph.
2. Merge bus trips that only differ in their service days (`dedupe-gtfs.py`, lossless).
3. Cap precomputed transfer walks at 15 minutes instead of 30. The surprise of the measurements: 961k stop-to-stop
   walks, each with its street path, were most of the heap.
4. Store evenly spaced bus runs as frequencies (`freq-gtfs.py`).

Measure before cutting: a one-week timetable window, an idea that sounded big, saved only 0.16 GB and would have meant
remapping every date in the app, so it was not adopted.

## Hosting

**The free options kept disappearing.** The plan went through several hosts before landing on Google Cloud:

- Oracle Cloud's Always Free VM was the only free tier with real memory headroom, and the first deploy guide targeted
  it plus Vercel for the web app. An Oracle account couldn't be created.
- A free Hugging Face CPU Space (16 GB RAM) fit a one-user demo well, until we found that Docker Spaces had moved to the
  paid PRO plan.
- Google Cloud's free trial was available. Its Always Free `e2-micro` has 1 GB of RAM, which only became workable after
  the graph cuts above, with a 450 MB heap and 2 GB of swap.

**The free tier has one paid part: Cloud NAT.** The OTP VM has no public IP, so it reaches the internet (packages,
Docker images, the graph) through Cloud NAT, about US$5 a month, billed per hour it exists. The `infra` workflow's
manual `pause` removes NAT and the VM, and `clear-all` removes everything Terraform made. Both need the project ID typed
as confirmation, and a release turns everything back on. Costs depend on hours running, not on how often it's created.

**Fewer clouds is simpler.** The web app first ran on Vercel, talking to OTP through a gateway that checked Vercel's
OIDC tokens through Workload Identity Federation (`578225d`). Moving the web app to Cloud Run (`71ef031`) removed the
gateway and the cross-cloud sign-in, the most fragile parts, because Cloud Run reaches the VM over the private network.

**Everything as code, and no stored keys.** Terraform in `infra/gcp`, state in a versioned GCS bucket, GitHub signing
in to Google with short-lived OIDC tokens limited to `infra.yml`, a deployer account with a fixed role list, a budget
alert, actions pinned by SHA, Checkov on every infra change. The one-time setup runs in Cloud Shell, so nothing gets
installed locally. See [DEPLOY.md](DEPLOY.md).

**Lock the front door too.** The first Cloud Run deploy was public: the routing server was private, but bots could
still run up costs through the web app. It now sits behind Identity-Aware Proxy (`00158cb`), which turns away every
account not in `WEB_ALLOWED_EMAILS` before the app starts.

**IAP turned away a Gmail account that was on the list.** The access policy was correct, but the project belonged to an
organization and the Gmail account was outside it, and IAP's default sign-in only identifies users of that
organization. The fix was a custom OAuth client, set up once in the console and attached with `gcloud iap settings set`.
Two separate lists come out of this: the OAuth consent screen decides who can sign in (in Testing mode, its test users),
and `WEB_ALLOWED_EMAILS` decides who gets in.

**A slow first request looked like an outage.** Right after the first deploy, the app "couldn't reach the routing
engine". Nothing was broken: Cloud Run scales to zero and starts on the first request, and on first boot the VM spends
10 to 15 minutes installing Docker and downloading the graph. That led to the health indicator in the header and the
per-request timing (`de5e468`), so "still starting" is visible instead of guessed.

**Concurrent jobs fight over the Terraform state lock.** Running `pause` also started the `plan` job, because plan's
release check ("is this tag a data release?") passed for a manual run, which has no tag. Both jobs tried to lock the
same state. The lock did its job and nothing was corrupted, but the run failed. The fix (PR 38) runs plan only for a
manual `plan` or a real release. Lesson: give every job an explicit condition for each trigger, and don't rely on a
check that happens to pass when its input is empty.

**Teardown must not depend on deploy settings.** Terraform validates every variable even when destroying, so a missing
`WEB_ALLOWED_EMAILS` blocked `pause`. Teardown now passes a placeholder (`a294794`).

**Cloud Run holds on to the subnet after it's gone.** The first `clear-all` deleted the web app and then failed on the
subnet: "already being used by … addresses/serverless-ipv4-cloudrun-…". Direct VPC egress reserves addresses in the
subnet, and Google releases them 1–2 hours after the service is deleted; they are managed by Google, not by you. Nothing in
Terraform can speed that up. The leftover subnet and network are free, so `clear-all` stays quick and reports what's
left, and a second run a couple of hours later finishes. Making the job wait out the delay would hold a runner for hours.

## CI

**CI never modifies the repository.** The safety-grid workflow first tried to open a PR with the rebuilt grid, which
the repository settings forbid, then committed straight to `main` (`ff531d8`). Both were wrong for the same reason: a
workflow writing to the repo races with people and hides changes from review. Now every generated file (OTP graph,
safety grid, data mirrors) is a release asset, the app downloads it with a fallback, and durable work runs only on
published releases, and only when the output is missing or older than 180 days. The rule is in
[CLAUDE.md](../CLAUDE.md).

**An error message read as data.** On a 404, `gh api` prints the error JSON to stdout, so the age check parsed it,
failed, and reported a missing release as up to date (`b653d65`). `infra/ci/asset-age.sh` now trusts gh's output only
on success and only if it is a single timestamp.

**Run checks only where they matter.** The infra check took about a minute on every PR. Path filters (`213767a`,
`b99af18`) limit it to `infra/gcp` changes, and the image build to Dockerfile and dependency changes. App-only PRs skip
both, and the test workflow still runs on every PR.

**Dependabot can break a build it doesn't run.** Its bump of the build image to Node 26 broke the image build, because
Node 25+ no longer ships Corepack and `corepack enable` failed (`2ffef77`). It also couldn't bump the distroless runtime,
whose Node version is part of the image name, so build and runtime drifted apart. The fix installs pnpm with npm and
moves both stages to Node 26 together. Since then, dependency PRs also trigger `web-image-check`.

**Trust the person, not just the file.** The first Workload Identity condition accepted any token from this
repository's `infra.yml`, whatever the event, branch or person behind it. A pull request from a fork couldn't use it,
but only because GitHub never gives fork pull requests an OIDC token (`id-token` is capped at read), not because Google
checked anything. Anyone with write access, or a leaked token with the `workflow` scope, could have edited `infra.yml`
on a branch to run on push and signed in as the deployer, skipping the `gcp` environment's approval, which only guards
two jobs. The condition now also requires the owner's `actor_id`, the repository's numeric id, a release on a `v*` tag
or a manual run on `main`, and a protected ref. Lesson: write the cloud-side condition as if every GitHub default could
change, because it is the only check the cloud enforces.

## Working with many parallel sessions

**Parallel PRs conflict.** Features were built by several AI sessions at once, each on its own branch from `main`. Every
merge put the others into conflict, and the git history has several "merge origin/main into …" commits from resolving them.
What helped: small, focused PRs, merging in quick succession and then rebasing the rest in one pass, and keeping shared
files (the main page, the preferences schema) out of unrelated changes. Expect to resolve conflicts after every merge.

**An end-to-end test broke from a text selector.** `getByText(/hidden alternatives?/)` matched one element until a help
text elsewhere on the page started using the same words. On a slower CI runner, the Preferences panel was still open
when the test clicked, and Playwright's strict mode found two matches (`0cca519`). Prefer roles and scoped locators, and
wait for the state the test means to read.

**Review what sessions propose, and write the rules down.** The rule that workflows never modify the repo, the
dependency rule, and putting the web app behind sign-in all came from the person reviewing, not from the first
implementation. Once a rule is in `CLAUDE.md` or the project instructions, every later session follows it.
