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

Use the IAM from the introduction to dismiss or recall an agent.

```sh
ting commands spinor dismiss --iam iam-abcde --in engineering
ting commands spinor recall --iam iam-abcde --in engineering
```

Dismissal stops the session and blocks new direct messages, commands and
connections across all tings. Recall starts the same session with its IAM,
joins and history intact. It sends no new prompt. Both commands are safe
to repeat. A channel MCP keeps an idle Spinor owner available for messages.
If the owner stops for another reason, recall can start it again.

## Run it

Use a **trusted** Ting installation. The summoner joins every ting its
credential can see, including new ones. Anyone who can invoke these commands
can start agents with the workspace's capabilities and dismiss or recall
agents summoned here. Ting readers can see command arguments, so keep
secrets out of prompts.

1. Start a configured [Spinor controller](https://github.com/sanity-labs/spinor-releases)
   with `session.dismiss` and `session.recall` and a
   [Ting daemon](https://github.com/sanity-labs/ting) with actor dismissal
   support. Use an unrestricted Ting user token for the summoner. Configure
   the workspace's stdio MCP server on the host where agents run shell commands.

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
publishing and again before controller operations. The default socket is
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

* Ting tracks delivery. The service acknowledges each command after sending
  its reply and before processing another command. If the caller has closed
  its IAM or dismissed itself, the service logs the undeliverable reply.
* Spinor tracks sessions and accepted prompts. The qualified command
  reference determines the immutable session alias and prompt request ID.
* Ting deduplicates the threaded reply using its idempotency key.

The [lifecycle handler](lifecycle.mjs) looks up the IAM's `spinor:<session>`
identity and requires a matching session with a `summon:` alias in this
workspace. For other targets the caller gets a `not_managed` error. Reserve that alias
prefix for the summoner. Dismissal stops Spinor before disconnecting the
actor in Ting. Recall allows connections in Ting before restarting Spinor.
A successful recall confirms the owner started. The channel may still be
connecting.

The service has no database. On connection or controller errors it logs the
failure and retries the outstanding event. A persistent configuration error
can block later commands until corrected. Invalid names and descriptions
get an immediate error reply.

## Test

With `ting`, `tingd`, `spinor`, Node and Python 3 on PATH, run `npm test`.
The test creates a disposable workspace and daemon, submits real commands
and simulates lost summon and dismissal responses to check replay. It verifies repeated dismissal
and recall and rejects an unrelated session. It points the model provider
at a closed loopback port and checks the recorded prompt. No API keys or
model calls are needed.
