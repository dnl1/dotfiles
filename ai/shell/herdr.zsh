# herdr started from a Rex terminal may start the herdr server, and every
# herdr pane inherits the server's environment. With REX_BLOCK in it, all
# panes would point at that one Rex terminal, and Rex's agent hooks would
# tell Claude and Codex inside herdr that they run there. herdr never uses
# REX_*, so it does not get them.
herdr() {
  (unset -m 'REX_*'; exec command herdr "$@")
}
