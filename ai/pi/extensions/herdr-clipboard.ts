import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

// Pi copies to the local clipboard and adds OSC 52 only when it sees SSH or mosh.
// A herdr pane or a Rex terminal has neither, although the viewer may be another
// machine (herdr --remote from Windows, Rex for Mac on a WSL server). With OSC 52
// on, the multiplexer forwards each copy to the viewing client's clipboard, not
// the local one (on WSL, the Windows host). Pi reads the variable at copy time,
// so /reload is enough for an open session.
export default function (_pi: ExtensionAPI) {
  if ((process.env.HERDR_PANE_ID || process.env.REX_BLOCK) && process.env.PI_CLIPBOARD_OSC52 === undefined) {
    process.env.PI_CLIPBOARD_OSC52 = "1";
  }
}
