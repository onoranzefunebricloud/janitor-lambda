# Lambda API throttling remediation plan

## Production evidence

- Window: 2026-08-12 08:12:52–14:12:52 UTC.
- The hourly job ran 16 times and failed 13 times with `TooManyRequestsException: Rate exceeded`.
- Lambda asynchronous retries explain why an hourly schedule produced more than six invocations after repeated failures.
- The account currently contains 248 Lambda functions and about 1.04 GB of versioned code.
- The implementation requests `ListFunctions` in pages of 10 and then calls `ListAliases` and `ListVersionsByFunction` for every function without pacing. Production logs show calls only 30–80 ms apart.
- The deployed function uses Node.js 10 and AWS SDK for JavaScript v2 from 2018. Both are obsolete; the repository region also says `us-east-1` while the authoritative stack and function run in `eu-central-1`.
- The old deletion rule removes every unaliased version, leaving no deliberate rollback version and ignoring weighted alias targets.

## Root cause

The cleaner creates a burst of hundreds of Lambda control-plane requests. A throttle aborts the entire invocation, which triggers asynchronous retries and repeats part of the scan. Small pages amplify the number of calls and the 60 second timeout leaves little room for backoff.

## Implementation

1. Move to Node.js 22, keep the non-authenticated Serverless Framework 3 release path and use the modular AWS SDK for JavaScript v3.
2. Use pages of 50 and keep all control-plane calls sequential.
3. Enforce a 200 ms minimum delay between requests and configure standard SDK retries with eight maximum attempts.
4. Increase the function timeout to 15 minutes and reserve concurrency `1`, so pacing and retry cannot overlap another cleanup.
5. Run every six hours instead of hourly; current code storage is far below the account limit.
6. Preserve `$LATEST`, all primary and weighted alias targets, and two recent unaliased rollback versions.
7. Treat resource conflicts and functions deleted during a scan as safe skips; propagate other failures so monitoring remains meaningful.
8. Replace verbose per-function/version dumps with one structured summary.

## Validation

- Unit tests cover pagination, request pacing, weighted aliases and rollback retention.
- Run `npm test`, syntax checks and Prettier.
- Package the PROD stack with `ofcprod` and inspect runtime, region, timeout, schedule, reserved concurrency, retry environment and least-privilege action list.

## Rollout checks

- Deploy to the existing `janitor-lambda-prod` stack in `eu-central-1`.
- Invoke once through the normal schedule or a controlled read-only/dry-run extension before enabling deletion if the deployment process supports it.
- Confirm one successful invocation, no `TooManyRequestsException`, and a structured completion summary.
- Confirm aliased, weighted and two recent unaliased versions remain on sampled functions.
- Watch the next scheduled execution before considering the remediation complete.
