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
