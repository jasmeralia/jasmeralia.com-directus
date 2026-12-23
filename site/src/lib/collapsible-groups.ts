// Expand/collapse behavior shared by the nonlinear section categories on game
// pages and the groups on the filter index (see CollapsibleGroup.astro).

export interface DisclosureGroup {
  open: boolean;
  hidden: boolean;
}

export interface GroupToggleButton {
  dataset: { groupToggle?: string };
  addEventListener(type: "click", listener: () => void): void;
}

/** Expand or collapse every group that is currently shown. */
export function setGroupsOpen(groups: Iterable<DisclosureGroup>, open: boolean): void {
  for (const group of groups) {
    if (!group.hidden) group.open = open;
  }
}

/** Wire the "Expand all" / "Collapse all" buttons from GroupToggleControls.astro. */
export function bindGroupToggles(
  buttons: Iterable<GroupToggleButton>,
  onToggle: (open: boolean) => void,
): void {
  for (const button of buttons) {
    button.addEventListener("click", () => onToggle(button.dataset.groupToggle === "expand"));
  }
}
