# janitor-lambda

Scheduled Lambda that removes old published Lambda versions in the OFC AWS account.

The cleaner preserves:

- `$LATEST`;
- versions referenced by an alias, including weighted routing versions;
- the newest two unaliased versions per function for rollback.

Control-plane calls are sequential, limited to five requests per second and use the AWS SDK standard retry strategy. The production job runs every six hours with reserved concurrency `1`.

## Validation

```sh
npm test
npm run lint
AWS_PROFILE=ofcprod npm run package:prod -- --aws-profile ofcprod
```

See [the remediation plan](docs/lambda-api-throttling-remediation-plan.md) for production evidence, design and rollout checks.
