#!/bin/sh
# TokenArmy installer for macOS, Linux and WSL.
#
#   curl -fsSL https://raw.githubusercontent.com/margesh10/TokenArmy/main/install.sh | sh
#
# Installs the `tokenarmy` command (npm, Node 18+), then runs `tokenarmy setup`, which turns
# TokenArmy on for every coding agent it finds (Claude Code, GitHub Copilot, Devin) in every
# project. Arguments are passed to setup, e.g. `| sh -s -- --agent claude`.
# Safe to run again: it updates in place. Undo with `tokenarmy uninstall`.
set -e

say() { printf '%s\n' "$*"; }
fail() { say "tokenarmy install: $*" >&2; exit 1; }

command -v node >/dev/null 2>&1 || fail "Node.js 18 or newer is needed and was not found.
  macOS:   brew install node
  Linux:   https://nodejs.org/en/download (or your package manager: apt install nodejs npm)
Then run this installer again."
major=$(node -p 'process.versions.node.split(".")[0]')
[ "$major" -ge 18 ] || fail "Node.js $(node -v) is too old; TokenArmy needs 18 or newer (https://nodejs.org)."
command -v npm >/dev/null 2>&1 || fail "npm was not found next to Node.js. Install npm, then run this again."

# From npm when it is published there, otherwise straight from GitHub (same code, no build step).
SRC="${TOKENARMY_SOURCE:-}"
if [ -z "$SRC" ]; then
  if npm view tokenarmy version >/dev/null 2>&1; then SRC=tokenarmy; else SRC="github:margesh10/TokenArmy"; fi
fi

say "Installing TokenArmy from $SRC ..."
if ! npm install -g "$SRC" >/dev/null 2>&1; then
  # The global npm folder is not writable (system Node): install into a folder in $HOME instead.
  PREFIX="$HOME/.tokenarmy/npm"
  say "  global npm folder is not writable; installing into $PREFIX"
  npm install -g --prefix "$PREFIX" "$SRC" >/dev/null || fail "npm install failed. Run: npm install -g $SRC"
  BIN="$PREFIX/bin"
  case ":$PATH:" in
    *":$BIN:"*) ;;
    *)
      for rc in "$HOME/.zshrc" "$HOME/.bashrc" "$HOME/.profile"; do
        [ -f "$rc" ] || continue
        grep -q '.tokenarmy/npm/bin' "$rc" 2>/dev/null || printf '\nexport PATH="$HOME/.tokenarmy/npm/bin:$PATH"\n' >> "$rc"
      done
      say "  added $BIN to your PATH (open a new terminal to use \`tokenarmy\` by name)"
      ;;
  esac
  CLI="$PREFIX/lib/node_modules/tokenarmy/bin/tokenarmy.js"
else
  CLI="$(npm root -g)/tokenarmy/bin/tokenarmy.js"
fi

[ -f "$CLI" ] || fail "installed, but $CLI is missing. Run: npm install -g $SRC"
say ""
node "$CLI" setup "$@"
