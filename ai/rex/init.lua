-- Rex configuration, shared by the Mac and WSL through the private dotfiles
-- (ai/rex/init.lua). Each Rex server reads its own copy: Rex for Mac runs every
-- action from the Mac's file, even on a remote session, and the WSL server uses
-- its copy for Rex for iPhone and iPad. After editing, run `rex config reload`
-- on the machine whose server should pick it up.

-- Hosts are private (ai/work/rex/hosts.lua, linked beside this file by the
-- bootstrap); the public dotfiles have none, so a missing file is fine.
local ok, err = pcall(require, "hosts")
if not ok and not tostring(err):find("module hosts not found", 1, true) then
  error(err, 0)
end

local function open_tool(ctx, title, command)
  if not ctx.session_id or not ctx.block_id then
    error("Abra esta ação a partir de um terminal.", 0)
  end

  local process, err = rex.block.call("com.superlogical.terminal", "process", {
    block_id = ctx.block_id,
  })
  if not process then
    error(err, 0)
  end

  local cwd = process.foreground and process.foreground.cwd
  if not cwd or cwd == "" then
    cwd = process.child and process.child.cwd
  end
  if not cwd or cwd == "" then
    error("O terminal ativo não informou seu diretório de trabalho.", 0)
  end

  local window, window_err = rex.session.new_window({
    session_id = ctx.session_id,
    window_label = title,
    layout = rex.layout.block({
      flavor = "com.superlogical.terminal.shell",
      options = { command = command, cwd = cwd },
    }),
  })
  if not window then
    error(window_err, 0)
  end
end

local gh_dash = [=[
fail() {
  printf '\n  PR tab: %s\n  Press Enter to close.\n' "$1" >&2
  [ -t 0 ] && read -r _
  exit 1
}
cwd=$PWD
unset GH_REPO
config="${XDG_CONFIG_HOME:-$HOME/.config}/gh-dash/config.yml"
if repo=$(gh repo view --json nameWithOwner --jq .nameWithOwner 2>/dev/null) && test -n "$repo"; then
  export GH_REPO="$repo"
  exec gh dash --config "$config"
fi
cache="${XDG_CACHE_HOME:-$HOME/.cache}/rex"
mkdir -p "$cache" && : > "$cache/pr-tab.repos" || fail "cannot write to $cache."
for dir in */; do
  [ -e "$dir.git" ] || continue
  (cd "$dir" && gh repo view --json nameWithOwner --jq .nameWithOwner 2>/dev/null >> "$cache/pr-tab.repos") &
done
wait
repos=$(sort -u "$cache/pr-tab.repos" | sed 's/^/repo:/' | tr '\n' ' ')
test -n "$repos" || fail "$cwd is not a GitHub repository, nor a folder of them."
sed -E "s|^([[:space:]]*filters:[[:space:]]*)([\"']?)|\1\2$repos|" "$config" > "$cache/pr-tab.yml" \
  || fail "cannot read $config."
exec gh dash --config "$cache/pr-tab.yml"
]=]

rex.action({
  name = "open_lazygit",
  title = "lazygit em nova aba",
  run = function(ctx)
    open_tool(ctx, "lazygit", { "lazygit" })
  end,
})

rex.action({
  name = "open_gh_dash",
  title = "PRs do repositório em nova aba",
  run = function(ctx)
    open_tool(ctx, "Repository PRs", { "sh", "-c", gh_dash })
  end,
})

rex.bind("ctrl+b>ctrl+g", "open_lazygit")
rex.bind("ctrl+b>ctrl+p", "open_gh_dash")
rex.bind("ctrl+b>ctrl+b", "pane.send_key", { key = "ctrl+b" })
