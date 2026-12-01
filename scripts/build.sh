#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")/.."

if [ -d "$HOME/.local/share/fnm/node-versions/v22.22.0/installation/bin" ]; then
  export PATH="$HOME/.local/share/fnm/node-versions/v22.22.0/installation/bin:$PATH"
elif [ -d "$HOME/.local/share/fnm/aliases/default/bin" ]; then
  export PATH="$HOME/.local/share/fnm/aliases/default/bin:$PATH"
fi
export PATH="$HOME/.cargo/bin:$HOME/.local/bin:$PATH"

exec npm run tauri build "$@"
