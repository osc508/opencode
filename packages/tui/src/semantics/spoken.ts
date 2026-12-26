/** A reply as a screen reader should say it: its words, without the Markdown around them. */
export function spoken(markdown: string) {
  // The symbols in code are part of it, so they stay.
  return markdown
    .split(/^[ \t]*(?:```|~~~).*$/m)
    .map((part, index) => (index % 2 === 1 ? part : prose(part)))
    .join("\n")
    .replace(/[ \t]*\n\s*/g, "\n")
    .trim()
}

function prose(text: string) {
  return text
    .split(/(`[^`\n]+`)/)
    .map((part, index) => (index % 2 === 1 ? part.slice(1, -1) : inline(part)))
    .join("")
}

function inline(text: string) {
  return text
    .replace(/^[ \t]*\|?[ \t:|-]*-{3,}[ \t:|-]*$/gm, "") // rules, and the line under a table's header
    .replace(/^[ \t]*(?:#{1,6}|>|[-*+])[ \t]+/gm, "")
    .replace(/!?\[([^\]\n]*)\]\([^)\n]*\)/g, "$1")
    .replace(/(\*\*|__|~~)(?=\S)(.+?)(?<=\S)\1/g, "$2")
    .replace(/(?<![\w*])([*_])(?=[^\s*_])([^\n]+?)(?<=[^\s*_])\1(?![\w*])/g, "$2")
    .replace(/[ \t]*\|[ \t]*/g, " ")
}
