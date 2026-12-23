import { describe, expect, it } from "vitest";
import { bindGroupToggles, setGroupsOpen } from "./collapsible-groups";

const fakeButton = (action: string) => {
  const listeners: Array<() => void> = [];
  return {
    dataset: { groupToggle: action },
    addEventListener: (_type: "click", listener: () => void) => { listeners.push(listener); },
    click: () => listeners.forEach((listener) => listener()),
  };
};

describe("setGroupsOpen", () => {
  it("opens or closes visible groups and skips hidden ones", () => {
    const groups = [{ open: true, hidden: false }, { open: true, hidden: true }];
    setGroupsOpen(groups, false);
    expect(groups.map((group) => group.open)).toEqual([false, true]);
    setGroupsOpen(groups, true);
    expect(groups.map((group) => group.open)).toEqual([true, true]);
  });
});

describe("bindGroupToggles", () => {
  it("maps expand and collapse buttons to the open state", () => {
    const expand = fakeButton("expand");
    const collapse = fakeButton("collapse");
    const calls: boolean[] = [];
    bindGroupToggles([expand, collapse], (open) => calls.push(open));
    collapse.click();
    expand.click();
    expect(calls).toEqual([false, true]);
  });
});
