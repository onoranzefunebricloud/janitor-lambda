"use strict";

const assert = require("node:assert/strict");
const { describe, it } = require("node:test");
const {
  DeleteFunctionCommand,
  ListAliasesCommand,
  ListFunctionsCommand,
  ListVersionsByFunctionCommand,
} = require("@aws-sdk/client-lambda");
const {
  createJanitor,
  createPacedSender,
  getAliasedVersions,
  selectVersionsToDelete,
} = require("../functions/lib");

const logger = { info() {}, warn() {} };

describe("version safety", () => {
  it("protects primary and weighted alias versions", () => {
    assert.deepEqual(
      getAliasedVersions([
        {
          FunctionVersion: "5",
          RoutingConfig: { AdditionalVersionWeights: { 4: 0.1 } },
        },
      ]),
      new Set(["4", "5"]),
    );
  });

  it("keeps aliases and the configured number of recent rollback versions", () => {
    assert.deepEqual(
      selectVersionsToDelete({
        aliases: [
          {
            FunctionVersion: "5",
            RoutingConfig: { AdditionalVersionWeights: { 4: 0.1 } },
          },
        ],
        retainUnaliasedVersions: 2,
        versions: ["$LATEST", "1", "2", "3", "4", "5"].map((Version) => ({
          Version,
        })),
      }),
      ["1"],
    );
  });
});

describe("request pacing", () => {
  it("waits between control-plane calls", async () => {
    const commands = [];
    const sleepCalls = [];
    const send = createPacedSender({
      client: {
        async send(command) {
          commands.push(command);
          return {};
        },
      },
      requestIntervalMs: 200,
      async sleep(milliseconds) {
        sleepCalls.push(milliseconds);
      },
    });

    await send({ operation: "first" });
    await send({ operation: "second" });

    assert.equal(commands.length, 2);
    assert.deepEqual(sleepCalls, [200]);
  });
});

describe("janitor", () => {
  it("paginates and deletes only old unaliased versions", async () => {
    const commands = [];
    const client = {
      async send(command) {
        commands.push(command);

        if (command instanceof ListFunctionsCommand) {
          return {
            Functions: [
              {
                FunctionArn:
                  "arn:aws:lambda:eu-central-1:123456789012:function:example",
              },
            ],
          };
        }
        if (command instanceof ListAliasesCommand) {
          return {
            Aliases: [
              {
                FunctionVersion: "5",
                RoutingConfig: { AdditionalVersionWeights: { 4: 0.1 } },
              },
            ],
          };
        }
        if (command instanceof ListVersionsByFunctionCommand) {
          return {
            Versions: ["$LATEST", "1", "2", "3", "4", "5"].map((Version) => ({
              Version,
            })),
          };
        }
        if (command instanceof DeleteFunctionCommand) {
          return {};
        }
        throw new Error(`Unexpected command: ${command.constructor.name}`);
      },
    };
    const janitor = createJanitor({
      client,
      logger,
      requestIntervalMs: 0,
      retainUnaliasedVersions: 2,
    });

    assert.deepEqual(await janitor(), {
      functionsScanned: 1,
      functionsSkipped: 0,
      versionsDeleted: 1,
      versionsSkipped: 0,
    });

    const deletes = commands.filter(
      (command) => command instanceof DeleteFunctionCommand,
    );
    assert.equal(deletes.length, 1);
    assert.equal(deletes[0].input.Qualifier, "1");
  });

  it("uses every ListFunctions page", async () => {
    const listFunctionsResponses = [
      {
        Functions: [{ FunctionArn: "function:first" }],
        NextMarker: "next-page",
      },
      { Functions: [{ FunctionArn: "function:second" }] },
    ];
    const client = {
      async send(command) {
        if (command instanceof ListFunctionsCommand) {
          return listFunctionsResponses.shift();
        }
        if (command instanceof ListAliasesCommand) {
          return { Aliases: [] };
        }
        if (command instanceof ListVersionsByFunctionCommand) {
          return { Versions: [{ Version: "$LATEST" }] };
        }
        throw new Error(`Unexpected command: ${command.constructor.name}`);
      },
    };
    const janitor = createJanitor({ client, logger, requestIntervalMs: 0 });

    assert.equal((await janitor()).functionsScanned, 2);
  });
});
