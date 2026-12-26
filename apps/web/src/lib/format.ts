export function formatAllergen(raw: string): string {
  const clean = raw.trim().toLowerCase();
  const map: Record<string, string> = {
    tree_nut: "Tree nut",
    peanut: "Peanut",
    dairy: "Dairy",
    gluten: "Gluten",
    soy: "Soy",
    egg: "Egg",
    shellfish: "Shellfish",
  };
  return map[clean] ?? clean.replace(/_/g, " ").replace(/^\w/, (c) => c.toUpperCase());
}

export function formatDiet(raw: string): string {
  const map: Record<string, string> = {
    veg: "Veg",
    jain: "Jain",
    eggetarian: "Eggetarian",
    nonveg: "Non-veg",
  };
  return map[raw.toLowerCase()] ?? raw;
}

export function formatFsmLabel(state: string): string {
  const map: Record<string, string> = {
    browsing: "Ready to order",
    cart: "Ticket started",
    previewed: "Preview ready",
    awaiting_yes: "Waiting for your confirmation",
    awaiting_second_yes: "Final confirmation needed (2/2)",
    placed: "Order placed",
  };
  return map[state] ?? "Ready";
}

export function getDietMark(vegType: string, jainFriendly = false): {
  label: string;
  symbol: string;
  tone: "veg" | "egg" | "nonveg";
} {
  const v = vegType.toLowerCase();
  if (v === "nonveg" || v === "non-veg") {
    return { label: "NON-VEG", symbol: "▲", tone: "nonveg" };
  }
  if (v === "egg") {
    return { label: "EGG", symbol: "◆", tone: "egg" };
  }
  return {
    label: jainFriendly ? "VEG · JAIN" : "VEG",
    symbol: "●",
    tone: "veg",
  };
}

/**
 * Strips dangling/incomplete Markdown tokens while streaming and removes
 * raw HTML tags, dish IDs (D0001), pipe tables, and snake_case allergen enums
 * so literal **, *, #, or | never appear on screen.
 */
export function sanitizeReplyText(raw: string, isStreaming = false): string {
  if (!raw) return "";
  let s = raw
    // Strip any accidental raw HTML tags
    .replace(/<[^>]+>/g, "")
    // Remove markdown links keeping display text only: [Label](https://...) -> Label
    .replace(/\[([^\]]+)\]\((?:https?:\/\/|\/)[^)]+\)/g, "$1")
    // Remove markdown image syntax completely
    .replace(/!\[[^\]]*\]\([^)]*\)/g, "")
    // Drop markdown table separator rows and pipe-heavy rows (cards render structured data instead)
    .split(/\r?\n/)
    .filter((line) => {
      const t = line.trim();
      if (/^\|?[\s:-]+\|[\s|:-]+\|?$/.test(t)) return false;
      if ((t.match(/\|/g) ?? []).length >= 2) return false;
      return true;
    })
    .join("\n")
    // Replace remaining stray pipe chars with middot separator
    .replace(/\s*\|\s*/g, " · ")
    // Strip leading markdown heading hashes (#, ##, ###)
    .replace(/^#{1,6}\s+/gm, "")
    // Humanize common snake_case enums & internal names if model echoed them
    .replace(/\btree_nut\b/gi, "tree nut")
    .replace(/\bawaiting_second_yes\b/gi, "final confirmation")
    .replace(/\bawaiting_yes\b/gi, "confirmation")
    // Strip raw parenthesized dish IDs like (D0156) or [D0156]
    .replace(/\s*[([][DR]\d{3,4}[)\]]/g, "");

  if (isStreaming) {
    // Strip unmatched bold/italic markers while streaming so ** never flashes literally
    const boldCount = (s.match(/\*\*/g) ?? []).length;
    if (boldCount % 2 === 1) s = s.replace(/\*\*(?!.*\*\*)/, "");
    const strippedBold = s.replace(/\*\*/g, "");
    const starCount = (strippedBold.match(/\*/g) ?? []).length;
    if (starCount % 2 === 1) s = s.replace(/\*(?!.*\*)/, "");
    s = s.replace(/(^|\n)#{1,6}\s*$/g, "$1");
  } else {
    // Remove orphan unpaired asterisks / hashes left behind
    if ((s.match(/\*\*/g) ?? []).length % 2 === 1) s = s.replace(/\*\*/g, "");
  }

  return s.trim();
}
