# SAOBIT agent demo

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
