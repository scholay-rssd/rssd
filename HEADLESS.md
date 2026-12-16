# Headless runtime

Each packaged runtime includes Node.js and the production protocol for one
platform: Linux x64, macOS Apple Silicon (`darwin-arm64`), or macOS Intel
(`darwin-x64`). Install a package only on that same platform and architecture.
It needs no desktop app, browser, private repository, or inbound server.
Installed coding agents retain their own subscriptions and authentication on
the device.

Download the matching artifact from this repository's CI or protected release.
The archive name ends in `linux-x64`, `darwin-arm64`, or `darwin-x64`. Verify
its `SHA256SUMS.txt`, extract it to an empty directory, and install with:

```sh
./node desktop/scripts/agent/headless/standalone.mjs install --manifest-sha256 <runtime-manifest.sha256>
~/.local/share/rssd/headless/rssd center connect https://your-center.example --token-file /private/device-token
~/.local/share/rssd/headless/rssd center registry
~/.local/share/rssd/headless/rssd center work --agent codex --workspace example --once
```

English continuation of an existing Chinese work is documented in
`docs/rssd-translate-continuation.md`. After center PR 9 at `ffb0886c` is
deployed and overview advertises `contracts.translateContinuation` with
integer `version >= 1` and all seven guarantees, enqueue then run the
official Center worker on the Owner-named device. `--agent` selects that
device's Agent Registry ACP CLI (`codex`, `cursor`, …), not a cloud job
id and not `SCHOLAY_CLOUD_EXECUTOR`. `rssd produce` and `cloud-sync` are
not this path.

```sh
rssd center enqueue-translate --work <existingWorkId>
rssd center work --agent codex --workspace <workspaceId> --section <sectionId> --id <demandId> --once
```

That default path may publish. For one existing work stored as English only (zero publications, creating device only), after center PR 10 `f38d8e6b` is deployed and overview advertises `contracts.storeOnlyTranslate` v1 with all eleven guarantees:

```sh
rssd center store-en --work <existingWorkId>
rssd center work --agent codex --workspace <workspaceId> --id <demandId> --once --store-only
```

See `docs/rssd-store-only-translate.md`. Center CI success is not a live deploy.

Omit `--once` only when explicitly starting ongoing work. Use `--section` to
limit scope and `--resume` to resume this device's blocked claim. A quota failure retains
the task and generated result; it does not switch subscriptions or reassign
the claim. `center recover` queries the original submission before retrying.

### Topic pool

Topics can be queued ahead of time and wait to be claimed. A pool topic is a
title and a brief; whoever claims it does the sourcing. These commands need a
Center that includes the demand pool change (scholay-rssd/rssd-center#33).

```
rssd center pool-leads --platform douyin --query 猫 --limit 30
rssd center pool-add --workspace pets --section daily-cat --file topics.json --dry-run
rssd center pool-add --workspace pets --section daily-cat --file topics.json --by agent --agent claude --model claude-opus-5-5
rssd center pool-add --workspace pets --section daily-cat --file topics.json --by person
rssd center pool-add --workspace pets --section daily-cat --file topics.json --by person --require-picture
rssd center demands --workspace pets --section daily-cat --states queued --total
rssd center withdraw --id <queued demandId>
```

`topics.json` is an array (or `{"topics":[…]}`) of
`{title, brief, workType?, topicKey?, lead?, priority?, voice?, origin?, picture?, images?}`. `pool-add` prints one
result per topic: `created`, `existing` (queued before), `repeat` (the Center
says which work or open demand it repeats), `conflict`, or `invalid` (not
sent). Sending the same file again creates nothing new. A work type must be
one the section takes. Write each `brief` in the order format of
`docs/pool-orders.md`, the same format a topic note in Obsidian uses.

A topic may name the pictures its article will use: `picture` is one
`{url, page, creator?, title?}` or a list of up to six. `url` is the picture
file and `page` the page it comes from. `pool-add` downloads and converts each
picture the way the writing device will, in a dry run too, and writes the
checked pictures into the brief's 配图 section. The order itself gets no new
field. A topic whose picture fails is not sent:

- `picture_refused`: the picture has to be replaced (the host answers 4xx, the
  address is not public, the file is too large or is not a picture).
- `picture_unchecked`: the same picture may pass on another run (a timeout, a
  dropped connection, a 5xx answer).

`images` sets how many pictures the work needs in place of the section's minimum:
`{"minimum": 0}` for a topic with no picture that may be used. The writer records
it as the task's picture adjustment and Center holds the delivery to it. A brief
whose 配图 section opens with 不带图 needs it, or the topic is `invalid`.

`--require-picture` also refuses a topic that names no picture (`invalid`),
unless its `images` set 0.

`pool-leads` lists hot-board terms the Center has collected. A lead suggests a
topic; it is not a fact or a source. Copy a lead into a topic's `lead` field
to record what prompted it.

Every order records who placed it. `--by person` says a person chose the
topics; `--by agent --agent <id>` names the agent that chose them, with
`--model <id>`, `--model-name`, `--agent-name` and `--run <id>` when known. A
live run without `--by` is refused; a dry run may leave it out. A topic's own
`origin` overrides the batch's. The Center adds the device that placed it.
When the order is written, an agent's record becomes a `topic` entry in the
work's model signatures, listed before the agents that wrote it.

### Persona byline

The owner may set, per section in the Center, the persona that signs its new
works: an ID and the name printed as the byline. A claim freezes it with the
other section rules, and the writer signs a new work with that name. A
translation or update keeps the byline of the edition it came from. Update
every writing device before binding a section: the Center refuses a new work
of a signed section that carries another byline.

```
rssd center personas --pack /private/persona-pack.json
rssd center personas --pack /private/persona-pack.json --check
```

The pack is kept outside this repository. Only each persona's ID and name are
read. `--check` lists the sections that name a persona and whether the ID and
name match the pack.

### Persona voice

A section may state a voice instead of a persona byline: how a new work gets the
persona that writes it, and whether that persona's founder or the site signs.
The design is `docs/persona-voice.md`. The Center decides when a demand is
claimed and hands this device the one persona its claim froze; `center work`
then writes with it. Where the section lets the writer choose, the agent is
first shown the candidates' summaries and names one. A work is not submitted
while its persona is undecided. Nothing needs configuring on the device.

A pool topic may name its persona or ask for none with `voice`:
`{"persona":"P0001"}` or `"none"`.

```
rssd center personas-export --library /private/persona-library --out /private/personas.json
```

`personas-export` writes the file the owner uploads to the Center's persona
library. It runs the persona library's own compiler from the directory you name,
so name only your own checkout. It needs no Center connection. The file holds
persona content and is private: keep it out of every repository.

Runtime releases are immutable. `rssd update /path/to/new/extracted-artifact
--manifest-sha256 <hash>` verifies the candidate and refuses activation while
any production command holds a lease. After work stops, rerun the update.
The previous runtime remains on disk. `RSSD_RUNTIME_HOME` changes the install
location; `RSSD_CENTER_HOME` changes the private device-state location. Keep
them separate. Credentials, local drafts, jobs and receipts never enter the
runtime package, and old Git-based private-repository auto-updates are not used.
