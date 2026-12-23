# Secrets

RSSD code never reads a secret from a hard-coded credential location. A secret
reaches the code in one of two ways: as an environment variable, or, for some of
the Center's connectors, in a private file whose path an environment variable
gives (see "Private files on the Center" below). Every secret variable is declared in the schema of
[`scholay-rssd/rssd-secrets`](https://github.com/scholay-rssd/rssd-secrets),
which also resolves values (environment, values directory, macOS Keychain or
Windows Credential Manager, server directory) and injects them:

```sh
rssd-secrets check --component admin-worker
rssd-secrets exec --component admin-cli -- node admin/cli.mjs import items.json year
```

Delivery stays where it is today:

- Services: systemd `EnvironmentFile` (for example `/etc/scholay-admin/worker.env`).
- Desktop: the app reads center and website credentials from its own credential
  store and passes them to child processes; per-session bridge keys are
  generated at runtime. Child processes that must stay neutral remove them.
- Builds: `TAURI_SIGNING_PRIVATE_KEY` or `SCHOLAY_UPDATER_KEY_FILE`; without
  either, desktop builds skip update signatures.

## Private files on the Center

Four Center connectors read their secret from a private file, not from an
environment variable. The variable holds only the path of a configuration file,
so its name does not look like a secret and the `secrets-schema` job does not
see it:

| Connector | Variable (a path) | Where the secret is |
| --- | --- | --- |
| Platform hot terms (TikHub) | `RSSD_LABELS_CONFIG` | the file named by `tokenFile` in the configuration |
| Site metrics (GA4, Clarity) | `RSSD_SITE_METRICS_CONFIG` | the files named by `ga4.keyFile` and `clarity.tokenFile` |
| Journals and papers (Minicod) | `RSSD_MINICOD_CONFIG` | `apiKey` in the configuration file itself |
| Community links (Discourse webhook) | `RSSD_COMMUNITY_CONFIG` | the file named by `secretFile` |

The code refuses such a file when it is readable by group or others or larger
than a few kilobytes. The files live on the Center's server, outside every
repository. `RSSD_HOT_CONFIG` (hot
lists) is read the same way but holds no secret, only where the NewsNow service
answers. The connectors and their rules are in [connectors.md](./connectors.md).

When code starts reading a new secret, add it to the `rssd-secrets` schema
first. The `secrets-schema` CI job fails for any secret-like variable
(`*_TOKEN`, `*_SECRET`, `*_KEY`, `*_PASSWORD`, …) that the schema does not
declare. Real values never belong in this repository or its CI.
