// The right-click menu of the Files panel (cc-files opens it as a popup with props { path, dir }: an absolute path
// and whether it's a folder). Rows and keys follow Herdr's own `menu`: ↑/↓ move, Enter runs, Esc closes.
// An item is { label, icon, run }; add more to items().
import { View, div, svg } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { props, closeOverlay, theme, window, exec, notify } from "herdr";
import { revealCommand, revealLabel } from "./reveal.js";

const ROW = 31, PAD = 5; // cc-files sizes the popup from these

function items({ path, dir }) {
  const platform = window()?.platform;
  return [{
    label: revealLabel(platform), icon: "mods/cc-files/folder.svg",
    run: async () => {
      const [program, args] = revealCommand(platform, path, dir);
      // Explorer exits 1 even when it worked, so only a program that can't start is a failure.
      try { await exec(program, args); }
      catch (error) { notify({ title: `Could not ${revealLabel(platform).toLowerCase()}`, body: String(error?.message ?? error), level: "error" }); }
    },
  }];
}

export default class FileMenu extends View {
  init(_props, cx) {
    this.at = 0;
    this.handle = cx.focus_handle();
    this.handle.focus();
  }

  choose(i, cx) {
    const it = items(props() ?? {})[i];
    if (!it) return;
    closeOverlay(props()?.overlay);
    cx.spawn(async () => { await it.run(); });
  }

  render(cx) {
    const t = theme();
    const list = items(props() ?? {});
    return v_flex().id("file-menu").track_focus(this.handle).w_full().min_h(0).p(PAD).bg(t.popover).text_size(12.8)
      .on_key_down((e, cx) => {
        if (e.key === "down") this.at = (this.at + 1) % list.length;
        else if (e.key === "up") this.at = (this.at + list.length - 1) % list.length;
        else if (e.key === "enter") this.choose(this.at, cx);
        else if (e.key === "escape") closeOverlay(props()?.overlay);
        else return;
        cx.notify();
      })
      .children(list.map((it, i) => h_flex().id(`fm-${i}`).h(ROW).px(8).gap(9).rounded(7).items_center().text_color(t.foreground)
        .when(i === this.at, el => el.bg(t.selected)).hover(s => s.bg(t.hover))
        .on_click((_e, cx) => this.choose(i, cx))
        .child(svg(it.icon).size(14).flex_none().text_color(t.muted))
        .child(div().flex_1().child(it.label))));
  }
}
