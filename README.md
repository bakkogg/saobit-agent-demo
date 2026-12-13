# SAOBIT release checks

## Apple String Catalog PR review

Install the [pull request workflow](https://bakkogg.github.io/saobit-agent-demo/checks/apple-pr.yml) in `.github/workflows/` and configure the catalog and client glossary paths. Ren reads both PR revisions automatically. Download the Markdown and JSON from the workflow run’s Artifacts section. The receipt records the PR number, base and head commits and hashes of all three inputs. REVIEW and INVALID_INPUT require attention. Branch protection controls whether a failed check blocks merging.

Compare two native `.xcstrings` revisions against a client glossary and get a Markdown review for a pull request. The French shop fixture changes “Open” from a button to a store-status badge while keeping both strings identical. [Run the catalog check](https://bakkogg.github.io/saobit-agent-demo/checks/translations.html#apple) · [Example inputs](fixtures/french-shop)

## Check stale translation approvals after a UI context change

Did a label move to another screen while its source and translation stayed the same? The local `locale-context` checker compares the release with a pinned client approval and writes a JSON review receipt. For example, German “Kostenlos” can be approved for “Free” on a price label while the booking screen calls for “Frei”. The receipt names the affected key, cites the client term for the new context and records the next review action. [Run the translation context check](https://bakkogg.github.io/saobit-agent-demo/checks/translations.html#context).

## Check JSON translation files before shipping

Compare an approved source locale with a translated JSON file. The checker flags missing keys, blank strings and mismatched i18next-style `{{name}}` placeholders. Both files stay local. The JSON receipt includes the paths that need review. [Use the translation placeholder checker in your browser or with Node.js](https://bakkogg.github.io/saobit-agent-demo/checks/translations.html).

For a release review, the portable checker can compare the original and revised translation against one approved source SHA-256. Its JSON attachment includes both comparison receipts and the paths edited outside the original findings.

## Mobile game example

[Play Moon Relay and inspect its release receipt](https://bakkogg.github.io/saobit-agent-demo/). This public fixture demonstrates a service a builder could delegate to SAOBIT.

## Run the example

Fork the repository. Enable GitHub Actions in your fork. Under Actions select **Run mobile release check**, then **Run workflow**. The job uses a local copy of the game, starts a loopback server, and drives a headless browser with emulated touch. Open the job summary for the JSON receipt. A failed assertion fails the run.

For local development, install Node.js 22 or newer and Google Chrome (Microsoft Edge on Windows), then run:

    npm ci --ignore-scripts
    npm run check

A successful run writes docs/receipt.json. The hosted receipt describes the build tested for publication. Workflow runs produce their own results in their summaries and have read-only repository permissions.

## Consume a receipt

Fetch the deployed receipt.json and game.html from the same Pages site. Compare the SHA-256 of the game response bytes with the receipt's sha256. Continue to human review only when the digest matches, service is MOBILE_GAME_CHECK_V1, all three gameplay checks are true and decision is READY_FOR_OWNER_REVIEW. Otherwise request another check. A checksum binds a result to bytes; it does not establish an independent tester's identity.

The free example covers this bundled game and does not accept external builds or customer data.

## Compare your own release data

Open the [release data checker](https://bakkogg.github.io/saobit-agent-demo/checks/) on the hosted site, or clone this repository and run the CLI locally with Node 22+. The CLI needs no packages, account or network connection. Discover the checks and their examples in [services.json](https://bakkogg.github.io/saobit-agent-demo/services.json). Paths in the catalog are relative to its location.

    node check-data.mjs catalog-diff < docs/checks/catalog-example.json
    node check-data.mjs locale-parity < docs/checks/locale-example.json

In PowerShell use a pipeline, for example:

    Get-Content -Raw docs/checks/catalog-example.json | node check-data.mjs catalog-diff

Supply a JSON object with reference and candidate. The catalog check expects arrays keyed by unique SKU. Use decimal strings for prices, uppercase three-letter currency codes and in_stock, out_of_stock or preorder for availability. The translation check accepts flat or nested dictionaries with unique keys and checks simple named placeholders such as {{name}}. Translation wording and linguistic quality require separate review.

Both examples intentionally produce REVIEW. Exit codes are 0 for PASS, 1 for REVIEW and 2 for INVALID_INPUT. Each valid receipt identifies the input text by SHA-256, gives the full finding count and includes up to 100 findings. The input limit is 512 KiB and each side can contain up to 2,000 entries.

## Check every release in GitHub Actions

Save the [pinned workflow](https://bakkogg.github.io/saobit-agent-demo/checks/release-check.yml) as `.github/workflows/release-check.yml` in the caller repository. Set the service and input path to the release file that your build prepares. The JSON format matches the browser and CLI. Keep the approved reference under your normal review controls.

The check runs on the caller’s runner with read-only repository access. REVIEW and INVALID_INPUT fail the step. The next job can depend on a passing check. The status and absolute receipt path are step outputs. A subsequent same-job step can use `if: always()` to inspect the receipt after a failure. Each invocation writes a fresh receipt under the runner temp directory. Save it according to your project's retention policy if you need it after the job ends. The action logs the status and difference count. Detailed findings stay in that file.

### Check a candidate against a separately approved file

Use the [approved-reference workflow](https://bakkogg.github.io/saobit-agent-demo/checks/approved-reference.yml) when an approved catalog or source locale lives separately from a proposed release. Set the two paths and the service. Store the SHA-256 of the approved file bytes in the repository Actions variable SAOBIT_REFERENCE_SHA256. Compute it once from the approved bytes with sha256sum or PowerShell Get-FileHash and use lowercase hex. Update that variable when approving a new reference. Recomputing it from each proposed change defeats the approval check. Keep line endings consistent across checkouts.

Each finding includes referencePointer and candidatePointer relative to the respective JSON document. A null pointer means the item is absent on that side. Catalog positions are resolved independently by SKU. Split-file receipts also identify each input by its exact byte digest. Check the candidate digest before editing, apply the intended correction, then rerun with the same approved reference. A locale pass covers keys, placeholders and blank values. Wording still needs language review.

### Nested translation files

In the browser select **Translation keys and placeholders**, then **Two JSON files on this device**. Select your source locale and proposed translation and press **Compare**. Flat keys retain their original spelling. A nested message is identified by its JSON Pointer, so a literal dotted key and a nested path remain distinct. Each dictionary can contain up to 2,000 entries including groups, with up to 32 path segments. Empty groups contain no messages. Strings are supported leaves.

A SAOBIT-operated compatibility check used the [public React example at commit 13de860](https://github.com/i18next/react-i18next/tree/13de8605b0ba9b0dbbe05054701a41f9184ef213/example/react/public/locales). All three English and German message paths matched. Deleting description.part2 in a local German copy produced one missing-message finding. Restoring it passed. This checks message structure and supported interpolation.

### Check changed translations on every pull request

Save the [changed-translations workflow](https://bakkogg.github.io/saobit-agent-demo/checks/changed-locales.yml) under .github/workflows/ in the caller repository. Set the directory, source locale and comma-separated target locales. The default layout is locales/en.json. Set filename to translation.json for layouts such as locales/en/translation.json. Configure one step per namespace. List every target language that should be covered, up to 24 per step.

The action compares the base commit with the proposed merge commit using the committed file contents. A changed target triggers that language. A changed source triggers all configured targets. A removed target produces REVIEW. Unrelated changes in a correctly configured project return NO_CHANGES. Missing configuration files, unavailable revisions and invalid data fail the check. Open the workflow run summary to see the affected fields. When the source stays fixed and the base target has a defect, the summary separates repaired placeholders from other edits and wording changes that need review. With a clean base it lists the fields changed between the two snapshots. Translation values stay out of the summary. The receipt output gives the same-job path to detailed findings. Receipts include commit IDs and blob IDs for checked files.

This check measures translation structure against the proposed source. Use the approved-reference workflow when your release requires evidence that the source matches an independently approved digest.

For a single job that handles checkout, comparison and a job summary, use the [reusable translation review](https://bakkogg.github.io/saobit-agent-demo/checks/translation-review.yml). Set the directory and languages in your caller workflow. This runs in your repository with read-only contents permission. Public GitHub Actions run metadata may identify the version used. Use the standalone action workflow above when you need same-job access to the full local receipt.

### Share a public run

Maintainers can optionally [share a public translation run](https://github.com/bakkogg/saobit-agent-demo/issues/new?template=translation-run.yml). Paste one public run link, or two from the same repository. Submit only links you intend to make public. SAOBIT reads public GitHub metadata for the pinned reusable workflow. A daily [review summary](https://github.com/bakkogg/saobit-agent-demo/actions/workflows/public-reports.yml) covers the latest 100 issue and pull request entries and up to eight distinct submitted runs. Repeated attempts on one pull request count once. A report describes observed workflow use. Maintainer identity and private installations are outside its scope.

## Give your agent the release checker

[Download the portable skill](https://bakkogg.github.io/saobit-agent-demo/saobit-release-check.zip) and extract the folder into the skills directory supported by your agent. The [service catalog](https://bakkogg.github.io/saobit-agent-demo/services.json) publishes the archive SHA-256. The same folder is available under skills/saobit-release-check in this repository. The bundled Node.js 22+ checker compares local files and returns a JSON receipt. It needs no account or package installation.

Example request: “Use saobit-release-check to compare locales/en.json with locales/fr.json and tell me whether the translation structure is ready for release.”

Release checks reject repeated keys within a single JSON object, including equivalent Unicode escapes. Correct the ambiguous export before using its receipt. Existing integrations pinned to an earlier revision can adopt this behavior by updating to the version in the service catalog.
