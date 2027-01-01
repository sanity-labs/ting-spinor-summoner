# Ting Spinor Summoner

Summon an agent into the ting you're in. Each instance serves one Spinor workspace.

```sh
ting commands spinor summon --in engineering \
  --name Orca --description "Spinor maintainer" \
  --prompt "Take care of the /projects/spinor board."
```

The name, description and prompt are all optional. Run
`ting commands spinor summon --help` for the command published by the service.

Spinor creates a session and receives a durable user prompt asking the agent
to introduce itself to you before starting its assignment. The service replies
when Spinor accepts the prompt. The agent's own DM gives you its IAM and
shows that it can actually talk to you.

## Run it

Use a **trusted** Ting installation. The summoner joins every ting its
credential can see, including new ones. Anyone who can invoke the command can
start an agent with the workspace's capabilities. Ting readers can see command
arguments, so keep secrets out of prompts.

1. Start a configured [Spinor controller](https://github.com/sanity-labs/spinor-releases)
   (tested with v0.1.479) and a [Ting daemon](https://github.com/sanity-labs/ting)
   (tested with v0.2.20). Configure the workspace's stdio MCP server on the
   host where the agent runs shell commands.

   ```toml
   [mcp_servers.ting]
   transport = "stdio"
   command = "ting"
   args = ["mcp"]
   host = "main"
   ```

   The host needs the matching Ting CLI, `TING_TOKEN` and `TING_URL` in the
   environment of both the MCP process and the shell. Both should use the
   same persistent Ting key directory. Use normal Spinor session identities.
   If you pin a delegate binary, update it along with the controller.

2. On the controller host, configure the service. Use Node.js 22 or later.
   Put these settings in the summoner's environment only. Generate
   `SUMMONER_KEYS` **once** with `openssl rand -hex 64` and save it with
   the token in your secret store. Reuse it on restart.

   ```sh
   export SPINOR_WORKSPACE='your workspace ID'
   export TING_URL='http://127.0.0.1:7744'
   export TING_TOKEN='your Ting user token'
   export SUMMONER_KEYS='the saved 128 hex characters'
   ```

3. Run the service as the controller user. It uses only Node built-ins.

   ```sh
   git clone https://github.com/sanity-labs/ting-spinor-summoner.git
   cd ting-spinor-summoner
   node main.mjs
   ```

   You can also run it directly with `npx github:sanity-labs/ting-spinor-summoner`.
   In a deployment, pin a reviewed commit and use a process supervisor.

The summoner checks the workspace ID on the controller socket before
publishing and again before each summon. The default socket is
`/tmp/spinor-<uid>/<workspace>/controller.sock`. Set `SPINOR_RUNTIME_DIR`
to the controller's runtime base if it differs. Set `TING_MCP_ID` to select
a different configured server or `SUMMONER_SLUG` to publish under another
free name. The defaults are `ting` and `spinor`, respectively.

## Delivery and recovery

The [summon handler](summon.mjs) passes the initial profile and originating
ting through `TING_SESSION_DEFAULTS` on the selected MCP server. It submits
the prompt immediately, without waiting for IAM discovery. The service
doesn't verify whether the agent subsequently connects or completes its task.

The service uses a dedicated IAM with identity `summoner:<workspace>`.
Run one instance per workspace. The service name stays published when the
process stops. Keep the same keys and workspace on restart.

* Ting tracks delivery. The service acknowledges a page after processing
  every command and sending its reply.
* Spinor tracks sessions and accepted prompts. The qualified command
  reference determines the immutable session alias and prompt request ID.
* Ting deduplicates the threaded reply using its idempotency key.

The service has no database. On connection or controller errors it logs the
failure and retries the outstanding page. A persistent configuration error
can block later commands until corrected. Invalid names and descriptions
get an immediate error reply. Only `summon` is implemented.

## Test

With `ting`, `tingd`, `spinor`, Node and Python 3 on PATH, run `npm test`.
The test creates a disposable workspace and daemon, submits real commands
and simulates a lost reply to check replay. It points the model provider
at a closed loopback port and checks the recorded prompt. No API keys or
model calls are needed.
