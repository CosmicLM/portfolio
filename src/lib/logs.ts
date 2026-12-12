import { load as parseYaml } from "js-yaml";
import { unified } from "unified";
import remarkParse from "remark-parse";
import remarkGfm from "remark-gfm";
import remarkRehype from "remark-rehype";
import rehypeSlug from "rehype-slug";
import rehypeHighlight from "rehype-highlight";
import rehypeStringify from "rehype-stringify";

export type LogType = "log" | "experiment" | "adr";
export type LogStatus = "In-Progress" | "Resolved" | "Abandoned";

export interface LogFrontmatter {
  title: string;
  date: string;
  type: LogType;
  status: LogStatus;
  pillars: string[];
  tags: string[];
}

export interface LogEntry {
  slug: string;
  frontmatter: LogFrontmatter;
  html: string;
  excerpt: string;
  readingTime: number;
}

const LOG_TYPES: LogType[] = ["log", "experiment", "adr"];
const LOG_STATUSES: LogStatus[] = ["In-Progress", "Resolved", "Abandoned"];
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const FRONTMATTER_PATTERN = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/;

const rawFiles = import.meta.glob("../../content/logs/*.md", {
  query: "?raw",
  import: "default",
  eager: true,
}) as Record<string, string>;

let cachedProcessor: ReturnType<typeof createMarkdownProcessor> | null = null;

function createMarkdownProcessor() {
  return unified()
    .use(remarkParse)
    .use(remarkGfm)
    .use(remarkRehype)
    .use(rehypeSlug)
    .use(rehypeHighlight)
    .use(rehypeStringify);
}

function renderMarkdownToHtml(markdown: string): string {
  if (!cachedProcessor) {
    cachedProcessor = createMarkdownProcessor();
  }
  return cachedProcessor.processSync(markdown).toString();
}

function slugFromPath(path: string): string {
  const filename = path.split("/").pop() ?? path;
  return filename.replace(/\.md$/, "");
}

function isValidCalendarDate(dateStr: string): boolean {
  if (!DATE_PATTERN.test(dateStr)) return false;
  const [year, month, day] = dateStr.split("-").map(Number);
  const parsed = new Date(Date.UTC(year, month - 1, day));
  return (
    parsed.getUTCFullYear() === year &&
    parsed.getUTCMonth() === month - 1 &&
    parsed.getUTCDate() === day
  );
}

export function splitFrontmatter(raw: string, source: string): { data: Record<string, unknown>; content: string } {
  const match = FRONTMATTER_PATTERN.exec(raw);
  if (!match) {
    throw new Error(`${source}: missing YAML frontmatter block (expected leading "---")`);
  }
  const parsed = parseYaml(match[1]) ?? {};
  if (typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error(`${source}: frontmatter must be a YAML mapping object`);
  }
  return { data: parsed as Record<string, unknown>, content: match[2] };
}

export function validateFrontmatter(data: Record<string, unknown>, source: string): LogFrontmatter {
  const missing = ["title", "date", "type", "status", "pillars", "tags"].filter(
    (key) => data[key] === undefined
  );
  if (missing.length > 0) {
    throw new Error(`${source}: missing frontmatter field(s): ${missing.join(", ")}`);
  }
  if (typeof data.date !== "string" || !isValidCalendarDate(data.date)) {
    throw new Error(`${source}: "date" must be in YYYY-MM-DD format, got ${JSON.stringify(data.date)}`);
  }
  if (!LOG_TYPES.includes(data.type as LogType)) {
    throw new Error(`${source}: "type" must be one of ${LOG_TYPES.join(", ")}, got ${JSON.stringify(data.type)}`);
  }
  if (!LOG_STATUSES.includes(data.status as LogStatus)) {
    throw new Error(`${source}: "status" must be one of ${LOG_STATUSES.join(", ")}, got ${JSON.stringify(data.status)}`);
  }
  if (
    !Array.isArray(data.pillars) ||
    !Array.isArray(data.tags) ||
    !data.pillars.every((item) => typeof item === "string") ||
    !data.tags.every((item) => typeof item === "string")
  ) {
    throw new Error(`${source}: "pillars" and "tags" must be arrays`);
  }

  return {
    title: String(data.title),
    date: data.date,
    type: data.type as LogType,
    status: data.status as LogStatus,
    pillars: data.pillars as string[],
    tags: data.tags as string[],
  };
}

export function readingTimeFor(text: string): number {
  const wordMatches = text.trim().match(/\S+/g);
  const wordCount = wordMatches ? wordMatches.length : 0;
  return Math.max(1, Math.round(wordCount / 200));
}

export function excerptFor(text: string, maxLength = 180): string {
  const plain = text
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/(?:^|\n)\s*(?:[-*+]|\d+\.)\s+/g, " ")
    .replace(/[#>*_`~[\]()]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return plain.length > maxLength ? `${plain.slice(0, maxLength).trimEnd()}…` : plain;
}

function parseEntry(path: string, raw: string): LogEntry {
  const { data, content } = splitFrontmatter(raw, path);
  const frontmatter = validateFrontmatter(data, path);
  let cachedHtml: string | undefined;

  return {
    slug: slugFromPath(path),
    frontmatter,
    // Lazily compile markdown to HTML only when a post page reads `.html`,
    // avoiding upfront AST parsing of all entries on the `/logs` index route.
    get html(): string {
      if (cachedHtml === undefined) {
        cachedHtml = renderMarkdownToHtml(content);
      }
      return cachedHtml;
    },
    excerpt: excerptFor(content),
    readingTime: readingTimeFor(content),
  };
}

const allLogs: LogEntry[] = Object.entries(rawFiles)
  .map(([path, raw]) => parseEntry(path, raw))
  .sort((a, b) => b.frontmatter.date.localeCompare(a.frontmatter.date));

const logsBySlug = new Map<string, LogEntry>(allLogs.map((entry) => [entry.slug, entry]));

const cachedAllTags: string[] = Array.from(
  new Set(allLogs.flatMap((entry) => entry.frontmatter.tags))
).sort();

const cachedAllPillars: string[] = Array.from(
  new Set(allLogs.flatMap((entry) => entry.frontmatter.pillars))
).sort();

export function getAllLogs(): LogEntry[] {
  return allLogs;
}

export function getLogBySlug(slug: string): LogEntry | undefined {
  return logsBySlug.get(slug);
}

export function getAllTags(): string[] {
  return cachedAllTags;
}

export function getAllPillars(): string[] {
  return cachedAllPillars;
}

export function filterLogs(
  entries: LogEntry[],
  filters: { tag?: string | null; pillar?: string | null }
): LogEntry[] {
  if (!filters.tag && !filters.pillar) return entries;
  return entries.filter((entry) => {
    if (filters.tag && !entry.frontmatter.tags.includes(filters.tag)) return false;
    if (filters.pillar && !entry.frontmatter.pillars.includes(filters.pillar)) return false;
    return true;
  });
}
