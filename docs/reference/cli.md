# CLI Reference

After installation, run `vesper` from any directory. In a source checkout, run `npm run cli -- <command>` from the repository root.

## Configuration and Diagnostics

| Command | Purpose |
| --- | --- |
| `vesper --version` | Show the CLI version |
| `vesper config` | Show the config path; create a template if missing |
| `vesper config show` | Show the configured voice provider, model, and supported models without credentials |
| `vesper config set --realtime-model ID` | Select a supported model for the current provider |
| `vesper doctor` | Read-only configuration, connection, and state checks |
| `vesper doctor --json` | Print diagnostic JSON |
| `vesper doctor --turn ID` | Build a turn timeline from local logs |
| `vesper setup` | Check integration readiness for all backends |
| `vesper setup --backend vesper --json` | Check one backend and print JSON |

`config show` reads the framework-maintained model list, not live model availability. `config set` selects an existing supported ID; it cannot add a model or change its adaptation parameters. See [model selection](../configuration/frontend.md#select-a-supported-model). `setup` does not verify backend accounts or quota. [Apply configuration changes](../operations/gateway.md#applying-configuration-changes) after changing models.

## Gateway

| Command | Purpose |
| --- | --- |
| `vesper` / `vesper gateway` | Run in the current terminal |
| `vesper gateway --backend vesper` | Use Qwen Code for this run |
| `vesper gateway --backend none` | Run frontend-only |
| `vesper gateway install` | Install and start a user background service |
| `vesper gateway start` / `stop` / `restart` | Manage the installed background service |
| `vesper gateway status` | Check reachability and local service status |
| `vesper gateway uninstall` | Remove the user service without deleting user data |
| `vesper gateway --lan` | Expose an endpoint on a trusted LAN |
| `vesper gateway --tailnet` | Publish a private endpoint through system Tailscale Serve |
| `vesper gateway --webrtc` | Enable the installed optional WebRTC extension |

`gateway stop/restart` does not manage a foreground process in another terminal. Stop that process with `Ctrl-C` in its terminal. Background services read backend settings from `config.env` and reject `--backend` overrides.

`--lan` and `--tailnet` are mutually exclusive and also work with `gateway install`. Normal remote access does not require WebRTC.

## Clients and Pairing

| Command | Purpose |
| --- | --- |
| `vesper tui` | Connect to the Gateway with a voice terminal |
| `vesper tui --audio-mode half` | Linux / Windows half-duplex |
| `vesper tui --audio-mode full` | Linux / Windows full-duplex without AEC; use headphones |
| `vesper tui --takeover` | Explicitly take over the user's active connection |
| `vesper webui` | Open the Gateway page in a browser |
| `vesper webui --no-open` | Print the page URL only |
| `vesper gateway pair --name "My phone"` | Issue a connection link and QR code on the Gateway host |
| `vesper gateway pair --endpoint https://voice.example.com` | Issue a link using a specified remote endpoint |
| `vesper gateway devices` | List paired devices |
| `vesper gateway revoke DEVICE_ID` | Revoke device credentials |
| `vesper connect 'full-connection-link'` | Save the endpoint and credentials for TUI |
| `vesper disconnect` | Forget TUI's saved connection without revoking the server-side device |

Use `--url URL` to specify a Gateway and `--session ID` to select a frontend session in TUI / WebUI. Client commands do not launch backend Agents or change Gateway models. For WebUI, open the connection link directly or use `--url`; it does not read TUI's saved connection profile.

Connection links contain credentials. Do not commit them to scripts or share screenshots publicly. See [Remote Connections](../operations/remote-access.md).

## Backends and Skills

```bash
vesper install vesper
vesper skill install owner/repo --list
vesper skill install owner/repo --skill skill-name
vesper skill list
vesper skill remove skill-name
vesper skill update
```

`install` installs components; you still complete backend authentication and model setup. `skill` installs only for backends. See [Backend Settings](../configuration/backend.md) and [Skills](../guides/skills.md).

Use `vesper --help` for the current version's complete options. Inside TUI, use `/help` rather than sending CLI commands as chat.
