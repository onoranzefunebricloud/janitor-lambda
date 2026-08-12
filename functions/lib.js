"use strict";

const {
  DeleteFunctionCommand,
  LambdaClient,
  ListAliasesCommand,
  ListFunctionsCommand,
  ListVersionsByFunctionCommand,
} = require("@aws-sdk/client-lambda");

const DEFAULT_PAGE_SIZE = 50;
const DEFAULT_REQUEST_INTERVAL_MS = 200;
const DEFAULT_RETAIN_UNALIASED_VERSIONS = 2;
const DEFAULT_MAX_ATTEMPTS = 8;

const readNonNegativeInteger = (value, fallback) => {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed >= 0 ? parsed : fallback;
};

const readPositiveInteger = (value, fallback) => {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
};

const createLambdaClient = () =>
  new LambdaClient({
    maxAttempts: readPositiveInteger(
      process.env.AWS_MAX_ATTEMPTS,
      DEFAULT_MAX_ATTEMPTS,
    ),
    retryMode: process.env.AWS_RETRY_MODE || "standard",
  });

const defaultSleep = (milliseconds) =>
  new Promise((resolve) => setTimeout(resolve, milliseconds));

const createPacedSender = ({
  client,
  requestIntervalMs = DEFAULT_REQUEST_INTERVAL_MS,
  sleep = defaultSleep,
}) => {
  let requestSent = false;

  return async (command) => {
    if (requestSent && requestIntervalMs > 0) {
      await sleep(requestIntervalMs);
    }

    requestSent = true;
    return client.send(command);
  };
};

const collectPages = async ({ createCommand, getItems, send }) => {
  const items = [];
  let marker;

  do {
    const response = await send(
      createCommand({ Marker: marker, MaxItems: DEFAULT_PAGE_SIZE }),
    );
    items.push(...getItems(response));
    marker = response.NextMarker;
  } while (marker);

  return items;
};

const listFunctions = (send) =>
  collectPages({
    createCommand: (input) => new ListFunctionsCommand(input),
    getItems: (response) => response.Functions || [],
    send,
  });

const listVersions = (send, functionName) =>
  collectPages({
    createCommand: (input) =>
      new ListVersionsByFunctionCommand({
        ...input,
        FunctionName: functionName,
      }),
    getItems: (response) => response.Versions || [],
    send,
  });

const listAliases = (send, functionName) =>
  collectPages({
    createCommand: (input) =>
      new ListAliasesCommand({ ...input, FunctionName: functionName }),
    getItems: (response) => response.Aliases || [],
    send,
  });

const getAliasedVersions = (aliases) => {
  const versions = new Set();

  for (const alias of aliases) {
    if (alias.FunctionVersion) {
      versions.add(alias.FunctionVersion);
    }

    for (const version of Object.keys(
      (alias.RoutingConfig && alias.RoutingConfig.AdditionalVersionWeights) ||
        {},
    )) {
      versions.add(version);
    }
  }

  return versions;
};

const selectVersionsToDelete = ({
  aliases,
  retainUnaliasedVersions,
  versions,
}) => {
  const aliasedVersions = getAliasedVersions(aliases);
  const unaliasedVersions = versions
    .map(({ Version }) => Version)
    .filter(
      (version) =>
        version && version !== "$LATEST" && !aliasedVersions.has(version),
    )
    .sort((left, right) => Number(right) - Number(left));

  return unaliasedVersions.slice(retainUnaliasedVersions);
};

const cleanFunction = async ({
  functionName,
  logger,
  retainUnaliasedVersions,
  send,
}) => {
  let aliases;
  let versions;

  try {
    aliases = await listAliases(send, functionName);
    versions = await listVersions(send, functionName);
  } catch (err) {
    if (err.name === "ResourceNotFoundException") {
      logger.warn({ functionName }, "Function disappeared during cleanup");
      return { deleted: 0, skipped: 1 };
    }
    throw err;
  }

  const versionsToDelete = selectVersionsToDelete({
    aliases,
    retainUnaliasedVersions,
    versions,
  });
  let deleted = 0;
  let skipped = 0;

  for (const version of versionsToDelete) {
    try {
      await send(
        new DeleteFunctionCommand({
          FunctionName: functionName,
          Qualifier: version,
        }),
      );
      deleted += 1;
    } catch (err) {
      if (
        ["ResourceConflictException", "ResourceNotFoundException"].includes(
          err.name,
        )
      ) {
        skipped += 1;
        logger.warn(
          { errorName: err.name, functionName, version },
          "Version could not be deleted safely",
        );
        continue;
      }
      throw err;
    }
  }

  return { deleted, skipped };
};

const createJanitor = ({
  client = createLambdaClient(),
  logger = console,
  requestIntervalMs = readNonNegativeInteger(
    process.env.REQUEST_INTERVAL_MS,
    DEFAULT_REQUEST_INTERVAL_MS,
  ),
  retainUnaliasedVersions = readNonNegativeInteger(
    process.env.RETAIN_UNALIASED_VERSIONS,
    DEFAULT_RETAIN_UNALIASED_VERSIONS,
  ),
  sleep = defaultSleep,
} = {}) => {
  const send = createPacedSender({ client, requestIntervalMs, sleep });

  return async () => {
    const functions = await listFunctions(send);
    const summary = {
      functionsScanned: 0,
      functionsSkipped: 0,
      versionsDeleted: 0,
      versionsSkipped: 0,
    };

    for (const fn of functions) {
      if (!fn.FunctionArn) {
        continue;
      }

      const result = await cleanFunction({
        functionName: fn.FunctionArn,
        logger,
        retainUnaliasedVersions,
        send,
      });
      summary.functionsScanned += 1;
      summary.functionsSkipped += result.skipped > 0 ? 1 : 0;
      summary.versionsDeleted += result.deleted;
      summary.versionsSkipped += result.skipped;
    }

    logger.info(summary, "Lambda version cleanup completed");
    return summary;
  };
};

const clean = createJanitor();

module.exports = {
  clean,
  createJanitor,
  createLambdaClient,
  createPacedSender,
  getAliasedVersions,
  selectVersionsToDelete,
};
