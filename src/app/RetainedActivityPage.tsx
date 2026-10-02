import { Activity, memo, useLayoutEffect, useState, type ReactNode } from "react";
import { OverlayProvider, useOverlayTarget } from "./FloatingLayer";

// Keep only the most recent visible inputs. Activity can otherwise render hidden
// updates at a lower priority, including expensive list derivations.
const VisibleContent = memo(function VisibleContent({ children }: { active: boolean; children: ReactNode }) {
  return children;
}, (_previous, next) => !next.active);

export function RetainedActivityPage({ active, name, children }: {
  active: boolean;
  name: "feed" | "finds";
  children: ReactNode;
}) {
  const [visited, setVisited] = useState(active);
  const parent = useOverlayTarget(null);
  const [host, setHost] = useState<HTMLDivElement | null>(null);
  if (active && !visited) setVisited(true);

  useLayoutEffect(() => {
    if (!parent) return;
    const element = document.createElement("div");
    element.className = "activity-page-overlay";
    element.dataset.activityPageOverlay = name;
    element.hidden = true;
    element.inert = true;
    parent.append(element);
    setHost(element);
    return () => element.remove();
  }, [name, parent]);

  // Portals outside an Activity's DOM are not hidden by Activity itself. Gate
  // their host outside the boundary, before paint, including remote tab changes.
  useLayoutEffect(() => {
    if (!host) return;
    host.hidden = !active;
    host.inert = !active;
  }, [active, host]);

  return visited || active ? <Activity mode={active ? "visible" : "hidden"}>
    <OverlayProvider target={host}>
      <VisibleContent active={active}>{children}</VisibleContent>
    </OverlayProvider>
  </Activity> : null;
}
