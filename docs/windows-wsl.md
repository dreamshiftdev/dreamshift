# Develop Taskdesk on Windows with WSL

Taskdesk's server runs on Linux and macOS. On Windows you develop it in WSL, an Ubuntu that runs inside Windows. These steps take you from a fresh Ubuntu to the server open in your Windows browser and the checks passing.

## 1. Install Ubuntu in WSL

In PowerShell as administrator:

```powershell
wsl --install -d Ubuntu-24.04
```

Restart Windows if it asks, then open Ubuntu from the Start menu and create your Linux user.

Keep the code in Ubuntu's own folders (`~/…`), not under `/mnt/c/…`: there, `pnpm install` and the tests are much slower ([Microsoft's advice](https://learn.microsoft.com/windows/wsl/filesystems)).

## 2. Install the tools

```bash
sudo apt update
sudo apt install -y git jq build-essential python3
```

`pnpm install` builds `node-pty` from source on Linux: `build-essential` supplies make and a C++ compiler, and `python3` supplies Python for the build. One of the tests needs `jq`. Install these in Ubuntu, not in PowerShell.

Install nvm as [its README](https://github.com/nvm-sh/nvm#installing-and-updating) says, then close and open the terminal again.

## 3. Get the code

Clone the repository itself; no fork needed to run or try Taskdesk. Only to send a pull request, fork it later and add
your fork as a second remote (CONTRIBUTING.md).

```bash
git clone https://github.com/taskdeskdev/taskdesk && cd taskdesk
nvm install        # the Node version in .nvmrc
node -v            # must be 22.18 or newer
corepack enable    # pnpm, in the version package.json names
pnpm --version     # should match packageManager in package.json
pnpm install
pnpm build         # the web UI into dist/
```

If corepack asks to download pnpm, answer `Y`. If the dependency install fails while building `node-pty`, check the tools with `python3 --version`, `make --version` and `g++ --version`. If a test cannot find `jq`, check `jq --version`. The pnpm version should match `packageManager` in [package.json](../package.json). If Node is too old, run `nvm install` and `nvm use` again inside the checkout.

To edit from Windows, run `code .` in the folder: VS Code opens it through its WSL extension.

## 4. Start the server and open it in Windows

```bash
env -u TASKDESK_SOCKET -u TASKDESK_ADMIN_SOCKET TASKDESK_DATA=/tmp/td-dev TASKDESK_PORT=5271 TASKDESK_MOBILE=0 node server/index.ts
```

Open http://127.0.0.1:5271 in your browser on Windows: WSL passes 127.0.0.1 through to Windows. Ctrl+C stops the server. `/tmp/td-dev` holds all data of this instance; delete it to start fresh.

The `[push] no Apple push key` and `[push] no Firebase key` lines are normal here.

### Actions only the person may do

Some actions are only for the person, never for an agent: Settings › Webhooks, pairing a computer, allowlists, join codes, bug reports and a few more ([local-callers.md](local-callers.md)). Taskdesk tells the person from an agent by the process that holds the connection. A request from the Windows browser comes in through WSL's localhost relay, which belongs to root, so Taskdesk cannot see that process and treats the browser as an agent: these actions answer 403, and the service log says `the connection belongs to root, not to this user (on WSL: its localhost relay from Windows …)`.

This is on purpose. A Windows program an agent starts (WSL can run Windows programs from Linux, `curl.exe` for example) comes in through the same relay and looks exactly the same, so trusting the relay would let agents act as you.

To try these actions on a throwaway dev instance, start it with the check off:

```bash
env -u TASKDESK_SOCKET -u TASKDESK_ADMIN_SOCKET TASKDESK_LOCAL_CALLERS=off TASKDESK_DATA=/tmp/td-dev TASKDESK_PORT=5271 TASKDESK_MOBILE=0 node server/index.ts
```

Then every local caller is the person, agents too. Use it only on an instance whose agents you don't run on anything that matters.

## 5. What you can skip

- **The welcome tour.** It installs Claude Code only when you pick Claude on "Connect your AI account", and the GitHub CLI only on "Connect GitHub"; only agents need them. Pick another AI account or Connect later (S), or press Esc to skip the whole tour. The UI, settings and most pages work without them.
- **The Windows desktop app.** For now it connects to a Taskdesk server and asks for its join link. To develop, the browser is enough.

## 6. Try a change

- `web/`: keep `pnpm watch` running in a second terminal. Every save rebuilds `dist/`; reload the page to see it.
- `server/`: stop the server with Ctrl+C and start it again.

## 7. Run the checks

```bash
pnpm typecheck
pnpm test          # a minute or two
```

CI runs both on every pull request. If a test fails before you change anything, record the failing test and error. Check the tools in step 2 and search the issues for the test name; a failure on an unchanged checkout may be a setup problem or an existing bug.
