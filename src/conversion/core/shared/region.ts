import type { RegionAttributeData } from "./types";

// Both adapters discard source positions and own their mutable event lists.
export function copyRegionAttribute(attribute: RegionAttributeData): RegionAttributeData {
  switch (attribute.kind) {
    case "name": return { kind: "name", value: attribute.value };
    case "defer": return { kind: "defer", events: [...attribute.events] };
    case "invariant": return { kind: "invariant", condition: attribute.condition };
  }
}
