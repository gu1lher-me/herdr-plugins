// Showing a file or folder in the system's file manager. No Herdr imports, so tests/files.test.mjs can run it.

// The program and arguments that show `path` there: a file is selected in its folder, a folder is opened.
// `platform` is window().platform.
export function revealCommand(platform, path, isDir) {
  if (platform === "macos") return ["open", isDir ? [path] : ["-R", path]];
  if (platform === "windows") {
    const p = path.replace(/\//g, "\\");
    return ["explorer", [isDir ? p : `/select,${p}`]];
  }
  return ["xdg-open", [isDir ? path : path.slice(0, path.lastIndexOf("/")) || "/"]];
}

export const revealLabel = platform => platform === "macos" ? "Open in Finder" : platform === "windows" ? "Show in Explorer" : "Show in file manager";
