> **Repository archiviato il 01/12/2026.** La Lambda è stata dismessa e gli stack `janitor-lambda-prod` e `janitor-lambda-dev` sono stati eliminati. Lo spazio del codice Lambda dell'account è a 0,9 GB su 322 GB, quindi non serve cancellare le versioni vecchie. In produzione girava ancora il codice del 2021 su Node 10, che falliva circa il 90% delle esecuzioni per throttling, e la correzione su `master` non era mai stata deployata. Se un giorno lo spazio tornasse un problema, si può ripartire da qui oppure impostare `versionFunctions: false` nei servizi serverless.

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
