/**
 * Markdown tables: clean up rows before they go into the editor (trimmed cells,
 * empty instead of &nbsp;), so tables made elsewhere open correctly.
 */


const MARKDOWN_TABLE_ROW_PATTERN = /^\s*\|.*\|\s*$/;
const MARKDOWN_TABLE_DELIMITER_CELL_PATTERN = /^:?-{3,}:?$/;
const TABLE_CELL_NBSP_PATTERN = /^(?:&nbsp;|\u00A0)+$/i;

const splitMarkdownTableCells = (line: string): string[] => {
  const trimmed = line.trim();
  if (trimmed.length < 2 || !trimmed.startsWith("|") || !trimmed.endsWith("|")) return [];

  const row = trimmed.slice(1, -1);
  const cells: string[] = [];
  let start = 0;

  for (let index = 0; index < row.length; index += 1) {
    if (row[index] !== "|") continue;

    let slashCount = 0;
    for (let slashIndex = index - 1; slashIndex >= 0 && row[slashIndex] === "\\"; slashIndex -= 1) {
      slashCount += 1;
    }
    if (slashCount % 2 === 1) continue;

    cells.push(row.slice(start, index));
    start = index + 1;
  }

  cells.push(row.slice(start));
  return cells;
};

const isMarkdownTableDelimiterLine = (line: string): boolean => {
  if (!MARKDOWN_TABLE_ROW_PATTERN.test(line)) return false;
  const cells = splitMarkdownTableCells(line);
  if (!cells.length) return false;
  return cells.every((cell) => MARKDOWN_TABLE_DELIMITER_CELL_PATTERN.test(cell.trim()));
};

export const normalizeMarkdownTables = (markdown: string): string =>
  markdown
    .split("\n")
    .map((line) => {
      if (!MARKDOWN_TABLE_ROW_PATTERN.test(line) || isMarkdownTableDelimiterLine(line)) return line;

      const cells = splitMarkdownTableCells(line);
      if (!cells.length) return line;

      const normalizedCells = cells.map((cell) => (TABLE_CELL_NBSP_PATTERN.test(cell.trim()) ? "" : cell.trim()));
      return `| ${normalizedCells.join(" | ")} |`;
    })
    .join("\n");
