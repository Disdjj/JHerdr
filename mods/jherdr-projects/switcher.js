import { div, svg } from "gpui-kit";
import { h_flex, v_flex, Input, InputState, ScrollHandle } from "gpui-base";
import { props, closeOverlay, panes, spaces, terminals, run, notify } from "herdr";
import { statusLabel, searchTargets } from "./model.js";
import { agentIcon } from "./agent-settings.js";

export function focusTerminal(address) {
  const pane = panes().find(p => p.terminal === address);
  if (pane) run("pane.focus", { pane: pane.pane });
  else if (terminals().some(t => t.address === address && t.state === "live")) {
    run("terminal.keep", { terminal: address, place: "tab" });
  } else notify({ title: "这个会话已结束" });
}

export class Switcher {
  constructor(cx) {
    this.all = props().targets;
    this.rows = this.all;
    this.index = this.rows[0]?.current && this.rows[1]?.recent ? 1 : 0;
    this.handle = cx.focus_handle();
    this.scroll = ScrollHandle.new();
    this.input = InputState.new({ placeholder: "搜索项目、分支、任务或终端" });
    this.input.on("change", (_e, cx) => {
      this.rows = searchTargets(this.all, this.input.value());
      this.index = 0;
      this.scroll.scroll_to_item(0);
      cx.notify();
    });
    this.input.on("submit", () => this.open(this.rows[this.index]));
    this.input.focus();
  }

  open(row) {
    if (!row) return;
    closeOverlay(props().overlay);
    if (row.address) return focusTerminal(row.address);
    if (row.resume && panes().some(p => p.terminal === row.resume)) return focusTerminal(row.resume);
    const existing = spaces().find(s => s.id === row.space);
    if (existing) {
      run("space.select", { id: existing.id });
      if (existing.tabs.some(t => t.id === row.tab)) run("tab.select", { id: row.tab });
    } else run("space.new", { folder: row.path, machine: row.machine, name: row.branch });
  }

  render(t) {
    const searching = Boolean(this.input.value().trim());
    const label = searching ? `搜索结果 · ${this.rows.length}` : this.rows[0]?.recent ? "最近访问" : "全部项目";
    return v_flex().size_full().bg(t.popover).text_color(t.foreground).track_focus(this.handle)
      .on_key_down((e, cx) => {
        if (e.key === "escape") closeOverlay(props().overlay);
        else if (this.rows.length && (e.key === "up" || e.key === "down")) {
          this.index = (this.index + (e.key === "down" ? 1 : -1) + this.rows.length) % this.rows.length;
          this.scroll.scroll_to_item(this.index);
        } else return;
        cx.stop_propagation(); cx.notify();
      })
      .child(h_flex().h(48).px(16).gap(10).items_center().flex_none().border_b(1).border_color(t.border)
        .child(svg("mods/workspace-chrome/search.svg").size(15).text_color(t.muted))
        .child(Input.new(this.input).flex_1().h_full().text_size(14)))
      .child(div().px(16).py(8).text_size(11).text_color(t.dim).child(this.rows.length ? label : "没有匹配项，试试项目名或分支名"))
      .child(v_flex().id("quick-results").flex_1().min_h(0).px(8).overflow_y_scrollbar().track_scroll(this.scroll)
        .children(this.rows.map((row, i) => v_flex().flex_none()
          .when(!searching && !row.recent && this.rows[i - 1]?.recent, el => el.child(
            div().px(8).py(7).text_color(t.dim).text_size(11).child("全部项目")))
          .child(h_flex().id("quick-" + i).h(36).flex_none().items_center().gap(9)
          .rounded(5).px(9).cursor_pointer().text_size(13).tooltip(row.name + " · " + row.context)
          .when(i === this.index, el => el.bg(t.selected)).hover(el => el.bg(t.hover))
          .on_click(() => this.open(row))
          .child(row.kind === "worker" ? agentIcon(row.program, t) : row.kind === "terminal" ?
            div().text_color(t.dim).child(">_") : svg("mods/workspace-chrome/" + (row.kind === "project" ? "folder" : "git-branch") + ".svg").size(14).text_color(t.muted))
          .child(div().min_w(0).flex_1().truncate().child(row.name))
          .when(row.current, el => el.child(div().text_size(10).text_color(t.dim).child("当前")))
          .child(div().max_w(210).min_w(0).text_color(t.muted).text_size(11).truncate().child(row.context || ""))
          .when(["blocked", "done", "working"].includes(row.status), el => el.child(div().text_color(t[row.status]).text_size(11).child(statusLabel(row))))))))
      .child(div().px(16).py(9).text_size(11).text_color(t.muted).child("↑ ↓  选择　　 ↵  打开　　 Esc  取消"));
  }
}
