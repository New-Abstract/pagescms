/**
 * Photo paths inside Markdown text: find every ![alt](target "title") and
 * rewrite its target, for example between the repository path and the
 * address the editor can show.
 */

export const isExternalUrl = (value: string) =>
  value.startsWith("http://") ||
  value.startsWith("https://") ||
  value.startsWith("//");

export const isDataUrl = (value: string) => value.startsWith("data:");
export const isAbsolutePath = (value: string) => value.startsWith("/");

const isValidMarkdownTitle = (value: string) => {
  if (!value) return false;

  const first = value[0];
  const last = value[value.length - 1];
  if (first === '"' && last === '"') return true;
  if (first === "'" && last === "'") return true;
  if (first !== "(" || last !== ")") return false;

  let depth = 0;
  for (let i = 0; i < value.length; i += 1) {
    const char = value[i];

    if (char === "\\") {
      i += 1;
      continue;
    }

    if (char === "(") depth += 1;
    if (char === ")") depth -= 1;

    if (depth === 0 && i < value.length - 1) return false;
    if (depth < 0) return false;
  }

  return depth === 0;
};

const parseMarkdownTarget = (
  target: string,
): { url: string; rest: string; wrapped: boolean } => {
  const trimmed = target.trim();
  if (trimmed.startsWith("<")) {
    const closingIndex = trimmed.indexOf(">");
    if (closingIndex > 0) {
      return {
        url: trimmed.slice(1, closingIndex),
        rest: trimmed.slice(closingIndex + 1),
        wrapped: true,
      };
    }
  }

  for (let i = trimmed.length - 1; i >= 0; i -= 1) {
    if (!/\s/.test(trimmed[i])) continue;

    const restCandidate = trimmed.slice(i);
    const restTrimmed = restCandidate.trimStart();
    if (!isValidMarkdownTitle(restTrimmed)) continue;

    return {
      url: trimmed.slice(0, i),
      rest: restCandidate,
      wrapped: false,
    };
  }

  return { url: trimmed, rest: "", wrapped: false };
};

const formatMarkdownTarget = (url: string, rest: string, wrapped: boolean) => {
  const mustWrap = wrapped || (/\s/.test(url) && rest.trim().length === 0);
  return mustWrap ? `<${url}>${rest}` : `${url}${rest}`;
};

type MarkdownImageTargetMatch = {
  targetStart: number;
  targetEnd: number;
  target: string;
};

const findMatchingMarkdownBracket = (
  input: string,
  start: number,
  open: string,
  close: string,
) => {
  let depth = 1;

  for (let i = start; i < input.length; i += 1) {
    const char = input[i];

    if (char === "\\") {
      i += 1;
      continue;
    }

    if (char === open) {
      depth += 1;
      continue;
    }

    if (char === close) {
      depth -= 1;
      if (depth === 0) return i;
    }
  }

  return -1;
};

const findMatchingMarkdownParen = (input: string, start: number) => {
  let depth = 1;
  let quote: '"' | "'" | null = null;
  let angleDepth = 0;

  for (let i = start; i < input.length; i += 1) {
    const char = input[i];

    if (char === "\\") {
      i += 1;
      continue;
    }

    if (quote) {
      if (char === quote) quote = null;
      continue;
    }

    if (char === '"' || char === "'") {
      quote = char;
      continue;
    }

    if (char === "<") {
      angleDepth += 1;
      continue;
    }

    if (char === ">" && angleDepth > 0) {
      angleDepth -= 1;
      continue;
    }

    if (angleDepth > 0) continue;

    if (char === "(") {
      depth += 1;
      continue;
    }

    if (char === ")") {
      depth -= 1;
      if (depth === 0) return i;
    }
  }

  return -1;
};

const findMarkdownImageTargets = (markdown: string): MarkdownImageTargetMatch[] => {
  const matches: MarkdownImageTargetMatch[] = [];

  for (let i = 0; i < markdown.length; i += 1) {
    if (markdown[i] !== "!" || markdown[i + 1] !== "[") continue;

    const altEnd = findMatchingMarkdownBracket(markdown, i + 2, "[", "]");
    if (altEnd < 0 || markdown[altEnd + 1] !== "(") continue;

    const targetStart = altEnd + 2;
    const targetEnd = findMatchingMarkdownParen(markdown, targetStart);
    if (targetEnd < 0) continue;

    matches.push({
      targetStart,
      targetEnd,
      target: markdown.slice(targetStart, targetEnd),
    });

    i = targetEnd;
  }

  return matches;
};

export const rewriteMarkdownImagesSync = (
  markdown: string,
  transformUrl: (url: string) => string,
) => {
  const matches = findMarkdownImageTargets(markdown);
  if (!matches.length) return markdown;

  let rebuilt = "";
  let cursor = 0;

  for (const match of matches) {
    const parsed = parseMarkdownTarget(match.target);
    const nextUrl = transformUrl(parsed.url);
    const nextTarget = formatMarkdownTarget(
      nextUrl,
      parsed.rest,
      parsed.wrapped,
    );

    rebuilt += markdown.slice(cursor, match.targetStart);
    rebuilt += nextTarget;
    cursor = match.targetEnd;
  }

  rebuilt += markdown.slice(cursor);
  return rebuilt;
};

export const rewriteMarkdownImagesAsync = async (
  markdown: string,
  transformUrl: (url: string) => Promise<string>,
) => {
  const matches = findMarkdownImageTargets(markdown);
  if (!matches.length) return markdown;

  let rebuilt = "";
  let cursor = 0;

  for (const match of matches) {
    const parsed = parseMarkdownTarget(match.target);
    const nextUrl = await transformUrl(parsed.url);
    const nextTarget = formatMarkdownTarget(
      nextUrl,
      parsed.rest,
      parsed.wrapped,
    );

    rebuilt += markdown.slice(cursor, match.targetStart);
    rebuilt += nextTarget;
    cursor = match.targetEnd;
  }

  rebuilt += markdown.slice(cursor);
  return rebuilt;
};
