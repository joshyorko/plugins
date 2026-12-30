# Luna's GitHub App: source-bound intake and delivery telemetry

Issues: #76 (issue-graph intake) and #78 (PR, check-run, review and diff telemetry). Parent: #67.

Luna Factory can read GitHub through its own private, read-only GitHub App. This is off by
default. When it isn't configured, both GitHub tools answer `unavailable` with the reason
`github_app_not_configured`, and the workbench shows nothing from GitHub.

What it adds:

- **`inspect_factory_issue_graph {repository, parent}`.** Reads one parent issue and returns
  candidate graph nodes, with nothing written. Model and app.
- **`read_factory_delivery {run_id}`.** Reads PR, check-run, review and diff data for graph nodes
  that have GitHub sources. Model and app.
- **`capabilities.github`.** `{configured, reason}` only.
- **Workspaces (opt-in).** `list_factory_github_repositories`,
  `connect_factory_github_repository` and `create_factory_local_repository` let the user
  pick a repository the installation can see, or start a new local one. See
  [Workspaces](#workspaces-connect-or-create-a-repository).

What it never does:

- Write to GitHub, merge, push, approve, comment or label.
- Write to the Factory ledger. Importing still goes through `create_factory_graph`, then
  `propose_factory_change`, then `apply_factory_change`, with explicit user confirmation.
- Satisfy a criterion or count as proof. It never changes `presentation.result`, actions, attention
  or **Needs you**. Everything returned carries `reported_by: "github"`.
- Show the private key, its path, an app JWT or an installation token to a tool, the UI, a
  receipt, a log or an error string.

## Why a GitHub App, not a PAT or the ChatGPT connector

- **ChatGPT's GitHub connector stays the conversational research tool.** It acts as the person
  chatting, and only while they chat. Luna needs durable, server-side reads it can repeat while
  nobody is chatting, such as polling check runs for a plan.
- **A personal access token** carries a person's identity and usually far more scope than Luna
  needs. Fine-grained PATs are better, but they're still tied to a user, they expire on a person's
  schedule, and they can't be narrowed per request.
- **A GitHub App** has its own identity and its own permission set, chosen in the app's settings,
  and the owner can install it on selected repositories only. Luna mints a short-lived
  installation token for each read and narrows it further: to one repository and only the read
  scopes that read needs.

## Permissions and least privilege

App **5266798** (Client ID `Iv23lipLrpN81zpCD7kA`) is registered with these repository
permissions, all read-only. Webhooks are off. **Contents: read** is new: the owner adds it
in the app's settings so Luna can clone a repository the user connects.

| Permission | Level | Why Luna needs it | Requested by |
| --- | --- | --- | --- |
| Metadata | read | Required by GitHub for every app. Repository identity. | intake, delivery |
| Issues | read | Parent issue, sub-issues, "blocked by" relations, task-list references | intake, delivery |
| Pull requests | read | Closing pull requests, state, draft, head SHA, review decision, diff stats | delivery |
| Checks | read | Check runs on the PR head commit | delivery |
| Commit statuses | read | Combined status and status contexts | delivery |
| Contents | read | Shallow clone of one repository the user connects. Requested only by `connect_factory_github_repository` | connect |
| Actions | read | Registered, but **Luna never requests it**. Check runs cover CI state, and workflow logs aren't read. You may remove it from the app. | none |

Defense in depth, enforced in code and tested against a loopback fake GitHub:

1. **Local eligibility first.** No request (no JWT, no installation lookup) is made unless both of
   these are true. Otherwise the result is `ineligible` with the reason.
   - The repository is in `github_app.allowed_repositories`.
   - An approved Luna repository (in `repositories`, or an approved registration) has a Git remote
     naming the same `owner/repo` on GitHub. The remote is read with `git config` from the
     approved root.
2. **Read-only installation.** `GET /repos/{owner}/{repo}/installation` must return an installation
   whose permissions are all `read`. `contents: read` passes; any `write` fails with
   `github_app_not_read_only`.
3. **Pinned installation.** If you set `github_app.installation_id`, the installation that covers the
   repository must match it. Otherwise: `github_installation_mismatch`.
4. **Narrowed tokens.** Every repository token body is
   `{"repositories":["<name>"],"permissions":{...read scopes for this call...}}`. The response must
   grant exactly that one repository and no permission beyond those requested, all `read`.
   Otherwise the token is discarded: `github_token_scope_mismatch`. The clone token requests
   `{"contents":"read"}` only (GitHub may add `metadata: read`). The one unnarrowed token is
   the repository listing's: `{"permissions":{"metadata":"read"}}`, because it must enumerate
   the installation. It can read repository names and descriptions, nothing else.
5. **Tokens live in memory only.** They're cached per repository and scope, and refreshed five
   minutes before they expire. They're never persisted, serialized or logged.
6. **The app JWT is RS256.** `iat` is set 60 seconds in the past, `exp` is 9 minutes ahead (10
   minutes in total), and `iss` is the app ID. The key is reread for each JWT, so rotating it
   needs no restart, and it is never cached.

**Install scope.** You can install the app on "All repositories" or "Only select repositories".
Only select is recommended: it lets GitHub enforce the boundary too. Luna narrows every token to
one allowlisted, Luna-approved repository either way, so an all-repositories installation doesn't
widen what Luna reads.

## Operator runbook

1. **Generate a private key** in the app's settings: *Private keys → Generate a private key*.
   GitHub downloads a PKCS#1 PEM (`-----BEGIN RSA PRIVATE KEY-----`), which is the format Luna
   accepts. PKCS#8 and encrypted keys are refused with `github_app_key_format_unsupported`.
2. **Place the key in the operator config directory**, never in a repository or the state
   directory. For the OCI preview that's `LUNA_CONFIG_DIR`, mounted read-only at `/run/luna-config`.
   ```sh
   install -m 600 ~/Downloads/<app>.private-key.pem "$LUNA_CONFIG_DIR/luna-github-app.pem"
   ```
   - The file must be a regular file owned by the service user (the container runs as
     `65532:65532` with `keep-id`). It must not be group- or world-readable, otherwise:
     `github_app_key_permissions_too_open`.
   - The configured path must be canonical: neither the file nor any parent directory may be a
     symlink, otherwise `github_app_key_symlinked`. The file is opened with `O_NOFOLLOW` and
     rechecked through the open handle. On hosts where `/home` is a symlink (for example
     `/var/home` on Fedora Atomic), use the `realpath` of the key.
   - Don't commit it, paste it into chat or pass it as an environment variable.
3. **Install the app** on the repositories Luna should read. "Only select repositories" is
   recommended.
4. **Set `github_app` in `operator.json`.** The key is referenced by an absolute path inside the
   service's view of the filesystem.
   ```json
   "github_app": {
     "app_id": 5266798,
     "installation_id": 170065829,
     "private_key_path": "/run/luna-config/luna-github-app.pem",
     "api_base": "https://api.github.com",
     "allowed_repositories": ["joshyorko/plugins"]
   }
   ```
   - `api_base` is optional and defaults to `https://api.github.com`. It must be an HTTPS origin
     with no path. GHE.com origins such as `https://api.<tenant>.ghe.com` work. GHES `/api/v3`
     paths aren't supported. Plain `http://` is accepted only for a literal loopback IP with a
     port, which exists for the recorded-fixture test server.
   - `installation_id` is optional. When it's unset, the installation is resolved at runtime with
     the app JWT.
   - `allowed_repositories` takes 1 to 32 entries of `owner/repo` or `owner/*`, compared
     case-insensitively. `owner/*` admits every repository of that owner the installation can
     see, for example `"joshyorko/*"`.
   - Unknown fields are rejected. `container/operator.example.json` deliberately doesn't include
     this block. JSON has no comments, and adding it would enable the integration by default.
5. **Approve the local repository in Luna** as usual: an operator `repositories` entry or an
   approved registration. Its Git remote must name `github.com/owner/repo`, for example
   `origin https://github.com/joshyorko/plugins.git`.
6. **Enable egress** for the OCI container with the override (see below), or use a host
   service, and restart the service. Restarting is an operator
   action, and this change doesn't perform it.
7. **Verify.** `get_factory_capabilities` reports `github: {configured: true, reason:
   "configured_reachability_unverified"}`. Reachability is reported per read. Then ask ChatGPT to
   inspect a parent issue, or run the live check below.

### Egress: opt-in GitHub-only proxy (Option A)

`container/compose.yaml` puts the service on an `internal: true` network, so by default the OCI
container has **no egress**, and configured inside the container every read reports
`github_unreachable`. That default is unchanged. The owner chose Option A, which is implemented as
a separate compose override you apply explicitly.

**What it adds.** `container/compose.github-egress.yaml` adds one service, `github-egress-proxy`,
and one network:

- The proxy runs `container/egress_proxy.py`, a small standard-library asyncio CONNECT proxy, on
  the **same pinned Python base image digest** as `PYTHON_BASE` in `container/Containerfile`. No
  new third-party image or package is added. The script is bind-mounted read-only.
- It sits on the existing internal `private` network and on a second, non-internal
  `github-egress` network. It publishes no host port.
- It's hardened like the Luna service: UID `65532:65532`, read-only root, all capabilities
  dropped, `no-new-privileges`, and PID, memory and CPU limits.
- The Luna service itself stays on `private` only. The override sets `HTTPS_PROXY` and
  `https_proxy` to `http://github-egress-proxy:3128`, and `NO_PROXY`/`no_proxy` to
  `127.0.0.1,localhost,::1`. `HTTP_PROXY` is deliberately unset.

**What the proxy permits.** Exactly two tunnels:

- `CONNECT api.github.com:443` (the GitHub App reads)
- `CONNECT github.com:443` (Git over HTTPS, for example `git clone https://github.com/...`)

Everything else is refused before any upstream connection is opened:

- Any other host, including other `*.github.com` names and IP literals: `403`.
- Any other port: `403`.
- Any method other than `CONNECT`, and absolute-form or origin-form requests such as
  `GET https://api.github.com/...`: `405`.
- A malformed `CONNECT` target (a scheme, a path, userinfo, brackets or no port), or a request
  head over 8 KiB: `400`, or the connection is closed.
- An allowed name that resolves only to a loopback, private or link-local address: `502`.

The proxy logs one line per request, `allowed host:port` or `denied host:port` (`denied
invalid-request` when there's no well-formed target). It never logs headers or tunnel bytes, and
it can't see the token, which travels inside TLS. Luna's HTTP client honours the standard proxy
variables for HTTPS origins and still refuses redirects and non-HTTPS origins. Git honours
`https_proxy` too.

**Turn it on.** Add the override as a second `--file` to every `config`, `up`, `stop` and `down`
command for that deployment:

```sh
podman compose --env-file "$DEPLOY_ROOT/.env" \
  --file plugins/luna-factory/container/compose.yaml \
  --file plugins/luna-factory/container/compose.github-egress.yaml \
  config --quiet
podman compose --env-file "$DEPLOY_ROOT/.env" \
  --file plugins/luna-factory/container/compose.yaml \
  --file plugins/luna-factory/container/compose.github-egress.yaml \
  up --detach --force-recreate --wait --wait-timeout 60
podman compose --env-file "$DEPLOY_ROOT/.env" \
  --file plugins/luna-factory/container/compose.yaml \
  --file plugins/luna-factory/container/compose.github-egress.yaml \
  logs github-egress-proxy
```

- It combines with other overrides, such as `compose.planning-canary.yaml`; list
  `compose.yaml` first.
- The proxy script path is relative to the compose files, so `egress_proxy.py` must sit next to
  `compose.github-egress.yaml`. If a deployment snapshots the compose files into its own
  directory (the dogfood preview copies only `compose.yaml` and `compose.planning-canary.yaml`),
  copy `compose.github-egress.yaml` **and** `egress_proxy.py` there too, and add the extra
  `--file`. The script must stay world-readable (mode `0644`), because the proxy runs as UID 65532.
- The published OCI image doesn't include any compose file or the proxy. Egress is purely a
  deployment choice, and the image fingerprint doesn't change.
- **Turn it off** by recreating the service without the override, then removing the leftover
  proxy container with `podman compose ... --file compose.yaml --file compose.github-egress.yaml
  down` before the plain `up`, or with `up --remove-orphans`.

**Option B (not chosen, still possible).** Configure `github_app` only on a host-run
`luna-factoryd`, which already has the network, and leave `github_app` unset in the OCI
`operator.json`. The OCI container then stays fully internal and keeps reporting
`github_app_not_configured`.

## `inspect_factory_issue_graph` (#76)

Input: `{repository: "owner/repo", parent: <issue number>, repository_alias?}`. Read-only, model
and app. `repository_alias` is needed only when more than one approved Luna repository has a
remote naming the same GitHub repository; otherwise the single match is used. The API base, key
path and credentials are operator configuration only and can't be passed as arguments.

It reads:

- The parent issue.
- Its sub-issues, via the GitHub sub-issues API: 25 per page, at most two pages.
- For each candidate, its **blocked-by** relations from the issue dependencies API. These are
  skipped when GitHub's `issue_dependencies_summary` reports none.
- **Task-list references** (`- [ ] #12`, `owner/repo#3`, issue URLs) in the parent body, within
  the same repository. At most 16 are fetched.
- **Documented dependencies** in each candidate body: references after "blocked by", "blocked
  on" or "depends on", and list items under a "Dependencies" or "Blocked by" heading. These are
  parsed prose, not GitHub relations.

Everything returned was fetched by Luna with the GitHub App, so the result and every node,
parent, acceptance candidate, external dependency and cross-repository reference carry
`provenance: "github_app"`. Caller-supplied metadata is
never labelled that way.

It returns:

- **`status`.** `complete` only when every page, relation and body was read in full. Any
  truncation, page limit, missing dependencies API, short dependency page, a sub-issue list
  shorter than GitHub's own `sub_issues_summary.total`, cut body or unrecognized item makes it
  `incomplete`, never `complete`. `unavailable` and `ineligible`
  carry a `reason`.
- **`graph_repository`.** `{alias, identity}`: the approved alias and the same opaque local
  identity `create_factory_graph` reports as `graph.repository.identity`. Never a path.
- **`forge_repository`.** `{provider: "github", repository: "owner/repo" (lowercase),
  repository_id, node_id}`.
- **`nodes`.** At most 32, open issues only, `id: "issue-<n>"`, with `title`, `dependencies`
  (only edges between candidates) and `relation` (`sub_issue` or `task_list`). Each also has:
  - `derivation`: `native` for GitHub sub-issues, `parsed` for task-list references.
  - `dependency_evidence`: per dependency, `{node_id, native, documented, derivation, status}`,
    where `status` is `native` (GitHub records it, `derivation: "native"`) or
    `documented_not_native` (only the issue prose says so, `derivation: "parsed"`). An absent GitHub `blocked_by` record never erases a documented dependency.
  - `forge`: the forge identity `{provider: "github", repository: "owner/repo" (lowercase),
    number, node_id}`, and `forge_key`: `github:owner/repo#<number>`.
  - `source`: the physical graph binding, kept apart from the forge identity:
    - `provider`: `"github"`.
    - `repository_id`: `graph_repository.identity`.
    - `item_id`: `"<numeric repository id>:<issue node id>"`.
    - `revision`: `sha256:` of the bounded issue fields (number, node ID, title, state and the
      first 64 KiB of the body).
    - `display`: `{number, url}`.
- **`acceptance_candidates`.** List items under an "Acceptance" heading in the parent or a
  candidate body, labelled `derived_from_issue` with `derivation: "parsed"`. Text is redacted with the same `safe_summary`
  rule as other summaries: items that look like credentials are dropped.
- **`cycles`.** Strongly connected dependency groups, each `status: "rejected"`. Edges are never
  dropped silently. `import.ready` is false until the user decides which edge to break.
- **`external_dependencies`.** Blockers in the same repository that aren't candidates, for
  example closed issues. Each has `derivation` and `status` (`native`, or `documented_not_native`
  with `github_state: null`). Not imported.
- **`cross_repository`.** Sub-issues, task-list references, blockers and documented
  dependencies in other repositories, each with `derivation` (`native` for sub-issues and
  `blocked_by`, `parsed` for task-list and prose references). Reported, never imported.
- **`omitted`.** Closed issues, pull requests, deleted or moved issues (`issue_unavailable`,
  `issue_moved`) and anything over a limit.
- **`truncated`.** Flags for `sub_issues`, `task_list`, `dependencies`, `nodes`, `acceptance`,
  `bodies`, `reported` (a reporting list overflowed) and `unrecognized`. Any flag means
  `status: "incomplete"` and the `results_incomplete` decision.
- **`eligibility`.** `{eligible, allowed_by_github_app, approved_aliases, reasons}`.
- **`import`.** `{ready, blockers, decisions_needed, steps, repository_id,
  confirmation: "explicit_user_confirmation_required"}`.

**"luna yolo owner/repo#N"** means:

1. ChatGPT calls `inspect_factory_issue_graph`.
2. It summarises the nodes, cycles, external and cross-repository references, and derived
   acceptance, and it names the decisions needed.
3. It then proposes the import:
   1. `create_factory_graph` with `repository: graph_repository.alias`, with acceptance the user
      confirms.
   2. `propose_factory_change` with `import_candidates`. Each source is copied unchanged: it is
      already bound to `graph.repository.identity`. Parsed task-list nodes and
      `documented_not_native` dependencies are named as decisions for the user to confirm.
   3. After the user confirms, `apply_factory_change`.

It's never an implicit apply. The existing graph rules still hold:

- `foreign_graph_source` when `repository_id` isn't the graph identity.
- `duplicate_graph_source` when the same GitHub item is imported again, at any revision.
- Exact retries replay.

## `read_factory_delivery` (#78)

Input: `{run_id}`. Read-only, model and app.

It reads graph nodes whose source provider is `github`. The node's GitHub repository is resolved
from the run's approved repository remote, intersected with the allowlist. The numeric repository
ID in `item_id` must match the token's repository, otherwise: `source_repository_mismatch`.

There is one GraphQL query per node: `node(id)` on the issue, with its `closedByPullRequestsReferences`
(up to 5, including closed). For each pull request it returns:

- `state`: `open`, `closed` or `merged`.
- `draft`, `head_sha` and `review_decision` (GitHub's computed decision).
- `diff`: `{files_changed, additions, deletions}`.
- `checks`:
  - `rollup`: GitHub's combined state.
  - Up to 25 contexts, split into `runs` (name, status, conclusion, `started_at`, `completed_at`,
    and a bounded, redacted title or summary) and `statuses`.
- `ready_for_review`.
- `merge_authority: false`.
- `observed_at` and `reported_by: "github"`.

The result also carries `proof: "none"` and `merge_capability: "none"`.

- **Ready for review** means:
  - the PR is open,
  - it isn't a draft,
  - GitHub's combined rollup is `success`.

  The rollup covers every reported check, so it's stricter than "required checks green". Reading
  which checks are *required* needs administration permission, which the app deliberately lacks.
  It implies nothing about merge. There's no merge capability, and "Ready to integrate" stays a
  separate, unimplemented state (#81).
- **Bounded polling.** Each node is fetched at most once per 60 seconds, including after a
  failure. Each call allows at most 16 node fetches, 24 requests and 30 seconds, and nodes beyond
  that are `deferred`. The cache is in memory and is bounded to 512 entries. It's not written to
  SQLite, so a restart forgets it, and it can never enter control, criteria or presentation.
- **Freshness.** Each node is `fresh`, `cached` or `stale`:
  - `stale` keeps the last observation and its `observed_at` after a failed refresh.
  - `unavailable` and `deferred` carry a stable `reason`.

  The workbench computes the age from the server's read time.
- **Possible gap.** If GitHub requires `contents: read` for commit rollups through GraphQL,
  rollups come back empty and the node is marked `partial`. Delivery reads deliberately don't
  request `contents`; only the clone token does. The live check below shows which case applies.

## Bounds

| Limit | Value |
| --- | --- |
| Request timeout / connect timeout / per-call deadline | 10 s / 5 s / 30 s |
| Response size | 2 MiB, streamed and checked |
| Redirects | None followed (`github_redirect_refused`); server-supplied `Link` URLs are never followed |
| Intake requests per call | 64 |
| Sub-issue pages | 2 × 25 |
| Task-list fetches / candidate nodes / reported items | 16 / 32 / 64 |
| Acceptance candidates | 8 per issue, 64 total, 1000 chars each |
| Delivery fetches per call / requests per call | 16 / 24 |
| Delivery minimum interval per node | 60 s |
| Pull requests per node / check contexts per PR | 5 / 25 |
| Rate limits | `403`/`429` with `x-ratelimit-remaining: 0`, `retry-after` or GraphQL `RATE_LIMITED` become `rate_limited` with `retry_at`, capped at one hour; no request is sent before `retry_at` |

## Reasons

| Reason | Meaning |
| --- | --- |
| `github_app_not_configured` | No `github_app` block. Default. |
| `github_app_config_invalid`, `github_client_unavailable` | The block failed validation at use, or the HTTPS client couldn't be built |
| `github_app_key_unreadable`, `github_app_key_not_regular_file`, `github_app_key_symlinked`, `github_app_key_permissions_too_open`, `github_app_key_invalid`, `github_app_key_format_unsupported` | Fix the key file (see step 2) |
| `repository_not_in_github_app_allowlist`, `repository_not_approved_in_luna`, `repository_alias_required`, `repository_alias_not_bound_to_github_repository`, `repository_identity_unavailable` | Ineligible. No request was made |
| `github_unreachable`, `github_timeout` | No route to GitHub, for example the OCI container without the egress override (see Egress) |
| `rate_limited` | Wait until `retry_at` |
| `github_app_not_installed`, `github_installation_mismatch`, `github_app_not_read_only`, `github_token_scope_mismatch` | Installation or permission problem. Fix it in the app settings |
| `github_authentication_failed`, `github_permission_denied`, `github_not_found`, `github_gone`, `github_redirect_refused`, `github_service_unavailable`, `github_invalid_response`, `github_response_too_large` | Request-level failure |
| `github_connect_not_enabled`, `local_create_not_enabled` | The operator flag is off. Nothing was done |
| `github_contents_permission_missing`, `github_installation_ambiguous` | Add Contents: read to the app, or pin `installation_id` when the app has more than one installation |
| `workspace_path_conflict`, `repository_alias_conflict`, `idempotency_conflict`, `workspace_repository_unavailable` | Something else already holds the path or alias, or the key was reused for another input. Nothing was changed |
| `github_clone_failed`, `github_clone_timeout`, `clone_too_large`, `github_clone_credential_persisted`, `local_repository_create_failed` | Clone or init failed. The staging directory is removed on error, timeout, panic, or cancellation |
| `parent_issue_unavailable`, `parent_is_pull_request`, `parent_issue_moved`, `issue_unavailable`, `source_repository_mismatch`, `source_not_an_issue`, `unrecognized_github_item_id`, `no_github_sources`, `polling_budget_deferred` | Item-level outcome |

The UI maps these to plain sentences and never shows the raw code.

## Verification

- Recorded fixtures only. `server/tests/github_app.rs` runs a fake GitHub API on loopback.
  - Shapes come from read-only `gh api` calls against joshyorko/plugins: issue #67's sub-issues
    and PR #68's rollup, in `server/tests/fixtures/github/`.
  - Throwaway RSA keys are generated per test run with `openssl`, and none is committed.
  - It covers JWT claims, single-repository token bodies, token caching and expiry, pagination
    limits, sub-issues, task lists, cycles, cross-repository and deleted issues, revision changes
    and idempotent re-import, rate limiting, the unconfigured, unreachable, unsafe-key, mismatch
    and write-permission states, redaction, and the contract that GitHub "success" never changes
    criteria, presentation result, actions or attention.
  - Workspaces: installation listing and pagination, connected marking, `owner/*` allowlists,
    typed disabled reasons, `contents: read` gating, clones from a local bare repository (a
    debug-build, loopback-only stand-in for GitHub's git endpoint) with a clean remote and no
    credential in `.git/config` or any output, path conflicts and adoption, replay, greenfield
    creation, approval and revocation by flag, and that nothing creates a run or claim. A unit
    test pins that the clone token is never on `git`'s argv.
- Opt-in live check, run by the integrator. It's read-only, uses a disposable in-process server
  and prints only counts and statuses:
  ```sh
  cd plugins/luna-factory/server
  LUNA_GITHUB_LIVE=1 LUNA_GITHUB_KEY=/absolute/path/to/luna-github-app.pem \
    cargo test --locked --test github_live -- --ignored --nocapture
  ```
  It needs network access to `api.github.com` from where it runs, which means a host shell. It
  never prints the key, the JWT or tokens.

## Workspaces: connect or create a repository

Off by default. It lets the user open Luna, pick a repository (one the GitHub App can see,
or a brand new local one) and plan in it, without a separate approval step.

**Owner actions.**

1. In the app's settings, add the repository permission **Contents: read**, then accept the
   updated permissions on the installation. Nobody else changes the app or its key.
2. Set `workspaces` in `operator.json`. The root must be an existing, absolute, canonical
   directory outside the state directory, and the service user must be able to write it.
   ```json
   "workspaces": {
     "root": "/var/lib/luna-workspaces",
     "connect_github": true,
     "create_local": true,
     "max_clone_bytes": 2147483648
   }
   ```
   Both flags default to `false`. Turning a flag on is the operator's approval for
   repositories connected or created that way; turning it off withdraws that approval
   (the directories stay on disk). `max_clone_bytes` is optional, defaults to 2 GiB,
   and accepts values from 1 MiB through 64 GiB. `capabilities.workspaces` reports only
   the two flags.
3. Optionally widen `github_app.allowed_repositories` to `"joshyorko/*"`.
4. Restart the service.

**What happens.**

- `list_factory_github_repositories {cursor?}` reads `GET /installation/repositories`
  (100 per page, at most 20 pages, cursor `page:<n>`) with the metadata-only token and marks
  each entry `connected_alias` (an approved alias's remote names it), `connectable`
  (allowlisted, the installation has `contents: read`, not yet connected) or
  `blocked_reason`. The installation is the pinned `installation_id`, or the app's only
  installation (`github_installation_ambiguous` otherwise).
- `connect_factory_github_repository {repository, idempotency_key}`:
  - checks the flag, the allowlist and the read-only installation before cloning;
  - mints a token narrowed to that repository with `contents: read`;
  - runs `git clone --depth 1 --single-branch --no-tags` of the default branch into a
    staging directory, then renames it to `<root>/<owner>__<repo>` (lowercase).
  The token reaches `git` only through `GIT_CONFIG_COUNT`/`GIT_CONFIG_KEY_n`/`GIT_CONFIG_VALUE_n`
  as an `http.extraHeader`: never on argv, never in `.git/config`, never in a log, error or
  tool result. `git` runs with no system or global config, no prompts, no hooks, redirects
  off and only `https` allowed. Afterwards `origin` is `https://github.com/owner/repo.git`
  and `.git/config` is checked to hold no credential. An existing directory at the target is
  refused (`workspace_path_conflict`) unless SQLite records that Luna created that exact
  directory. Recorded directories are checked for unchanged device/inode, the expected plain
  HTTPS origin, safe local Git config, and hooks containing only sample files. Matching origin
  text alone never authorizes adoption. Symlinks are never followed. Clones are staged inside
  the workspace root, monitored against `max_clone_bytes`, and atomically renamed only after
  rechecking the root identity.
- Connecting a repository is supported only on Linux. Luna opens and verifies the workspace root once, creates staging through that directory descriptor, runs Git after `fchdir` into the pinned staging descriptor, and publishes with a no-replace rename relative to the pinned root. Replacing the configured root path during token minting cannot redirect clone writes.
- Every file is hard-capped at `max_clone_bytes`; the total is checked every 100 ms and the clone is stopped when it exceeds the limit, so the total can overshoot by what git writes in one interval. A kernel `RLIMIT_FSIZE` failure is reported as `clone_too_large`.
- `create_factory_local_repository {name, idempotency_key}` runs `git init` on `main` with
  one empty commit at `<root>/<name>`. No GitHub call. On Linux, local creation and
  connection both use private staging under a pinned workspace root. Git works in
  the original directory even if it moves. Publication checks the staging identity
  and refuses existing destinations. Cleanup leaves replacement directories alone.
- Either way the repository becomes an approved alias (the repository name, or
  `owner-repo` when that is taken) with `max_finish: local_candidate` and provenance
  `github_app_installation` or `local_create`, recorded in the ledger's
  `workspace_repositories` table. It shows up at once in `capabilities.repositories`, the
  workbench and every tool that takes an approved repository.
- Nothing is pushed, branched or opened on GitHub. Nothing starts a run, takes a claim,
  dispatches native work or qualifies execution (#71).

## Not supported in this slice

- Webhooks.
- Persisted telemetry.
- GHES path-prefixed APIs.
- PKCS#8 or encrypted keys.
- Required-check configuration.
- The "protected-path hits" idea from #76's scope: there is no protected-path policy source to
  check against yet.
- Any write to GitHub.
